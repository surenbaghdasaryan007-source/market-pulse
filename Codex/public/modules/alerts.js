import { content, ctx, esc, fmt, table, row, store, api } from "/workbench.js";
const labels = {
  algo: "Выраженность Algo Radar",
  price: "Цена spot",
  volume: "Объём закрытой свечи / среднее 20",
  oi: "Изменение OI % · Hyperliquid",
  funding: "Funding % / час · Hyperliquid",
  liquidations: "Наблюдаемые ликвидации USDT за 1м · Bybit",
  "large-trade": "Крупная сделка · котировка за 1м",
  BOS: "BOS",
  CHoCH: "CHoCH",
  MSS: "MSS",
  "Order Block": "Новый Order Block",
  "FVG Return": "Возврат в FVG",
  "FVG Filled": "Заполнение FVG",
  "OB Return": "Возврат в OB",
  "Zone Filled": "Заполнение зоны",
  "Structure Invalidated": "Инвалидация структуры",
  FVG: "FVG",
  "Liquidity Sweep": "Liquidity Sweep",
  Compression: "Compression",
  "Compression Breakout": "Выход из компрессии",
  position: "Абс. изменение размера позиции · HL",
  arbitrage: "Расчётный спред %",
};
export async function mount() {
  const unsupported = new Set(["algo","liquidations","large-trade","position","arbitrage"]);
  const hourlyOI = ["gate:perp","bybit:perp"];
  if(!hourlyOI.includes(ctx.venue))unsupported.add("oi");
  if(![...hourlyOI,"hyperliquid:perp","okx:perp","bitget:perp"].includes(ctx.venue))unsupported.add("funding");
  function label(type,venue) {
    if(venue && type==="funding")return "Последний расчёт Funding %";
    if(venue && type==="oi")return "Изменение OI за 1ч, %";
    return labels[type];
  }
  let conditions = [{ type: "price", op: ">=", value: 0 }];
  content.innerHTML = `<section class="tool-panel"><h2>Новое персональное правило</h2><div class="tool-toolbar"><label>Название <input id="alertName" placeholder="Мой сценарий" maxlength="100"></label><label>Объединение <select id="alertLogic"><option>AND</option><option>OR</option></select></label><label>Повтор не чаще, сек <input id="alertCooldown" type="number" min="10" value="300"></label></div><div id="conditionRows"></div><button id="addCondition">+ Условие</button><div class="tool-toolbar"><label><input id="alertBrowser" type="checkbox">Браузерное уведомление</label><button id="grantNotifications">Разрешить браузерные уведомления</button><label><input id="alertTelegram" type="checkbox">Telegram</label><label>Адрес кошелька для position <input id="alertWallet" placeholder="0x…" maxlength="42"></label></div><button id="saveAlert">Создать для ${esc(ctx.asset)} · ${esc(ctx.venue || ctx.exchange)} · ${ctx.timeframe}</button><p id="alertFormStatus" class="tool-status"></p></section><details class="tool-panel"><summary>Telegram · серверная интеграция</summary><p class="tool-note">В окружении сервера задайте TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID и ALERT_DELIVERY_KEY. Токен бота не вводится на сайте и не попадает в GitHub. Ключ доставки вводится здесь и хранится только до закрытия вкладки. Сервер отправляет только в заранее заданный chat_id, с общим лимитом 1 сообщение в минуту.</p><label>Ключ доставки <input id="deliveryKey" type="password" autocomplete="off"></label><button id="saveDelivery">Сохранить на время вкладки</button><p id="telegramStatus" class="tool-status"></p></details><h2>Активные правила</h2><div id="alertRules"></div><h2>История срабатываний</h2><div id="alertHistory"></div><p class="tool-note">Мониторинг работает, пока сайт открыт в видимой вкладке, с проверкой каждые 30с; это не круглосуточный сервис. Правила и история локальные. AND требует известных значений всех условий; отсутствие данных не считается нулём. До 12 активных правил. SMC отслеживает изменения между проверками; первая проверка только устанавливает исходное состояние. Старые события не рассылаются. Потоки начинают накапливаться при запуске мониторинга.</p>`;
  function conditionRender() {
    document.querySelector("#conditionRows").innerHTML = conditions
      .map(
        (c, i) =>
          `<div class="tool-toolbar"><select data-type="${i}" aria-label="Тип условия ${i + 1}">${Object.entries(labels).filter(([v])=>v!=="algo" && (!ctx.venue || !unsupported.has(v)))
            .map(
              ([v]) =>
                `<option value="${v}" ${v === c.type ? "selected" : ""}>${label(v,ctx.venue)}</option>`,
            )
            .join(
              "",
            )}</select><select data-op="${i}" aria-label="Оператор ${i + 1}">${[">=", "<=", ">", "<", "exists"].map((op) => `<option ${op === c.op ? "selected" : ""}>${esc(op)}</option>`).join("")}</select><input data-value="${i}" type="number" step="any" value="${c.value}" aria-label="Порог ${i + 1}"><button data-delete-condition="${i}" aria-label="Удалить условие ${i + 1}">×</button></div>`,
      )
      .join("");
    document.querySelectorAll("[data-type],[data-op],[data-value]").forEach(
      (el) =>
        (el.onchange = () => {
          const i = +(el.dataset.type ?? el.dataset.op ?? el.dataset.value);
          conditions[i][
            el.dataset.type !== undefined
              ? "type"
              : el.dataset.op !== undefined
                ? "op"
                : "value"
          ] = el.dataset.value !== undefined ? +el.value : el.value;
          if (
            el.dataset.type !== undefined &&
            [
              "BOS",
              "CHoCH",
              "FVG",
              "Liquidity Sweep",
              "Compression",
              "MSS",
              "Order Block",
              "FVG Return",
              "FVG Filled",
              "OB Return",
              "Zone Filled",
              "Structure Invalidated",
              "Compression Breakout",
            ].includes(el.value)
          ) {
            conditions[i].op = "exists";
            conditionRender();
          }
        }),
    );
    document.querySelectorAll("[data-delete-condition]").forEach(
      (el) =>
        (el.onclick = () => {
          conditions.splice(+el.dataset.deleteCondition, 1);
          conditionRender();
        }),
    );
  }
  conditionRender();
  document.querySelector("#addCondition").onclick = () => {
    if (conditions.length < 6) {
      conditions.push({ type: "volume", op: ">=", value: 2 });
      conditionRender();
    }
  };
  document.querySelector("#saveAlert").onclick = () => {
    const rules = store.get("alerts", []);
    if (rules.length >= 12) {
      document.querySelector("#alertFormStatus").textContent =
        "Лимит 12 правил";
      return;
    }
    if (!conditions.length) return;
    rules.push({
      id: crypto.randomUUID(),
      name:
        document.querySelector("#alertName").value.trim() ||
        "Сценарий " + ctx.asset,
      asset: ctx.asset,
      ...(ctx.venue ? {venue:ctx.venue,product:ctx.product} : {}),
      exchange: ctx.exchange,
      timeframe: ctx.timeframe,
      conditions: structuredClone(conditions),
      logic: document.querySelector("#alertLogic").value,
      cooldown: Math.max(
        10,
        +document.querySelector("#alertCooldown").value || 300,
      ),
      browser: document.querySelector("#alertBrowser").checked,
      telegram: document.querySelector("#alertTelegram").checked,
      wallet: document.querySelector("#alertWallet").value.trim(),
      enabled: true,
      pausedUntil: 0,
      lastTriggered: 0,
    });
    store.set("alerts", rules);
    document.querySelector("#alertFormStatus").textContent =
      "Правило сохранено; монитор проверит его в течение 30с";
    render();
  };
  document.querySelector("#grantNotifications").onclick = async () => {
    document.querySelector("#alertFormStatus").textContent =
      "Notification" in window
        ? await Notification.requestPermission()
        : "Браузер не поддерживает уведомления";
  };
  document.querySelector("#saveDelivery").onclick = () => {
    sessionStorage.setItem(
      "mp-delivery-key",
      document.querySelector("#deliveryKey").value,
    );
    document.querySelector("#deliveryKey").value = "";
    document.querySelector("#telegramStatus").textContent =
      "Ключ сохранён в сессии вкладки";
  };
  api("/api/lab/telegram-status")
    .then(
      (d) =>
        (document.querySelector("#telegramStatus").textContent = d.configured
          ? "Сервер настроен"
          : "Сервер не настроен · требуются переменные окружения"),
    )
    .catch(() => {});
  function render() {
    const rules = store.get("alerts", []),
      health = store.get("alert-health", {});
    document.querySelector("#alertRules").innerHTML = table(
      ["Правило", "Контекст", "Условия", "Статус", "Управление"],
      rules.map((r) =>
        row([
          esc(r.name),
          esc(`${r.asset} ${r.exchange} ${r.timeframe}`),
          esc(
            r.conditions
              .map((c) => `${label(c.type,r.venue)} ${c.op} ${c.value}`)
              .join(" " + r.logic + " "),
          ),
          esc(
            r.enabled === false
              ? "Выключено"
              : r.pausedUntil > Date.now()
                ? "Пауза"
                : health[r.id]?.failures?.length
                  ? "Часть данных OFFLINE"
                  : "Активно",
          ) +
            `<details><summary>Последняя проверка</summary><pre>${esc(JSON.stringify(health[r.id] || "Ещё не проверялось", null, 2))}</pre></details>`,
          `<button data-toggle-rule="${r.id}">${r.enabled === false ? "Включить" : "Выключить"}</button><button data-pause-rule="${r.id}">Пауза 1ч</button><button data-remove-rule="${r.id}">Удалить</button>`,
        ]),
      ),
    );
    document
      .querySelectorAll(
        "[data-toggle-rule],[data-pause-rule],[data-remove-rule]",
      )
      .forEach(
        (b) =>
          (b.onclick = () => {
            let rows = store.get("alerts", []);
            const id =
                b.dataset.toggleRule ||
                b.dataset.pauseRule ||
                b.dataset.removeRule,
              r = rows.find((x) => x.id === id);
            if (b.dataset.removeRule) rows = rows.filter((x) => x.id !== id);
            else if (b.dataset.pauseRule) r.pausedUntil = Date.now() + 3600000;
            else {
              r.enabled = r.enabled === false;
              r.pausedUntil = 0;
            }
            store.set("alerts", rows);
            render();
          }),
      );
    document.querySelector("#alertHistory").innerHTML = table(
      ["Время", "Правило", "Актив", "Метрики", "Telegram"],
      store
        .get("alert-history", [])
        .slice(0, 100)
        .map((h) =>
          row([
            new Date(h.time).toLocaleString(),
            esc(h.rule),
            esc(h.asset),
            esc(JSON.stringify(h.metrics)),
            esc(h.telegram || "—"),
          ]),
        ),
    );
  }
  render();
  const timer = setInterval(render, 5000);
  addEventListener("pagehide", () => clearInterval(timer), { once: true });
}
