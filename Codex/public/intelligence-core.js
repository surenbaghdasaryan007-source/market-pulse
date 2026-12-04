(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.IntelligenceCore = factory();
})(globalThis, () => {
  function interpret(text) {
    const q = text.toLowerCase(),
      tf = q.match(/\b(1m|5m|15m|30m|1h|4h|12h|1d|1w)\b/i)?.[1];
    return {
      timeframe: tf ? tf.replace(/[hdw]/g, (c) => c.toUpperCase()) : null,
      compression: /компресс|compress/.test(q),
      oiDivergence: /(oi|открыт.*интерес)/.test(q) && /(пад|сниж|down)/.test(q),
      volume: /объ[её]м|volume/.test(q),
      liquidity: /ликвид|liquid|скоплен/.test(q),
      structure: /структур|bos|choch|fvg|sweep|сняти/.test(q),
      summary: /сводк|summary|рынок/.test(q),
      asset: q.match(/\b(btc|eth|sol|xrp|doge)\b/i)?.[1]?.toUpperCase() || null,
    };
  }
  function oiCandidates(snapshot) {
    const previous = snapshot.history?.at(-2);
    if (!previous)
      return {
        known: false,
        rows: [],
        reason: "Нужны минимум два наблюдаемых снимка одного источника",
      };
    return {
      known: true,
      from: previous.time,
      to: snapshot.time,
      rows: snapshot.rows.flatMap((r) => {
        const old = previous.rows.find((x) => x.asset === r.asset);
        if (!(old?.oi > 0 && old.price > 0 && r.oi !== null)) return [];
        const oi = (r.oi / old.oi - 1) * 100,
          price = (r.price / old.price - 1) * 100;
        return oi > 0 && price < 0
          ? [{ ...r, oiChange: oi, priceChange: price }]
          : [];
      }),
    };
  }
  return { interpret, oiCandidates };
});
