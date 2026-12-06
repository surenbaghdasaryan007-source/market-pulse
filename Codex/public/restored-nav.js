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
  const paths = {
    charts:
      "M5 3v18 M2 8h6v7H2z M13 2v20 M10 5h6v8h-6z M21 3v18 M18 12h5v5h-5z",
    multichart: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
    radar: "M12 3a9 9 0 1 0 9 9 M12 7a5 5 0 1 0 5 5 M12 12l8-8",
    structure: "M3 18l5-7 4 4 5-11 4 3",
    derivatives: "M4 20V9 M9 20V4 M14 20v-7 M19 20V6",
    arbitrage: "M3 7h18l-4-4 M21 17H3l4 4 M21 7l-4 4 M3 17l4-4",
    liquidations:
      "M13 3c2 5-4 6-2 10 1-2 3-3 4-5 6 7 5 13-3 13C4 21 2 14 7 8c0 4 2 5 3 5-2-4 3-6 3-10z",
    orderflow: "M3 5h8 M3 10h15 M3 15h6 M3 20h18 M14 3v4 M21 8v4 M12 13v4",
    whales: "M3 14c3 7 15 8 18-1l-4-2 4-3v5 M3 14l5-4 6 1 M5 7V3",
    intelligence: "M8 4h8v4h4v8h-4v4H8v-4H4V8h4z M10 10h4v4h-4z",
    alerts: "M5 17V9a7 7 0 0 1 14 0v8l2 2H3z M10 22h4",
    journal: "M3 4h9v17H3z M12 4h9v17h-9 M6 8h3 M15 8h3 M6 12h3 M15 12h3",
    calendar: "M4 5h16v16H4z M8 2v6 M16 2v6 M4 10h16",
    settings:
      "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16 M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M12 1v3 M12 20v3 M1 12h3 M20 12h3",
  };
  const svg = (id) =>
    `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[id] || paths.charts}"/></svg>`;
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
  allPairs.innerHTML = svg("charts") + "<span>Все пары</span>";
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
      ...model.items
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
  for (const id of ["charts", "multichart"]) {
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
  for (const [title, items] of model.groups.slice(1)) {
    const missing = items.filter(
      ([, , href]) =>
        ![...nav.querySelectorAll("a")].some((a) => {
          const u = new URL(a.href);
          return u.pathname + u.hash === href;
        }),
    );
    const group = document.createElement("details");
    group.className = "restored-category";
    group.dataset.group = title;
    const active = missing.some(
      ([, , href]) =>
        href === location.pathname + location.hash ||
        (href === location.pathname && !location.hash),
    );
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
