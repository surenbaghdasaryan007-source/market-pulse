(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.WhaleCore = factory();
})(globalThis, () => {
  const numeric = (v) =>
    v === null || v === undefined || v === "" || !Number.isFinite(+v)
      ? null
      : +v;
  function positions(state) {
    return (state?.assetPositions || []).flatMap((x) => {
      const p = x.position,
        size = numeric(p?.szi),
        entry = numeric(p?.entryPx),
        value = numeric(p?.positionValue);
      if (!p || size === null || size === 0 || !p.coin) return [];
      return [
        {
          asset: p.coin,
          size,
          side: size > 0 ? "Long" : "Short",
          value: value === null ? null : Math.abs(value),
          entry,
          liquidation: numeric(p.liquidationPx),
          pnl: numeric(p.unrealizedPnl),
          leverage: p.leverage?.value ?? null,
        },
      ];
    });
  }
  function changes(before, after) {
    const a = new Map(before.map((x) => [x.asset, x])),
      b = new Map(after.map((x) => [x.asset, x]));
    return [...new Set([...a.keys(), ...b.keys()])].flatMap((asset) => {
      const old = a.get(asset)?.size ?? 0,
        next = b.get(asset)?.size ?? 0;
      if (old === next) return [];
      return [
        {
          asset,
          old,
          next,
          type:
            old === 0
              ? "Открытие"
              : next === 0
                ? "Закрытие"
                : Math.sign(old) !== Math.sign(next)
                  ? "Разворот"
                  : "Изменение размера",
        },
      ];
    });
  }
  return { positions, changes };
});
