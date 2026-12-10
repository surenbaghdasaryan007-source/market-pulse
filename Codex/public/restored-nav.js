/* Add missing tools to the current shell; preserve the user's existing navigation and page content. */
(() => {
  const model = window.MPNav,
    nav = document.querySelector(".side-nav");
  if (!model || !nav) return;
  const get = (key, fallback) => {
      try {
        return JSON.parse(localStorage.getItem("mp-" + key)) ?? fallback;
      } catch {
        return fallback;
      }
    },
    save = (key, value) => {
      try {
        localStorage.setItem("mp-" + key, JSON.stringify(value));
      } catch {}
    };
  // One silhouette per section, with the same currentColor stroke as the shell.
  const paths = Object.freeze({
    overview: "M3 4h18v16H3zM3 9h18M9 9v11",
    pro: "M3 18h18M5 14l4-5 4 3 6-7M15 5h4v4",
    "trade-planner": "M4 3h11l5 5v13H4zM14 3v6h6M7 16l3-4 3 3 4-5",
    "trade-scenarios": "M3 18h18M4 15l5-5 4 2 6-7m-4 0h4v4M13 7h.01",
    "trade-check": "M5 4h14v16H5zM8 9l1 1 2-2m2 1h3M8 15l1 1 2-2m2 1h3",
    charts: "M5 3v4m0 8v6M3 7h4v8H3zM12 2v3m0 6v8m-2-14h4v6h-4zM19 6v6m0 6v4m-2-10h4v6h-4z",
    multichart: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
    workspace: "M3 7h18v14H3zM8 7V4h8v3M3 12l9 3 9-3M12 13v4",
    watchlists: "M6 5h14v16H6zM9 5V3h8v2M9 13l2 2 5-5M9 18h7",
    favorites: "m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-2.9-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z",
    radar: "M21 12a9 9 0 1 1-9-9m5 9a5 5 0 1 1-5-5m0 5 8-8m-8 8h.01",
    "algo-radar": "M7 4H4v4m13-4h3v4M4 16v4h3m13-4v4h-3M8 12h2l2-4 2 8 2-4h1",
    "volume-bridge": "M3 19h18M5 16V9m4 7V5m6 11v-5m4 5V7M11 8h4m-2-2 2 2-2 2",
    structure: "m3 18 4-5 4 2 5-8 5-3M3 10h5m3-5h5M16 17h5",
    derivatives: "m12 3 9 5-9 5-9-5zm-9 9 9 5 9-5m-18 4 9 5 9-5",
    arbitrage: "M4 8h16m-4-4 4 4-4 4m4 4H4m4-4-4 4 4 4",
    correlation: "M9 15l6-6m-7 9-1 1a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m5-3 1-1a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0",
    strength: "M3 20h18M4 15l5-4 4 1 6-7m-5 0h5v5M4 17l5 0 4-2 6 1",
    sessions: "M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zm0 4v5l4 2",
    funding: "M12 3v18m4-14H9a3 3 0 0 0 0 6h6a3 3 0 0 1 0 6H7m9-15 3 2m-3 1 3-1",
    "open-interest": "M3 12s3-6 9-6 9 6 9 6-3 6-9 6-9-6-9-6zm9-3a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
    volatility: "m12 2-7 12h6l-1 8 9-13h-7z",
    "multi-timeframe": "M8 3H3v13h5m5-10h8v15h-8zM6 6h4M6 9h3m8 1v4l2 1",
    liquidity: "M3 5h12m2 0h4M3 10h7m2 0h9M3 15h15m2 0h1M3 20h5m2 0h11",
    liquidations: "M13 3c2 5-4 6-2 10 1-2 3-3 4-5 6 7 5 13-3 13C4 21 2 14 7 8c0 4 2 5 3 5-2-4 3-6 3-10z",
    orderflow: "M3 4h18M3 9h11m3 0h4M3 14h5m3 0h10M3 19h14m3 0h1M7 2v4m11 11v4",
    netflow: "M4 17V9l8-5 8 5v8M3 20h18m-11-4 2 2 2-2m-2-5v7",
    whales: "M3 14c3 7 15 8 18-1l-4-2 4-3v5M3 14l5-4c3-2 6-1 9 1M8 13h.01M6 8c0-2 1-3 3-3m-3 3c0-2-1-3-3-3",
    intelligence: "M7 7h10v10H7zM10 10h4v4h-4zM9 3v4m6-4v4m-6 10v4m6-4v4M3 9h4m-4 6h4m10-6h4m-4 6h4",
    alerts: "M6 9a6 6 0 1 1 12 0v5l2 3H4l2-3zm4 11a2 2 0 0 0 4 0",
    journal: "M6 3h13v18H6a2 2 0 0 1 0-4h13M6 3v14M9 7h6m-6 4h5",
    risk: "M12 3 4 6v5c0 5 3 8 8 10 5-2 8-5 8-10V6zm0 5v5m0 3h.01",
    practice: "M3 19h18M6 7v7m-2-5h4v3H4zm9-6v13m-2-10h4v6h-4zm8-2v10m-2-8h4v4h-4z",
    replay: "M4 10a8 8 0 1 1 1 8M4 5v5h5m2-2 5 4-5 4z",
    backtest: "M9 3h6m-5 0v7L5 18a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-8V3M8 15h8m-5 3h.01",
    paper: "M5 3h10l4 4v14H5zM15 3v5h4M8 17l2-2 2 1 4-4",
    calendar: "M3 6h18v15H3zM7 3v6m10-6v6M3 11h18m-14 4h2m3 0h2m3 0h1m-11 3h2m3 0h2",
    news: "M4 4h13v12a3 3 0 0 0 6 0v-5h-6m3 8H7a3 3 0 0 1-3-3zm3-7h3v4H7zm6 0h1m-1 4h1m-7 3h7",
    settings: "M3 6h6m4 0h8M3 12h12m4 0h2M3 18h2m4 0h12M9 4h4v4H9zm6 6h4v4h-4zM5 16h4v4H5z",
    "data-health": "M3 5h18v13H3zM8 21h8m-4-3v3M5 12h4l2-4 3 7 2-3h3",
    unlocks: "M5 11h14v10H5zM8 11V7a4 4 0 0 1 8-1m-4 9v2",
    "all-pairs": "m3 8 5-5h12v12l-5 5zm9-1h.01M4 14l-1 1 6 6m6-14h.01",
    crypto: "M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 5 8-5m-8 5V21m0-18v9.5",
    indices: "M3 19h18M5 19v-5h3v5m3 0V9h3v10m3 0V5h3v14",
    forex: "M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zm0 0c-5 5-5 13 0 18 5-5 5-13 0-18zM3 12h18",
  });
  const svg = (id) =>
    `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" data-nav-icon="${id}"><path d="${paths[id]}"/></svg>`;
  const markets = new Map([
    ["Криптовалюты", "crypto"], ["Индексы", "indices"], ["Forex", "forex"],
    ["Избранное", "favorites"],
  ]);
  // Bring the static shell links and market-filter buttons into the same icon set.
  const sectionByUrl = new Map(model.items.map(([id, , href]) => [href, id]));
  for (const item of nav.querySelectorAll(".nav-item")) {
    const url = item.tagName === "A" ? new URL(item.href) : null;
    const filter = item.dataset.side || url?.searchParams.get("market");
    const id = item.id === "sideFavorites" ? "favorites" : markets.get(filter) ||
      (url && (sectionByUrl.get(url.pathname + url.search + url.hash) ||
               sectionByUrl.get(url.pathname + url.hash)));
    if (!Object.hasOwn(paths, id)) continue;
    item.querySelector(":scope > svg, :scope > .dot")?.remove();
    item.insertAdjacentHTML("afterbegin", svg(id));
  }
  const query = new URLSearchParams(location.search),
    stored = get("context", {});
  if (query.get("symbol"))
    stored.asset = query.get("symbol").replace(/(USDT|USDC|USD)$/, "");
  for (const key of ["asset", "exchange", "timeframe"])
    if (query.has(key)) stored[key] = query.get(key);
  const ctx = model.context(new URLSearchParams(stored));
  const explicitPair = model.pair(query.get("venue"),query.get("product")), lastPair = get("catalog-pair",{});
  if (explicitPair) save("catalog-pair",explicitPair);
  const selectedPair = explicitPair || model.pair(lastPair.venue,lastPair.product);
  function hrefFor(href) {
    if (href === "/practice") return href;
    if (selectedPair && model.exactRoutes.has(href) &&
        (!model.perpetualOnly.has(href) || selectedPair.venue.endsWith(":perp")))
      return model.pairHref(href,selectedPair,{timeframe:ctx.timeframe});
    if (href === "/charts" && ctx.exchange === "hyperliquid")
      return (
        "/liquidity?" +
        new URLSearchParams({ ...ctx, exchange: "hyperliquid" }) +
        "#liquidityChart"
      );
    if (href === "/charts" && ctx.exchange === "okx")
      return (
        "https://www.tradingview.com/chart/?symbol=OKX%3A" + ctx.asset + "USDT"
      );
    if (
      [
        "/charts",
        "/multichart",
        "/radar",
        "/structure",
        "/liquidations",
        "/orderflow",
        "/whales",
        "/arbitrage",
        "/alerts",
        "/intelligence",
      ].includes(href) ||
      model.items.some(
        ([id, , path]) =>
          path === href &&
          !["overview", "favorites", "calendar", "news"].includes(id),
      )
    )
      return (
        href +
        "?" +
        new URLSearchParams({
          ...ctx,
          ...(href === "/charts"
            ? {
                symbol:
                  ctx.asset + (ctx.exchange === "kraken" ? "USD" : "USDT"),
              }
            : {}),
        })
      );
    return href;
  }
  let pins = get("pinned-sections", []),
    closed = get("restored-categories", []);
  nav.classList.add("mp-restored-nav");
  const allPairs = document.createElement("button");
  allPairs.type = "button";
  allPairs.className = "nav-item";
  allPairs.dataset.marketPicker = "";
  allPairs.innerHTML = svg("all-pairs") + "<span>Все пары</span>";
  nav.append(allPairs);
  const makeLink = ([id, label, href], withPin = true) => {
    const row = document.createElement("div");
    row.className = "restored-nav-row";
    const a = document.createElement("a");
    a.className = "nav-item";
    a.href = hrefFor(href);
    a.innerHTML = svg(id) + "<span></span>";
    a.querySelector("span").textContent = label;
    a.title = label;
    const active =
      location.pathname + location.hash === href ||
      (location.pathname === href && !location.hash);
    a.classList.toggle("active", active);
    if (active) a.setAttribute("aria-current", "page");
    row.append(a);
    if (withPin) {
      const b = document.createElement("button");
      b.className = "restored-pin";
      b.type = "button";
      b.setAttribute("aria-label", "Закрепить " + label);
      b.setAttribute("aria-pressed", String(pins.includes(id)));
      b.textContent = pins.includes(id) ? "★" : "☆";
      b.onclick = () => {
        pins = pins.includes(id) ? pins.filter((x) => x !== id) : [...pins, id];
        save("pinned-sections", pins);
        b.setAttribute("aria-pressed", String(pins.includes(id)));
        b.textContent = pins.includes(id) ? "★" : "☆";
        renderPins();
      };
      row.append(b);
    }
    return row;
  };
  const pinned = document.createElement("div");
  pinned.className = "restored-pinned";
  nav.prepend(pinned);
  function renderPins() {
    pinned.replaceChildren(
      ...model.menuItems
        .filter(
          (i) =>
            pins.includes(i[0]) &&
            !["overview", "favorites", "liquidity", "news"].includes(i[0]),
        )
        .map((i) => makeLink(i, false)),
    );
    pinned.hidden = !pinned.children.length;
  }
  renderPins();
  let after = nav.querySelector('a[href="/"]');
  for (const id of ["charts"]) {
    const item = model.items.find((i) => i[0] === id),
      existing = [...nav.querySelectorAll("a")].find(
        (a) => new URL(a.href).pathname === item[2],
      );
    if (existing) {
      after = existing;
      continue;
    }
    const row = makeLink(item);
    after.after(row);
    after = row;
  }
  const marketLabel = [...nav.querySelectorAll(".side-label")].find(
    (e) => e.textContent === "Рынки",
  );
  for (const [title, items] of model.menuGroups) {
    const missing = items.filter(
      ([id, , href]) =>
        !["overview", "favorites"].includes(id) && ![...nav.querySelectorAll("a")].some((a) => {
          const u = new URL(a.href);
          return u.pathname + u.hash === href;
        }),
    );
    if (!missing.length) continue;
    const group = document.createElement("details");
    group.className = "restored-category";
    group.dataset.group = title;
    const active = missing.some(([id]) => {
      const candidates = model.familyFor(id);
      return (candidates.length ? candidates : [model.items.find(i => i[0] === id)]).some(i => i && (i[2] === location.pathname + location.hash || i[2] === location.pathname));
    });
    group.open = active || !closed.includes(title);
    const summary = document.createElement("summary");
    summary.className = "side-label";
    summary.textContent = title;
    group.append(summary, ...missing.map((i) => makeLink(i)));
    group.addEventListener("toggle", () =>
      save(
        "restored-categories",
        [...nav.querySelectorAll(".restored-category:not([open])")].map(
          (d) => d.dataset.group,
        ),
      ),
    );
    if (marketLabel) marketLabel.before(group);
    else nav.append(group);
  }
  if (!document.querySelector("#rows"))
    document
      .querySelector("#sideFavorites")
      ?.addEventListener("click", () => (location.href = "/?favorites=1"));
  nav.querySelectorAll("[data-side]").forEach((b) => {
    if (!document.querySelector("#rows"))
      b.addEventListener(
        "click",
        () =>
          (location.href = "/?category=" + encodeURIComponent(b.dataset.side)),
      );
  });
  for (const a of document.querySelectorAll(".side-nav a.nav-item, .dock a")) {
    const target = new URL(a.href);
    if (selectedPair && target.origin === location.origin && model.exactRoutes.has(target.pathname) &&
        (!model.perpetualOnly.has(target.pathname) || selectedPair.venue.endsWith(":perp")))
      a.href = model.pairHref(target.pathname,selectedPair,{timeframe:ctx.timeframe});
    const u = new URL(a.href);
    const active =
      u.origin === location.origin &&
      u.pathname + u.hash === location.pathname + location.hash;
    a.classList.toggle("active", active);
    if (active) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  const current = model.items.find(([, , href]) => href === location.pathname),
    crumb = document.querySelector("#sectionCrumb");
  if (current && crumb) crumb.textContent = current[1];
  // The current ui.js already registers terminal commands in its palette.
  // The current dock stays intact; a fifth control reveals the same sidebar on phones.
  const sidebar = document.querySelector(".sidebar"),
    dock = document.querySelector(".dock");
  const backdrop = document.createElement("button");
  backdrop.className = "restored-nav-backdrop";
  backdrop.type = "button";
  backdrop.setAttribute("aria-label", "Закрыть меню разделов");
  document.querySelector(".app").append(backdrop);
  let previousFocus;
  function closeNav() {
    document.body.classList.remove("restored-nav-open");
    document.querySelector(".main").inert = false;
    if (dock) dock.inert = false;
    previousFocus?.focus();
  }
  function openNav() {
    previousFocus = document.activeElement;
    document.body.classList.add("restored-nav-open");
    document.querySelector(".main").inert = true;
    if (dock) dock.inert = true;
    sidebar.querySelector("a,button")?.focus();
    requestAnimationFrame(() => window.MP?.syncSegmented?.(document, false));
  }
  const close = document.createElement("button");
  close.type = "button";
  close.className = "icon-button restored-close-nav";
  close.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  close.setAttribute("aria-label", "Закрыть меню");
  close.onclick = closeNav;
  sidebar.prepend(close);
  backdrop.onclick = closeNav;
  if (dock) {
    dock.classList.add("mp-extended-dock");
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.sections = "";
    b.setAttribute("aria-label", "Все разделы");
    b.innerHTML =
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg><span>Разделы</span>';
    b.onclick = openNav;
    dock.querySelector("a")?.after(b);
  }
  document.addEventListener("keydown", (e) => {
    if (!document.body.classList.contains("restored-nav-open")) return;
    if (e.target.closest("dialog[open]")) return;
    if (e.key === "Escape") closeNav();
    if (e.key === "Tab") {
      const items = [...sidebar.querySelectorAll("a,button,summary")].filter(
          (el) => el.getClientRects().length,
        ),
        first = items[0],
        last = items.at(-1);
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  });
  document
    .querySelector("#toolPageRefresh")
    ?.addEventListener("click", () => location.reload());
  window.MPToolTheme = () => {
    const style = getComputedStyle(document.documentElement),
      read = (key, fallback) => style.getPropertyValue(key).trim() || fallback;
    return {
      bg: read("--surface", "#141416"),
      text: read("--text-2", "#999"),
      line: read("--line", "rgba(128,128,128,.15)"),
      accent: read("--accent", "#a6b4fa"),
      up: read("--up", "#34d27b"),
      down: read("--down", "#ff5a4f"),
      strong: read("--text", "#f5f5f7"),
    };
  };
  let lastTheme = document.documentElement.dataset.theme;
  const themeObserver = new MutationObserver(() => {
    const theme = document.documentElement.dataset.theme;
    if (theme !== lastTheme) {
      lastTheme = theme;
      dispatchEvent(
        new CustomEvent("mp:toolthemechange", { detail: { theme } }),
      );
    }
  });
  themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  const load = (src) =>
    new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = src;
      script.onload = resolve;
      script.onerror = reject;
      document.head.append(script);
    });
  load("/pro-runtime.js");
  if (document.body.classList.contains("tool-page"))
    load("/workspace-tools.js");
  if (
    location.pathname === "/alerts" ||
    get("alerts", []).some((r) => r.enabled !== false)
  )
    load("/alerts-runtime.js");
  if (
    location.pathname === "/liquidity" &&
    ["kraken", "hyperliquid"].includes(query.get("exchange"))
  ) {
    const button = document.querySelector(
      '#liquidityVenue [data-venue="' + query.get("exchange") + '"]',
    );
    if (button && button.getAttribute("aria-checked") !== "true")
      button.click();
  }
  if (
    location.pathname === "/liquidity" &&
    !document.querySelector('script[src^="/historical-heatmap.js"]')
  )
    load("/data-client.js").then(() => load("/historical-heatmap.js"));
})();
