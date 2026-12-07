"use strict";

const { request } = require("../data-hub");
const { BYBIT_MARKET, bybitRows } = require("./bybit-market");
const MINUTE = 60_000;
const families = ["binance", "bybit", "bingx", "okx", "bitget", "gate", "mexc"];
const SUPPORTED_KEYS = new Set([
  ...families.flatMap(name => [name + ":spot", name + ":perp"]),
  "kraken:spot", "hyperliquid:perp",
]);

function number(value) {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
function nonnegative(value) {
  const n = number(value);
  return n !== null && n >= 0 ? n : null;
}
const seconds = value => (number(value) ?? NaN) * 1000;
const url = (root, args) => root + "?" + new URLSearchParams(args);
function array(rows, label) {
  if (!Array.isArray(rows)) throw Error(label + ": свечи недоступны");
  return rows;
}
function fromQuote(r, index, extras = {}) {
  return { time: r?.[0], open: r?.[1], close: r?.[4], volume: r?.[index], kind: "quote", ...extras };
}

function createBars(load = request) {
  return async function bars(key, market, asOf = Date.now(), limit = 40) {
    if (!SUPPORTED_KEYS.has(key)) throw Error("Неподдерживаемый рынок свечей");
    if (!market || typeof market.raw !== "string" || !market.raw || market.raw.length > 100 ||
        typeof market.base !== "string" || !market.base || typeof market.quote !== "string" || !market.quote)
      throw Error("Некорректный инструмент свечей");
    const asOfMs = number(asOf);
    if (!Number.isSafeInteger(asOfMs) || asOfMs < 2 * MINUTE) throw Error("Некорректное время свечей");
    const nowMinute = Math.floor(asOfMs / MINUTE) * MINUTE;
    const count = Math.max(1, Math.min(120, Math.floor(number(limit) ?? 40)));
    const start = Math.max(0, nowMinute - count * MINUTE);
    const rowsLimit = count + 1;
    const [exchange, type] = key.split(":");
    const spot = type === "spot", symbol = market.raw;
    const get = (root, args) => load(url(root, args));
    let rows;

    if (exchange === "binance" || key === "mexc:spot") {
      const prefix = exchange === "mexc" ? "https://api.mexc.com/api/v3/" : spot
        ? "https://data-api.binance.vision/api/v3/" : "https://fapi.binance.com/fapi/v1/";
      const d = await get(prefix + "klines", { symbol, interval: "1m", limit: rowsLimit, startTime: start, endTime: asOfMs });
      rows = array(d, exchange).map(r => fromQuote(r, 7, exchange === "binance" ? { taker: r?.[10], trades: r?.[8] } : {}));
    } else if (exchange === "bybit") {
      const category = spot ? "spot" : "linear";
      const d = await get(BYBIT_MARKET + "kline", {category,symbol,interval:"1",limit:rowsLimit,start,end:asOfMs});
      if (d?.result?.symbol !== symbol) throw Error("Bybit: другой инструмент в ответе");
      rows = bybitRows(d, category).map(r => fromQuote(r, 6));
    } else if (exchange === "okx") {
      const d = await get("https://www.okx.com/api/v5/market/candles", {instId:symbol,bar:"1m",limit:rowsLimit});
      if (d?.code !== "0") throw Error("OKX: " + (d?.msg || "свечи недоступны"));
      // Spot and swaps both report quote turnover at volCcyQuote [7].
      rows = array(d.data, exchange).map(r => fromQuote(r, 7, { forming: String(r?.[8]) === "0" }));
    } else if (exchange === "bitget") {
      const d = await get("https://api.bitget.com/api/v2/" + (spot ? "spot" : "mix") + "/market/candles", {
        symbol, granularity: spot ? "1min" : "1m", limit: rowsLimit,
        ...(spot ? {} : {productType:"USDT-FUTURES"}),
      });
      if (d?.code !== "00000") throw Error("Bitget: " + (d?.msg || "свечи недоступны"));
      // Classic Spot index [7] is quote turnover; index [6] is USDT equivalent.
      if (spot) rows = array(d.data, exchange).map(r => fromQuote(r, 7));
      else rows = array(d.data, exchange).map(r => fromQuote(r, 6));
    } else if (exchange === "gate") {
      const root = "https://api.gateio.ws/api/v4/";
      const d = await get(root + (spot ? "spot/candlesticks" : "futures/usdt/candlesticks"), {
        [spot ? "currency_pair" : "contract"]:symbol, interval:"1m", limit:rowsLimit,
      });
      rows = array(d, exchange).map(r => spot
        ? {time:seconds(r?.[0]),open:r?.[5],close:r?.[2],volume:r?.[1],kind:"quote",forming:String(r?.[7])==="false"}
        : {time:seconds(r?.t),open:r?.o,close:r?.c,volume:r?.sum,kind:"quote"});
    } else if (exchange === "bingx") {
      const d = await get("https://open-api.bingx.com/openApi/" + (spot ? "spot/v2/market/kline" : "swap/v3/quote/klines"),
        {symbol,interval:"1m",limit:rowsLimit});
      if (number(d?.code) !== 0) throw Error("BingX: " + (d?.msg || "свечи недоступны"));
      rows = array(d.data, exchange).map(r => spot ? fromQuote(r, 7)
        : {time:r?.time,open:r?.open,close:r?.close,volume:r?.volume,kind:"base"});
    } else if (exchange === "mexc") {
      const d = await get("https://api.mexc.com/api/v1/contract/kline/" + encodeURIComponent(symbol), {
        interval:"Min1",start:start/1000,end:Math.floor(asOfMs/1000),
      });
      if (d?.success !== true || number(d.code) !== 0) throw Error("MEXC: " + (d?.message || "свечи недоступны"));
      const payload = d.data;
      // Current documentation does not specify exact units for vol/amount;
      // this source may show price reaction but cannot generate a volume signal.
      rows = array(payload?.time,exchange).map((t,i)=>({time:seconds(t),open:payload?.open?.[i],close:payload?.close?.[i]}));
    } else if (exchange === "kraken") {
      const d = await get("https://api.kraken.com/0/public/OHLC", {pair:symbol,interval:1,since:start/1000});
      if (d?.error?.length) throw Error("Kraken: " + d.error.join(", "));
      const pairRows = Object.entries(d?.result || {}).filter(([key]) => key !== "last");
      if (pairRows.length !== 1) throw Error("Kraken: неожиданный формат свечей");
      rows = array(pairRows[0][1],exchange).map(r=>({time:seconds(r?.[0]),open:r?.[1],close:r?.[4],volume:r?.[6],kind:"base",trades:r?.[7]}));
    } else {
      const d = await load("https://api.hyperliquid.xyz/info", {
        type:"candleSnapshot",req:{coin:symbol,interval:"1m",startTime:start,endTime:asOfMs},
      });
      rows = array(d,exchange).filter(r=>r?.s===symbol && r.i==="1m")
        .map(r=>({time:r.t,open:r.o,close:r.c,volume:r.v,kind:"base",trades:r.n}));
    }

    const result = new Map(), ambiguous = new Set();
    for (const r of rows) {
      const time = number(r.time), open = number(r.open), close = number(r.close), amount = nonnegative(r.volume);
      if (!Number.isSafeInteger(time) || time <= 0 || time % MINUTE !== 0 || time < start ||
          time > nowMinute || !(open > 0) || !(close > 0) || (r.forming && time < nowMinute)) continue;
      const volumeKind = amount !== null && (r.kind === "quote" || r.kind === "base") ? r.kind : null;
      const volume = volumeKind ? amount : null, trades = nonnegative(r.trades), taker = nonnegative(r.taker);
      if (ambiguous.has(time)) continue;
      if (result.has(time)) { result.delete(time); ambiguous.add(time); continue; }
      result.set(time,{time,open,close,volume,taker:volume !== null && taker !== null && taker <= volume ? taker : null,
        trades:Number.isSafeInteger(trades)?trades:null,unit:volumeKind ? market[volumeKind] : null,volumeKind});
    }
    return new Map([...result].sort(([a],[b])=>a-b).slice(-count));
  };
}

module.exports = { bars:createBars(), createBars, SUPPORTED_KEYS };
