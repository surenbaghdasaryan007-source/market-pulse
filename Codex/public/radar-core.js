(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RadarCore = factory();
})(globalThis, () => {
  const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
  const score = (components) =>
    Math.round(
      Math.min(
        100,
        components.reduce((s, x) => s + Math.max(0, Math.min(1, x)) * 25, 0),
      ),
    );
  function scan(
    candles,
    {
      volumeRatio = 2,
      movePct = 1,
      volatilityRatio = 2,
      lookback = 20,
      now = Date.now(),
      seconds = 3600,
    } = {},
  ) {
    const rows = candles.filter((c) => c.time * 1000 + seconds * 1000 <= now);
    if (rows.length < lookback + 2) return [];
    const c = rows.at(-1),
      prev = rows.slice(-lookback - 1, -1),
      last = prev.at(-1),
      baseVolume = mean(prev.map((x) => x.volume)),
      ranges = prev.map((x) => (x.high - x.low) / x.close),
      baseRange = mean(ranges),
      move = (c.close / c.open - 1) * 100,
      ratio = baseVolume > 0 ? c.volume / baseVolume : null,
      volatility =
        baseRange > 0 ? (c.high - c.low) / c.close / baseRange : null,
      high = Math.max(...prev.map((x) => x.high)),
      low = Math.min(...prev.map((x) => x.low));
    const components = [
      ratio ? ratio / 4 : 0,
      Math.abs(move) / 3,
      volatility ? volatility / 4 : 0,
      c.close > high || c.close < low ? 1 : 0,
    ];
    const event = (type, reason, value) => ({
      type,
      reason,
      value,
      time: c.time * 1000,
      price: c.close,
      score: score(components),
      components: {
        volumeRatio: ratio,
        movePct: move,
        volatilityRatio: volatility,
        breakout: c.close > high ? "high" : c.close < low ? "low" : null,
      },
    });
    const events = [];
    if (ratio >= volumeRatio)
      events.push(
        event(
          "volume",
          `Объём / средний объём ${lookback} предыдущих свечей = ${ratio.toFixed(2)}×`,
          ratio,
        ),
      );
    if (Math.abs(move) >= movePct)
      events.push(
        event("price", `Закрытая свеча: ${move.toFixed(2)}% от open`, move),
      );
    if (volatility >= volatilityRatio)
      events.push(
        event(
          "volatility",
          `Относительный диапазон / средний предыдущий = ${volatility.toFixed(2)}×`,
          volatility,
        ),
      );
    if (Math.abs(move) >= movePct && ratio >= volumeRatio)
      events.push(
        event(
          "impulse",
          "Движение цены и объём одновременно выше порогов",
          move,
        ),
      );
    if (c.close > high || c.close < low)
      events.push(
        event(
          "breakout",
          `Close за экстремумом ${lookback} предыдущих свечей`,
          c.close,
        ),
      );
    return events;
  }
  function derivatives(rows, previous, { oiPct = 2, fundingPct = 0.03 } = {}) {
    const events = [];
    for (const r of rows) {
      const old = previous?.find((x) => x.asset === r.asset),
        oiChange =
          old?.oi > 0 && r.oi !== null ? (r.oi / old.oi - 1) * 100 : null,
        priceChange = old?.price > 0 ? (r.price / old.price - 1) * 100 : null;
      const push = (type, value, reason, strength) =>
        events.push({
          asset: r.asset,
          exchange: "hyperliquid",
          market: "perpetual USDC",
          type,
          value,
          reason,
          price: r.price,
          time: Date.now(),
          score: Math.min(100, Math.round(strength * 50)),
          components: {
            oiChange,
            priceChange,
            fundingHourlyPct: r.funding === null ? null : r.funding * 100,
          },
        });
      if (oiChange !== null && Math.abs(oiChange) >= oiPct)
        push(
          "oi",
          oiChange,
          `OI изменился на ${oiChange.toFixed(2)}% между наблюдаемыми снимками`,
          Math.abs(oiChange) / oiPct,
        );
      if (r.funding !== null && Math.abs(r.funding * 100) >= fundingPct)
        push(
          "funding",
          r.funding * 100,
          `Часовой funding ${(r.funding * 100).toFixed(4)}%`,
          Math.abs(r.funding * 100) / fundingPct,
        );
      if (oiChange >= oiPct && priceChange < 0)
        push(
          "divergence",
          oiChange,
          "OI растёт, mark price падает между теми же снимками",
          oiChange / oiPct,
        );
    }
    return events;
  }
  // Heuristic for regular execution bursts, not identification of a trader or bot.
  function executionPatterns(trades, { now = Date.now(), windowMs = 60000 } = {}) {
    const cv = (values) => {
      const avg = mean(values);
      return avg > 0
        ? Math.sqrt(mean(values.map((v) => (v - avg) ** 2))) / avg
        : Infinity;
    };
    const seen = new Set();
    const rows = trades.filter((t) => {
      if (!Number.isFinite(t.time) || t.time <= now - windowMs || t.time > now ||
          !Number.isFinite(t.price * t.size) || !(t.price > 0 && t.size > 0) ||
          !["buy", "sell"].includes(t.side)) return false;
      const id = t.id == null ? null : String(t.id);
      if (id !== null && seen.has(id)) return false;
      if (id !== null) seen.add(id);
      return true;
    }).sort((a, b) => a.time - b.time);
    const events = [];
    for (const side of ["buy", "sell"]) {
      const selected = rows.filter((t) => t.side === side);
      // Bounded recent candidate windows; opposite-side activity remains in dominance.
      for (let end = selected.length; end >= 8; end--) {
        const run = selected.slice(end - 8, end);
        const intervals = run.slice(1).map((t, i) => t.time - run[i].time);
        if (intervals.some((v) => v < 250 || v > 15000)) continue;
        const sizes = run.map((t) => t.price * t.size);
        const total = sizes.reduce((a, b) => a + b, 0);
        const intervalCV = cv(intervals), notionalCV = cv(sizes);
        const span = rows.filter((t) => t.time >= run[0].time && t.time <= run.at(-1).time);
        const sideShare = span.filter((t) => t.side === side).length / span.length;
        if (total < 1000 || intervalCV > 0.25 || notionalCV > 0.15 || sideShare < 0.7) continue;
        events.push({
          type: side === "buy" ? "algo-buy-pattern" : "algo-sell-pattern",
          time: run.at(-1).time,
          price: run.at(-1).price,
          value: total,
          score: Math.round(100 * (0.4 * (1 - intervalCV / 0.25) +
            0.4 * (1 - notionalCV / 0.15) + 0.2 * sideShare)),
          reason: "8 однонаправленных сделок с похожими суммами и интервалами; возможное алгоритмическое исполнение, не доказательство бота",
          components: {
            side, trades: run.length, observedNotional: total,
            meanIntervalMs: mean(intervals), intervalCV, notionalCV, sideShare,
            windowMs, observedTrades: rows.length,
            method: "8 trades; interval 250–15000ms; interval CV ≤ 0.25; notional CV ≤ 0.15; count dominance ≥ 70%; notional ≥ 1000 quote units"
          }
        });
        break;
      }
    }
    return events;
  }
  // Trade-only pressure: the score describes observed imbalance, not a forecast.
  // Baseline and current interval must both have actual executions.
  function pressurePatterns(trades, { now = Date.now(), windowMs = 60000 } = {}) {
    const unique = new Map();
    for (const t of trades) {
      if (t.id == null || !Number.isFinite(t.time) || t.time <= now-windowMs ||
          t.time > now || !Number.isFinite(t.price*t.size) ||
          !(t.price > 0 && t.size > 0) || !["buy","sell"].includes(t.side)) continue;
      unique.set(String(t.id), t);
    }
    const rows = [...unique.values()].sort((a,b) => a.time-b.time);
    const middle = now-windowMs/2;
    const baseline = rows.filter(t => t.time <= middle);
    const recent = rows.filter(t => t.time > middle);
    if (baseline.length < 10 || recent.length < 10) return [];
    const total = a => a.reduce((s,t) => s+t.price*t.size,0);
    const volume = total(recent), prior = total(baseline);
    if (!(prior > 0 && volume >= 1000)) return [];
    const buy = total(recent.filter(t => t.side === "buy"));
    const delta = buy-(volume-buy), imbalance = delta/volume;
    const ratio = volume/prior;
    if (Math.abs(imbalance) < 0.65 || ratio < 2) return [];
    const direction = imbalance > 0 ? "buy" : "sell";
    const change = (recent.at(-1).price/recent[0].price-1)*100;
    const strength = Math.round(100*(0.6*Math.abs(imbalance)+0.4*Math.min(ratio/4,1)));
    const base = {
      time: recent.at(-1).time, price: recent.at(-1).price, value: volume,
      score: strength,
      components: { side: direction, trades: recent.length, observedNotional: volume,
        deltaNotional: delta, volumeRatio: ratio, imbalance, movePct: change,
        meanNotional: volume/recent.length, startTime: recent[0].time,
        durationMs: recent.at(-1).time-recent[0].time,
        baselineTrades: baseline.length, windowMs, method: "Observed trade sample only; compare equal half-windows; quote volume and aggressor imbalance" }
    };
    const events = [{...base, type: "aggressive-"+direction,
      reason: "Аномальный наблюдаемый объём и однонаправленный перевес агрессоров относительно предыдущего окна"}];
    if ((direction === "buy" && change >= 0.5) || (direction === "sell" && change <= -0.5)) {
      events.push({...base, type: direction === "buy" ? "pump-activity" : "dump-activity",
        reason: "Наблюдаемый перевес агрессоров, рост объёма и совпадающее движение цены; не прогноз"});
    }
    return events;
  }
  return { scan, derivatives, score, executionPatterns, pressurePatterns };
});
