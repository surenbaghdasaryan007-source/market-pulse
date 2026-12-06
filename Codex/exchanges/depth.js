"use strict";
const { BYBIT_MARKET } = require("./bybit-market");
const { request, cached } = require("../data-hub");
const { refresh } = require("./universe");
async function book(key, raw) {
  const m = (await refresh(key)).markets.rows.get(raw);
  if (!m) throw Object.assign(Error("Неизвестный инструмент"), { status: 404 });
  return cached("depth:" + key + ":" + raw, 5000, async () => {
    const [ex, type] = key.split(":"),
      spot = type === "spot",
      id = encodeURIComponent(raw);
    let d, b, a, time;
    if (ex === "binance" || (ex === "mexc" && spot)) {
      const base =
        ex === "mexc"
          ? "https://api.mexc.com/api/v3/"
          : spot
            ? "https://data-api.binance.vision/api/v3/"
            : "https://fapi.binance.com/fapi/v1/";
      d = await request(base + "depth?symbol=" + id + "&limit=20");
      b = d.bids;
      a = d.asks;
      time = d.T;
    } else if (ex === "mexc") {
      d = (
        await request(
          "https://api.mexc.com/api/v1/contract/depth/" + id + "?limit=20",
        )
      ).data;
      b = d.bids;
      a = d.asks;
      time = d.timestamp;
    } else if (ex === "bingx") {
      d = (
        await request(
          "https://open-api.bingx.com/openApi/" +
            (spot ? "spot/v1/market" : "swap/v2/quote") +
            "/depth?symbol=" +
            id +
            "&limit=20",
        )
      ).data;
      b = d.bidsCoin ?? d.bids;
      a = d.asksCoin ?? d.asks;
      time = d.ts ?? d.T;
    } else if (ex === "kraken") {
      d = Object.values(
        (
          await request(
            "https://api.kraken.com/0/public/Depth?pair=" + id + "&count=20",
          )
        ).result,
      )[0];
      b = d.bids;
      a = d.asks;
    } else if (ex === "bybit") {
      d = (
        await request(
          BYBIT_MARKET + "orderbook?category=" +
            (spot ? "spot" : "linear") +
            "&symbol=" +
            id +
            "&limit=25",
        )
      ).result;
      b = d.b;
      a = d.a;
      time = d.ts;
    } else if (ex === "gate") {
      d = await request(
        "https://api.gateio.ws/api/v4/" +
          (spot
            ? "spot/order_book?currency_pair="
            : "futures/usdt/order_book?contract=") +
          id +
          "&limit=20",
      );
      b = d.bids;
      a = d.asks;
    } else if (ex === "bitget") {
      d = (
        await request(
          "https://api.bitget.com/api/v2/" +
            (spot ? "spot/market/orderbook" : "mix/market/merge-depth") +
            "?symbol=" +
            id +
            (spot ? "&limit=20" : "&productType=USDT-FUTURES&limit=15"),
        )
      ).data;
      b = d.bids;
      a = d.asks;
      time = d.ts;
    } else if (ex === "okx") {
      d = (
        await request(
          "https://www.okx.com/api/v5/market/books?instId=" + id + "&sz=20",
        )
      ).data[0];
      b = d.bids;
      a = d.asks;
      time = d.ts;
    } else {
      d = await request("https://api.hyperliquid.xyz/info", {
        type: "l2Book",
        coin: raw,
      });
      [b, a] = d.levels;
      time = d.time;
    }
    function levels(rows, dir) {
      return rows
        .map((v) => ({
          price: Number(v[0] ?? v.p ?? v.px),
          size: Math.abs(Number(v[1] ?? v.s ?? v.sz)) * m.multiplier,
        }))
        .filter((v) => v.price > 0 && v.size > 0)
        .sort((a, b) => dir * (a.price - b.price))
        .slice(0, 20);
    }
    const bids = levels(b, -1),
      asks = levels(a, 1);
    if (!bids.length || !asks.length) throw Error("Пустой стакан");
    return { key, raw, base:m.base, quote:m.quote, at: Date.now(), time: Number(time) || null, bids, asks };
  });
}
module.exports = { book };
