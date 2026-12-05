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
  if (!["kraken", "binance", "bybit"].includes(exchange))
    throw new Error("Для OHLCV выберите Kraken, Binance или Bybit");
  return api(
    "/api/chart?" +
      new URLSearchParams({
        exchange,
        symbol: asset + (exchange === "kraken" ? "USD" : "USDT"),
        timeframe,
      }),
  );
}
export async function universe(tf = ctx.timeframe, assets = MPNav.assets) {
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
