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
  return { scan, derivatives, score };
});
