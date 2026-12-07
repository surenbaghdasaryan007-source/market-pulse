import { content, store, esc } from "/workbench.js";
import { download } from "./pro-shared.js";
export async function mount() {
  content.innerHTML = `<section class="tool-panel"><h2>Рабочее пространство</h2><p>Расположение виджетов настраивается в <a href="/workspace">Custom Workspace</a>. Главная страница сохраняет текущий дизайн.</p><label>Плотность аналитических таблиц <select id="density"><option value="comfortable">Обычная</option><option value="compact">Компактная</option></select></label><button id="resetTablePrefs">Сбросить настройки таблиц</button><button id="clearRecent">Очистить историю активов</button></section><section class="tool-panel"><h2>Горячие клавиши</h2><p class="tool-note">Ctrl/Cmd+K — существующий Command Center. Дополнительные клавиши: только одиночные латинские буквы без Ctrl/Alt/Shift; не работают в полях ввода и открытых диалогах.</p><form id="hotkeyForm" class="tool-toolbar"><label>Клавиша <input id="key" pattern="[a-zA-Z]" maxlength="1" required></label><label>Раздел <select id="keyRoute">${MPNav.items
    .filter((i) => !i[2].includes("#") && !i[2].includes("?"))
    .map((i) => `<option value="${i[2]}">${esc(i[1])}</option>`)
    .join(
      "",
    )}</select></label><button>Назначить</button><button id="clearKeys" type="button">Сбросить клавиши</button></form><p id="keys"></p></section><section class="tool-panel"><h2>Переносимые настройки</h2><p class="tool-note">JSON содержит ваши локальные настройки и списки. Храните файл конфиденциально. Торговый журнал и скриншоты экспортируются отдельно в разделе журнала. Аккаунта и облачной синхронизации нет.</p><button id="backup">Экспорт настроек</button><label>Импорт JSON <input id="restore" type="file" accept="application/json"></label><p id="settingsStatus" class="tool-status"></p></section><section class="tool-panel"><h2>Приложение и источники</h2><button id="update">Проверить обновление приложения</button><p>На Android/Chrome используйте меню браузера → Установить приложение. Офлайн доступна информационная страница; котировки и API не кэшируются как Live.</p><p><a href="/data-health">Data Health · диагностика данных</a> показывает реальные подключённые потоки. Free Render засыпает без трафика, история RAM теряется при перезапуске. Не является круглосуточным сборщиком.</p></section><details class="tool-panel"><summary>Последние команды</summary><ol>${store
    .get("command-history", [])
    .map((x) => `<li>${esc(x)}</li>`)
    .join("")}</ol></details>`;
  const sounds = document.createElement("section");
  sounds.className = "tool-panel";
  sounds.innerHTML =
    '<h2>Звук уведомлений</h2><label><input id="alertSound" type="checkbox"> Включить звук срабатываний</label><label>Громкость <input id="alertVolume" type="range" min=".01" max=".5" step=".01" value=".08"></label><button id="testAlertSound">Проверить звук</button><p class="tool-note">Браузер может требовать взаимодействия со страницей. Не заменяет уведомления и работает только в открытом сайте.</p>';
  content.append(sounds);
  const sound = store.get("alert-sound", { enabled: false, volume: 0.08 });
  sounds.querySelector("#alertSound").checked = !!sound.enabled;
  sounds.querySelector("#alertVolume").value = sound.volume || 0.08;
  const soundSave = () =>
    store.set("alert-sound", {
      enabled: sounds.querySelector("#alertSound").checked,
      volume: +sounds.querySelector("#alertVolume").value,
    });
  sounds.querySelector("#alertSound").onchange = sounds.querySelector(
    "#alertVolume",
  ).onchange = soundSave;
  sounds.querySelector("#testAlertSound").onclick = async () => {
    sounds.querySelector("#alertSound").checked = true;
    soundSave();
    await window.MPSound?.unlock();
    window.MPSound?.play();
  };
  const el = (s) => content.querySelector(s),
    message = (t) => (el("#settingsStatus").textContent = t);
  el("#density").value = store.get("density", "comfortable");
  el("#density").onchange = (e) => {
    store.set("density", e.target.value);
    document.body.dataset.density = e.target.value;
  };
  function keys() {
    el("#keys").textContent =
      Object.entries(store.get("hotkeys", {}))
        .map(([key, route]) => key + " → " + route)
        .join(" · ") || "Не назначены";
  }
  keys();
  el("#hotkeyForm").onsubmit = (e) => {
    e.preventDefault();
    store.set("hotkeys", {
      ...store.get("hotkeys", {}),
      [el("#key").value.toLowerCase()]: el("#keyRoute").value,
    });
    keys();
  };
  el("#clearKeys").onclick = () => {
    store.set("hotkeys", {});
    keys();
  };
  el("#resetTablePrefs").onclick = () => {
    Object.keys(localStorage)
      .filter((k) => k.startsWith("mp-table-"))
      .forEach((k) => localStorage.removeItem(k));
    message("Настройки таблиц сброшены");
  };
  el("#clearRecent").onclick = () => {
    localStorage.removeItem("mp-recent-assets");
    message("История очищена");
  };
  const allowed =
    /^mp-(density|alert-sound|hotkeys|terminal|context|chart-structures|smc-display|structure-rules|workspaces|workspace-active|watchlists|favorite-assets|favorites|pinned-sections|restored-categories|risk-calculator|risk-limits|radar-rules|radar-filters|table-[a-zA-Z0-9_-]+)$/;
  el("#backup").onclick = () =>
    download("market-pulse-settings.json", {
      version: 1,
      settings: Object.fromEntries(
        Object.keys(localStorage)
          .filter((k) => allowed.test(k))
          .map((k) => [k, localStorage.getItem(k)]),
      ),
    });
  el("#restore").onchange = async (e) => {
    try {
      const f = e.target.files[0];
      if (!f || f.size > 1000000) throw new Error("Лимит 1МБ");
      const d = JSON.parse(await f.text());
      if (
        d.version !== 1 ||
        !d.settings ||
        typeof d.settings !== "object" ||
        Array.isArray(d.settings)
      )
        throw new Error("Неверный формат");
      const entries = Object.entries(d.settings);
      for (const [k, v] of entries) {
        if (!allowed.test(k) || typeof v !== "string")
          throw new Error("Недопустимый ключ");
        const parsed = JSON.parse(v);
        const key = k.slice(3),
          arrayKeys = [
            "chart-structures",
            "favorite-assets",
            "favorites",
            "pinned-sections",
            "restored-categories",
          ];
        if (
          arrayKeys.includes(key) &&
          (!Array.isArray(parsed) ||
            parsed.length > 100 ||
            parsed.some((x) => typeof x !== "string" || x.length > 100))
        )
          throw new Error("Неверный список: " + key);
        if (key === "density" && !["compact", "comfortable"].includes(parsed))
          throw new Error("Неверная плотность");
        if (
          key === "workspace-active" &&
          (!Number.isInteger(parsed) || parsed < 0 || parsed > 11)
        )
          throw new Error("Неверное пространство");
        if (
          ["workspaces", "watchlists"].includes(key) &&
          (!Array.isArray(parsed) ||
            !parsed.length ||
            parsed.length > 20 ||
            parsed.some(
              (x) =>
                !x ||
                typeof x.name !== "string" ||
                x.name.length > 60 ||
                !Array.isArray(x[key === "workspaces" ? "widgets" : "assets"]),
            ))
        )
          throw new Error("Неверная конфигурация " + key);
        if (
          ![
            ...arrayKeys,
            "density",
            "workspace-active",
            "workspaces",
            "watchlists",
          ].includes(key) &&
          (typeof parsed !== "object" || Array.isArray(parsed) || !parsed)
        )
          throw new Error("Ожидался объект " + key);
        if (
          key === "hotkeys" &&
          Object.entries(parsed).some(
            ([hotkey, route]) =>
              !/^[a-z]$/.test(hotkey) ||
              !MPNav.items.some((i) => i[2] === route),
          )
        )
          throw new Error("Неверные горячие клавиши");
        if (
          key === "terminal" &&
          parsed.indicators !== undefined &&
          (!Array.isArray(parsed.indicators) ||
            parsed.indicators.some(
              (x) => !["EMA", "SMA", "RSI", "MACD", "VWAP"].includes(x),
            ))
        )
          throw new Error("Неверные индикаторы");
        if (
          parsed === null ||
          (typeof parsed === "string" && parsed.length > 1000)
        )
          throw new Error("Неверное значение");
      }
      for (const [k, v] of entries) localStorage.setItem(k, v);
      message("Импортировано. Перезагрузите страницу для применения.");
    } catch (e) {
      message(e.message);
    }
  };
  el("#update").onclick = async () => {
    try {
      const reg = await navigator.serviceWorker?.getRegistration();
      if (!reg) return message("Service Worker недоступен");
      await reg.update();
      if (reg.waiting) {
        reg.waiting.postMessage({ type: "ACTIVATE" });
        message(
          "Обновление готово. Перезагрузите страницу после сохранения работы.",
        );
      } else message("Установлена актуальная версия");
    } catch (e) {
      message(e.message);
    }
  };
}
