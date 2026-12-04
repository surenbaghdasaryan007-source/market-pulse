(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.MPNav = factory();
})(globalThis, () => {
  const groups = [
    [
      "Рабочее пространство",
      [
        ["overview", "Обзор рынка", "/"],
        ["charts", "Графики", "/charts"],
        ["multichart", "Multichart", "/multichart"],
        ["favorites", "Избранное", "/?favorites=1"],
      ],
    ],
    [
      "Аналитика рынка",
      [
        ["radar", "Market Radar", "/radar"],
        ["structure", "Smart Money Scanner", "/structure"],
        ["derivatives", "Деривативы", "/#derivativesSection"],
        ["arbitrage", "Арбитраж", "/arbitrage"],
      ],
    ],
    [
      "Ликвидность и потоки",
      [
        ["liquidity", "Liquidity Heatmap", "/liquidity"],
        ["liquidations", "Liquidation Monitor", "/liquidations"],
        ["orderflow", "Order Flow", "/orderflow"],
        ["whales", "Whale Tracker", "/whales"],
      ],
    ],
    [
      "Личные инструменты",
      [
        ["intelligence", "AI Intelligence", "/intelligence"],
        ["alerts", "Уведомления", "/alerts"],
        ["journal", "Торговый журнал", "/journal"],
      ],
    ],
    [
      "Информация",
      [
        ["calendar", "Экономический календарь", "/news#calendar"],
        ["news", "Новости", "/news"],
        ["settings", "Настройки", "/settings"],
      ],
    ],
  ];
  const assets = ["BTC", "ETH", "SOL", "XRP", "DOGE"];
  return {
    groups,
    assets,
    items: groups.flatMap((g) => g[1]),
    context(search) {
      const q = new URLSearchParams(search);
      return {
        asset: assets.includes(q.get("asset")) ? q.get("asset") : "BTC",
        exchange: ["kraken", "binance", "bybit", "hyperliquid", "okx"].includes(
          q.get("exchange"),
        )
          ? q.get("exchange")
          : "kraken",
        timeframe: [
          "1m",
          "5m",
          "15m",
          "30m",
          "1H",
          "4H",
          "12H",
          "1D",
          "1W",
        ].includes(q.get("timeframe"))
          ? q.get("timeframe")
          : "1H",
      };
    },
  };
});
