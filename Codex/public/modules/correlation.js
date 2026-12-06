import {mountCatalogComparison} from "./catalog-comparison.js";
import { content, ctx, esc, fmt, table, row, link } from "/workbench.js";
import { core, universe } from "./pro-shared.js";
export async function mount() {
  if(ctx.venue) return mountCatalogComparison("correlation");
  const c = await core();
  content.innerHTML = `<div class="tool-toolbar"><label>Окно <select id="period">${["1H", "4H", "24H", "7D", "30D", "90D"].map((v) => `<option ${v === "7D" ? "selected" : ""}>${v}</option>`).join("")}</select></label><label>Мин. |r| <input id="minR" type="number" min="0" max="1" step=".1" value="0"></label><button id="compute">Рассчитать</button></div><p id="coverage" class="tool-status"></p><div id="matrix"></div><div class="tool-toolbar"><label>Сравнить <select id="compare">${MPNav.assets.map((v) => `<option ${v === "ETH" ? "selected" : ""}>${v}</option>`).join("")}</select></label></div><div id="comparison"></div><p class="tool-note">Pearson по логарифмическим доходностям: только одинаковые timestamps закрытых свечей одной биржи. Пары с разрывом между свечами исключены. Цвет показывает знак корреляции; это не прогноз. График — нормализованная доходность на общей истории. Требуется минимум 3 совпадающих доходности.</p>`;
  let data = [];
  function render() {
    const min = +document.querySelector("#minR").value;
    document.querySelector("#matrix").innerHTML = table(
      ["Актив", ...MPNav.assets],
      MPNav.assets.map((a) =>
        row([
          esc(a),
          ...MPNav.assets.map((b) => {
            const x = data.find((x) => x.asset === a),
              y = data.find((x) => x.asset === b),
              r =
                x?.returns && y?.returns
                  ? c.pearson(x.returns, y.returns)
                  : { value: null, n: 0 };
            return r.value !== null && Math.abs(r.value) >= min
              ? `<span title="${r.n} синхронных доходностей" style="display:block;padding:10px;background:${r.value >= 0 ? "rgba(45,212,191," : "rgba(251,113,133,"}${Math.abs(r.value) * 0.25})">${fmt(r.value, 3)}</span>`
              : "—";
          }),
        ]),
      ),
    );
    const x = data.find((x) => x.asset === ctx.asset),
      y = data.find(
        (x) => x.asset === document.querySelector("#compare").value,
      );
    if (x?.candles && y?.candles) {
      const ym = new Map(y.candles.map((v) => [v.time, v.close])),
        pairs = x.candles.filter((v) => ym.has(v.time));
      document.querySelector("#comparison").innerHTML = pairs.length
        ? `<h2>${ctx.asset} / ${y.asset} · % от начала общей истории</h2><svg viewBox="0 0 1000 220" role="img" aria-label="Сравнение доходности">${[
            pairs.map((v) => v.close / pairs[0].close - 1),
            pairs.map((v) => ym.get(v.time) / ym.get(pairs[0].time) - 1),
          ]
            .map((values, i) => {
              const all = pairs.flatMap((v) => [
                  v.close / pairs[0].close - 1,
                  ym.get(v.time) / ym.get(pairs[0].time) - 1,
                ]),
                lo = Math.min(...all),
                hi = Math.max(...all);
              return `<polyline fill="none" stroke="${i ? "var(--text-2)" : "var(--accent)"}" stroke-width="2" points="${values.map((v, j) => `${10 + (j / Math.max(1, values.length - 1)) * 980},${205 - ((v - lo) / Math.max(1e-10, hi - lo)) * 190}`).join(" ")}"/>`;
            })
            .join(
              "",
            )}</svg><p>Акцент: ${ctx.asset}; вторичная линия: ${y.asset}</p>`
        : "Недостаточно общей истории";
    } else
      document.querySelector("#comparison").textContent =
        "OFFLINE · сравнение недоступно";
  }
  async function load() {
    const b = document.querySelector("#compute");
    b.disabled = true;
    document.querySelector("#coverage").textContent = "Загрузка…";
    const period = document.querySelector("#period").value,
      seconds = {
        "1H": 3600,
        "4H": 14400,
        "24H": 86400,
        "7D": 604800,
        "30D": 2592000,
        "90D": 7776000,
      }[period],
      tf = seconds <= 14400 ? "1m" : seconds <= 604800 ? "1H" : "4H",
      step = c.TF[tf],
      cut = Date.now() / 1000 - seconds;
    data = await universe(tf);
    data = data.map((x) => {
      const candles = x.candles?.filter(
        (v) => v.time >= cut && v.time + step <= Date.now() / 1000,
      );
      return {
        ...x,
        candles,
        returns: candles
          ? c
              .returns(candles)
              .filter((v, i) => candles[i + 1].time - candles[i].time === step)
          : null,
      };
    });
    document.querySelector("#coverage").textContent = data
      .map((x) =>
        x.error
          ? x.asset + " OFFLINE " + x.error
          : `${x.asset}: REST ${ctx.exchange}, ${x.candles.length} свечей · ${x.candles[0] ? new Date(x.candles[0].time * 1000).toLocaleString() : "—"} · обновлено ${new Date(x.fetchedAt).toLocaleTimeString()}`,
      )
      .join(" | ");
    render();
    b.disabled = false;
  }
  document.querySelector("#compute").onclick = load;
  document.querySelector("#compare").onchange = render;
  document.querySelector("#minR").onchange = render;
  await load();
}
