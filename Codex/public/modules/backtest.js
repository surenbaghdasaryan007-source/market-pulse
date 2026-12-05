import {
  content,
  ctx,
  esc,
  fmt,
  script,
  store,
  table,
  row,
} from "/workbench.js";
import {
  core,
  candles,
  metricCards,
  equitySVG,
  download,
  rangeControls,
} from "./pro-shared.js";
const types = [
  "EMA",
  "SMA",
  "RSI",
  "MACD",
  "VWAP",
  "BOS",
  "CHoCH",
  "MSS",
  "FVG",
  "Order Block",
  "Liquidity Sweep",
  "Compression",
  "Volume Spike",
];
export async function mount() {
  const c = await core();
  await script("/structure-core.js");
  await script("/simulation-core.js");
  content.innerHTML = `<section class="tool-panel"><h2>Backtesting · Simulation / Spot OHLCV</h2><form id="testForm"><div class="tool-form">${Object.entries(
    {
      capital: ["Депозит", 10000],
      quantity: ["Размер base", 0.01],
      stopPct: ["Stop %", 2],
      takePct: ["Take %", 4],
      trailingPct: ["Trailing % (0 = off)", 0],
      leverage: ["Плечо (модель)", 1],
      feePct: ["Комиссия % / сторона", 0.1],
      slippagePct: ["Slippage % / сторона", 0.05],
    },
  )
    .map(
      ([k, [name, value]]) =>
        `<label>${name}<input name="${k}" type="number" min="0" step="any" value="${value}" required></label>`,
    )
    .join(
      "",
    )}<label>Сторона <select name="side"><option>Long</option><option>Short</option></select></label></div><h3>Вход</h3><label>Объединить <select name="join"><option>AND</option><option>OR</option></select></label><div id="entryRules"></div><button type="button" id="addEntry">Добавить условие входа</button><h3>Выход</h3><label>Объединить <select name="exitJoin"><option>AND</option><option>OR</option></select></label><div id="exitRules"></div><button type="button" id="addExit">Добавить условие выхода</button><button id="runTest">Тестировать</button></form><p id="testStatus" class="tool-status"></p></section><div id="testMetrics" class="tool-grid"></div><div id="testCurve"></div><div id="testTrades"></div><div id="testMonthly"></div><button id="export" hidden>Экспорт результата JSON</button><p class="tool-note">Сигнал считается на закрытии свечи; вход и выход по условию — следующий open. SL/TP исполняются по диапазону OHLC: при касании обоих выбран stop, gap за stop — по open. Trailing меняется только после обработки свечи. Издержки с обеих сторон; лимит биржевой глубины, очереди, funding и точная margin tier-модель недоступны. Плечо — синтетическая isolated-модель поверх spot-истории, не backtest perpetual. Открытые на конце позиции не закрываются искусственно и не входят в закрытый PnL. Sharpe — не annualized trade-return statistic. Equity curve и DD по закрытым сделкам, внутрисвечная equity не восстанавливается. До 5000 реальных свечей при выборе исторического диапазона, это ограниченная выборка.</p>`;
  rangeControls();
  const el = (s) => content.querySelector(s);
  function add(target, type = "EMA") {
    if (el(target).children.length >= 6) return;
    const d = document.createElement("div");
    d.className = "tool-toolbar";
    d.innerHTML = `<select data-type aria-label="Условие">${types.map((t) => `<option ${t === type ? "selected" : ""}>${t}</option>`).join("")}</select><select data-direction aria-label="Направление"><option value="bull">Bull / выше</option><option value="bear">Bear / ниже</option></select><label>Период <input data-period type="number" min="2" max="200" value="20"></label><label>Порог RSI / volume× <input data-threshold type="number" step="any" value="50"></label><button type="button">×</button>`;
    d.querySelector("button").onclick = () => d.remove();
    el(target).append(d);
  }
  add("#entryRules");
  el("#addEntry").onclick = () => add("#entryRules");
  el("#addExit").onclick = () => add("#exitRules", "RSI");
  let result, worker;
  addEventListener("pagehide", () => worker?.terminate(), { once: true });
  const read = (target) =>
    [...el(target).children].map((d) => ({
      type: d.querySelector("[data-type]").value,
      direction: d.querySelector("[data-direction]").value,
      period: +d.querySelector("[data-period]").value,
      threshold: +d.querySelector("[data-threshold]").value,
    }));
  el("#testForm").onsubmit = async (e) => {
    e.preventDefault();
    el("#runTest").disabled = true;
    el("#testStatus").textContent = "Загрузка реальной истории…";
    try {
      const d = await candles(),
        options = Object.fromEntries(new FormData(e.target));
      for (const k of Object.keys(options))
        if (!["side", "join", "exitJoin"].includes(k)) options[k] = +options[k];
      Object.assign(options, {
        asset: ctx.asset,
        exchange: ctx.exchange,
        seconds: c.TF[ctx.timeframe],
        conditions: read("#entryRules"),
        exitConditions: read("#exitRules"),
      });
      el("#testStatus").textContent = "Расчёт…";
      await new Promise(requestAnimationFrame);
      const response = await new Promise((resolve, reject) => {
        worker = new Worker("/backtest-worker.js");
        worker.onmessage = (e) => {
          worker.terminate();
          worker = null;
          e.data.error ? reject(new Error(e.data.error)) : resolve(e.data);
        };
        worker.onerror = (e) => {
          worker.terminate();
          worker = null;
          reject(new Error(e.message));
        };
        worker.postMessage({
          rows: d.candles.filter(
            (v) => v.time + c.TF[ctx.timeframe] <= Date.now() / 1000,
          ),
          options,
        });
      });
      result = response.result;
      result.durationMs = response.durationMs;
      const m = result.metrics;
      el("#testMetrics").innerHTML = metricCards({
        Сделок: m.count,
        "Win Rate %": m.winrate,
        "Profit Factor": m.profitFactor,
        "Net PnL": m.pnl,
        "ROI %": m.roi,
        "Max DD % (closed)": m.drawdownPct,
        Expectancy: m.expectancy,
        "Trade Sharpe": m.sharpe,
        "Средний R": m.averageRR,
        "Win streak": m.winStreak,
        "Loss streak": m.lossStreak,
      });
      el("#testCurve").innerHTML = equitySVG(m.curve);
      el("#testTrades").innerHTML = table(
        [
          "Дата",
          "Сторона",
          "Вход",
          "Выход",
          "Size",
          "Комиссии",
          "PnL",
          "Причина",
        ],
        result.trades.map((t) =>
          row([
            new Date(t.time).toLocaleString(),
            t.side,
            fmt(t.entry),
            fmt(t.exit),
            fmt(t.quantity, 6),
            fmt(t.fees),
            fmt(t.pnl),
            esc(t.reason),
          ]),
        ),
      );
      el("#testMonthly").innerHTML = table(
        ["Месяц UTC", "PnL", "% initial"],
        Object.entries(m.monthly).map(([month, pnl]) =>
          row([month, fmt(pnl), fmt((pnl / result.initial) * 100)]),
        ),
      );
      el("#testStatus").textContent =
        `REST ${ctx.exchange} · ${d.fetchedAt} · ${d.candles.length} candles · открытых позиций ${result.openPositions} · funding Unavailable · worker ${result.durationMs}ms`;
      el("#export").hidden = false;
    } catch (e) {
      el("#testStatus").textContent = e.message;
    } finally {
      el("#runTest").disabled = false;
    }
  };
  el("#export").onclick = () => download("market-pulse-backtest.json", result);
}
