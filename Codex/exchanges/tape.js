"use strict";
const { BYBIT_MARKET } = require("./bybit-market");
const { request, cached } = require("../data-hub");
const { refresh } = require("./universe");
const milliseconds = (t) => (Number(t) < 1e11 ? Number(t) * 1000 : Number(t));
function taker(v) {
  return v === true ? "sell" : v === false ? "buy" : null;
}
function fill(m, id, p, q, side, time, aggregated = false) {
  const size = Number(q) * m.multiplier,
    price = Number(p);
  if (!(size > 0 && price > 0 && time > 0) || !["buy", "sell"].includes(side))
    return null;
  return {
    id: id == null ? null : String(id),
    time,
    price,
    size,
    side,
    notional: size * price,
    aggregated,
  };
}
async function load(key, m) {
  const [ex, type] = key.split(":"),
    spot = type === "spot",
    id = encodeURIComponent(m.raw);
  let rows;
  if (ex === "binance" || (ex === "mexc" && spot)) {
    const base =
      ex === "mexc"
        ? "https://api.mexc.com/api/v3/"
        : spot
          ? "https://data-api.binance.vision/api/v3/"
          : "https://fapi.binance.com/fapi/v1/";
    rows = (await request(base + "trades?symbol=" + id + "&limit=200")).map(
      (v) => fill(m, v.id, v.price, v.qty, taker(v.isBuyerMaker), +v.time),
    );
  } else if (ex === "bingx") {
    const d = await request(
      "https://open-api.bingx.com/openApi/" +
        (spot ? "spot/v1/market" : "swap/v2/quote") +
        "/trades?symbol=" +
        id +
        "&limit=100",
    );
    rows = d.data.map((v) =>
      fill(
        m,
        v.id ?? v.fillId,
        v.price,
        v.qty,
        taker(v.buyerMaker ?? v.isBuyerMaker),
        +v.time,
      ),
    );
  } else if (ex === "mexc") {
    const d = await request(
      "https://api.mexc.com/api/v1/contract/deals/" + id + "?limit=100",
    );
    rows = d.data.map((v) =>
      fill(
        m,
        v.i,
        v.p,
        v.v,
        v.T === 1 ? "buy" : v.T === 2 ? "sell" : null,
        +v.t,
      ),
    );
  } else if (ex === "kraken") {
    const d = await request(
      "https://api.kraken.com/0/public/Trades?pair=" + id + "&count=200",
    );
    rows = Object.entries(d.result)
      .find(([k]) => k !== "last")[1]
      .map((v) =>
        fill(m, v[6], v[0], v[1], v[3] === "b" ? "buy" : "sell", +v[2] * 1000),
      );
  } else if (ex === "gate") {
    const d = await request(
      "https://api.gateio.ws/api/v4/" +
        (spot
          ? "spot/trades?currency_pair="
          : "futures/usdt/trades?contract=") +
        id +
        "&limit=100",
    );
    rows = d.map((v) =>
      fill(
        m,
        v.id,
        v.price,
        spot ? v.amount : Math.abs(v.size),
        spot ? v.side : v.size > 0 ? "buy" : "sell",
        milliseconds(v.create_time_ms ?? v.create_time),
      ),
    );
  } else if (ex === "bybit") {
    const d = await request(
      BYBIT_MARKET + "recent-trade?category=" +
        (spot ? "spot" : "linear") +
        "&symbol=" +
        id +
        "&limit=60",
    );
    rows = d.result.list.map((v) =>
      fill(m, v.execId, v.price, v.size, v.side.toLowerCase(), +v.time),
    );
  } else if (ex === "okx") {
    const d = await request(
      "https://www.okx.com/api/v5/market/trades?instId=" + id + "&limit=100",
    );
    rows = d.data.map((v) =>
      fill(m, v.tradeId, v.px, v.sz, v.side, +v.ts, Number(v.count) > 1),
    );
  } else if (ex === "bitget") {
    const d = await request(
      "https://api.bitget.com/api/v2/" +
        (spot ? "spot" : "mix") +
        "/market/fills?symbol=" +
        id +
        "&limit=100" +
        (spot ? "" : "&productType=USDT-FUTURES"),
    );
    rows = d.data.map((v) =>
      fill(m, v.tradeId, v.price, v.size, v.side, +v.ts),
    );
  } else {
    const d = await request("https://api.hyperliquid.xyz/info", {
      type: "recentTrades",
      coin: m.raw,
    });
    rows = d.map((v) =>
      fill(m, v.tid, v.px, v.sz, v.side === "B" ? "buy" : "sell", +v.time),
    );
  }
  return rows.filter(Boolean).sort((a, b) => a.time - b.time);
}
async function tape(key, raw) {
  const m = (await refresh(key)).markets.rows.get(raw);
  if (!m) throw Object.assign(Error("Инструмент отсутствует"), { status: 404 });
  return cached("tape:" + key + ":" + raw, 5000, async () => ({
    key,
    raw,
    base:m.base,
    quote:m.quote,
    at: Date.now(),
    rows: await load(key, m),
  }));
}
module.exports = { tape, fill, milliseconds, load };
