"use strict";
const TF = Object.freeze({
  "1m": 1,
  "5m": 5,
  "15m": 15,
  "30m": 30,
  "1H": 60,
  "4H": 240,
  "12H": 720,
  "1D": 1440,
  "1W": 10080,
});
const cache = new Map(),
  pending = new Map();
const numeric = (v) =>
  v === null || v === undefined || v === "" ? NaN : Number(v);
function candle(time, open, high, low, close, volume) {
  const c = {
    time: numeric(time),
    open: numeric(open),
    high: numeric(high),
    low: numeric(low),
    close: numeric(close),
    volume: numeric(volume),
  };
  if (
    !Object.values(c).every(Number.isFinite) ||
    c.time <= 0 ||
    !Number.isInteger(c.time) ||
    c.low <= 0 ||
    c.volume < 0 ||
    c.high < Math.max(c.open, c.close, c.low) ||
    c.low > Math.min(c.open, c.close)
  )
    return null;
  return c;
}
function normalize(rows) {
  const seen = new Map();
  for (const row of rows) if (row) seen.set(row.time, row);
  return [...seen.values()].sort((a, b) => a.time - b.time);
}
function aggregate(rows, seconds) {
  const groups = new Map();
  for (const c of normalize(rows)) {
    const time = Math.floor(c.time / seconds) * seconds;
    if (!groups.has(time)) groups.set(time, { ...c, time, first: c.time });
    else {
      const g = groups.get(time);
      g.high = Math.max(g.high, c.high);
      g.low = Math.min(g.low, c.low);
      g.close = c.close;
      g.volume += c.volume;
    }
  }
  return [...groups.values()]
    .filter((g) => g.first === g.time)
    .map(({ first, ...c }) => c);
}
function validate(exchange, symbol, timeframe) {
  if (
    !["kraken", "binance", "bybit", "okx", "gate", "mexc", "bitget"].includes(exchange) ||
    !Object.hasOwn(TF, timeframe) ||
    !/^[A-Z0-9]{2,16}(USD|USDT)$/.test(symbol)
  )
    throw Object.assign(
      new Error("Неподдерживаемая биржа, пара или таймфрейм"),
      { status: 400 },
    );
  if (exchange === "kraken" && !symbol.endsWith("USD"))
    throw Object.assign(new Error("Для Kraken выберите пару к USD"), {
      status: 400,
    });
  if (exchange !== "kraken" && !symbol.endsWith("USDT"))
    throw Object.assign(new Error("Для этой биржи выберите пару к USDT"), {
      status: 400,
    });
}
async function json(url) {
  return require("./source-health").monitored(url, async () => {
    const r = await fetch(url, {
      signal: AbortSignal.timeout(12000),
      headers: { Accept: "application/json" },
    });
    if (!r.ok) throw new Error(`Источник вернул HTTP ${r.status}`);
    return r.json();
  });
}
async function load(exchange, symbol, timeframe, before = null) {
  let rows;
  if (exchange === "binance") {
    const interval =
      { "1H": "1h", "4H": "4h", "12H": "12h", "1D": "1d", "1W": "1w" }[
        timeframe
      ] || timeframe;
    const d = await json(
      `https://data-api.binance.vision/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=600${before ? `&endTime=${before * 1000 - 1}` : ""}`,
    );
    if (!Array.isArray(d)) throw new Error("Binance: некорректный ответ");
    rows = d.map((r) => candle(Number(r[0]) / 1000, ...r.slice(1, 6)));
  } else if (exchange === "bybit") {
    const interval = { "1D": "D", "1W": "W" }[timeframe] || TF[timeframe];
    const d = await json(
      `https://api.bybit.com/v5/market/kline?category=spot&symbol=${symbol}&interval=${interval}&limit=600${before ? `&end=${before * 1000 - 1}` : ""}`,
    );
    if (d.retCode !== 0 || !Array.isArray(d.result?.list))
      throw new Error("Bybit: пара или источник недоступны");
    rows = d.result.list.map((r) =>
      candle(Number(r[0]) / 1000, ...r.slice(1, 6)),
    );
  } else if (["okx", "gate", "mexc", "bitget"].includes(exchange)) {
    const base = symbol.slice(0, -4);
    const tf = timeframe;
    const seconds = TF[tf] * 60;
    if (exchange === "okx") {
      const bar = {"1D":"1Dutc","1W":"1Wutc","12H":"12Hutc"}[tf] || tf;
      const d = await json(`https://www.okx.com/api/v5/market/history-candles?instId=${base}-USDT&bar=${bar}&limit=100${before ? "&after="+before*1000 : ""}`);
      if (d.code !== "0" || !Array.isArray(d.data)) throw Error("OKX: invalid response");
      rows = d.data.map(r => candle(Number(r[0])/1000,...r.slice(1,6)));
    } else if (exchange === "gate") {
      const interval = {"1H":"1h","4H":"4h","12H":"4h","1D":"1d","1W":"7d"}[tf] || tf;
      const d = await json(`https://api.gateio.ws/api/v4/spot/candlesticks?currency_pair=${base}_USDT&interval=${interval}${before ? "&to="+(before-1)+"&from="+(before-1-100*(tf==="12H"?14400:seconds)) : "&limit=100"}`);
      if (!Array.isArray(d)) throw Error("Gate: invalid response");
      rows = d.map(r => candle(r[0],r[5],r[3],r[4],r[2],r[6]));
      if (tf === "12H") rows = aggregate(rows.filter(Boolean),43200);
    } else if (exchange === "mexc") {
      const interval = {"1H":"60m","4H":"4h","12H":"4h","1D":"1d","1W":"1W","30m":"30m"}[tf] || tf;
      const d = await json(`https://api.mexc.com/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=300${before ? "&endTime="+(before*1000-1) : ""}`);
      if (!Array.isArray(d)) throw Error("MEXC: invalid response");
      rows = d.map(r => candle(Number(r[0])/1000,...r.slice(1,6)));
      if (tf === "12H") rows = aggregate(rows.filter(Boolean),43200);
    } else {
      const granularity = {"1D":"1day","1W":"1week","12H":"12h","4H":"4h","1H":"1h"}[tf] || tf;
      const d = await json(`https://api.bitget.com/api/v2/spot/market/history-candles?symbol=${symbol}&granularity=${granularity}&limit=100${before ? "&endTime="+(before*1000-1) : ""}`);
      if (d.code !== "00000" || !Array.isArray(d.data)) throw Error("Bitget: invalid response");
      rows = d.data.map(r => candle(Number(r[0])/1000,...r.slice(1,6)));
    }
  } else {
    const pair = symbol.replace(/^BTC/, "XBT"),
      interval = timeframe === "12H" ? 240 : TF[timeframe];
    const d = await json(
      `https://api.kraken.com/0/public/OHLC?pair=${pair}&interval=${interval}`,
    );
    if (d.error?.length)
      throw new Error("Kraken: пара или источник недоступны");
    const raw = Object.entries(d.result || {}).find(
      ([k, v]) => k !== "last" && Array.isArray(v),
    )?.[1];
    if (!raw) throw new Error("Kraken: нет истории");
    rows = raw.map((r) => candle(r[0], r[1], r[2], r[3], r[4], r[6]));
    if (timeframe === "12H") rows = aggregate(rows.filter(Boolean), 43200);
  }
  rows = normalize(rows).slice(-600);
  if (!rows.length) throw new Error("Нет корректных OHLCV-данных");
  return {
    exchange,
    symbol,
    timeframe,
    market: "spot",
    quote: symbol.endsWith("USDT") ? "USDT" : "USD",
    volumeUnit: "base",
    source: exchange,
    fetchedAt: new Date().toISOString(),
    candles: rows,
  };
}
async function history(exchange, symbol, timeframe, options = {}) {
  const before = options.before ?? null;
  if (
    before !== null &&
    (!Number.isSafeInteger(before) ||
      before < 1262304000 ||
      before > Date.now() / 1000 + 1)
  )
    throw Object.assign(new Error("Неверная граница истории"), { status: 400 });
  validate(exchange, symbol, timeframe);
  const key = `${exchange}:${symbol}:${timeframe}:${before ?? "latest"}`,
    saved = cache.get(key);
  if (saved && Date.now() - saved.time < 10000) return saved.data;
  if (pending.has(key)) return pending.get(key);
  if (pending.size >= 16)
    throw Object.assign(
      new Error("Слишком много запросов. Повторите через несколько секунд."),
      { status: 429 },
    );
  const promise = load(exchange, symbol, timeframe, before)
    .then((data) => {
      if (cache.size >= 128) cache.delete(cache.keys().next().value);
      cache.set(key, { time: Date.now(), data });
      return data;
    })
    .finally(() => pending.delete(key));
  pending.set(key, promise);
  return promise;
}
module.exports = { history, candle, normalize, aggregate, TF };
