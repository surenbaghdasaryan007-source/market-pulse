"use strict";
const { cached, request } = require("./data-hub"),
  { SOURCE, schedule } = require("./public/unlocks-core"),
  { selectPlan } = require("./unlocks-plan"),
  health = require("./source-health");
async function plan() {
  return cached("aptos-verified-plan", 900000, async () => {
    const result = await Promise.allSettled([
      health.monitored(SOURCE, async () => {
        const r = await fetch(SOURCE, { signal: AbortSignal.timeout(12000) });
        if (!r.ok) throw new Error("APT official source HTTP " + r.status);
        return r.text();
      }),
    ]);
    return selectPlan(result[0]);
  });
}
async function unlocks(year = new Date().getUTCFullYear()) {
  if (!Number.isInteger(year) || year < 2022 || year > 2032)
    throw Object.assign(new Error("Год 2022–2032"), { status: 400 });
  const [source, market] = await Promise.allSettled([
    plan(),
    cached("aptos-market-fields", 120000, () =>
      request(
        "https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=aptos",
      ),
    ),
  ]);
  if (source.status !== "fulfilled") throw source.reason;
  const quote =
      market.status === "fulfilled" && Array.isArray(market.value)
        ? market.value[0]
        : null,
    number = (v) => (Number.isFinite(v) && v > 0 ? v : null),
    price = number(quote?.current_price),
    circulating = number(quote?.circulating_supply),
    last = Date.parse(quote?.last_updated);
  return {
    asset: "APT",
    status: source.value.status,
    time: source.value.verifiedAt,
    servedAt: Date.now(),
    sourceIssue: source.value.issue,
    modelVersion: source.value.version,
    snapshotHash: source.value.snapshotHash || null,
    source: SOURCE,
    rows: schedule(year),
    price,
    circulating,
    marketUpdatedAt: quote?.last_updated || null,
    marketSource: price || circulating ? "CoinGecko public API" : null,
    marketStatus:
      market.status === "rejected" || !price
        ? "Unavailable"
        : !Number.isFinite(last) || Date.now() - last > 600000
          ? "Delayed"
          : "REST",
    coverage:
      "Один проект: официальная прогнозная месячная vesting-модель Aptos Foundation. Месяц — окно, точный день/час не заявлен. Это не подтверждение on-chain выпуска и не прогноз продажи. При сбое источника используется проверенная копия не старше 30 дней со статусом STALE. Изменение документа блокирует модель. Staking rewards не моделируются.",
  };
}
module.exports = { unlocks };
