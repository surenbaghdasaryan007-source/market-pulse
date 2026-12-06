import { api, ctx, script, esc, fmt, store } from "/workbench.js";
export async function core() {
  await script("/chart-math.js");
  await script("/pro-core.js");
  return ProCore;
}
export async function candles(
  asset = ctx.asset,
  timeframe = ctx.timeframe,
  exchange = ctx.exchange,
) {
  if(ctx.venue)return api("/api/lab/candles?"+new URLSearchParams({venue:ctx.venue,product:ctx.product,timeframe}));
  if (!["kraken", "binance", "bybit"].includes(exchange))
    throw new Error("Для OHLCV выберите Kraken, Binance или Bybit");
  const query = new URLSearchParams(location.search);
  if (
    ["/replay", "/backtest"].includes(location.pathname) &&
    query.has("start") &&
    query.has("end")
  ) {
    const response = await fetch(
      "/api/chart/range?" +
        new URLSearchParams({
          exchange,
          symbol: asset + (exchange === "kraken" ? "USD" : "USDT"),
          timeframe,
          start: query.get("start"),
          end: query.get("end"),
          limit: query.get("limit") || 3000,
        }),
      { signal: AbortSignal.timeout(90000) },
    );
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    return data;
  }
  return api(
    "/api/chart?" +
      new URLSearchParams({
        exchange,
        symbol: asset + (exchange === "kraken" ? "USD" : "USDT"),
        timeframe,
      }),
  );
}
export async function universe(tf = ctx.timeframe, assets = ctx.venue ? [ctx.product] : MPNav.assets) {
  const out = [];
  for (let i = 0; i < assets.length; i += 2)
    out.push(
      ...(await Promise.all(
        assets.slice(i, i + 2).map(async (asset) => {
          try {
            return { asset, ...(await candles(asset, tf)) };
          } catch (e) {
            return { asset, error: e.message };
          }
        }),
      )),
    );
  return out;
}
export function download(name, data, type = "application/json") {
  const u = URL.createObjectURL(
      new Blob(
        [typeof data === "string" ? data : JSON.stringify(data, null, 2)],
        { type },
      ),
    ),
    a = document.createElement("a");
  a.href = u;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(u), 1000);
}
export function equitySVG(points) {
  if (!points.length) return "";
  const lo = Math.min(...points.map((p) => p.value)),
    hi = Math.max(...points.map((p) => p.value));
  return `<svg viewBox="0 0 1000 180" role="img" aria-label="Кривая капитала" class="pro-equity"><polyline fill="none" stroke="var(--accent)" stroke-width="2" points="${points.map((p, i) => `${10 + (i / Math.max(1, points.length - 1)) * 980},${165 - ((p.value - lo) / Math.max(1e-8, hi - lo)) * 145}`).join(" ")}"/><text x="10" y="15" fill="var(--text-2)">${fmt(lo)} — ${fmt(hi)}</text></svg>`;
}
export function metricCards(values) {
  return Object.entries(values)
    .map(
      ([k, v]) =>
        `<div class="tool-panel"><span>${esc(k)}</span><div class="tool-metric">${v === Infinity ? "∞" : typeof v === "string" ? esc(v) : fmt(v, 4)}</div></div>`,
    )
    .join("");
}
export function bindBackup(key, button, restore) {
  document.querySelector(button).onclick = () =>
    download("market-pulse-" + key + ".json", {
      version: 1,
      data: store.get(key, null),
    });
  document.querySelector(restore).onchange = async (e) => {
    try {
      const f = e.target.files[0];
      if (!f || f.size > 2000000) throw new Error("Лимит 2МБ");
      const d = JSON.parse(await f.text());
      if (d.version !== 1 || d.data === null)
        throw new Error("Неверный формат");
      store.set(key, d.data);
      location.reload();
    } catch (e) {
      alert(e.message);
    }
  };
}
export function rangeControls(data) {
  if (ctx.venue || !["/replay", "/backtest"].includes(location.pathname)) return;
  const q = new URLSearchParams(location.search),
    seconds = ProCore.TF[ctx.timeframe],
    end = +q.get("end") || Math.floor(Date.now() / 1000),
    start = +q.get("start") || end - seconds * 1200;
  const panel = document.createElement("section");
  panel.className = "tool-panel";
  panel.innerHTML = `<h2>Исторический диапазон · UTC</h2><form id="historyRangeForm" class="tool-toolbar"><label>С <input name="start" type="datetime-local" value="${new Date(start * 1000).toISOString().slice(0, 16)}" required></label><label>До <input name="end" type="datetime-local" value="${new Date(end * 1000).toISOString().slice(0, 16)}" required></label><label>Лимит свечей <input name="limit" type="number" min="50" max="5000" value="${Math.min(5000, Math.max(50, +q.get("limit") || 3000))}"></label><button>Загрузить диапазон</button><button type="button" id="latestHistory">Последние свечи</button></form><p class="tool-note">Binance/Bybit: постраничная история до 5000 свечей за запрос. Kraken: только доступное последнее окно, старые свечи не восстанавливаются искусственно. ${data?.coverage ? esc(data.coverage.reason) + " · " + data.coverage.returned + " свечей / " + data.coverage.pages + " запросов · пропусков " + data.coverage.gaps : ""}</p>`;
  document.querySelector("#toolContent").prepend(panel);
  panel.querySelector("form").onsubmit = (e) => {
    e.preventDefault();
    const f = new FormData(e.target),
      from = Date.parse(f.get("start") + "Z") / 1000,
      to = Date.parse(f.get("end") + "Z") / 1000;
    if (
      !Number.isFinite(from) ||
      !Number.isFinite(to) ||
      from >= to ||
      to > Date.now() / 1000
    )
      return alert("Проверьте даты UTC; будущая история недоступна");
    for (const [k, v] of Object.entries({
      start: from,
      end: to,
      limit: f.get("limit"),
    }))
      q.set(k, v);
    location.search = q.toString();
  };
  panel.querySelector("#latestHistory").onclick = () => {
    for (const k of ["start", "end", "limit"]) q.delete(k);
    location.search = q.toString();
  };
}
