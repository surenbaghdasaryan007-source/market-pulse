/* Extend the current command palette without replacing its native keyboard/UI. */
(() => {
  const get = (k, f) => {
      try {
        return JSON.parse(localStorage.getItem("mp-" + k)) ?? f;
      } catch {
        return f;
      }
    },
    set = (k, v) => localStorage.setItem("mp-" + k, JSON.stringify(v));
  const last = get("last-page", null),
    history = get("command-history", []);
  set("last-page", location.pathname + location.search);
  document.body.dataset.density = get("density", "comfortable");
  const ctx = () => MPNav.context(new URLSearchParams(get("context", {}))),
    go = (route, extra = {}) => {
      const c = { ...ctx(), ...extra };
      set("context", c);
      location.href =
        route +
        "?" +
        new URLSearchParams({
          ...c,
          ...(route === "/charts"
            ? { symbol: c.asset + (c.exchange === "kraken" ? "USD" : "USDT") }
            : {}),
        });
    },
    command = (group, label, hint, run) => ({
      group,
      label,
      hint,
      icon: "chart",
      run: () => {
        set(
          "command-history",
          [
            label,
            ...get("command-history", []).filter((x) => x !== label),
          ].slice(0, 15),
        );
        run();
      },
    });
  const base = [
    "overview",
    "charts",
    "radar",
    "structure",
    "arbitrage",
    "liquidations",
    "orderflow",
    "whales",
    "multichart",
    "alerts",
    "journal",
    "intelligence",
    "settings",
    "liquidity",
    "news",
    "calendar",
    "favorites",
  ];
  window.MP?.palette.register(() => [
    ...MPNav.items
      .filter(([id]) => !base.includes(id))
      .map(([id, label, path]) =>
        command("Инструменты", label, "Открыть раздел", () => go(path)),
      ),
    ...MPNav.assets.map((a) =>
      command("Активы", a, "Открыть график · " + ctx().exchange, () =>
        go("/charts", { asset: a }),
      ),
    ),
    ...["1m", "5m", "15m", "30m", "1H", "4H", "12H", "1D", "1W"].map((tf) =>
      command("Интервалы", "Таймфрейм " + tf, "График", () =>
        go("/charts", { timeframe: tf }),
      ),
    ),
    ...["kraken", "binance", "bybit"].map((exchange) =>
      command("Биржи", "Биржа " + exchange, "Spot · выбранный актив", () =>
        go("/charts", { exchange }),
      ),
    ),
    ...["EMA", "SMA", "RSI", "MACD", "VWAP"].map((ind) =>
      command("Индикаторы", "Добавить " + ind, "График", () => {
        set("terminal", {
          ...get("terminal", {}),
          indicators: [
            ...new Set([...(get("terminal", {}).indicators || []), ind]),
          ],
        });
        go("/charts");
      }),
    ),
    ...get("workspaces", []).map((w, i) =>
      command(
        "Пространства",
        "Workspace " + w.name,
        "Локальная конфигурация",
        () => {
          set("workspace-active", i);
          go("/workspace");
        },
      ),
    ),
    ...(last && /^\/(?!\/)[^<>]*$/.test(last)
      ? [
          command(
            "История",
            "Продолжить " + last,
            "Предыдущая страница",
            () => (location.href = last),
          ),
        ]
      : []),
  ]);
  // User assigned single letters only; no modifier combinations or input-field interception.
  addEventListener("keydown", (e) => {
    if (
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      e.shiftKey ||
      e.repeat ||
      e.target.closest("input,textarea,select,[contenteditable=true]") ||
      document.querySelector("dialog[open]")
    )
      return;
    const route = get("hotkeys", {})[e.key.toLowerCase()];
    if (MPNav.items.some((x) => x[2] === route)) {
      e.preventDefault();
      go(route);
    }
  });
  if ("serviceWorker" in navigator && isSecureContext)
    navigator.serviceWorker
      .register("/sw.js")
      .then((reg) => {
        if (reg.waiting)
          window.MPAppUpdate = () =>
            reg.waiting.postMessage({ type: "ACTIVATE" });
        reg.addEventListener("updatefound", () => {
          reg.installing?.addEventListener("statechange", () => {
            if (reg.waiting)
              window.MPAppUpdate = () =>
                reg.waiting.postMessage({ type: "ACTIVATE" });
          });
        });
      })
      .catch(() => {});
  const manifest = document.createElement("link");
  manifest.rel = "manifest";
  manifest.href = "/manifest.webmanifest";
  document.head.append(manifest);
})();
/* Compact diagnostics in the existing tool shell; no second market collector. */
(() => {
  if (!document.body.classList.contains("tool-page")) return;
  const text = document.querySelector("#statusText"),
    status = text?.parentElement;
  if (!status) return;
  status.setAttribute("role", "link");
  status.tabIndex = 0;
  status.title = "Состояние общих источников сервера · открыть Data Health";
  status.style.cursor = "pointer";
  status.onclick = () => (location.href = "/data-health");
  status.onkeydown = (e) => {
    if (e.key === "Enter") location.href = "/data-health";
  };
  let busy = false;
  async function refresh() {
    if (document.hidden || busy) return;
    busy = true;
    try {
      const r = await fetch("/api/lab/health", {
        signal: AbortSignal.timeout(5000),
      });
      if (!r.ok) throw new Error();
      const d = await r.json(),
        active = d.streams.filter((s) => s.consumers > 0),
        rest = (d.rest || []).filter(
          (s) => s.ageMs !== null && s.ageMs < 60000 && s.status === "REST",
        ),
        state = active.some((s) => s.status === "Reconnecting")
          ? "Reconnecting"
          : active.some((s) => s.status === "Partial")
            ? "Partial"
            : active.some((s) => s.status === "Live")
              ? "Live"
              : rest.length
                ? "REST"
                : active.length
                  ? "Offline"
                  : "Нет подписок";
      text.textContent = "Данные · " + state;
      status.style.color = ["Live", "REST"].includes(state)
        ? "var(--up)"
        : "var(--text-3)";
    } catch {
      text.textContent = "Данные · Offline";
      status.style.color = "var(--text-3)";
    } finally {
      busy = false;
    }
  }
  refresh();
  const timer = setInterval(refresh, 15000);
  addEventListener("pagehide", () => clearInterval(timer), { once: true });
})();
