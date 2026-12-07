"use strict";
const { BYBIT_MARKET } = require("./bybit-market");
const { TF, candle, normalize } = require("../chart-data");
const { request, cached } = require("../data-hub");
const { refresh } = require("./universe");
async function load(key, m, tf) {
  const [exchange, type] = key.split(":"),
    spot = type === "spot",
    s = encodeURIComponent(m.raw),
    mins = TF[tf],
    unit = tf.toLowerCase(),
    now = Date.now();
  let raw, rows;
  const arrays = (rs) =>
    rs.map((r) =>
      candle(Math.floor(Number(r[0]) / 1000), r[1], r[2], r[3], r[4], r[5]),
    );
  if (exchange === "binance" || (exchange === "mexc" && spot)) {
    const base =
      exchange === "mexc"
        ? "https://api.mexc.com/api/v3/"
        : spot
          ? "https://data-api.binance.vision/api/v3/"
          : "https://fapi.binance.com/fapi/v1/";
    rows = arrays(
      await request(
        base +
          "klines?symbol=" +
          s +
          "&interval=" +
          (exchange === "mexc" && mins === 60 ? "60m" : unit) +
          "&limit=300",
      ),
    );
  } else if (exchange === "bybit") {
    raw = await request(
      BYBIT_MARKET + "kline?category=" +
        (spot ? "spot" : "linear") +
        "&symbol=" +
        s +
        "&interval=" +
        ({ 1440: "D", 10080: "W" }[mins] || mins) +
        "&limit=300",
    );
    if (raw.retCode !== 0) throw Error(raw.retMsg);
    rows = arrays(raw.result.list);
  } else if (exchange === "kraken") {
    if (tf === "12H") throw Error("Kraken не публикует нативные свечи 12H");
    raw = await request(
      "https://api.kraken.com/0/public/OHLC?pair=" + s + "&interval=" + mins,
    );
    if (raw.error?.length) throw Error(raw.error.join(", "));
    rows = Object.entries(raw.result)
      .find(([k]) => k !== "last")[1]
      .map((r) => candle(r[0], r[1], r[2], r[3], r[4], r[6]));
  } else if (exchange === "okx") {
    raw = await request(
      "https://www.okx.com/api/v5/market/candles?instId=" +
        s +
        "&bar=" +
        ({ 1440: "1Dutc", 10080: "1Wutc", 720: "12Hutc" }[mins] || tf) +
        "&limit=300",
    );
    rows = raw.data.map((r) =>
      candle(+r[0] / 1000, r[1], r[2], r[3], r[4], r[spot ? 5 : 6]),
    );
  } else if (exchange === "bitget") {
    const gran = spot
      ? { 60: "1h", 240: "4h", 720: "12h", 1440: "1day", 10080: "1week" }[
          mins
        ] || mins + "min"
      : { 1440: "1Dutc", 10080: "1Wutc", 720: "12Hutc" }[mins] || tf;
    raw = await request(
      "https://api.bitget.com/api/v2/" +
        (spot ? "spot" : "mix") +
        "/market/candles?symbol=" +
        s +
        "&granularity=" +
        gran +
        "&limit=200" +
        (spot ? "" : "&productType=USDT-FUTURES"),
    );
    if (raw.code !== "00000") throw Error(raw.msg);
    rows = arrays(raw.data);
  } else if (exchange === "gate") {
    raw = await request(
      "https://api.gateio.ws/api/v4/" +
        (spot
          ? "spot/candlesticks?currency_pair="
          : "futures/usdt/candlesticks?contract=") +
        s +
        "&interval=" +
        unit +
        "&limit=300",
    );
    rows = raw.map((r) =>
      spot
        ? candle(+r[0], r[5], r[3], r[4], r[2], r[6])
        : candle(
            r.t,
            r.o,
            r.h,
            r.l,
            r.c,
            m.multiplier > 0 ? Number(r.v) * m.multiplier : null,
          ),
    );
  } else if (exchange === "bingx") {
    const recentSpot = spot && ["1m","5m","15m","1h","4h","1d"].includes(unit);
    raw = await request(
      "https://open-api.bingx.com/openApi/" +
        (spot ? (recentSpot?"spot/v2/market/kline":"market/his/v1/kline") : "swap/v3/quote/klines") +
        "?symbol=" +
        s +
        "&interval=" +
        unit +
        "&limit=300" +
        (spot && !recentSpot ? "&endTime=" + now : ""),
    );
    if (Number(raw.code) !== 0) throw Error(raw.msg);
    rows = spot
      ? arrays(raw.data)
      : raw.data.map((r) =>
          candle(+r.time / 1000, r.open, r.high, r.low, r.close, r.volume),
        );
  } else if (exchange === "mexc") {
    const interval =
      {
        60: "Min60",
        240: "Hour4",
        720: "Hour12",
        1440: "Day1",
        10080: "Week1",
      }[mins] || "Min" + mins;
    raw = await request(
      "https://api.mexc.com/api/v1/contract/kline/" +
        s +
        "?interval=" +
        interval +
        "&start=" +
        Math.floor(now / 1000 - 300 * mins * 60),
    );
    const d = raw.data;
    rows = d.time.map((t, i) =>
      candle(
        t,
        d.open[i],
        d.high[i],
        d.low[i],
        d.close[i],
        m.multiplier > 0 ? d.vol[i] * m.multiplier : null,
      ),
    );
  } else {
    raw = await request("https://api.hyperliquid.xyz/info", {
      type: "candleSnapshot",
      req: {
        coin: m.raw,
        interval: unit,
        startTime: now - 300 * mins * 60000,
        endTime: now,
      },
    });
    rows = raw.map((r) => candle(r.t / 1000, r.o, r.h, r.l, r.c, r.v));
  }
  rows = normalize(rows).slice(-600);
  if (!rows.length) throw Error("Биржа не предоставила свечи этого интервала");
  return {
    candles: rows,
    exchange,
    market: type,
    base: m.base,
    quote: m.quote,
    symbol: m.raw,
    timeframe: tf,
    source: exchange,
    fetchedAt: new Date().toISOString(),
  };
}
async function candles(key, raw, tf) {
  if (!Object.hasOwn(TF, tf))
    throw Object.assign(Error("Неверный интервал"), { status: 400 });
  const v = await refresh(key),
    m = v.markets.rows.get(raw);
  if (!m)
    throw Object.assign(Error("Инструмент отсутствует в каталоге биржи"), {
      status: 404,
    });
  return cached("qualified:" + key + ":" + raw + ":" + tf, 15000, () =>
    load(key, m, tf),
  );
}
module.exports = { candles };
