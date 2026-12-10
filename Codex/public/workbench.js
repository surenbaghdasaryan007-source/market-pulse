export const $ = (s) => document.querySelector(s);
export const esc = (v) =>
  String(v ?? "—").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
export const fmt = (n, d = 2) =>
  n === null || n === undefined || !Number.isFinite(Number(n))
    ? "—"
    : Number(n).toLocaleString("en-US", { maximumFractionDigits: d });
export const store = {
  get(k, f) {
    try {
      return JSON.parse(localStorage.getItem("mp-" + k)) ?? f;
    } catch {
      return f;
    }
  },
  set(k, v) {
    localStorage.setItem("mp-" + k, JSON.stringify(v));
  },
};
const contextQuery = new URLSearchParams(store.get("context", {}));
for (const [key, value] of new URLSearchParams(location.search))
  contextQuery.set(key, value);
export const ctx = MPNav.context(contextQuery);
const pageQuery=new URLSearchParams(location.search);
const {venue,product} = MPNav.pair(pageQuery.get("venue"), pageQuery.get("product")) || {};
export const qualified = location.pathname !== "/algo-radar" && MPNav.exactRoutes.has(location.pathname) && !!venue &&
  (!MPNav.perpetualOnly.has(location.pathname) || venue.endsWith(":perp"));
if(qualified)Object.assign(ctx,{venue,product,exchange:venue.split(":")[0],asset:product});
else store.set("context", ctx);
export const content = $("#toolContent");
export const status = (s) => `<p class="tool-status">${esc(s)}</p>`;
export const table = (heads, rows) =>
  `<div class="table-scroll"><table class="tool-table"><thead><tr>${heads.map((h) => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.join("") || `<tr><td colspan="${heads.length}">Нет наблюдаемых данных по выбранным условиям</td></tr>`}</tbody></table></div>`;
export const row = (values) =>
  "<tr>" + values.map((v) => "<td>" + v + "</td>").join("") + "</tr>";
export const link = (route, asset = ctx.asset, extra = {}) =>
  route + "?" + new URLSearchParams({ ...ctx, asset, ...extra });
export async function api(path, options) {
  const r = await fetch(path, {
    ...options,
    signal: AbortSignal.timeout(20000),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
  return data;
}
export function error(e) {
  content.innerHTML = `<p class="tool-error">${esc(e.message)}. ${["/replay", "/backtest"].includes(location.pathname) ? '<a href="' + location.pathname + "?" + new URLSearchParams(ctx) + '">Сбросить диапазон</a>' : ""} <button onclick="location.reload()">Повторить</button></p>`;
}
const scriptLoads = new Map();
export function script(src) {
  if (scriptLoads.has(src)) return scriptLoads.get(src);
  const task = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = resolve;
    s.onerror = () => {
      scriptLoads.delete(src);
      s.remove();
      reject(new Error("Не удалось загрузить " + src));
    };
    document.head.append(s);
  });
  scriptLoads.set(src, task);
  return task;
}
export function actions(asset = ctx.asset) {
  return (
    [
      ["/charts", "График"],
      ["/liquidity", "Ликвидность"],
      ["/orderflow", "Order Flow"],
      ["/structure", "Структура"],
      ["/#derivativesSection", "Деривативы"],
      ["/alerts", "Уведомление"],
      ["/risk", "Риск"],
      ["/watchlists", "Watchlist"],
      ["/intelligence", "AI-анализ"],
    ]
      .map(
        ([p, t]) =>
          `<a href="${p.includes("#") ? p : p === "/charts" && ctx.exchange === "hyperliquid" ? link("/liquidity", asset) + "#liquidityChart" : p === "/charts" && ctx.exchange === "okx" ? "https://www.tradingview.com/chart/?symbol=OKX%3A" + asset + "USDT" : link(p, asset, p === "/charts" ? { symbol: asset + (ctx.exchange === "kraken" ? "USD" : "USDT") } : {})}">${t}</a>`,
      )
      .join("") + `<button data-favorite="${asset}">☆ ${asset}</button>`
  );
}
const route = location.pathname.slice(1),
  item = MPNav.items.find((i) => i[0] === route);
const pageName=item?.[1] || ({"my-markets":"Мои рынки","spike-review":"Разбор всплеска"})[route] || "Инструменты";
document.title = pageName + " — Market Pulse";
$("#pageTitle").textContent = pageName;
if(route==="my-markets"){
  $("#sectionDescription").textContent="Всплески объёма и реакция цены по твоим парам.";
  $("#contextControls").closest(".context-card").hidden=true;
}
const capabilities = {
  radar: ["kraken", "binance", "bybit", "hyperliquid"],
  structure: ["kraken", "binance", "bybit"],
  orderflow: ["kraken", "binance", "bybit", "hyperliquid"],
  multichart: ["kraken", "binance", "bybit"],
};
$("#contextControls").innerHTML =
  `<label>Актив <select id="contextAsset">${MPNav.assets.map((a) => `<option ${a === ctx.asset ? "selected" : ""}>${a}</option>`).join("")}</select></label><label>Биржа <select id="contextExchange">${(capabilities[route] || ["kraken", "binance", "bybit", "hyperliquid", "okx"]).map((a) => `<option ${a === ctx.exchange ? "selected" : ""}>${a}</option>`).join("")}</select></label><label>Таймфрейм <select id="contextTF">${["1m", "5m", "15m", "30m", "1H", "4H", "12H", "1D", "1W"].map((a) => `<option ${a === ctx.timeframe ? "selected" : ""}>${a}</option>`).join("")}</select></label>`;
if (!qualified && capabilities[route] && !capabilities[route].includes(ctx.exchange)) {
  const option = document.createElement("option");
  option.value = ctx.exchange;
  option.textContent = ctx.exchange + " · не поддерживается здесь";
  option.selected = true;
  option.disabled = true;
  $("#contextExchange").append(option);
}
if (qualified || ["practice", "journal", "settings", "unlocks", "netflow", "algo-radar", "volume-bridge", "my-markets", "spike-review", "pro", "trade-check", "trade-scenarios", "trade-planner"].includes(route)) {
  $("#contextControls").hidden = true;
  $("#assetActions").hidden = true;
}
if (["arbitrage", "liquidations", "whales"].includes(route))
  $("#contextExchange").parentElement.hidden = true;
if(qualified && !["trade-check","trade-scenarios","trade-planner"].includes(route)){
  $("#assetActions").hidden=false;
  $("#assetActions").innerHTML=esc(ctx.venue+" · "+ctx.product)+" "+[["/charts","График"],["/structure","SMC"],["/multi-timeframe","Таймфреймы"],["/sessions","Сессии"],["/orderflow","Order Flow"],["/multichart","Multichart"],["/risk","Риск"],["/replay","Replay"],["/backtest","Backtest"],["/algo-radar","Algo Radar"]].map(([p,t])=>'<a href="'+esc(link(p))+'">'+t+'</a>').join("");
}else $("#assetActions").innerHTML = actions();
if (MPNav.exactRoutes.has(location.pathname) && !["algo-radar","liquidations","trade-scenarios","trade-planner"].includes(route)) {
  const pick = document.createElement("button");
  pick.type = "button";
  pick.className = "btn ghost";
  pick.dataset.marketPicker = "";
  pick.textContent = "Все пары";
  $("#contextControls").before(pick);
}

for (const id of ["contextAsset", "contextExchange", "contextTF"])
  $("#" + id).onchange = () =>
    (location.href = link(location.pathname, $("#contextAsset").value, {
      exchange: $("#contextExchange").value,
      timeframe: $("#contextTF").value,
    }));
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-favorite]");
  if (!b) return;
  let a = store.get("favorite-assets", []);
  a = a.includes(b.dataset.favorite)
    ? a.filter((x) => x !== b.dataset.favorite)
    : [...a, b.dataset.favorite];
  store.set("favorite-assets", a);
  b.textContent =
    (a.includes(b.dataset.favorite) ? "★ " : "☆ ") + b.dataset.favorite;
});
const history = store.get("recent-assets", []).filter((x) => x !== ctx.asset);
if(!qualified)store.set("recent-assets", [ctx.asset, ...history].slice(0, 12));
// Related tools remain separate routes to avoid starting multiple feeds at once.
const family = MPNav.familyFor(route);
if (family.length) {
  const names = {practice:"Слепой график",workspace:"Workspace",multichart:"Multichart",watchlists:"Watchlist",favorites:"Избранное",funding:"Funding", "open-interest":"Open Interest",derivatives:"Обзор Hyperliquid",strength:"Relative Strength",correlation:"Корреляции",structure:"Smart Money", "multi-timeframe":"Multi-Timeframe",risk:"Риск и позиция","trade-check":"Стоимость входа сейчас",replay:"Market Replay",backtest:"Backtesting",paper:"Paper Trading",settings:"Настройки","data-health":"Data Health"};
  const tabs = document.createElement("nav");
  tabs.className = "asset-actions";
  tabs.setAttribute("aria-label", "Инструменты раздела");
  for (const [id,label,path] of family) {
    const a = document.createElement("a");
    a.textContent = names[id] || label;
    a.href = id==="practice" || path.includes("#") || path.includes("?") ? path : qualified && MPNav.exactRoutes.has(path) && (!MPNav.perpetualOnly.has(path) || ctx.venue.endsWith(":perp")) ? MPNav.pairHref(path,ctx,{timeframe:ctx.timeframe}) : link(path,qualified ? undefined : ctx.asset,qualified ? {venue:"",product:""} : {});
    if (id === route) { a.setAttribute("aria-current","page"); a.classList.add("active"); }
    tabs.append(a);
  }
  const panel = document.createElement("div");
  panel.className = "card context-card";
  panel.append(tabs);
  content.before(panel);
}
async function boot() {
  try {
    if (!qualified && capabilities[route] && !capabilities[route].includes(ctx.exchange))
      throw new Error(
        "Этот источник здесь не поддерживается. Выберите доступную биржу в панели; данные другой биржи не подставляются",
      );
    const mod = await import(`/modules/${route}.js`);
    await mod.mount();
  } catch (e) {
    error(e);
  }
}
boot();

addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});
