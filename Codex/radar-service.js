const { history, TF } = require("./chart-data");
const { ASSETS, derivativeSnapshot, cached, stream } = require("./data-hub");
const core = require("./public/radar-core");
async function radar(exchange = "kraken", timeframe = "1H", options = {}) {
  const rules = {
    volumeRatio: Math.max(1, Math.min(20, Number(options.volumeRatio) || 2)),
    movePct: Math.max(0.01, Math.min(50, Number(options.movePct) || 1)),
    volatilityRatio: Math.max(
      1,
      Math.min(20, Number(options.volatilityRatio) || 2),
    ),
  };
  if (
    !["kraken", "binance", "bybit", "hyperliquid"].includes(exchange) ||
    !TF[timeframe]
  )
    throw Object.assign(new Error("Неверные параметры сканирования"), {
      status: 400,
    });
  return cached(
    `radar:${exchange}:${timeframe}:${JSON.stringify(rules)}`,
    15000,
    async () => {
      const events = [],
        coverage = [];
      if (exchange !== "hyperliquid") {
        for (let i = 0; i < ASSETS.length; i += 2) {
          const results = await Promise.allSettled(
            ASSETS.slice(i, i + 2).map(async (asset) => {
              const d = await history(
                exchange,
                asset + (exchange === "kraken" ? "USD" : "USDT"),
                timeframe,
              );
              events.push(
                ...core
                  .scan(d.candles, { ...rules, seconds: TF[timeframe] * 60 })
                  .map((x) => ({ ...x, asset, exchange, market: "spot" })),
              );
              coverage.push({
                asset,
                exchange,
                status: "REST",
                updatedAt: d.fetchedAt,
              });
            }),
          );
          results.forEach((r, j) => {
            if (r.status === "rejected")
              coverage.push({
                asset: ASSETS[i + j],
                exchange,
                status: "OFFLINE",
                error: r.reason.message,
              });
          });
        }
      } else {
        try {
          const d = await derivativeSnapshot();
          events.push(...core.derivatives(d.rows, d.history.at(-2)?.rows));
          coverage.push({
            exchange: "hyperliquid",
            status: "REST",
            updatedAt: d.time,
            observations: d.history.length,
          });
        } catch (e) {
          coverage.push({ exchange, status: "OFFLINE", error: e.message });
        }
      }
      for (const asset of ASSETS) {
        for (const kind of ["trades", "liquidations"]) {
          if (kind === "liquidations" && exchange !== "bybit") continue;
          const s = stream(exchange, asset, kind).envelope();
          const recent = s.rows.filter((x) => x.time > Date.now() - 60000);
          if (kind === "trades") {
            for (const t of recent
              .filter((x) => x.price * x.size >= 100000)
              .slice(-3))
              events.push({
                asset,
                exchange,
                type: "large-trade",
                score: Math.min(
                  100,
                  Math.round(((t.price * t.size) / 100000) * 20),
                ),
                value: t.price * t.size,
                price: t.price,
                time: t.time,
                reason: `Исполненная ${t.side} сделка; размер в валюте котировки`,
              });
          } else {
            const value = recent.reduce((a, x) => a + x.notional, 0);
            if (value >= 100000)
              events.push({
                asset,
                exchange,
                type: "liquidations",
                value,
                score: Math.min(100, Math.round((value / 100000) * 20)),
                time: Date.now(),
                reason:
                  "Сумма наблюдаемых ликвидаций за последнюю минуту, не глобальный объём",
              });
          }
        }
      }
      return {
        rules,
        events: events.sort((a, b) => b.score - a.score),
        coverage,
        time: Date.now(),
        universe: ASSETS,
        method:
          "OHLCV: только закрытые свечи. Окно 20. Score = 25×min(volumeRatio/4,1) + 25×min(|move%|/3,1) + 25×min(rangeRatio/4,1) + 25×breakout. Деривативы/потоки имеют отдельную оценку силы, не вероятность доходности. OI/funding — только Hyperliquid; сделки/ликвидации — с запуска наблюдения.",
      };
    },
  );
}
module.exports = { radar };
