"use strict";
const { createKrakenBook, parseKraken } = require("../public/orderbook-stream");
const { createGateBook, symbolFromTopic } = require("./gate-orderbook");
const { createBinanceSpotBook, parseDiff } = require("./binance-spot-book");
const { unzipSync } = require("node:zlib");
const urls = {
  "bingx:spot": "wss://open-api-ws.bingx.com/market",
  "bingx:perp": "wss://open-api-swap.bingx.com/swap-market",
  "mexc:perp": "wss://contract.mexc.com/edge",
  "mexc:spot": "wss://wbs-api.mexc.com/ws",
  "binance:perp": "wss://fstream.binance.com/market/ws",
  "kraken:spot": "wss://ws.kraken.com/v2",
  "binance:spot": "wss://data-stream.binance.vision/stream",
  "bybit:spot": "wss://stream.bybit.com/v5/public/spot",
  "bybit:perp": "wss://stream.bybit.com/v5/public/linear",
  "okx:spot": "wss://ws.okx.com:8443/ws/v5/public",
  "okx:perp": "wss://ws.okx.com:8443/ws/v5/public",
  "bitget:spot": "wss://ws.bitget.com/v2/ws/public",
  "bitget:perp": "wss://ws.bitget.com/v2/ws/public",
  "gate:spot": "wss://api.gateio.ws/ws/v4/",
  "gate:perp": "wss://fx-ws.gateio.ws/v4/ws/usdt",
  "hyperliquid:perp": "wss://api.hyperliquid.xyz/ws",
};
// Preserve the exchange's sub-millisecond RFC3339 precision. Date.parse alone
// truncates Kraken's fractional seconds, merging distinct book updates.
function exchangeTimestamp(value) {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return NaN;
  const fraction = String(value).match(/\.(\d+)(?:Z|[+-]\d\d:\d\d)$/i)?.[1] || "";
  return ms + Number("0." + (fraction.slice(3) || "0"));
}
// BingX limited depth is sampled top-N, not a reconstructed order book.
function bingxDepth(d, type) {
  if (!d || (d.code != null && d.code !== 0) || d.success === false) return null;
  const topic = type === "spot" ? /^([^@]+)@depth10$/ : type === "perp" ? /^([^@]+)@depth10@500ms$/ : null;
  const match = typeof d.dataType === "string" && topic?.exec(d.dataType);
  if (!match) return null;
  const levels = (rows, direction) => {
    if (!Array.isArray(rows) || !rows.length || rows.length > 10 || !rows.every(
      (r) => Array.isArray(r) && Number.isFinite(Number(r[0])) && Number(r[0]) > 0 &&
        Number.isFinite(Number(r[1])) && Number(r[1]) > 0,
    )) return null;
    return [...rows].sort((a, b) => direction * (Number(a[0]) - Number(b[0])));
  };
  const bids = levels(d.data?.bids, -1), asks = levels(d.data?.asks, 1);
  // Public Spot currently also sends timestamp + lastUpdateId without data.T.
  // On futures ts is message construction time, not the book event time.
  const precise = type === "spot" && Number.isSafeInteger(Number(d.data?.T)) && Number(d.data.T) > 0;
  const time = Number(precise ? d.data.T : type === "spot" ? d.timestamp : d.ts);
  if (!bids || !asks || !Number.isSafeInteger(time) || time <= 0) return null;
  return { symbol: match[1], bids, asks, time, sampled: !precise };
}
const bingxSpotDepth = (d) => bingxDepth(d, "spot");
// Binance Spot partial depth lacks the symbol and exchange time inside the
// payload. Combined stream metadata identifies the product unambiguously.
// It is a top-N sample, never sequence-complete L2 for Iceberg/Absorption.
function binanceSpotDepth(packet, receivedAt = Date.now()) {
  const match = typeof packet?.stream === "string" && /^([^@]+)@depth20@100ms$/.exec(packet.stream);
  if (!match) return null;
  const { bids, asks, lastUpdateId } = packet.data || {};
  const valid = (rows, direction) => Array.isArray(rows) && rows.length > 0 && rows.length <= 20 &&
    rows.every((r, i) => Array.isArray(r) && r.length === 2 && Number.isFinite(Number(r[0])) &&
      Number(r[0]) > 0 && Number.isFinite(Number(r[1])) && Number(r[1]) > 0 &&
      (!i || direction * (Number(r[0]) - Number(rows[i - 1][0])) > 0));
  if (!Number.isSafeInteger(lastUpdateId) || lastUpdateId <= 0 || !Number.isSafeInteger(receivedAt) ||
      receivedAt <= 0 || !valid(bids, -1) || !valid(asks, 1) || Number(bids[0][0]) >= Number(asks[0][0])) return null;
  return { symbol: match[1].toUpperCase(), bids, asks, sequence: lastUpdateId, receiptTime: receivedAt };
}
function connect(key, markets, callbacks, Socket = WebSocket) {
  const [venue, type] = key.split(":"),
    symbols = new Map(
      markets.map((m) => [
        venue === "kraken" ? m.base + "/" + m.quote : m.raw,
        m,
      ]),
    );
  const gatePrefix = venue === "gate" ? (type === "spot" ? "spot" : "futures") : null;
  const gateBookChannel = gatePrefix ? gatePrefix + ".obu" : null;
  const gateTradeChannel = gatePrefix ? gatePrefix + ".trades" : null;
  let socket,
    retry,
    heartbeat,
    closed = false,
    attempt = 0,
    lastMessage = 0;
  const builders = new Map(),
    seq = new Map(), gateBuilders = new Map(), binanceBuilders = new Map();
  function clearBinanceBooks() {
    for (const depth of binanceBuilders.values()) depth.close();
    binanceBuilders.clear();
  }
  function trade(symbol, id, price, size, side, time, aggregated = false) {
    const m = symbols.get(symbol);
    if (!m || (!id && id !== 0) || !(m.multiplier > 0)) return;
    callbacks.trade(m, {
      id: String(id),
      price: Number(price),
      size: Number(size) * m.multiplier,
      side,
      time: Number(time),
      aggregated,
    });
  }
  function book(symbol, b, a, time, sequence, sampled = false) {
    const m = symbols.get(symbol);
    if (!m || !(m.multiplier > 0) || !Array.isArray(b) || !Array.isArray(a))
      return;
    if (sequence != null) {
      const n = Number(sequence);
      if (!Number.isSafeInteger(n) || n < 0 || n <= (seq.get(symbol) ?? -1)) return;
      seq.set(symbol, n);
    }
    const levels = (rs) =>
      rs.map(([p, s]) => ({
        price: Number(p),
        size: Number(s) * m.multiplier,
      }));
    callbacks.book(m, { bids: levels(b), asks: levels(a), time: Number(time), ...(sampled ? { sampled: true } : {}) });
  }
  function open() {
    if (closed) return;
    builders.clear();
    gateBuilders.clear();
    clearBinanceBooks();
    seq.clear();
    socket = gatePrefix
      ? new Socket(urls[key], { headers: {
        timeUnit: "microsecond",
        ...(type === "perp" ? { "X-Gate-Size-Decimal": "1" } : {}),
      } })
      : new Socket(urls[key]);
    socket.binaryType = "arraybuffer";
    const ws = socket,
      send = (x) => ws.send(typeof x === "string" ? x : JSON.stringify(x));
    const ids = [...symbols.keys()];
    ws.onopen = () => {
      if (closed) {
        ws.close();
        return;
      }
      lastMessage = Date.now();
      if (venue === "kraken")
        for (const channel of ["trade", "book"])
          send({
            method: "subscribe",
            params: {
              channel,
              symbol: ids,
              snapshot: channel === "book",
              ...(channel === "book" ? { depth: 10 } : {}),
            },
          });
      if (venue === "binance")
        send({
          method: "SUBSCRIBE",
          params: ids.flatMap((k) => type === "spot"
            ? ["@trade", "@depth20@100ms", "@depth@100ms"].map(channel => k.toLowerCase() + channel)
            : [k.toLowerCase() + "@aggTrade"]),
          id: 1,
        });
      if (venue === "bingx")
        for (const symbol of ids) {
          send({ id: symbol + "-trade", reqType: "sub", dataType: symbol + "@trade" });
          send({
            id: symbol + "-depth", reqType: "sub",
            dataType: symbol + (type === "spot" ? "@depth10" : "@depth10@500ms"),
          });
        }
      if (venue === "mexc" && type === "spot")
        send({
          method: "SUBSCRIPTION",
          params: ids.map(
            (symbol) => "spot@public.aggre.deals.v3.api.pb@100ms@" + symbol,
          ),
        });
      if (venue === "mexc" && type === "perp")
        for (const symbol of ids)
          send({ method: "sub.deal", param: { symbol } });
      if (venue === "bybit")
        for (const prefix of [
          "publicTrade.",
          "orderbook.1.",
          ...(type === "perp" && callbacks.liquidation
            ? ["allLiquidation."]
            : []),
        ])
          for (let i = 0; i < ids.length; i += 10)
            send({
              op: "subscribe",
              args: ids.slice(i, i + 10).map((k) => prefix + k),
            });
      if (venue === "bitget" || venue === "okx")
        send({
          op: "subscribe",
          args: ids.flatMap((instId) =>
            [venue === "okx" ? "trades" : "trade", "books5"].map((channel) => ({
              channel,
              instId,
              ...(venue === "bitget"
                ? { instType: type === "spot" ? "SPOT" : "USDT-FUTURES" }
                : {}),
            })),
          ),
        });
      if (gatePrefix) {
        // Gate Spot and Futures obu both push a full sequence-tagged book
        // before absolute-size deltas; one socket also carries the trade tape.
        const time = Math.floor(Date.now() / 1000);
        send({ time, channel: gateTradeChannel, event: "subscribe", payload: ids });
        send({
          time, channel: gateBookChannel, event: "subscribe",
          payload: ids.map(symbol => "ob." + symbol + ".50"),
        });
      }
      if (venue === "hyperliquid")
        for (const coin of ids)
          for (const channel of ["trades", "l2Book"])
            send({
              method: "subscribe",
              subscription: { type: channel, coin },
            });
      heartbeat = setInterval(() => {
        if (ws.readyState !== 1) return;
        if (Date.now() - lastMessage > 60000) {
          ws.close();
          return;
        }
        if (venue === "bitget" || venue === "okx") send("ping");
        if (venue === "bybit") send({ op: "ping" });
        if (venue === "mexc")
          send({ method: type === "spot" ? "PING" : "ping" });
        if (venue === "hyperliquid" || venue === "kraken")
          send({ method: "ping" });
      }, 18000);
      heartbeat.unref?.();
    };
    ws.onmessage = ({ data: raw }) => {
      if (closed || ws !== socket || ws.readyState !== 1) return;
      lastMessage = Date.now();
      try {
        if (venue === "bingx" && typeof raw !== "string")
          raw = unzipSync(Buffer.from(raw), {
            maxOutputLength: 1048576,
          }).toString();
        if (venue === "mexc" && type === "spot" && typeof raw !== "string") {
          const { symbol, deals } = require("./mexc-proto").decode(raw);
          for (const t of deals)
            trade(symbol, t.id, t.price, t.size, t.side, t.time, true);
          return;
        }
        if (raw === "Ping") {
          send("Pong");
          return;
        }
        if (raw === "pong") return;
        const packet = venue === "kraken" ? parseKraken(raw) : JSON.parse(raw);
        if (packet.error || packet.success === false || packet.event === "error" ||
            (venue === "binance" && typeof packet.code === "number"))
          throw Error("Биржа отклонила подписку");
        if (key === "binance:spot") {
          const depth = binanceSpotDepth(packet, lastMessage);
          if (depth && !binanceBuilders.get(depth.symbol)?.ready())
            book(depth.symbol, depth.bids, depth.asks, depth.receiptTime, depth.sequence, true);
          const diff = parseDiff(packet);
          if (diff && symbols.has(diff.s)) {
            if (!binanceBuilders.has(diff.s))
              binanceBuilders.set(diff.s, createBinanceSpotBook({
                symbol: diff.s,
                publish: b => book(diff.s, b.bids, b.asks, b.time),
                // Do not correlate a new reconstructed book across a lost segment.
                gap: () => callbacks.gap(),
              }));
            binanceBuilders.get(diff.s).receive(diff);
          }
        }
        const d = key === "binance:spot" && typeof packet.stream === "string" ? packet.data || {} : packet;
        if (venue === "kraken" && d.channel === "trade" && d.type === "update")
          for (const t of d.data)
            trade(
              t.symbol,
              t.trade_id,
              t.price,
              t.qty,
              t.side,
              exchangeTimestamp(t.timestamp),
            );
        if (venue === "kraken" && d.channel === "book")
          for (const part of d.data) {
            const m = symbols.get(part.symbol);
            if (!m) continue;
            if (!builders.has(m.raw)) builders.set(m.raw, createKrakenBook(10));
            const result = builders.get(m.raw).apply({ ...d, data: [part] });
            if (result && part.timestamp)
              callbacks.book(m, {
                ...result,
                time: exchangeTimestamp(part.timestamp),
              });
          }
        if (venue === "bingx") {
          const depth = bingxDepth(d, type);
          if (depth) book(depth.symbol, depth.bids, depth.asks, depth.time, null, depth.sampled);
        }
        if (venue === "bingx" && d.dataType?.endsWith("@trade") && d.data)
          for (const t of [].concat(d.data))
            trade(t.s, t.t, t.p, t.q, t.m ? "sell" : "buy", t.T);
        if (venue === "mexc" && d.channel === "push.deal")
          for (const t of d.data)
            if (t.T === 1 || t.T === 2)
              trade(
                d.symbol,
                t.i,
                t.p,
                t.v,
                t.T === 1 ? "buy" : "sell",
                t.t,
                true,
              );
        if (venue === "binance" && d.e === "aggTrade")
          trade(d.s, d.a, d.p, d.q, d.m ? "sell" : "buy", d.T, true);
        if (venue === "binance" && d.e === "trade")
          trade(d.s, d.t, d.p, d.q, d.m ? "sell" : "buy", d.T);
        if (venue === "bybit" && d.topic?.startsWith("publicTrade."))
          for (const t of d.data)
            if (!t.BT && !t.RPI)
              trade(t.s, t.i, t.p, t.v, t.S.toLowerCase(), t.T);
        if (venue === "bybit" && d.topic?.startsWith("allLiquidation."))
          for (const t of d.data) {
            const m = symbols.get(t.s);
            if (m && ["Buy", "Sell"].includes(t.S) && t.p > 0 && t.v > 0)
              callbacks.liquidation?.(m, {
                time: Number(t.T),
                position: t.S === "Buy" ? "long" : "short",
                notional: Number(t.p) * Number(t.v),
              });
          }
        if (
          venue === "bybit" &&
          d.topic?.startsWith("orderbook.") &&
          d.type === "snapshot"
        )
          book(d.data.s, d.data.b, d.data.a, d.cts || d.ts, d.data.seq);
        if (
          (venue === "bitget" || venue === "okx") &&
          d.arg &&
          Array.isArray(d.data)
        )
          for (const t of d.data) {
            if (d.arg.channel === "books5")
              book(d.arg.instId, t.bids, t.asks, t.ts, t.seqId);
            else if (d.arg.channel === "trade" || d.arg.channel === "trades")
              trade(
                d.arg.instId,
                t.tradeId,
                t.px ?? t.price,
                t.sz ?? t.size,
                t.side,
                t.ts,
                Number(t.count) > 1,
              );
          }
        if (gatePrefix && d.channel === gateBookChannel && d.event === "update") {
          const packet=d.result, symbol=symbolFromTopic(packet?.s);
          if(symbols.has(symbol)){
            if(!gateBuilders.has(symbol))gateBuilders.set(symbol,createGateBook());
            const b=gateBuilders.get(symbol).apply(packet);
            if(b.status==="resync")throw Error(b.reason);
            if(b.status==="book")book(symbol,b.bids,b.asks,b.time,b.sequence);
          }
        }
        if (gatePrefix && d.event === "update" && d.channel === gateTradeChannel)
          for (const t of [].concat(d.result || [])) {
            const spot = type === "spot";
            trade(
              t.currency_pair || t.contract,
              t.id,
              t.price,
              spot ? t.amount : Math.abs(t.size),
              spot ? t.side : t.size > 0 ? "buy" : "sell",
              Number.isSafeInteger(Number(t.create_time_us)) && Number(t.create_time_us)>0
                ? Number(t.create_time_us)/1000
                : require("./tape").milliseconds(t.create_time_ms ?? t.create_time),
            );
          }
        if (venue === "hyperliquid" && d.channel === "trades")
          for (const t of d.data)
            trade(
              t.coin,
              t.tid,
              t.px,
              t.sz,
              t.side === "B" ? "buy" : "sell",
              t.time,
            );
        if (venue === "hyperliquid" && d.channel === "l2Book") {
          const b = d.data,
            l = b.levels.map((side) => side.map((v) => [v.px, v.sz]));
          book(b.coin, l[0], l[1], b.time);
        }
        if (Date.now() - opened > 20000) attempt = 0;
      } catch (e) {
        callbacks.issue(e.message);
        ws.close();
      }
    };
    const opened = Date.now();
    ws.onerror = () => {
      callbacks.issue("WebSocket недоступен");
      ws.close();
    };
    ws.onclose = () => {
      if (ws !== socket) return;
      clearBinanceBooks();
      clearInterval(heartbeat);
      if (closed) return;
      callbacks.gap();
      retry = setTimeout(
        open,
        Math.min(60000, 1000 * 2 ** Math.min(6, attempt++)),
      );
      retry.unref?.();
    };
  }
  open();
  return () => {
    closed = true;
    clearBinanceBooks();
    clearTimeout(retry);
    clearInterval(heartbeat);
    if (socket?.readyState < 2) socket.close();
  };
}
module.exports = { urls, connect, exchangeTimestamp, bingxSpotDepth, binanceSpotDepth };
