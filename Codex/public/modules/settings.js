import { content, store, esc } from "/workbench.js";
export async function mount() {
  const widgets = [
    ["radar", "Market Radar"],
    ["structure", "Smart Money"],
    ["liquidations", "Liquidations"],
    ["whales", "Whale Tracker"],
    ["arbitrage", "Арбитраж"],
    ["journal", "Журнал"],
  ];
  let layout = store.get(
      "home-widgets",
      widgets.map((x) => x[0]),
    ),
    hidden = store.get("hidden-widgets", []);
  content.innerHTML =
    '<section class="tool-panel"><h2>Главная страница</h2><p class="tool-note">Порядок компактных виджетов сохраняется в браузере. Графики и фирменный стиль не изменяются.</p><div id="widgetSettings"></div></section><section class="tool-panel"><h2>Локальные данные</h2><p class="tool-note">Настройки, избранное, уведомления и списки кошельков сохраняются в localStorage; журнал и скриншоты — в IndexedDB. Сервер не хранит личные данные. Экспорт журнала доступен в его разделе.</p><button id="resetTablePrefs">Сбросить настройки таблиц</button><button id="clearRecent">Очистить историю активов</button><p id="settingsStatus" class="tool-status"></p></section><section class="tool-panel"><h2>Покрытие источников</h2><p class="tool-note">Kraken/Binance/Bybit — spot OHLCV и сделки; Hyperliquid — perpetual USDC, позиции публичных адресов и OI/funding. OKX и Binance/Bybit perpetual — стаканы и funding для сравнения. Прямые ликвидации — Bybit linear, 5 активов. Официальные API могут ограничиваться по IP/региону. LIVE — WebSocket; REST — снимок; STALE — последняя сохранённая информация при потере связи; OFFLINE — нет доступных актуальных данных.</p><p class="tool-note">Бесплатный Render засыпает без трафика и очищает RAM после перезапуска. История стакана/ликвидаций ограничена и начинается с первого подписчика; круглосуточного сборщика и серверной базы нет.</p></section>';
  const render = () => {
    document.querySelector("#widgetSettings").innerHTML = layout
      .map(
        (id, i) =>
          `<div class="tool-toolbar"><label><input data-visible="${id}" type="checkbox" ${hidden.includes(id) ? "" : "checked"}>${esc(widgets.find((w) => w[0] === id)?.[1] || id)}</label><button data-up="${i}" ${i === 0 ? "disabled" : ""}>↑</button><button data-down="${i}" ${i === layout.length - 1 ? "disabled" : ""}>↓</button></div>`,
      )
      .join("");
    document.querySelectorAll("[data-visible]").forEach(
      (el) =>
        (el.onchange = () => {
          hidden = el.checked
            ? hidden.filter((x) => x !== el.dataset.visible)
            : [...new Set([...hidden, el.dataset.visible])];
          store.set("hidden-widgets", hidden);
        }),
    );
    document.querySelectorAll("[data-up],[data-down]").forEach(
      (b) =>
        (b.onclick = () => {
          const i = +(b.dataset.up ?? b.dataset.down),
            j = b.dataset.up !== undefined ? i - 1 : i + 1;
          [layout[i], layout[j]] = [layout[j], layout[i]];
          store.set("home-widgets", layout);
          render();
        }),
    );
  };
  render();
  document.querySelector("#resetTablePrefs").onclick = () => {
    for (const k of Object.keys(localStorage))
      if (k.startsWith("mp-table-")) localStorage.removeItem(k);
    document.querySelector("#settingsStatus").textContent =
      "Настройки таблиц сброшены";
  };
  document.querySelector("#clearRecent").onclick = () => {
    localStorage.removeItem("mp-recent-assets");
    document.querySelector("#settingsStatus").textContent =
      "История активов очищена";
  };
}
