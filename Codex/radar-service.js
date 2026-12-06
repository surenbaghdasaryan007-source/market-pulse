const { history, TF } = require("./chart-data");
const { ASSETS, derivativeSnapshot, cached, stream } = require("./data-hub");
const core = require("./public/radar-core");
const structures = require("./public/structure-core"),
  pro = require("./public/pro-core");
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
              const closed = d.candles.filter(
                (c) => c.time * 1000 + TF[timeframe] * 60000 <= Date.now(),
              );
              const stats = pro.volatility(closed, TF[timeframe] * 60),
                last = closed.at(-1);
              const found = structures
                .scan(closed, { seconds: TF[timeframe] * 60, timeframe })
                .events.filter(
                  (e) =>
                    [
                      "BOS",
                      "CHoCH",
                      "MSS",
                      "FVG",
                      "Order Block",
                      "Liquidity Sweep",
                      "Compression",
                    ].includes(e.type) &&
                    last &&
                    e.time >= last.time - TF[timeframe] * 60 * 2,
                );
              for (const e of found) {
                const range = stats.atr > 0 ? (e.high - e.low) / stats.atr : 0,
                  volume = stats.volumeRatio || 0,
                  score = Math.round(
                    50 +
                      25 * Math.min(range / 3, 1) +
                      25 * Math.min(volume / 3, 1),
                  );
                events.push({
                  id: e.id,
                  asset,
                  exchange,
                  market: "spot",
                  type: e.type,
                  time: (e.time + TF[timeframe] * 60) * 1000,
                  originTime: e.originTime,
                  score,
                  low: e.low,
                  high: e.high,
                  reason: e.reason,
                  components: {
                    method:
                      "50 structural confirmation + 25*min(zoneRange/ATR/3,1) + 25*min(relativeVolume/3,1)",
                    rangeATR: range,
                    relativeVolume: volume,
                  },
                  timeframe,
                });
              }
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
async function instrumentRadar(venue,product,timeframe,options={}) {
  const data = await require("./exchanges/candles").candles(venue, product, timeframe);
  const seconds = TF[timeframe]*60;
  const rules = {
    volumeRatio: Math.max(1,Math.min(20,Number(options.volumeRatio)||2)),
    movePct: Math.max(.01,Math.min(50,Number(options.movePct)||1)),
    volatilityRatio: Math.max(1,Math.min(20,Number(options.volatilityRatio)||2)),
  };
  const events = core.scan(data.candles,{...rules,seconds}).map(e=>({
    ...e,asset:product,exchange:data.exchange,market:data.market,venue,product,
  }));
  const last = data.candles.findLast(c=>(c.time+seconds)*1000<=Date.now());
  for (const e of structures.scan(data.candles,{seconds,timeframe}).events) {
    if(!last || e.confirmedAt < last.time-seconds*2 ||
      !["BOS","CHoCH","MSS","FVG","Order Block","Liquidity Sweep","Compression"].includes(e.type)) continue;
    events.push({id:e.id,asset:product,exchange:data.exchange,market:data.market,venue,product,
      type:e.type,reason:e.reason,time:(e.confirmedAt+seconds)*1000,score:null});
  }
  return {rules,events,coverage:[{asset:product,exchange:venue,status:"REST",updatedAt:data.fetchedAt}],
    time:Date.now(),universe:[product],
    method:"Выбранная пара · закрытые свечи OHLCV. Funding, ликвидации и крупные сделки не входят в этот режим."};
}
module.exports = { radar, instrumentRadar };
