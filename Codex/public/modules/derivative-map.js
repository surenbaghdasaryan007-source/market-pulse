import { content, ctx, api, esc, fmt, table, row, link } from "/workbench.js";
import { equitySVG } from "./pro-shared.js";
async function selectedContract(kind) {
  content.textContent = "Загружаем данные контракта…";
  const d = await api("/api/lab/instrument?" + new URLSearchParams({venue:ctx.venue,product:ctx.product}));
  const t = d.ticker;
  const isFunding = kind === "funding";
  const value = isFunding ? (Number.isFinite(t.funding) ? t.funding*100 : null) : t.oiBase ?? t.oiNative;
  const unit = isFunding ? "% · ставка биржи" : Number.isFinite(t.oiBase) ? d.market.base : "единицы источника";
  content.innerHTML = table(["Контракт",isFunding?"Funding":"Open Interest","Единицы","Источник"],[
    row([esc(d.market.raw),fmt(value,8),esc(unit),esc(ctx.venue)])
  ]) + '<p class="tool-note"></p>';
  content.querySelector(".tool-note").textContent = "Текущий снимок. История этого контракта не подставляется из других рынков."
    +(d.errors?.length ? " Часть данных недоступна: "+d.errors.join("; ") : "");
}
export async function mountMap(kind) {
  if(ctx.venue) return selectedContract(kind);
  content.innerHTML = `<div class="tool-toolbar"><button id="refresh">Обновить</button><label>Актив <select id="selectedAsset">${MPNav.assets.map((a) => `<option>${a}</option>`).join("")}</select></label></div><p id="mapStatus" class="tool-status"></p><div id="mapRows"></div><div id="mapHistory"></div><p class="tool-note">Проверенное покрытие этого раздела: Hyperliquid perpetual USDC. Funding исходно за 1 час; 8h — линейная нормализация ×8, не обещание следующего начисления. OI исходно в монетах, USD = OI × mark price; разные единицы не складываются. История — реальные наблюдения при запросах к серверу, ограничена жизнью процесса. Нет 24/7 сборщика; неполное окно не выдаётся за полное. Неточное изменение при недостаточном окне скрывается.</p>`;
  let d = null;
  function render() {
    const history = d.history || [],
      last = d.rows.find(
        (r) => r.asset === document.querySelector("#selectedAsset").value,
      ),
      now = d.time;
    function change(asset, ms) {
      const point = history.findLast((s) => s.time <= now - ms);
      if (!point || now - ms - point.time > Math.min(ms * 0.1, 120000))
        return null;
      const row = point.rows.find((x) => x.asset === asset);
      return row?.oi > 0
        ? (d.rows.find((x) => x.asset === asset).oi / row.oi - 1) * 100
        : null;
    }
    document.querySelector("#mapRows").innerHTML =
      kind === "funding"
        ? table(
            ["Актив", "Funding % / 1h", "Норм. % / 8h", "Источник"],
            d.rows
              .slice()
              .sort((a, b) => Math.abs(b.funding) - Math.abs(a.funding))
              .map((r) =>
                row([
                  `<a href="${link("/charts", r.asset)}">${r.asset}</a>`,
                  `<span style="background:${r.funding >= 0 ? "rgba(251,113,133,.1)" : "rgba(45,212,191,.1)"}">${fmt(r.funding * 100, 6)}</span>`,
                  fmt(r.funding * 800, 6),
                  esc(d.source),
                ]),
              ),
          )
        : table(
            [
              "Актив",
              "OI base",
              "OI USD",
              "15M %",
              "1H %",
              "4H %",
              "12H %",
              "24H %",
            ],
            d.rows.map((r) =>
              row([
                esc(r.asset),
                fmt(r.oi),
                fmt(r.oi * r.price),
                ...[900000, 3600000, 14400000, 43200000, 86400000].map((ms) =>
                  fmt(change(r.asset, ms)),
                ),
              ]),
            ),
          );
    const series = history
      .map((s) => ({
        time: s.time,
        value: s.rows.find((r) => r.asset === last?.asset)?.[
          kind === "funding" ? "funding" : "oi"
        ],
      }))
      .filter((p) => Number.isFinite(p.value));
    document.querySelector("#mapHistory").innerHTML =
      `<h2>${esc(last?.asset)} · ${kind === "funding" ? "Funding (исходная доля за 1h)" : "OI (base coins)"}</h2>` +
      equitySVG(series) +
      `<p>${series.length} наблюдений · ${series[0] ? new Date(series[0].time).toLocaleString() : "—"} — ${series.length ? new Date(series.at(-1).time).toLocaleString() : "—"}</p>`;
    document.querySelector("#mapStatus").textContent =
      "REST · " + d.source + " · " + new Date(d.time).toLocaleString();
  }
  async function load() {
    const b = document.querySelector("#refresh");
    b.disabled = true;
    try {
      d = await api("/api/lab/derivatives");
      render();
    } catch (e) {
      document.querySelector("#mapStatus").textContent =
        (d ? "STALE" : "OFFLINE") + " · " + e.message;
    }
    b.disabled = false;
  }
  document.querySelector("#refresh").onclick = load;
  document.querySelector("#selectedAsset").onchange = () => d && render();
  await load();
  const timer = setInterval(() => {
    if (!document.hidden) load();
  }, 30000);
  addEventListener("pagehide", () => clearInterval(timer), { once: true });
}
