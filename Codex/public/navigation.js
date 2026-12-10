(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.MPNav = factory();
})(globalThis, () => {
  const groups = [
    [
      "Рабочее пространство",
      [
        ["overview", "Обзор рынка", "/"],
        ["pro", "Market Pulse Pro", "/pro"],
        ["charts", "Графики", "/charts"],
        ["multichart", "Multichart", "/multichart"],
        ["workspace", "Рабочее пространство", "/workspace"],
        ["watchlists", "Watchlist", "/watchlists"],
        ["favorites", "Избранное", "/?favorites=1"],
      ],
    ],
    [
      "Аналитика рынка",
      [
        ["radar", "Market Radar", "/radar"],
        ["algo-radar", "Algo Radar", "/algo-radar"],
        ["volume-bridge", "Межбиржевой объём", "/volume-bridge"],
        ["structure", "Smart Money Scanner", "/structure"],
        ["trade-planner", "AI Trade Planner", "/trade-planner"],
        ["derivatives", "Деривативы", "/#derivativesSection"],
        ["arbitrage", "Арбитраж", "/arbitrage"],
        ...[
          ["correlation", "Корреляции"],
          ["strength", "Относительная сила активов"],
          ["sessions", "Сессии"],
          ["funding", "Деривативы · Funding"],
          ["open-interest", "Open Interest"],
          ["volatility", "Волатильность"],
          ["multi-timeframe", "Multi-Timeframe"],
        ].map(([id, label]) => [id, label, "/" + id]),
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
        ...[
          ["risk", "Риск-менеджмент"],
          ["trade-check", "Стоимость входа сейчас"],
          ["practice", "Тестирование стратегий"],
          ["replay", "Market Replay"],
          ["backtest", "Backtesting"],
          ["paper", "Paper Trading"],
        ].map(([id, label]) => [id, label, "/" + id]),
      ],
    ],
    [
      "Информация",
      [
        ["calendar", "Экономический календарь", "/news#calendar"],
        ["news", "Новости", "/news"],
        ["settings", "Настройки", "/settings"],
        ["data-health", "Data Health", "/data-health"],
        ["unlocks", "Token Unlocks · APT", "/unlocks"],
      ],
    ],
  ];
  // Keep existing routes, local storage and calculation modules. Only consolidate navigation.
  const families = [
    ["workspace", "multichart"],
    ["watchlists", "favorites"],
    ["funding", "open-interest", "derivatives"],
    ["strength", "correlation"],
    ["structure", "multi-timeframe"],
    ["risk", "trade-check"],
    ["practice", "replay", "backtest", "paper"],
    ["settings", "data-health"],
  ];
  const items = groups.flatMap(g => g[1]);
  const nested = new Set(families.flatMap(f => f.slice(1)));
  const menuGroups = groups.map(([title, entries]) => [title, entries.filter(([id]) => !nested.has(id))]);
  const menuItems = menuGroups.flatMap(g => g[1]);
  const familyFor = id => (families.find(f => f.includes(id)) || []).map(key => items.find(item => item[0] === key)).filter(Boolean);
  const assets = ["BTC", "ETH", "SOL", "XRP", "DOGE"];
  const catalogVenues = ["kraken:spot", "hyperliquid:perp", ...["binance","bybit","bingx","okx","gate","mexc","bitget"].flatMap(x=>[x+":spot", x+":perp"])];
  const exactRoutes = new Set(["/charts","/structure","/multi-timeframe","/sessions","/replay","/backtest","/orderflow","/multichart","/risk","/trade-check","/trade-planner","/algo-radar","/volatility","/radar","/funding","/open-interest","/liquidity","/correlation","/strength","/alerts","/liquidations","/arbitrage","/intelligence","/whales"]);
  const perpetualOnly = new Set(["/funding","/open-interest"]);
  function pair(venue, product) {
    return catalogVenues.includes(venue) && typeof product === "string" &&
      /^[\p{L}\p{N}_.:/ -]{1,100}$/u.test(product) && product.trim() === product
      ? {venue,product} : null;
  }
  function pairHref(route, market, extra = {}) {
    const target = exactRoutes.has(route) && (!perpetualOnly.has(route) || market.venue.endsWith(":perp")) ? route : "/charts";
    return target + "?" + new URLSearchParams({...extra,...market});
  }

  return {
    groups,
    assets, catalogVenues, exactRoutes, perpetualOnly, pair, pairHref,
    items, menuGroups, menuItems, familyFor,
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
