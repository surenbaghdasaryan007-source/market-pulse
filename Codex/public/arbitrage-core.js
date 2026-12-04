(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ArbitrageCore = factory();
})(globalThis, () => {
  function fill(levels, quantity) {
    let remaining = quantity,
      cost = 0;
    for (const l of levels) {
      const size = Math.min(remaining, l.size);
      cost += size * l.price;
      remaining -= size;
      if (remaining < 1e-10) break;
    }
    return remaining > quantity * 1e-8 ? null : cost;
  }
  function buyBudget(levels, budget) {
    let remaining = budget,
      qty = 0;
    for (const l of levels) {
      const spend = Math.min(remaining, l.price * l.size);
      qty += spend / l.price;
      remaining -= spend;
      if (remaining < 1e-8) break;
    }
    return remaining > budget * 1e-8 ? null : qty;
  }
  function compare(
    rows,
    {
      capital = 10000,
      fees = {},
      slippageBps = 0,
      maxAge = 30000,
      now = Date.now(),
    } = {},
  ) {
    if (!(capital > 0)) return [];
    const out = [];
    for (const a of rows)
      for (const b of rows) {
        if (
          a === b ||
          a.asset !== b.asset ||
          a.quote !== b.quote ||
          now - a.time > maxAge ||
          now - b.time > maxAge
        )
          continue;
        const gross = (b.bids[0].price / a.asks[0].price - 1) * 100,
          qty = buyBudget(a.asks, capital);
        if (qty === null) {
          out.push({
            buy: a,
            sell: b,
            gross,
            net: null,
            reason: "Недостаточная глубина покупки",
          });
          continue;
        }
        const revenue = fill(b.bids, qty);
        if (revenue === null) {
          out.push({
            buy: a,
            sell: b,
            gross,
            net: null,
            reason: "Недостаточная глубина продажи",
          });
          continue;
        }
        const buyFee = fees[a.exchange] ?? 0.1,
          sellFee = fees[b.exchange] ?? 0.1,
          depthSpread = (revenue / capital - 1) * 100,
          net =
            ((revenue * (1 - sellFee / 100) - capital * (1 + buyFee / 100)) /
              capital) *
              100 -
            slippageBps / 100;
        const funding8 = (r) =>
          Number.isFinite(r.funding) && r.fundingHours > 0
            ? ((r.funding * 8) / r.fundingHours) * 100
            : null;
        out.push({
          buy: a,
          sell: b,
          gross,
          net,
          quantity: qty,
          slippage: gross - depthSpread,
          fees: buyFee + sellFee,
          funding8buy: funding8(a),
          funding8sell: funding8(b),
          kind:
            a.market === b.market
              ? "Межбиржевой"
              : a.market === "spot"
                ? "Spot / Futures basis"
                : "Futures / Spot basis",
        });
      }
    return out.sort((a, b) => (b.net ?? -Infinity) - (a.net ?? -Infinity));
  }
  return { fill, buyBudget, compare };
});
