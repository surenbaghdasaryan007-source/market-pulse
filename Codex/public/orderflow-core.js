(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.OrderFlowCore = factory();
})(globalThis, () => {
  function analyze(input, { priceStep = 1, seconds = 60 } = {}) {
    if (!(priceStep > 0 && seconds >= 1))
      throw new Error("Некорректные интервалы");
    const map = new Map();
    for (const t of input)
      if (
        t.price > 0 &&
        t.size > 0 &&
        Number.isFinite(t.time) &&
        ["buy", "sell"].includes(t.side)
      )
        map.set(t.id, t);
    const trades = [...map.values()].sort((a, b) => a.time - b.time);
    const profile = new Map(),
      buckets = new Map(),
      footprints = new Map();
    let buy = 0,
      sell = 0,
      cvd = 0;
    for (const t of trades) {
      const time = Math.floor(t.time / 1000 / seconds) * seconds,
        level = Math.floor(t.price / priceStep) * priceStep;
      if (!buckets.has(time))
        buckets.set(time, {
          time,
          open: t.price,
          high: t.price,
          low: t.price,
          close: t.price,
          volume: 0,
          buy: 0,
          sell: 0,
        });
      const c = buckets.get(time);
      c.high = Math.max(c.high, t.price);
      c.low = Math.min(c.low, t.price);
      c.close = t.price;
      c.volume += t.size;
      c[t.side] += t.size;
      if (t.side === "buy") buy += t.size;
      else sell += t.size;
      if (!profile.has(level))
        profile.set(level, { price: level, buy: 0, sell: 0, total: 0 });
      profile.get(level)[t.side] += t.size;
      profile.get(level).total += t.size;
      const key = time + ":" + level;
      if (!footprints.has(key))
        footprints.set(key, { time, price: level, buy: 0, sell: 0 });
      footprints.get(key)[t.side] += t.size;
    }
    const candles = [...buckets.values()],
      delta = candles.map((c) => {
        const value = c.buy - c.sell;
        cvd += value;
        return { time: c.time, delta: value, cvd, price: c.close };
      });
    const levels = [...profile.values()].sort((a, b) => a.price - b.price);
    let poc = null,
      val = null,
      vah = null;
    if (levels.length) {
      const total = buy + sell;
      let index = levels.reduce(
          (best, x, i) => (x.total > levels[best].total ? i : best),
          0,
        ),
        lo = index,
        hi = index,
        used = levels[index].total;
      poc = levels[index].price;
      while (used < total * 0.7 && (lo > 0 || hi < levels.length - 1)) {
        if ((levels[hi + 1]?.total ?? -1) > (levels[lo - 1]?.total ?? -1))
          used += levels[++hi].total;
        else used += levels[--lo].total;
      }
      val = levels[lo].price;
      vah = levels[hi].price + priceStep;
    }
    const divergence =
      delta.length >= 4 &&
      (delta.at(-1).price - delta[Math.floor(delta.length / 2)].price) *
        (delta.at(-1).cvd - delta[Math.floor(delta.length / 2)].cvd) <
        0;
    return {
      trades,
      candles,
      delta,
      profile: levels,
      footprint: [...footprints.values()],
      buy,
      sell,
      cvd,
      poc,
      val,
      vah,
      imbalance: buy + sell ? ((buy - sell) / (buy + sell)) * 100 : null,
      divergence,
      from: trades[0]?.time ?? null,
      to: trades.at(-1)?.time ?? null,
    };
  }
  return { analyze };
});
