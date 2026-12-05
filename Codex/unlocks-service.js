"use strict";
const { cached, request } = require("./data-hub"),
  { SOURCE, schedule, verified } = require("./public/unlocks-core"),
  health = require("./source-health");
async function unlocks(year = new Date().getUTCFullYear()) {
  if (!Number.isInteger(year) || year < 2022 || year > 2032)
    throw Object.assign(new Error("Год 2022–2032"), { status: 400 });
  return cached("verified-unlocks:APT:" + year, 21600000, async () => {
    const [document, market] = await Promise.allSettled([
      health.monitored(SOURCE, async () => {
        const r = await fetch(SOURCE, { signal: AbortSignal.timeout(12000) });
        if (!r.ok) throw new Error("APT official source HTTP " + r.status);
        return r.text();
      }),
      request(
        "https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=aptos",
      ),
    ]);
    if (document.status !== "fulfilled") throw document.reason;
    if (!verified(document.value))
      throw new Error(
        "Официальное расписание/формат изменились. Модель остановлена до проверки источника.",
      );
    const quote =
        market.status === "fulfilled" && Array.isArray(market.value)
          ? market.value[0]
          : null,
      number = (v) => (Number.isFinite(v) && v > 0 ? v : null),
      price = number(quote?.current_price),
      circulating = number(quote?.circulating_supply);
    return {
      asset: "APT",
      status: "REST",
      time: Date.now(),
      source: SOURCE,
      rows: schedule(year),
      price,
      circulating,
      marketUpdatedAt: quote?.last_updated || null,
      marketSource: price || circulating ? "CoinGecko public API" : null,
      marketStatus:
        market.status === "rejected"
          ? "Unavailable"
          : price
            ? "REST"
            : "Unavailable",
      coverage:
        "Один проект: официальная прогнозная месячная vesting-модель Aptos Foundation. Месяц — окно, точный день/час не заявлен. Это не подтверждение on-chain выпуска и не прогноз продажи. Изменения плана и staking rewards не моделируются.",
    };
  });
}
module.exports = { unlocks };
