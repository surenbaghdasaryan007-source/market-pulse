import {
  content,
  ctx,
  esc,
  fmt,
  store,
  script,
  table,
  row,
} from "/workbench.js";
import { core, equitySVG, download } from "./pro-shared.js";
export async function mount() {
  const c = await core();
  await script("/structure-core.js");
  await script("/simulation-core.js");
  await script("/data-client.js");
  let a = store.get("paper-account", null);
  if (
    !a ||
    !Array.isArray(a.orders) ||
    !Array.isArray(a.positions) ||
    !Array.isArray(a.trades) ||
    !(a.initial > 0) ||
    !Number.isFinite(a.balance)
  )
    a = SimCore.account();
  const quotes = new Map(),
    stops = new Map();
  let lastPaint = 0;
  content.innerHTML = `<section class="tool-panel"><h2>Paper Trading · SIMULATION</h2><div class="tool-toolbar"><label>Новый виртуальный депозит <input id="deposit" type="number" value="10000" min="1"></label><button id="reset">Сбросить Simulation счёт</button><button id="export">Экспорт JSON</button><button id="journal">Перенести закрытые сделки в журнал</button></div><form id="orderForm" class="tool-form"><label>Направление <select name="side"><option>Long</option><option>Short</option></select></label><label>Тип <select name="type"><option value="market">Market</option><option value="limit">Limit</option><option value="stop">Stop</option></select></label>${Object.entries(
    {
      quantity: ["Размер base", 0.01],
      price: ["Limit/Stop цена", 0],
      stop: ["Stop Loss (0 = off)", 0],
      take: ["Take Profit (0 = off)", 0],
      leverage: ["Плечо", 1],
      feePct: ["Комиссия % / сторона", 0.1],
      slippagePct: ["Slippage % / сторона", 0.05],
    },
  )
    .map(
      ([k, [t, v]]) =>
        `<label>${t}<input name="${k}" type="number" min="0" step="any" value="${v}"></label>`,
    )
    .join(
      "",
    )}<button>Создать виртуальный ордер</button></form><p id="paperStatus" class="tool-status"></p></section><div id="paperBalance" class="tool-grid"></div><div id="paperPositions"></div><h2>Ордеры</h2><div id="paperOrders"></div><h2>Закрытые сделки</h2><div id="paperTrades"></div><div id="paperCurve"></div><p class="tool-note">Только локальная симуляция, реальные биржевые ордеры не отправляются. Исполнение — следующий полученный публичный trade после создания заявки, плюс пользовательский slippage; это приближение, не настоящий order book fill. Limit не исполняется хуже лимита. SL/TP и приблизительная isolated ликвидация проверяются по новым trade ticks. Комиссии учитываются с обеих сторон, funding недоступен (spot источник). Мониторинг работает только при открытом разделе; за время закрытия страницы и разрывов данных исполнение не восстанавливается. Не более 5 общих подписок по активам. Частичное закрытие требует свежего trade ≤15с. Кривая баланса — по закрытым сделкам; margin и цены ликвидации приблизительны.</p>`;
  const el = (s) => content.querySelector(s);
  function save() {
    store.set("paper-account", a);
  }
  function key(asset, exchange) {
    return exchange + ":" + asset;
  }
  function sync() {
    const wanted = new Map([
      [
        key(ctx.asset, ctx.exchange),
        { asset: ctx.asset, exchange: ctx.exchange },
      ],
      ...[
        ...a.positions,
        ...a.orders.filter((o) => o.status === "pending"),
      ].map((p) => [key(p.asset, p.exchange), p]),
    ]);
    for (const [k, stop] of stops)
      if (!wanted.has(k)) {
        stop();
        stops.delete(k);
      }
    for (const [k, p] of wanted)
      if (!stops.has(k) && ["kraken", "binance", "bybit"].includes(p.exchange))
        stops.set(
          k,
          MPData.subscribe(
            { exchange: p.exchange, asset: p.asset, kind: "trades" },
            (state) => {
              el("#paperStatus").textContent =
                state.status +
                " · " +
                state.exchange +
                " " +
                state.asset +
                " · " +
                (state.lastAt
                  ? new Date(state.lastAt).toLocaleTimeString()
                  : "ожидание сделки");
              const prev = quotes.get(k)?.time || 0,
                rows = (state.rows || [])
                  .filter((t) => t.time > prev && t.time > Date.now() - 15000)
                  .sort((a, b) => a.time - b.time);
              for (const t of rows) {
                const tick = {
                  price: t.price,
                  time: t.time,
                  asset: p.asset,
                  exchange: p.exchange,
                };
                quotes.set(k, tick);
                SimCore.tick(a, tick);
              }
              save();
              if (Date.now() - lastPaint > 1000) {
                lastPaint = Date.now();
                render();
              }
            },
          ),
        );
  }
  function render() {
    let unrealized = 0;
    for (const p of a.positions) {
      const q = quotes.get(key(p.asset, p.exchange));
      if (q && Date.now() - q.time <= 15000)
        unrealized +=
          (q.price - p.entry) * p.quantity * (p.side === "Long" ? 1 : -1);
    }
    const used = a.positions.reduce(
      (s, p) => s + (p.entry * p.quantity) / p.leverage,
      0,
    );
    el("#paperBalance").innerHTML = [
      ["Balance", a.balance],
      ["Unrealized · только свежие", unrealized],
      ["Margin used", used],
      ["Free balance (approx)", a.balance - used],
    ]
      .map(
        ([t, v]) =>
          `<div class="tool-panel">${t}<div class="tool-metric">${fmt(v)} ${(a.exchange || ctx.exchange) === "kraken" ? "USD" : "USDT"}</div></div>`,
      )
      .join("");
    el("#paperPositions").innerHTML = table(
      [
        "Актив / биржа",
        "Side",
        "Вход",
        "Size",
        "SL / TP",
        "≈ Liquidation",
        "Unrealized",
        "Действия",
      ],
      a.positions.map((p) => {
        const q = quotes.get(key(p.asset, p.exchange)),
          fresh = q && Date.now() - q.time <= 15000;
        return row([
          esc(p.asset + " / " + p.exchange),
          p.side,
          fmt(p.entry),
          fmt(p.quantity, 6),
          fmt(p.stop) + " / " + fmt(p.take),
          fmt(c.liquidation(p.entry, p.leverage, p.side)),
          fresh
            ? fmt(
                (q.price - p.entry) * p.quantity * (p.side === "Long" ? 1 : -1),
              )
            : "STALE",
          `<button data-close="${p.id}" data-fraction=".5" ${fresh ? "" : "disabled"}>Закрыть 50%</button><button data-close="${p.id}" data-fraction="1" ${fresh ? "" : "disabled"}>Закрыть</button>`,
        ]);
      }),
    );
    el("#paperOrders").innerHTML = table(
      ["Создан", "Актив / биржа", "Тип", "Side", "Size", "Цена", "Статус"],
      a.orders
        .slice(-100)
        .reverse()
        .map((o) =>
          row([
            new Date(o.time).toLocaleString(),
            esc(o.asset + " " + o.exchange),
            o.type,
            o.side,
            fmt(o.quantity, 6),
            fmt(o.fillPrice || o.price),
            esc(o.status) +
              (o.status === "pending"
                ? ` <button data-cancel="${o.id}">Отменить</button>`
                : o.reason
                  ? " " + esc(o.reason)
                  : ""),
          ]),
        ),
    );
    el("#paperTrades").innerHTML = table(
      ["Дата", "Актив", "Side", "Вход / выход", "PnL", "Комиссии", "Причина"],
      a.trades
        .slice(-100)
        .reverse()
        .map((t) =>
          row([
            new Date(t.time).toLocaleString(),
            esc(t.asset),
            t.side,
            fmt(t.entry) + " / " + fmt(t.exit),
            fmt(t.pnl),
            fmt(t.fees),
            esc(t.reason),
          ]),
        ),
    );
    el("#paperCurve").innerHTML = equitySVG(a.curve);
    content.querySelectorAll("[data-close]").forEach(
      (b) =>
        (b.onclick = () => {
          const p = a.positions.find((p) => p.id === b.dataset.close),
            q = quotes.get(key(p.asset, p.exchange));
          if (!q || Date.now() - q.time > 15000) return;
          SimCore.close(a, p.id, +b.dataset.fraction, q);
          save();
          render();
          sync();
        }),
    );
    content.querySelectorAll("[data-cancel]").forEach(
      (b) =>
        (b.onclick = () => {
          a.orders.find((o) => o.id === b.dataset.cancel).status = "cancelled";
          save();
          render();
          sync();
        }),
    );
  }
  el("#orderForm").onsubmit = (e) => {
    e.preventDefault();
    try {
      const f = Object.fromEntries(new FormData(e.target));
      for (const k of Object.keys(f))
        if (!["side", "type"].includes(k)) f[k] = +f[k];
      if (!["kraken", "binance", "bybit"].includes(ctx.exchange))
        throw new Error("Выберите поддерживаемую spot-биржу");
      if (
        [...a.positions, ...a.orders].some(
          (p) =>
            p.exchange !== ctx.exchange &&
            (p.status === "pending" || a.positions.includes(p)),
        )
      )
        throw new Error(
          "Счёт не смешивает USD и USDT разных бирж. Закройте позиции/отмените ордера или сбросьте счёт для смены биржи",
        );
      if (!f.stop) delete f.stop;
      if (!f.take) delete f.take;
      SimCore.submit(a, {
        ...f,
        asset: ctx.asset,
        exchange: ctx.exchange,
        time: Date.now(),
      });
      save();
      render();
      sync();
      el("#paperStatus").textContent =
        "Ордер ожидает следующей публичной сделки";
    } catch (e) {
      el("#paperStatus").textContent = e.message;
    }
  };
  el("#reset").onclick = () => {
    try {
      if (
        !confirm(
          "Сбросить локальный виртуальный счёт и историю? Экспортируйте данные перед сбросом.",
        )
      )
        return;
      a = SimCore.account(+el("#deposit").value);
      save();
      render();
      sync();
    } catch (e) {
      alert(e.message);
    }
  };
  el("#export").onclick = () =>
    download("market-pulse-paper.json", { version: 1, account: a });
  el("#journal").onclick = async () => {
    try {
      await script("/journal-core.js");
      const db = await new Promise((resolve, reject) => {
        const r = indexedDB.open("market-pulse-private", 1);
        r.onupgradeneeded = () =>
          r.result.createObjectStore("trades", { keyPath: "id" });
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
      await new Promise((resolve, reject) => {
        const tx = db.transaction("trades", "readwrite"),
          s = tx.objectStore("trades");
        for (const t of a.trades)
          s.put(
            JournalCore.trade({
              id: "paper:" + t.id + ":" + t.opened,
              asset: t.asset,
              exchange: t.exchange + " · Simulation",
              side: t.side,
              entry: t.entry,
              exit: t.exit,
              size: t.quantity,
              fees: t.fees,
              opened: new Date(t.opened).toISOString(),
              closed: new Date(t.time).toISOString(),
              quote: t.exchange === "kraken" ? "USD" : "USDT",
              strategy: "Paper Trading",
              notes: "Simulation · " + t.reason,
            }),
          );
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      db.close();
      el("#paperStatus").textContent =
        "Закрытые Simulation сделки перенесены в журнал; повторный импорт обновляет те же ID.";
    } catch (e) {
      el("#paperStatus").textContent = e.message;
    }
  };
  render();
  sync();
  addEventListener(
    "pagehide",
    () => {
      stops.forEach((s) => s());
      save();
    },
    { once: true },
  );
}
