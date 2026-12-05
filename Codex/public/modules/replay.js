import {
  content,
  ctx,
  fmt,
  esc,
  store,
  script,
  table,
  row,
} from "/workbench.js";
import { core, candles, metricCards, rangeControls } from "./pro-shared.js";
export async function mount() {
  const c = await core();
  await script("/structure-core.js");
  await script("/simulation-core.js");
  await script("/chart-engine.js");
  await MPChart.load();
  const data = await candles(),
    rows = data.candles.filter(
      (v) => v.time + c.TF[ctx.timeframe] <= Date.now() / 1000,
    );
  if (rows.length < 3) throw new Error("Недостаточно истории");
  let index = Math.min(60, rows.length - 1),
    timer = null,
    account = SimCore.account(),
    engine;
  content.innerHTML = `<section class="tool-panel"><h2>Market Replay · Simulation</h2><div class="tool-toolbar"><label>Начало <input id="date" type="datetime-local" step="60"></label><button id="start">Применить дату</button><button id="play">▶ Воспроизвести</button><button id="step">Следующая свеча</button><label>Скорость <select id="speed">${[1, 2, 5, 10, 20].map((v) => `<option>${v}</option>`).join("")}</select></label><label>Позиция <input id="seek" type="range" min="1" max="${rows.length - 1}" value="${index}"></label></div><div class="tool-toolbar"><label>Индикаторы <select id="indicator"><option value="">Нет</option>${["EMA", "SMA", "RSI", "MACD", "VWAP"].map((v) => `<option>${v}</option>`).join("")}</select></label><label><input id="smc" type="checkbox">Структура</label><button data-draw="cursor">Курсор</button><button data-draw="horizontal">Уровень</button><button data-draw="trend">Тренд</button><button data-draw="measure">Измерение</button><button id="undo">Undo</button><button id="full">Fullscreen</button></div><p id="replayStatus" class="tool-status"></p><div id="replayChart" class="tool-chart" style="height:60vh"></div><div class="tool-toolbar"><label>Размер base <input id="qty" type="number" min="0" step="any" value=".01"></label><button data-side="Long">Виртуальный Long</button><button data-side="Short">Виртуальный Short</button><button id="close">Закрыть позиции по следующей свече</button></div><div id="simPositions"></div><p class="tool-note">REST · ${esc(ctx.venue || ctx.exchange+" spot")} · ${esc(data.fetchedAt)}. Доступное окно ${new Date(rows[0].time * 1000).toLocaleString()} — ${new Date(rows.at(-1).time * 1000).toLocaleString()} (${rows.length} свечей, загруженное окно). ${ctx.venue?"Источник предоставляет последнее доступное окно.":"Другой диапазон можно загрузить в верхней панели (Binance/Bybit)."} Будущие свечи не передаются графику и алгоритмам. Перемотка назад сбрасывает виртуальный счёт, чтобы будущие сделки не переносились в прошлое. Рыночные виртуальные заявки исполняются на следующем open; в этой версии replay SL/TP не задаются. Комиссия 0.1% и slippage 0.05% на сторону; funding в симуляции не начисляется. Simulation счёт этого replay изолирован от live paper.</p></section>`;
  rangeControls(data);
  engine = MPChart.create(content.querySelector("#replayChart"));
  const el = (s) => content.querySelector(s);
  let closePending = false;
  function pause() {
    clearInterval(timer);
    timer = null;
    el("#play").textContent = "▶ Воспроизвести";
  }
  function render() {
    const shown = rows.slice(0, index + 1);
    engine.setData(shown);
    engine.setStructures(
      el("#smc").checked
        ? StructureCore.scan(shown, {
            seconds: c.TF[ctx.timeframe],
            now: (rows[index].time + c.TF[ctx.timeframe]) * 1000,
            timeframe: ctx.timeframe,
          }).events.filter(
            (e) =>
              ["BOS", "CHoCH", "FVG", "Order Block", "Compression"].includes(
                e.type,
              ) && e.status === "active",
          )
        : [],
    );
    el("#seek").value = index;
    el("#replayStatus").textContent =
      `REPLAY · ${new Date(rows[index].time * 1000).toLocaleString()} · C ${fmt(rows[index].close)} · свеча ${index + 1}/${rows.length} · balance ${fmt(account.balance)}`;
    el("#simPositions").innerHTML = table(
      ["Сторона", "Вход", "Размер", "Статус"],
      account.positions.map((p) =>
        row([p.side, fmt(p.entry), fmt(p.quantity, 6), "Simulation"]),
      ),
    );
  }
  function advance() {
    if (index >= rows.length - 1) {
      pause();
      return;
    }
    index++;
    const t = {
      asset: ctx.asset,
      exchange: ctx.exchange,
      price: rows[index].open,
      time: rows[index].time * 1000,
    };
    if (closePending) {
      for (const p of [...account.positions])
        SimCore.close(account, p.id, 1, t);
      closePending = false;
    }
    SimCore.tick(account, t);
    render();
  }
  function seek(to) {
    pause();
    if (to < index) {
      account = SimCore.account();
      closePending = false;
    }
    while (index < to) advance();
    index = to;
    render();
  }
  el("#date").value = new Date(rows[index].time * 1000)
    .toISOString()
    .slice(0, 16);
  el("#date").title = "UTC";
  el("#start").onclick = () => {
    const t = Date.parse(el("#date").value + "Z") / 1000;
    if (!Number.isFinite(t) || t < rows[0].time || t > rows.at(-1).time)
      return alert("Дата вне доступного окна; поле использует UTC");
    seek(rows.findIndex((v) => v.time >= t));
  };
  el("#play").onclick = () => {
    if (timer) return pause();
    timer = setInterval(advance, 1000 / +el("#speed").value);
    el("#play").textContent = "Ⅱ Пауза";
  };
  el("#speed").onchange = () => {
    if (timer) {
      pause();
      el("#play").click();
    }
  };
  el("#step").onclick = () => {
    pause();
    advance();
  };
  el("#seek").onchange = (e) => seek(+e.target.value);
  el("#indicator").onchange = (e) =>
    engine.indicators(e.target.value ? [e.target.value] : []);
  el("#smc").onchange = render;
  content
    .querySelectorAll("[data-draw]")
    .forEach((b) => (b.onclick = () => engine.setTool(b.dataset.draw)));
  el("#undo").onclick = () => engine.undo();
  el("#full").onclick = () => el("#replayChart").requestFullscreen?.();
  content.querySelectorAll("[data-side]").forEach(
    (b) =>
      (b.onclick = () => {
        try {
          SimCore.submit(account, {
            asset: ctx.asset,
            exchange: ctx.exchange,
            side: b.dataset.side,
            type: "market",
            quantity: +el("#qty").value,
            leverage: 1,
            feePct: 0.1,
            slippagePct: 0.05,
            time: (rows[index].time + c.TF[ctx.timeframe]) * 1000 - 1,
          });
          el("#replayStatus").textContent = "Ордер ожидает следующего open";
        } catch (e) {
          alert(e.message);
        }
      }),
  );
  el("#close").onclick = () => {
    closePending = true;
  };
  render();
  addEventListener(
    "pagehide",
    () => {
      pause();
      engine.destroy();
    },
    { once: true },
  );
}
