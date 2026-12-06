"use strict";
const { venues } = require("./adapters");
const state = new Map();
function cache() {
  return { rows: new Map(), at: 0, retry: 0, error: null, pending: null };
}
function venue(key) {
  if (!Object.hasOwn(venues, key))
    throw Object.assign(Error("Неизвестный рынок"), { status: 400 });
  if (!state.has(key)) state.set(key, { markets: cache(), quotes: cache() });
  return state.get(key);
}
async function update(slot, ttl, load) {
  if (Date.now() < slot.retry) return;
  if (!slot.pending)
    slot.pending = (async () => {
      try {
        const rows = await load();
        if (!rows.length) throw Error("Пустой ответ биржи");
        slot.rows = new Map(rows.map((r) => [r.raw, r]));
        slot.at = Date.now();
        slot.error = null;
        slot.retry = slot.at + ttl;
      } catch (e) {
        slot.error = e.message;
        slot.retry = Date.now() + 30000;
      }
    })().finally(() => {
      slot.pending = null;
    });
  await slot.pending;
}
async function refresh(key) {
  const v = venue(key),
    a = venues[key];
  await Promise.all([
    update(v.markets, 900000, () => a.getMarkets()),
    update(v.quotes, 60000, () => a.getTickers()),
  ]);
  return v;
}
// Depth subscriptions need instrument metadata, not a whole venue quote fetch.
async function refreshMarkets(key) {
  const v=venue(key), a=venues[key];
  await update(v.markets,900000,()=>a.getMarkets());
  return v;
}
const dollarQuotes = new Set(["USD", "USDT", "USDC"]);
const categories = new Set(["new", "volatile", "movers", "active-volume", "wide-spread"]);
const categorySort = {new:"new",volatile:"range",movers:"absolute-change","active-volume":"volume","wide-spread":"largest-spread"};
const day = 86400000;
function categoryMatches(category,market,quote,now=Date.now()) {
  if (!category) return true;
  if (category==="new") return Number.isFinite(market.listed) && market.listed <= now && now-market.listed < 30*day;
  if (!quote) return false;
  if (category==="movers") return Number.isFinite(quote.change) && Math.abs(quote.change)>=5;
  if (category==="active-volume") return dollarQuotes.has(market.quote) && Number.isFinite(quote.volume) && quote.volume>=1000000;
  if (category==="wide-spread") return Number.isFinite(quote.spreadBps) && quote.spreadBps>=25;
  return market.base!=="BTC" && Number.isFinite(quote.rangePct) && quote.rangePct>=8;
}
function page(key, q, now=Date.now()) {
  const category = categories.has(q.get("category")) ? q.get("category") : "",
    v = venue(key),
    quoteFresh=v.quotes.at>0 && now-v.quotes.at<120000 && !v.quotes.error,
    asset = (q.get("search") || "").toUpperCase().slice(0, 60),
    sort = q.get("sort") || categorySort[category] || "volume";
  const minimum = Math.max(0, Number(q.get("min")) || 0),
    quote = q.get("quote") || "",
    metric =
      {
        volume: "volume",
        gainers: "change",
        losers: "change",
        range: "rangePct",
        new: "listed",
        spread: "spreadBps",
        "largest-spread": "spreadBps",
        "absolute-change": "absChange",
        funding: "funding",
      }[sort] || "volume";
  const only = q.has("only") ? new Set(q.get("only").split("|")) : null;
  const rows = [];
  for (const m of v.markets.rows.values()) {
    if (only && !only.has(m.raw)) continue;
    if (
      (quote && m.quote !== quote) ||
      (asset &&
        !(m.raw + " " + m.base + " " + m.quote).toUpperCase().includes(asset))
    )
      continue;
    const t = v.quotes.rows.get(m.raw);
    if (!categoryMatches(category,m,quoteFresh?t:null,now)) continue;
    if (minimum && !(quoteFresh && dollarQuotes.has(m.quote) && t?.volume >= minimum))
      continue;
    const value =
      metric === "listed"
        ? m.listed
        : metric === "volume" && !quote && !dollarQuotes.has(m.quote)
          ? null
          : metric==="absChange" && Number.isFinite(t?.change) ? Math.abs(t.change) : t?.[metric];
    rows.push({ m, t, value });
  }
  rows.sort((a, b) =>
    a.value == null
      ? b.value == null
        ? 0
        : 1
      : b.value == null
        ? -1
        : (sort === "losers" || sort === "spread" ? 1 : -1) *
          (a.value - b.value),
  );
  const offset = Math.max(0, Math.trunc(Number(q.get("offset")) || 0));
  const limit = Math.max(1, Math.min(75, Math.trunc(Number(q.get("limit")) || 75)));
  return {
    key,
    deep: !!require("./streams").urls[key],
    count: v.markets.rows.size,
    baseSymbols: new Set([...v.markets.rows.values()].map((r) => r.base)).size,
    total: rows.length,
    category:category||null,
    quoteFresh,
    offset, limit,
    venues: Object.keys(venues),
    sources: venues[key].sources,
    marketTime: v.markets.at || null,
    quoteTime: v.quotes.at || null,
    errors: [v.markets.error, v.quotes.error].filter(Boolean),
    status:
      v.markets.error || v.quotes.error
        ? v.markets.at
          ? "Partial"
          : "Offline"
        : "REST",
    rows: rows.slice(offset, offset + limit).map(({ m, t }) => ({ ...m, ...t })),
  };
}
module.exports = { venue, refresh, refreshMarkets, page, dollarQuotes, categoryMatches };
