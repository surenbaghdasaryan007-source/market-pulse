"use strict";
const { refresh } = require("./universe");
const { request, cached, num } = require("../data-hub");
async function instrument(key, raw) {
  const v = await refresh(key);
  const market = v.markets.rows.get(raw);
  if (!market)
    throw Object.assign(Error("Инструмент отсутствует в каталоге"), {
      status: 404,
    });
  const ticker = v.quotes.rows.get(raw) || {};
  if (!key.endsWith(":perp"))
    return {
      market,
      ticker,
      time: v.quotes.at,
      errors: [v.quotes.error].filter(Boolean),
    };
  return cached("derivative:" + key + ":" + raw, 30000, async () => {
    const t = { ...ticker },
      s = encodeURIComponent(raw),
      errors = [v.quotes.error].filter(Boolean);
    async function read(url, apply) {
      try {
        apply(await request(url));
      } catch (e) {
        errors.push(e.message);
      }
    }
    if (key === "binance:perp")
      await Promise.all([
        read(
          "https://fapi.binance.com/fapi/v1/openInterest?symbol=" + s,
          (d) => {
            t.oiBase = num(d.openInterest);
          },
        ),
        read(
          "https://fapi.binance.com/fapi/v1/premiumIndex?symbol=" + s,
          (d) => {
            t.funding = num(d.lastFundingRate);
            t.mark = num(d.markPrice);
            t.index = num(d.indexPrice);
            t.nextFunding = num(d.nextFundingTime);
          },
        ),
      ]);
    if (key === "okx:perp")
      await Promise.all([
        read(
          "https://www.okx.com/api/v5/public/open-interest?instType=SWAP&instId=" +
            s,
          (d) => {
            t.oiBase = num(d.data[0].oiCcy);
          },
        ),
        read(
          "https://www.okx.com/api/v5/public/funding-rate?instId=" + s,
          (d) => {
            const r = d.data[0];
            t.funding = num(r.fundingRate);
            t.nextFunding = num(r.fundingTime);
          },
        ),
      ]);
    if (key === "bingx:perp")
      await Promise.all([
        read(
          "https://open-api.bingx.com/openApi/swap/v2/quote/openInterest?symbol=" +
            s,
          (d) => {
            if (d.code !== 0) throw Error(d.msg);
            t.oiNative = num(d.data.openInterest);
          },
        ),
        read(
          "https://open-api.bingx.com/openApi/swap/v2/quote/premiumIndex?symbol=" +
            s,
          (d) => {
            if (d.code !== 0) throw Error(d.msg);
            const r = d.data;
            t.funding = num(r.lastFundingRate);
            t.mark = num(r.markPrice);
            t.index = num(r.indexPrice);
            t.nextFunding = num(r.nextFundingTime);
          },
        ),
      ]);
    return {
      market,
      ticker: t,
      time: v.quotes.at,
      derivativesChecked: Date.now(),
      errors,
    };
  });
}
module.exports = { instrument };
