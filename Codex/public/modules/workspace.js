import {
  content,
  ctx,
  esc,
  fmt,
  store,
  script,
  api,
  table,
  row,
  link,
} from "/workbench.js";
import { core, candles, download } from "./pro-shared.js";
const types = ["chart", "volatility", "derivatives"],
  names = {
    chart: "График",
    volatility: "Волатильность",
    derivatives: "Деривативы",
  },
  presets = [
    "Scalping",
    "Intraday",
    "Swing Trading",
    "Market Overview",
    "Smart Money",
    "Order Flow",
    "Derivatives",
    "Custom Workspace",
  ];
function widget(type = "chart", asset = "BTC", tf = "1H") {
  return {
    id: crypto.randomUUID(),
    type,
    asset,
    tf,
    exchange: "kraken",
    width: 3,
    height: 300,
    hidden: false,
  };
}
function preset(name) {
  const tf =
    name === "Scalping" ? "1m" : name === "Swing Trading" ? "1D" : "1H";
  return {
    id: crypto.randomUUID(),
    name,
    widgets: [
      widget("chart", "BTC", tf),
      widget("chart", "ETH", tf),
      widget(name === "Derivatives" ? "derivatives" : "volatility", "SOL", tf),
    ],
  };
}
function validate(input) {
  if (!Array.isArray(input) || !input.length || input.length > 12)
    throw new Error("Нужно 1–12 пространств");
  return input.map((w) => {
    if (
      typeof w.name !== "string" ||
      !Array.isArray(w.widgets) ||
      w.widgets.length > 8
    )
      throw new Error("Неверная конфигурация");
    return {
      id: crypto.randomUUID(),
      name: w.name.slice(0, 60),
      widgets: w.widgets.map((v) => {
        if (
          !types.includes(v.type) ||
          !MPNav.assets.includes(v.asset) ||
          !["kraken", "binance", "bybit"].includes(v.exchange) ||
          !["1m", "5m", "15m", "30m", "1H", "4H", "12H", "1D", "1W"].includes(
            v.tf,
          )
        )
          throw new Error("Неизвестный инструмент");
        return {
          ...widget(v.type, v.asset, v.tf),
          exchange: v.exchange,
          width: [2, 3, 6].includes(v.width) ? v.width : 3,
          height: Math.min(800, Math.max(180, +v.height || 300)),
          hidden: !!v.hidden,
        };
      }),
    };
  });
}
export async function mount() {
  const c = await core();
  await script("/chart-engine.js");
  await script("/market-feed.js");
  await script("/structure-core.js");
  await MPChart.load();
  let layouts = store.get("workspaces", null);
  try {
    layouts = validate(layouts);
  } catch {
    layouts = [preset("Market Overview")];
  }
  let selected = Math.min(store.get("workspace-active", 0), layouts.length - 1),
    epoch = 0,
    cleanups = [],
    drag = null;
  function save() {
    store.set("workspaces", layouts);
    store.set("workspace-active", selected);
  }
  function teardown() {
    epoch++;
    cleanups.forEach((fn) => fn());
    cleanups = [];
  }
  function current() {
    return layouts[selected];
  }
  function render() {
    teardown();
    save();
    const token = epoch;
    content.innerHTML = `<div class="tool-toolbar"><label>Пространство <select id="workspaceSelect">${layouts.map((w, i) => `<option value="${i}" ${i === selected ? "selected" : ""}>${esc(w.name)}</option>`).join("")}</select></label><button id="rename">Переименовать</button><button id="copy">Копировать</button><button id="delete" ${layouts.length === 1 ? "disabled" : ""}>Удалить</button><label>Пресет <select id="preset">${presets.map((p) => `<option>${p}</option>`).join("")}</select></label><button id="create">Создать</button><button id="reset">Стандартное расположение</button><button id="export">Экспорт</button><label>Импорт JSON <input id="import" type="file" accept="application/json"></label></div><div class="tool-toolbar"><label>Добавить <select id="widgetType">${types.map((t) => `<option value="${t}">${names[t]}</option>`).join("")}</select></label><button id="add" ${current().widgets.length >= 8 ? "disabled" : ""}>Добавить виджет</button>${current()
      .widgets.filter((w) => w.hidden)
      .map(
        (w) =>
          `<button data-show="${w.id}">Вернуть ${names[w.type]} ${w.asset}</button>`,
      )
      .join(
        "",
      )}</div><p id="workspaceStatus" class="tool-note">Локальное сохранение · до 12 пространств / 8 виджетов. Заголовок перетаскивается; кнопки ↑↓ доступны с клавиатуры. Высоту графика можно менять за нижний правый угол. Пресеты задают начальные пары и интервалы; полноценные Order Flow / Smart Money открываются по ссылкам внутри виджета.</p><div class="pro-workspace">${current()
      .widgets.filter((w) => !w.hidden)
      .map(
        (w) =>
          `<section class="tool-panel pro-widget" data-widget="${w.id}" style="grid-column:span ${w.width}"><header class="tool-toolbar" draggable="true" data-drag="${w.id}"><strong>${names[w.type]}</strong><button data-move="-1" aria-label="Переместить вверх">↑</button><button data-move="1" aria-label="Переместить вниз">↓</button><button data-full aria-label="Полный экран">⛶</button><button data-hide aria-label="Скрыть">×</button><button data-remove aria-label="Удалить виджет">Удалить</button></header><div class="tool-toolbar"><select data-option="asset" aria-label="Актив">${MPNav.assets.map((a) => `<option ${a === w.asset ? "selected" : ""}>${a}</option>`).join("")}</select><select data-option="exchange" aria-label="Биржа">${["kraken", "binance", "bybit"].map((a) => `<option ${a === w.exchange ? "selected" : ""}>${a}</option>`).join("")}</select><select data-option="tf" aria-label="Интервал">${Object.keys(
            c.TF,
          )
            .map((a) => `<option ${a === w.tf ? "selected" : ""}>${a}</option>`)
            .join(
              "",
            )}</select><select data-option="width" aria-label="Ширина">${[2, 3, 6].map((a) => `<option value="${a}" ${a === w.width ? "selected" : ""}>${a}/6</option>`).join("")}</select></div><div class="widgetBody"></div><p class="widgetStatus tool-status">Загрузка…</p><a href="${link("/charts", w.asset, { exchange: w.exchange, timeframe: w.tf, symbol: w.asset + (w.exchange === "kraken" ? "USD" : "USDT") })}">График</a> · <a href="${link("/structure", w.asset, { exchange: w.exchange, timeframe: w.tf })}">Smart Money</a> · <a href="${link("/orderflow", w.asset, { exchange: w.exchange })}">Order Flow</a></section>`,
      )
      .join("")}</div>`;
    const el = (s) => content.querySelector(s);
    el("#workspaceSelect").onchange = (e) => {
      selected = +e.target.value;
      render();
    };
    el("#rename").onclick = () => {
      const n = prompt("Название", current().name);
      if (n?.trim()) {
        current().name = n.trim().slice(0, 60);
        render();
      }
    };
    el("#copy").onclick = () => {
      if (layouts.length >= 12) return alert("Лимит 12");
      const copy = validate([current()])[0];
      copy.name += " Copy";
      layouts.push(copy);
      selected = layouts.length - 1;
      render();
    };
    el("#delete").onclick = () => {
      layouts.splice(selected, 1);
      selected = 0;
      render();
    };
    el("#create").onclick = () => {
      if (layouts.length >= 12) return alert("Лимит 12");
      layouts.push(preset(el("#preset").value));
      selected = layouts.length - 1;
      render();
    };
    el("#reset").onclick = () => {
      current().widgets = preset("Market Overview").widgets;
      render();
    };
    el("#add").onclick = () => {
      current().widgets.push(
        widget(el("#widgetType").value, ctx.asset, ctx.timeframe),
      );
      render();
    };
    el("#export").onclick = () =>
      download("market-pulse-workspaces.json", {
        version: 1,
        workspaces: layouts,
      });
    el("#import").onchange = async (e) => {
      try {
        const file = e.target.files[0];
        if (!file || file.size > 1000000) throw new Error("Лимит 1МБ");
        const data = JSON.parse(await file.text());
        if (data.version !== 1) throw new Error("Версия");
        layouts = validate(data.workspaces);
        selected = 0;
        render();
      } catch (e) {
        alert(e.message);
      }
    };
    content.querySelectorAll("[data-show]").forEach(
      (b) =>
        (b.onclick = () => {
          current().widgets.find((w) => w.id === b.dataset.show).hidden = false;
          render();
        }),
    );
    for (const box of content.querySelectorAll("[data-widget]")) {
      const w = current().widgets.find((v) => v.id === box.dataset.widget),
        body = box.querySelector(".widgetBody"),
        status = box.querySelector(".widgetStatus");
      box.querySelectorAll("[data-option]").forEach(
        (input) =>
          (input.onchange = () => {
            w[input.dataset.option] =
              input.dataset.option === "width" ? +input.value : input.value;
            render();
          }),
      );
      box.querySelector("[data-hide]").onclick = () => {
        w.hidden = true;
        render();
      };
      box.querySelector("[data-remove]").onclick = () => {
        current().widgets = current().widgets.filter((x) => x !== w);
        render();
      };
      box.querySelector("[data-full]").onclick = () =>
        document.fullscreenElement
          ? document.exitFullscreen()
          : box
              .requestFullscreen?.()
              .catch((e) => (status.textContent = e.message));
      box.querySelectorAll("[data-move]").forEach(
        (b) =>
          (b.onclick = () => {
            const i = current().widgets.indexOf(w),
              j = i + +b.dataset.move;
            if (j >= 0 && j < current().widgets.length)
              [current().widgets[i], current().widgets[j]] = [
                current().widgets[j],
                current().widgets[i],
              ];
            render();
          }),
      );
      box.querySelector("[data-drag]").ondragstart = (e) => {
        drag = w.id;
        e.dataTransfer.setData("text/plain", w.id);
      };
      box.ondragover = (e) => e.preventDefault();
      box.ondrop = (e) => {
        e.preventDefault();
        if (!drag || drag === w.id) return;
        const a = current().widgets,
          i = a.findIndex((v) => v.id === drag),
          j = a.indexOf(w);
        if (i >= 0) {
          a.splice(j, 0, a.splice(i, 1)[0]);
          drag = null;
          render();
        }
      };
      if (w.type === "chart") {
        body.className += " tool-chart";
        body.style.height = w.height + "px";
        const chart = MPChart.create(body);
        const stop = MPFeed.start({
          exchange: w.exchange,
          symbol: w.asset + (w.exchange === "kraken" ? "USD" : "USDT"),
          timeframe: w.tf,
          onData: (rows) => {
            if (token !== epoch) return;
            chart.setData(rows);
            if (current().name === "Smart Money")
              chart.setStructures(
                StructureCore.scan(rows, {
                  seconds: c.TF[w.tf],
                  timeframe: w.tf,
                })
                  .events.filter(
                    (e) =>
                      ["BOS", "CHoCH", "FVG", "Order Block"].includes(e.type) &&
                      e.status === "active",
                  )
                  .slice(-30),
              );
          },
          onStatus: (kind, text) => {
            if (token === epoch) status.textContent = text;
          },
        });
        let timer;
        const ro = new ResizeObserver(() => {
          clearTimeout(timer);
          timer = setTimeout(() => {
            w.height = Math.max(180, Math.min(800, body.clientHeight));
            save();
          }, 300);
        });
        ro.observe(body);
        cleanups.push(() => {
          stop.stop();
          chart.destroy();
          ro.disconnect();
          clearTimeout(timer);
        });
      } else
        (async () => {
          try {
            if (w.type === "volatility") {
              const d = await candles(w.asset, w.tf, w.exchange);
              if (token !== epoch) return;
              const v = c.volatility(
                d.candles.filter(
                  (x) => x.time + c.TF[w.tf] <= Date.now() / 1000,
                ),
                c.TF[w.tf],
              );
              body.innerHTML = table(
                ["ATR %", "HV % год", "Volume / avg"],
                [row([fmt(v.atrPct), fmt(v.hv), fmt(v.volumeRatio)])],
              );
              status.textContent =
                "REST " +
                w.exchange +
                " · " +
                new Date(d.fetchedAt).toLocaleTimeString();
            } else {
              const d = await api("/api/lab/derivatives");
              if (token !== epoch) return;
              const r = d.rows.find((r) => r.asset === w.asset);
              body.innerHTML = table(
                ["OI USD", "Funding / hour"],
                [row([fmt(r?.oi * r?.price), fmt(r?.funding * 100, 5)])],
              );
              status.textContent =
                "REST · Hyperliquid perpetual USDC · " +
                new Date(d.time).toLocaleTimeString();
            }
          } catch (e) {
            if (token === epoch) status.textContent = "OFFLINE · " + e.message;
          }
        })();
    }
  }
  render();
  addEventListener("pagehide", teardown, { once: true });
}
