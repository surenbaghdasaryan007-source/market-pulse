"use strict";
const { createKrakenBook, parseKraken } = require("./public/orderbook-stream");
const ASSETS = ["BTC", "ETH", "SOL", "XRP", "DOGE"];
const sourceHealth = require("./source-health");
const streams = new Map(),
  cache = new Map(),
  pending = new Map();
const num = (v) =>
  v === null || v === undefined || v === "" || !Number.isFinite(Number(v))
    ? null
    : Number(v);
async function request(url, body) {
  return sourceHealth.monitored(url, async () => {
    const r = await fetch(url, {
      method: body ? "POST" : "GET",
      headers: {
        Accept: "application/json",
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) throw new Error("Источник HTTP " + r.status);
    return r.json();
  });
}
async function cached(key, ttl, load) {
  const c = cache.get(key);
  if (c && Date.now() - c.time < ttl) return c.data;
  if (pending.has(key)) return pending.get(key);
  if (pending.size >= 20) throw new Error("Лимит параллельных запросов");
  const p = load()
    .then((data) => {
      if (cache.size > 100) cache.delete(cache.keys().next().value);
      cache.set(key, { time: Date.now(), data });
      return data;
    })
    .finally(() => pending.delete(key));
  pending.set(key, p);
  return p;
}
function valid(exchange, asset, kind) {
  return (
    ASSETS.includes(asset) &&
    ["kraken", "hyperliquid", "bybit", "binance"].includes(exchange) &&
    ["book", "trades", "liquidations"].includes(kind) &&
    (kind !== "liquidations" || ["bybit", "binance"].includes(exchange))
  );
}
function normalizeTrade(p, exchange, asset) {
  let id, price, size, side, time;
  if (exchange === "kraken") {
    id = p.trade_id;
    price = num(p.price);
    size = num(p.qty);
    side = p.side;
    time = Date.parse(p.timestamp);
  } else if (exchange === "hyperliquid") {
    id = p.tid ?? p.hash;
    price = num(p.px);
    size = num(p.sz);
    side = p.side === "B" ? "buy" : p.side === "A" ? "sell" : "unknown";
    time = num(p.time);
  } else if (exchange === "binance") {
    id = p.a;
    price = num(p.p);
    size = num(p.q);
    side = typeof p.m === "boolean" ? (p.m ? "sell" : "buy") : "unknown";
    time = num(p.T);
  } else {
    id = p.i;
    price = num(p.p);
    size = num(p.v);
    side = p.S === "Buy" ? "buy" : p.S === "Sell" ? "sell" : "unknown";
    time = num(p.T);
  }
  return price > 0 && size > 0 && time > 0 && ["buy", "sell"].includes(side)
    ? {
        id: String(id ?? `${time}:${price}:${size}:${side}`),
        exchange,
        asset,
        price,
        size,
        side,
        time,
      }
    : null;
}
function createStream(exchange, asset, kind) {
  const state = {
    exchange,
    asset,
    kind,
    startedAt: null,
    lastAt: null,
    status: "OFFLINE",
    rows: [],
    book: null,
    history: [],
    listeners: new Set(),
    seen: new Set(),
    socket: null,
    retry: null,
    heartbeat: null,
    idle: null,
    attempt: 0,
    connectedAt: null,
    lastMessageAt: null,
    error: null,
    gaps: 0,
  };
  const key = `${exchange}:${asset}:${kind}`;
  const emit = (data) => {
    for (const cb of state.listeners) cb(data);
  };
  const envelope = () => ({
    exchange,
    asset,
    kind,
    status: state.status,
    startedAt: state.startedAt,
    connectedAt: state.connectedAt,
    lastMessageAt: state.lastMessageAt,
    attempt: state.attempt,
    error: state.error,
    partial: kind === "liquidations" && exchange === "binance",
    gaps: state.gaps,
    lastAt: state.lastAt,
    retention:
      "RAM · до 900 снимков / 12000 событий · без восстановления истории",
    book: state.book,
    rows: state.rows.slice(-200),
    history: kind === "book" ? state.history : undefined,
  });
  let lastBookEmit = 0,
    lastEventEmit = 0;
  function accept(packet) {
    if (kind === "book") {
      if (!packet?.bids?.length || !packet?.asks?.length) return;
      state.book = packet;
      state.lastAt = Date.now();
      state.status = "LIVE";
      if (Date.now() - lastBookEmit >= 2000) {
        lastBookEmit = Date.now();
        const snap = {
          time: Date.now(),
          mid: (packet.bids[0].price + packet.asks[0].price) / 2,
          bids: packet.bids.slice(0, 30),
          asks: packet.asks.slice(0, 30),
        };
        state.history.push(snap);
        state.history = state.history.slice(-900);
        emit({ ...envelope(), history: undefined, snapshot: snap });
      }
    } else {
      for (const p of packet || []) {
        let event;
        if (kind === "liquidations") {
          const price = num(p.p),
            size = num(p.v),
            time = num(p.T);
          if (
            !(price > 0 && size > 0 && time > 0) ||
            !["Buy", "Sell"].includes(p.S)
          )
            continue;
          event = {
            id: `${time}:${p.S}:${price}:${size}`,
            asset,
            exchange,
            price,
            size,
            time,
            side: p.S === "Buy" ? "long" : "short",
            notional: price * size,
            priceType: exchange === "bybit" ? "bankruptcy" : "average-fill",
            partial: exchange === "binance",
          };
        } else event = normalizeTrade(p, exchange, asset);
        if (!event || state.seen.has(event.id)) continue;
        state.seen.add(event.id);
        state.rows.push(event);
      }
      if (state.rows.length > 12000) {
        state.rows = state.rows.slice(-12000);
        state.seen = new Set(state.rows.map((x) => x.id));
      }
      const oldLength = state.rows.length;
      state.rows = state.rows.filter((x) => x.time > Date.now() - 86400000);
      if (state.rows.length !== oldLength)
        state.seen = new Set(state.rows.map((x) => x.id));
      state.lastAt = Date.now();
      state.status = "LIVE";
      if (Date.now() - lastEventEmit >= 400) {
        lastEventEmit = Date.now();
        emit(envelope());
      }
    }
  }
  function connect() {
    if (!state.listeners.size) return;
    if (typeof WebSocket !== "function") {
      state.status = "OFFLINE";
      emit({ ...envelope(), error: "Требуется Node.js 22+" });
      return;
    }
    const url =
      exchange === "kraken"
        ? "wss://ws.kraken.com/v2"
        : exchange === "hyperliquid"
          ? "wss://api.hyperliquid.xyz/ws"
          : exchange === "binance"
            ? kind === "liquidations"
              ? `wss://fstream.binance.com/ws/${asset.toLowerCase()}usdt@forceOrder`
              : `wss://data-stream.binance.vision/ws/${asset.toLowerCase()}usdt@${kind === "book" ? "depth20@100ms" : "aggTrade"}`
            : `wss://stream.bybit.com/v5/public/${kind === "liquidations" ? "linear" : "spot"}`;
    const ws = (state.socket = new WebSocket(url));
    let builder = createKrakenBook(25),
      byBids = new Map(),
      byAsks = new Map();
    ws.onopen = () => {
      state.attempt = 0;
      state.connectedAt = Date.now();
      state.error = null;
      if (exchange === "binance") {
        state.status = "LIVE";
        emit(envelope());
      }
      const pair = (asset === "DOGE" ? "DOGE" : asset) + "/USD";
      if (exchange === "kraken")
        ws.send(
          JSON.stringify({
            method: "subscribe",
            params: {
              channel: kind === "book" ? "book" : "trade",
              symbol: [pair],
              ...(kind === "book" ? { depth: 25 } : {}),
              snapshot: true,
            },
          }),
        );
      if (exchange === "hyperliquid")
        ws.send(
          JSON.stringify({
            method: "subscribe",
            subscription: {
              type: kind === "book" ? "l2Book" : "trades",
              coin: asset,
            },
          }),
        );
      if (exchange === "bybit")
        ws.send(
          JSON.stringify({
            op: "subscribe",
            args: [
              kind === "book"
                ? `orderbook.50.${asset}USDT`
                : kind === "liquidations"
                  ? `allLiquidation.${asset}USDT`
                  : `publicTrade.${asset}USDT`,
            ],
          }),
        );
      if (exchange === "bybit" || exchange === "hyperliquid")
        state.heartbeat = setInterval(() => {
          if (ws.readyState === 1)
            ws.send(
              JSON.stringify(
                exchange === "bybit" ? { op: "ping" } : { method: "ping" },
              ),
            );
        }, 20000);
      emit(envelope());
    };
    ws.onmessage = (e) => {
      state.lastMessageAt = Date.now();
      try {
        const d =
          exchange === "kraken" ? parseKraken(e.data) : JSON.parse(e.data);
        if (d.success === false || d.error)
          throw new Error("Подписка отклонена");
        if (exchange === "bybit" && d.op === "subscribe" && d.success) {
          state.status = "LIVE";
          emit(envelope());
        }
        if (exchange === "kraken") {
          if (kind === "book") {
            const b = builder.apply(d);
            if (b) accept(b);
          } else if (d.channel === "trade" && d.type !== "snapshot")
            accept(d.data);
        } else if (exchange === "hyperliquid") {
          if (d.channel === "l2Book") {
            const b = d.data;
            accept({
              bids: b.levels[0].map((x) => ({ price: +x.px, size: +x.sz })),
              asks: b.levels[1].map((x) => ({ price: +x.px, size: +x.sz })),
              updatedAt: new Date(b.time).toISOString(),
            });
          } else if (d.channel === "trades" && !d.data?.isSnapshot)
            accept(Array.isArray(d.data) ? d.data : []);
        } else if (exchange === "binance") {
          if (kind === "liquidations") {
            const o = d.o;
            if (o && +o.z > 0)
              accept([
                {
                  T: o.T,
                  S:
                    o.S === "SELL" ? "Buy" : o.S === "BUY" ? "Sell" : "unknown",
                  p: o.ap,
                  v: o.z,
                },
              ]);
            return;
          }
          if (kind === "book") {
            const levels = (x) => x.map(([p, q]) => ({ price: +p, size: +q }));
            accept({
              bids: levels(d.bids),
              asks: levels(d.asks),
              updatedAt: new Date().toISOString(),
            });
          } else accept([d]);
        } else if (d.topic) {
          if (kind === "book") {
            if (d.type === "snapshot") {
              byBids.clear();
              byAsks.clear();
            }
            for (const [map, levels] of [
              [byBids, d.data.b],
              [byAsks, d.data.a],
            ])
              for (const [p, q] of levels || []) {
                if (+q === 0) map.delete(p);
                else map.set(p, +q);
              }
            const sorted = (m, dir) =>
              [...m]
                .map(([p, size]) => ({ price: +p, size }))
                .sort((a, b) => dir * (a.price - b.price))
                .slice(0, 50);
            accept({
              bids: sorted(byBids, -1),
              asks: sorted(byAsks, 1),
              updatedAt: new Date(d.ts).toISOString(),
            });
          } else accept(d.data);
        }
      } catch (error) {
        state.error = error.message;
        state.gaps++;
        state.status = state.lastAt ? "STALE" : "OFFLINE";
        emit(envelope());
        ws.close();
      }
    };
    ws.onerror = () => {
      state.error = "WebSocket connection failed";
      ws.close();
    };
    ws.onclose = () => {
      clearInterval(state.heartbeat);
      state.status = state.lastAt ? "STALE" : "OFFLINE";
      emit(envelope());
      state.socket = null;
      state.gaps++;
      if (state.listeners.size)
        state.retry = setTimeout(
          connect,
          Math.min(30000, 1000 * 2 ** Math.min(5, state.attempt++)),
        );
    };
  }
  state.subscribe = (cb) => {
    clearTimeout(state.idle);
    state.listeners.add(cb);
    if (!state.startedAt) state.startedAt = Date.now();
    cb(envelope());
    if (!state.socket && !state.retry) connect();
    return () => {
      state.listeners.delete(cb);
      if (!state.listeners.size) {
        state.idle = setTimeout(() => {
          clearTimeout(state.retry);
          state.retry = null;
          clearInterval(state.heartbeat);
          state.socket?.close();
          state.socket = null;
          state.status = state.lastAt ? "STALE" : "OFFLINE";
        }, 15000);
        state.idle.unref?.();
      }
    };
  };
  state.envelope = envelope;
  return state;
}
function stream(exchange, asset, kind) {
  if (!valid(exchange, asset, kind))
    throw Object.assign(new Error("Неподдерживаемый поток"), { status: 400 });
  const key = `${exchange}:${asset}:${kind}`;
  if (!streams.has(key)) {
    if (streams.size >= 24) {
      const victim = [...streams].find(
        ([, s]) => !s.listeners.size && !s.socket,
      );
      if (!victim)
        throw Object.assign(new Error("Лимит активных потоков"), {
          status: 429,
        });
      clearTimeout(victim[1].idle);
      streams.delete(victim[0]);
    }
    streams.set(key, createStream(exchange, asset, kind));
  }
  return streams.get(key);
}
const derivativeHistory = [];
async function derivativeSnapshot() {
  return cached("derivatives-lab", 20000, async () => {
    const d = await request("https://api.hyperliquid.xyz/info", {
      type: "metaAndAssetCtxs",
    });
    if (!Array.isArray(d?.[0]?.universe) || !Array.isArray(d[1]))
      throw new Error("Неверный ответ Hyperliquid");
    const time = Date.now();
    const rows = d[0].universe
      .flatMap((m, i) => {
        if (!ASSETS.includes(m.name) || m.isDelisted) return [];
        const c = d[1][i];
        return [
          {
            asset: m.name,
            price: num(c.markPx),
            oi: num(c.openInterest),
            funding: num(c.funding),
            fundingHours: 1,
            volume24h: num(c.dayNtlVlm),
            previous: num(c.prevDayPx),
          },
        ];
      })
      .filter((x) => x.price > 0);
    const snap = {
      source: "Hyperliquid perpetual USDC",
      status: "REST",
      time,
      rows,
    };
    derivativeHistory.push(snap);
    if (derivativeHistory.length > 720) derivativeHistory.shift();
    return { ...snap, history: derivativeHistory.slice(-180) };
  });
}
async function wallet(address) {
  if (!/^0x[a-fA-F0-9]{40}$/.test(address))
    throw Object.assign(new Error("Неверный адрес EVM"), { status: 400 });
  return cached("wallet:" + address.toLowerCase(), 30000, async () => {
    const [state, fills] = await Promise.allSettled([
      request("https://api.hyperliquid.xyz/info", {
        type: "clearinghouseState",
        user: address,
      }),
      request("https://api.hyperliquid.xyz/info", {
        type: "userFills",
        user: address,
        aggregateByTime: true,
      }),
    ]);
    if (state.status === "rejected") throw state.reason;
    return {
      address,
      time: Date.now(),
      source: "Hyperliquid",
      status: "REST",
      state: state.value,
      fills: fills.status === "fulfilled" ? fills.value.slice(0, 200) : null,
    };
  });
}
let clients = 0;
function sse(req, res, url) {
  if (clients >= 50)
    throw Object.assign(new Error("Лимит соединений"), { status: 429 });
  const s = stream(
    url.searchParams.get("exchange") || "kraken",
    url.searchParams.get("asset") || "BTC",
    url.searchParams.get("kind") || "trades",
  );
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  clients++;
  const stop = s.subscribe((data) => {
    if (!res.destroyed && !res.writableNeedDrain)
      res.write("data: " + JSON.stringify(data) + "\n\n");
  });
  const timer = setInterval(() => res.write(": heartbeat\n\n"), 15000);
  req.on("close", () => {
    clients--;
    clearInterval(timer);
    stop();
  });
}
function sseBatch(req, res, url) {
  if (clients >= 50)
    throw Object.assign(new Error("Лимит соединений"), { status: 429 });
  const raw = url.searchParams.get("channels") || "";
  if (raw.length > 2000)
    throw Object.assign(new Error("Неверные каналы"), { status: 400 });
  const keys = [...new Set(raw.split(","))],
    tuples = keys.map((key) => key.split(":"));
  if (
    !keys.length ||
    keys.length > 16 ||
    tuples.some((t) => t.length !== 3 || !valid(...t))
  )
    throw Object.assign(new Error("Неверные каналы"), { status: 400 });
  const selected = tuples.map((t) => stream(...t));
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  clients++;
  const stops = [];
  let closed = false;
  const cleanup = () => {
    if (closed) return;
    closed = true;
    clients--;
    clearInterval(heartbeat);
    stops.forEach((stop) => stop());
  };
  const heartbeat = setInterval(() => {
    if (!res.destroyed && !res.writableNeedDrain) res.write(": heartbeat\n\n");
  }, 15000);
  res.on("close", cleanup);
  for (const s of selected) {
    let first = true;
    stops.push(
      s.subscribe((data) => {
        const packet = first
          ? { ...data, rows: s.rows.slice(), truncated: s.rows.length >= 12000 }
          : data;
        first = false;
        if (!closed && !res.destroyed && !res.writableNeedDrain)
          res.write("data: " + JSON.stringify(packet) + "\n\n");
      }),
    );
  }
}
module.exports = {
  ASSETS,
  num,
  request,
  cached,
  stream,
  sse,
  sseBatch,
  derivativeSnapshot,
  wallet,
  normalizeTrade,
  health() {
    const now = Date.now();
    return {
      time: now,
      rest: sourceHealth.health(),
      uptime: process.uptime(),
      memory: process.memoryUsage().rss,
      clients,
      streams: [...streams.values()].map((s) => ({
        exchange: s.exchange,
        asset: s.asset,
        kind: s.kind,
        status:
          s.socket?.readyState === 1
            ? s.kind === "book" && s.lastAt && now - s.lastAt > 30000
              ? "Delayed"
              : s.kind === "liquidations" && s.exchange === "binance"
                ? "Partial"
                : "Live"
            : s.listeners.size && s.retry
              ? "Reconnecting"
              : s.lastAt
                ? "Delayed"
                : "Offline",
        connectedAt: s.connectedAt,
        lastMessageAt: s.lastMessageAt,
        lastEventAt: s.lastAt,
        ageMs: s.lastAt ? now - s.lastAt : null,
        startedAt: s.startedAt,
        count: s.rows.length,
        snapshots: s.history.length,
        consumers: s.listeners.size,
        gaps: s.gaps,
        attempt: s.attempt,
        error: s.error,
        coverage:
          s.kind === "liquidations" && s.exchange === "binance"
            ? "Sampled: last order per symbol per 1000ms"
            : "Observed only; gaps and RAM loss possible",
      })),
    };
  },
};
