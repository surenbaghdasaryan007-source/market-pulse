import { content, ctx, api, esc, fmt, table, row, link } from "/workbench.js";
import { equitySVG } from "./pro-shared.js";
function derivativeChart(data) {
  const rows = data.rows;
  if (rows.length < 2) return "";
  const lo = Math.min(...rows.map(p => p.value)), hi = Math.max(...rows.map(p => p.value));
  const from = rows[0].time, span = rows.at(-1).time - from;
  const x = p => (10 + 980 * (p.time - from) / span).toFixed(2);
  const y = p => (hi === lo ? 100 : 165 - 145 * (p.value - lo) / (hi - lo)).toFixed(2);
  // Settlements are discrete points. Don't bridge missing hourly OI observations.
  const marks = rows.map((p,i) => {
    const previous = rows[i-1];
    const line = data.kind === "oi" && previous && p.time - previous.time <= 5400000
      ? `<line x1="${x(previous)}" y1="${y(previous)}" x2="${x(p)}" y2="${y(p)}" stroke="var(--accent)" stroke-width="2"/>` : "";
    return line + `<circle cx="${x(p)}" cy="${y(p)}" r="2.5" fill="var(--accent)"/>`;
  }).join("");
  const decimals = data.kind === "funding" ? 8 : 4;
  return `<svg viewBox="0 0 1000 180" role="img" aria-label="История по времени биржи" class="pro-equity">${marks}<text x="10" y="15" fill="var(--text-2)">${fmt(lo,decimals)} — ${fmt(hi,decimals)} ${esc(data.unit)}</text></svg>`;
}
async function selectedContract(kind) {
  content.textContent = "Загружаем данные контракта…";
  const { venue, product } = ctx;
  const params = new URLSearchParams({ venue, product });
  const isFunding = kind === "funding";
  const [current, historical] = await Promise.allSettled([
    api("/api/lab/instrument?" + params),
    api("/api/lab/derivative-history?" + new URLSearchParams({ venue, product, kind })),
  ]);
  content.replaceChildren();
  if (current.status === "fulfilled") {
    const d = current.value;
    const t = d.ticker;
    const value = isFunding ? (Number.isFinite(t.funding) ? t.funding * 100 : null) : t.oiBase ?? t.oiNative;
    const unit = isFunding ? "% · ставка биржи" : Number.isFinite(t.oiBase) ? d.market.base : "единицы источника";
    content.insertAdjacentHTML("beforeend",table(["Контракт",isFunding?"Funding":"Open Interest","Единицы","Источник"],[
      row([esc(d.market.raw),fmt(value,8),esc(unit),esc(venue)])
    ]));
    if (d.errors?.length) note("Часть текущих данных недоступна: " + d.errors.join("; "));
  } else note("Текущий снимок временно недоступен.");
  const section = document.createElement("section");
  const title = document.createElement("h2");
  title.textContent = isFunding ? "История начисленных ставок Funding" : "История открытого интереса";
  section.append(title);
  content.append(section);
  const d = historical.status === "fulfilled" ? historical.value : null;
  if (!d) return note("Биржа временно не вернула историю по этому контракту.", section);
  if (d.status === "unsupported") return note("Для этого рынка история пока не подключена. Данные из других рынков не подставляются.", section);
  if (!d.rows.length) return note("Биржа не вернула ни одного исторического наблюдения.", section);
  const periods = d.interval ? " · интервал " + d.interval : " · интервалы начислений биржи";
  note(d.source + " · " + d.rows.length + " наблюдений" + periods, section);
  const formatDate = time => new Date(time).toISOString().replace("T", " ").slice(0, 16);
  section.insertAdjacentHTML("beforeend",derivativeChart(d) + table(["Время UTC",isFunding ? "Ставка, %" : "OI, " + esc(d.unit)],
    d.rows.slice(-24).reverse().map(p => row([formatDate(p.time), fmt(p.value,isFunding?8:4)]))));
  note("График показывает полученные наблюдения. Последние 24 — в таблице. Текущий снимок в историю не включён.", section);
  function note(message,parent=content) {
    const el = document.createElement("p");
    el.className = "tool-note";
    el.textContent = message;
    parent.append(el);
  }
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
