import {
  content,
  ctx,
  esc,
  fmt,
  store,
  table,
  row,
  script,
} from "/workbench.js";
import { core, metricCards } from "./pro-shared.js";
export async function mount() {
  const c = await core();
  let saved = store.get("risk-calculator", {
    deposit: 10000,
    riskPct: 1,
    entry: 100,
    stop: 95,
    take: 110,
    leverage: 1,
    feePct: 0.1,
    slippagePct: 0.05,
    side: "Long",
    model: "linear",
  });
  const plannerQuery=new URLSearchParams(location.search);
  let fromPlan=null;
  if(plannerQuery.get("planner")==="1"&&ctx.venue&&ctx.product){
    try{
      const pack=JSON.parse(sessionStorage.getItem("mp-planner-chart")||"null");
      const market=pack?.market, scenario=pack?.analysis?.scenarios?.[Number(plannerQuery.get("planIndex")||0)];
      const dir=scenario?.direction==="long"?1:scenario?.direction==="short"&&market?.type==="perp"?-1:0;
      const entry=dir===1?scenario?.entryHigh:scenario?.entryLow;
      const stop=scenario?.stop, targets=Array.isArray(scenario?.targets)?scenario.targets.slice(0,3):[];
      if(market?.venue===ctx.venue&&market?.product===ctx.product&&dir&&targets.length&&
          [entry,stop,...targets].every(n=>Number.isFinite(n)&&n>0)&&dir*(entry-stop)>0&&targets.every(t=>dir*(t-entry)>0)) {
        const baseStep=market.lot*market.multiplier;
        fromPlan={market,targets,step:Number.isFinite(baseStep)&&baseStep>0?baseStep:undefined};
        saved={...saved,entry,stop,take:targets[0],side:dir===1?"Long":"Short",model:"linear",leverage:1};
      }
    }catch{}
  }
  const unit=fromPlan&&/^[A-Z0-9]{1,12}$/.test(fromPlan.market.quote)?fromPlan.market.quote:"USD";
  content.innerHTML = `<section class="tool-panel"><h2>Position & Risk · расчёт, не ордер</h2>${fromPlan?'<p class="tool-note">Уровни AI Trade Planner: худшая граница входа, стоп и первая цель. Введите собственную комиссию и ожидаемое проскальзывание. Фактическая цена ликвидации не рассчитывается без параметров маржи.</p>':plannerQuery.get("planner")==="1"?'<p class="tool-note">Снимок сценария отсутствует. Вернитесь к анализу в этой вкладке.</p>':""}<form id="riskForm" class="tool-form">${Object.entries(
    {
      deposit: "Депозит "+unit,
      riskPct: "Риск %",
      entry: "Вход",
      stop: "Stop Loss",
      take: "Take Profit",
      leverage: "Плечо",
      feePct: "Taker комиссия на сторону %",
      slippagePct: "Slippage на сторону %",
    },
  )
    .map(
      ([k, t]) =>
        `<label>${t}<input name="${k}" type="number" step="any" min="0" value="${esc(saved[k])}"></label>`,
    )
    .join(
      "",
    )}<label>Направление<select name="side"><option>Long</option><option>Short</option></select></label><label>Модель<select name="model"><option value="linear">Linear · base coins</option><option value="inverse">Inverse · USD contracts</option></select></label><button>Рассчитать</button><button type="button" id="riskFromChart">Взять уровни графика</button><a href="/charts?${new URLSearchParams({ ...ctx, symbol: ctx.asset + (ctx.exchange === "kraken" ? "USD" : "USDT"), risk: "1" })}">Установить уровни на графике</a></form><p id="riskMessage" class="tool-status"></p></section><div id="riskResults" class="tool-grid"></div><section class="tool-panel"><h2>Risk Dashboard · виртуальный счёт</h2><div class="tool-toolbar"><label>Дневной лимит USD <input id="dailyRisk" type="number" min="0" value="${esc(store.get("risk-limits", { daily: 200, maxTrade: 2 }).daily)}"></label><label>Макс. риск сделки % <input id="tradeRisk" type="number" min="0" value="${esc(store.get("risk-limits", { daily: 200, maxTrade: 2 }).maxTrade)}"></label><button id="saveRiskLimits">Сохранить лимиты</button></div><div id="riskDashboard"></div></section><p class="tool-note">Linear: размер в монетах. Inverse: размер в USD-контрактах, PnL в монете пересчитывается по цене выхода. Комиссии и slippage включены с обеих сторон, размер округлён вниз: 1 контракт или 0.000001 монеты; это пользовательская модель, не биржевой lot-size. Изолированная liquidation price приблизительна: MMR 0,5%, без tier/ликвидационных комиссий и cross-margin. Одинаковые USD/USDT не конвертируются автоматически.</p>`;
  const f = document.querySelector("#riskForm");
  f.elements.side.value = saved.side;
  f.elements.model.value = saved.model;
  if(fromPlan){
    f.elements.model.disabled=true;
    // Keep explicit user-editable deposits/fees; the imported quote model and
    // spot leverage are not speculative contract settings.
    if(fromPlan.market.type==="spot"){f.elements.leverage.readOnly=true;f.elements.leverage.value="1";}
  }
  function render() {
    try {
      saved = Object.fromEntries(new FormData(f));
      for (const k of Object.keys(saved))
        if (!["side", "model"].includes(k)) saved[k] = +saved[k];
      const input=fromPlan?{...saved,model:"linear",step:fromPlan.step,
        leverage:fromPlan.market.type==="spot"?1:saved.leverage}:saved;
      const r=c.risk(input);
      if(!fromPlan)store.set("risk-calculator",saved);
      document.querySelector("#riskResults").innerHTML = metricCards({
        Количество: r.quantity,
        ["Стоимость "+unit]: r.notional,
        ["Маржа "+unit]: r.margin,
        "Потенц. убыток": r.loss,
        "Потенц. прибыль": r.profit,
        "R/R": r.rr,
        "Break-even": r.breakeven,
        "≈ Liquidation": fromPlan?null:r.liquidation,
        "Риск %": r.riskPct,
      })+(fromPlan?table(["Цель при полном выходе","Результат после издержек ("+unit+")","R/R после издержек"],
        fromPlan.targets.map(t=>{const at=c.risk({...input,take:t});return row([fmt(t,9),fmt(at.profit),fmt(at.rr,3)]);})): "");
      document.querySelector("#riskMessage").textContent = r.exceedsMargin
        ? "Предупреждение: требуется маржа больше депозита"
        : "Расчёт сохранён";
      const a = store.get("paper-account", {
          trades: [],
          positions: [],
          initial: 10000,
          balance: 10000,
        }),
        today = new Date().toISOString().slice(0, 10),
        day = a.trades
          .filter((t) => new Date(t.time).toISOString().startsWith(today))
          .reduce((s, t) => s + t.pnl, 0),
        openRisk = a.positions.reduce(
          (s, p) =>
            s + (p.stop ? Math.abs(p.entry - p.stop) * p.quantity : Infinity),
          0,
        ),
        limits = store.get("risk-limits", { daily: 200, maxTrade: 2 });
      document.querySelector("#riskDashboard").innerHTML = table(
        ["Показатель", "Значение"],
        [
          ["PnL сегодня", fmt(day)],
          [
            "Открытый риск",
            openRisk === Infinity ? "Не ограничен Stop Loss" : fmt(openRisk),
          ],
          [
            "Просадка от initial %",
            fmt(Math.max(0, ((a.initial - a.balance) / a.initial) * 100)),
          ],
          [
            "Правило на сделку",
            saved.riskPct <= limits.maxTrade ? "Соблюдено" : "ПРЕВЫШЕНО",
          ],
          ["Дневной лимит", -day <= limits.daily ? "Соблюдено" : "ПРЕВЫШЕН"],
        ].map(row),
      );
    } catch (e) {
      document.querySelector("#riskMessage").textContent = e.message;
    }
  }
  f.onsubmit = (e) => {
    e.preventDefault();
    render();
  };
  document.querySelector("#riskFromChart").onclick = () => {
    const levels = store.get("chart-risk-levels", {});
    if (levels.asset !== ctx.asset || levels.exchange !== ctx.exchange || (levels.venue||null)!==(ctx.venue||null)) {
      document.querySelector("#riskMessage").textContent =
        "Уровни относятся к другой паре/бирже или ещё не выбраны. Установите уровни на текущем графике.";
      return;
    }
    for (const k of ["entry", "stop", "take"])
      if (levels[k] > 0) f.elements[k].value = levels[k];
    render();
  };
  document.querySelector("#saveRiskLimits").onclick = () => {
    store.set("risk-limits", {
      daily: +document.querySelector("#dailyRisk").value,
      maxTrade: +document.querySelector("#tradeRisk").value,
    });
    render();
  };
  render();
}
