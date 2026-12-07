import {candles} from './pro-shared.js';
import {
  content,
  ctx,
  api,
  esc,
  fmt,
  table,
  row,
  link,
  store,
  script,
} from "/workbench.js";
export async function mount() {
  await script("/structure-core.js");
  await script("/chart-math.js");
  await script("/chart-engine.js");
  let rules = {
    ...StructureCore.defaults,
    ...store.get("structure-rules", {}),
  };
  content.innerHTML = `<details class="tool-panel"><summary>Дополнительные настройки подтверждения</summary><div class="tool-toolbar">${[
    ["pivot", "Свечей справа для pivot", 1, 10],
    ["equalATR", "Допуск равных уровней / ATR", 0.01, 1],
    ["displacement", "MSS тело / ATR", 0.1, 5],
    ["compressionBars", "Свечей компрессии", 3, 30],
    ["compressionATR", "Диапазон компрессии / ATR", 0.1, 10],
    ["zoneLife", "Жизнь зоны, свечей", 5, 500],
  ]
    .map(
      ([k, t, min, max]) =>
        `<label>${t} <input data-rule="${k}" type="number" min="${min}" max="${max}" step="${min < 1 ? 0.05 : 1}" value="${rules[k]}"></label>`,
    )
    .join(
      "",
    )}<label>Подтверждение <select data-rule="confirm"><option value="close">Закрытие</option><option value="wick">Экстремум</option></select></label><label>Аннулирование <select data-rule="invalidate"><option value="close">Закрытие</option><option value="wick">Экстремум</option></select></label><button id="scanStructure">Применить</button></div></details><div class="tool-toolbar"><label>Направление <select id="structureDir"><option value="all">Все</option><option value="bull">Bull</option><option value="bear">Bear</option><option value="neutral">Neutral</option></select></label><label>Расстояние ≤ % <input id="zoneDistance" type="number" min="0" value="100"></label><label>За последние свечи <input id="zoneAge" type="number" min="1" value="100"></label></div><details class="tool-panel"><summary>Типы разметки</summary><div class="tool-toolbar">${StructureCore.types.map((t) => `<label><input type="checkbox" data-structure-type="${t}" checked>${t}</label>`).join("")}</div></details><p class="tool-note"><strong>FVG</strong> — ценовой дисбаланс между свечами; <strong>OB</strong> — диапазон свечи перед импульсом. Чтобы убрать метки с графика, отключите их в «Типах разметки».</p><div id="structureChart" class="tool-chart"></div><p class="tool-note">Только закрытые свечи. Pivot доступен после правого подтверждения; историческая метка стоит на времени подтверждения, без знания будущего. Все определения — формальные эвристики, не доказательство действий smart money.</p><div id="structureRows"></div><section class="tool-panel"><h2>Сканирование 5 активов</h2><button id="scanUniverse">Проверить все активы</button><label><input type="checkbox" id="autoStructure" checked> Обновлять раз в минуту</label><div id="universeStructure"></div></section>`;
  for (const k of ["confirm", "invalidate"])
    document.querySelector(`[data-rule="${k}"]`).value = rules[k];
  const exchange = ctx.exchange;
  if (exchange !== ctx.exchange)
    content.insertAdjacentHTML(
      "afterbegin",
      '<p class="tool-note">Для структуры выбрана поддерживаемая spot-биржа Kraken; исходный источник не подменяется без этой пометки.</p>',
    );
  const load=()=>candles();
  let data=await load();
  await MPChart.load();
  const chart = MPChart.create(document.querySelector("#structureChart"));
  chart.setData(data.candles);
  const sourceStatus = document.createElement("p");
  sourceStatus.className = "tool-status";
  sourceStatus.textContent =
    "REST · " +
    (ctx.venue||exchange+" spot") + " · " +
    new Date(data.fetchedAt).toLocaleString();
  document.querySelector("#structureChart").before(sourceStatus);
  const seconds = {
    "1m": 60,
    "5m": 300,
    "15m": 900,
    "30m": 1800,
    "1H": 3600,
    "4H": 14400,
    "12H": 43200,
    "1D": 86400,
    "1W": 604800,
  }[ctx.timeframe];
  function render() {
    for (const input of document.querySelectorAll("[data-rule]"))
      rules[input.dataset.rule] =
        input.tagName === "SELECT" ? input.value : +input.value;
    store.set("structure-rules", rules);
    const result = StructureCore.scan(data.candles, { ...rules, seconds });
    const enabled = [
        ...document.querySelectorAll("[data-structure-type]:checked"),
      ].map((x) => x.dataset.structureType),
      dir = document.querySelector("#structureDir").value,
      distance = +document.querySelector("#zoneDistance").value,
      age = +document.querySelector("#zoneAge").value,
      last = data.candles.at(-1);
    const events = result.events.filter(
      (e) =>
        enabled.includes(e.type) &&
        (dir === "all" || e.direction === dir) &&
        Math.abs((e.high + e.low) / 2 / last.close - 1) * 100 <= distance &&
        (last.time - e.time) / seconds <= age,
    );
    chart.setStructures(events.filter((e) => e.status === "active"));
    document.querySelector("#structureRows").innerHTML = table(
      ["Тип", "Направление", "Зона", "Подтверждение", "Статус", "Правило"],
      events
        .slice(-150)
        .reverse()
        .map((e) =>
          row([
            esc(e.type),
            esc(e.direction),
            fmt(e.low) + " – " + fmt(e.high),
            new Date(e.time * 1000).toLocaleString(),
            esc(e.status),
            esc(e.reason),
          ]),
        ),
    );
  }
  document.querySelector("#scanStructure").onclick = render;
  for (const el of document.querySelectorAll(
    "[data-structure-type],#structureDir,#zoneDistance,#zoneAge",
  ))
    el.onchange = render;
  render();
  if(ctx.venue)document.querySelector("#scanUniverse").closest("section").hidden=true;
  document.querySelector("#scanUniverse").onclick = async () => {
    const b = document.querySelector("#scanUniverse");
    b.disabled = true;
    const found = [];
    for (let i = 0; i < MPNav.assets.length; i += 2) {
      const results = await Promise.allSettled(
        MPNav.assets.slice(i, i + 2).map(async (asset) => {
          const d = await api(
            "/api/chart?" +
              new URLSearchParams({
                exchange,
                symbol: asset + (exchange === "kraken" ? "USD" : "USDT"),
                timeframe: ctx.timeframe,
              }),
          );
          const result = StructureCore.scan(d.candles, { ...rules, seconds }),
            enabled = [
              ...document.querySelectorAll("[data-structure-type]:checked"),
            ].map((x) => x.dataset.structureType),
            last = d.candles.at(-1),
            age = +document.querySelector("#zoneAge").value,
            dir = document.querySelector("#structureDir").value,
            distance = +document.querySelector("#zoneDistance").value;
          const events = result.events.filter(
            (e) =>
              e.status === "active" &&
              enabled.includes(e.type) &&
              (last.time - e.time) / seconds <= age &&
              (dir === "all" || e.direction === dir) &&
              Math.abs((e.high + e.low) / 2 / last.close - 1) * 100 <= distance,
          );
          return { asset, result, events };
        }),
      );
      results.forEach((r, j) =>
        found.push(
          r.status === "fulfilled"
            ? r.value
            : { asset: MPNav.assets[i + j], error: r.reason.message },
        ),
      );
    }
    document.querySelector("#universeStructure").innerHTML = table(
      [
        "Актив",
        "Направление",
        "Активные события",
        "Компрессии / Sweep",
        "Источник",
      ],
      found.map((r) =>
        row([
          `<a href="${link("/structure", r.asset)}">${esc(r.asset)}</a>`,
          esc(r.result?.trend || "—"),
          r.events?.length ?? "—",
          esc(
            r.events
              ?.filter((e) =>
                ["Compression", "Liquidity Sweep"].includes(e.type),
              )
              .map((e) => e.type)
              .slice(-5)
              .join(", ") || "—",
          ),
          esc(
            r.error || exchange + " REST · " + new Date().toLocaleTimeString(),
          ),
        ]),
      ),
    );
    b.disabled = false;
  };
  if(!ctx.venue)document.querySelector("#scanUniverse").click();
  const timer = setInterval(async () => {
    if (document.hidden || !document.querySelector("#autoStructure").checked)
      return;
    try {
      data=await load();
      chart.setData(data.candles);
      render();
      sourceStatus.textContent =
        "REST · " +
        (ctx.venue||exchange+" spot") + " · " +
        new Date(data.fetchedAt).toLocaleString();
      if(!ctx.venue)document.querySelector("#scanUniverse").click();
    } catch {
      sourceStatus.textContent =
        "STALE · " +
        exchange +
        " · предыдущий снимок " +
        new Date(data.fetchedAt).toLocaleString();
    }
  }, 60000);
  addEventListener(
    "pagehide",
    () => {
      clearInterval(timer);
      chart.destroy();
    },
    { once: true },
  );
}
