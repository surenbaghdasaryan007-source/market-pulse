/* Shared navigation and keyboard semantics for every Market Pulse workspace. */
(function () {
  const paths = {
    overview: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
    charts:
      "M5 3v18 M2 8h6v7H2z M13 2v20 M10 5h6v8h-6z M21 3v18 M18 12h6v5h-6z",
    depth: "M3 6h18 M3 12h13 M3 18h8",
    news: "M4 3h16v18H4z M8 7h8 M8 11h8 M8 15h5",
    calendar: "M4 5h16v16H4z M8 2v6 M16 2v6 M4 10h16",
    star: "m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9z",
  };
  const icon = (name) =>
    `<svg viewBox="0 0 26 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
  let aside = document.querySelector(".sidebar");
  if (!aside) {
    const app = document.createElement("div");
    app.className = "app";
    const main = document.createElement("div");
    main.className = "main page-shell";
    for (const node of [...document.body.children])
      if (
        node.tagName !== "SCRIPT" &&
        node.tagName !== "LINK" &&
        !node.classList.contains("skip-link")
      )
        main.append(node);
    aside = document.createElement("aside");
    aside.className = "sidebar";
    aside.innerHTML =
      '<a class="brand" href="/"><span class="brand-mark">✳</span><span>market<span class="brand-light">pulse</span><small>ANALYTICS TERMINAL</small></span></a><div class="side-label">РАБОЧЕЕ ПРОСТРАНСТВО</div><nav aria-label="Основная навигация"><a class="nav-item" href="/">Обзор рынка</a><a class="nav-item" href="/liquidity">Ликвидность</a><a class="nav-item" href="/news">Новости</a></nav><div class="sidebar-bottom"><div class="side-footer"><span class="avatar">M</span><span><strong>Market Pulse</strong><small>Рынок в деталях</small></span></div></div>';
    app.append(aside, main);
    document.body.prepend(app);
    const toggle = document.createElement("button");
    toggle.className = "shell-menu square-btn";
    toggle.setAttribute("aria-label", "Свернуть боковое меню");
    toggle.setAttribute("aria-expanded", "true");
    toggle.textContent = "☰";
    main.querySelector("header")?.prepend(toggle);
    toggle.addEventListener("click", () => {
      document.body.classList.toggle("sidebar-collapsed");
      toggle.setAttribute(
        "aria-expanded",
        String(!document.body.classList.contains("sidebar-collapsed")),
      );
      try {
        localStorage.setItem(
          "mp-sidebar-collapsed",
          document.body.classList.contains("sidebar-collapsed") ? "1" : "0",
        );
      } catch {}
    });
  }
  const pulseMark =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12h5l3-7 4 14 3-7h5"/></svg>';
  aside.querySelector(".brand-mark").innerHTML = pulseMark;
  aside.querySelector(".brand small").textContent = "ANALYTICS TERMINAL";
  const pageBrand = document.querySelector(".news-page-brand");
  if (pageBrand)
    pageBrand.innerHTML =
      '<span class="brand-mark">' +
      pulseMark +
      "</span><span><strong>market</strong>pulse</span>";
  const nav = aside.querySelector("nav"),
    overview = nav.querySelector("a");
  if (overview) {
    overview.href = "/";
    overview.innerHTML = icon("overview") + "<span>Обзор рынка</span>";
  }
  if (!nav.querySelector('a[href="/charts"]')) {
    const a = document.createElement("a");
    a.href = "/charts";
    a.className = "nav-item nav-charts";
    a.innerHTML = icon("charts") + "<span>Графики</span>";
    overview?.after(a);
  }
  for (const [href, name, label] of [
    ["/charts", "charts", "Графики"],
    ["/liquidity", "depth", "Ликвидность"],
    ["/news", "news", "Новости"],
  ]) {
    const a = nav.querySelector(`a[href="${href}"]`);
    if (a) {
      a.innerHTML = icon(name) + `<span>${label}</span>`;
      if (name === "charts") a.classList.add("nav-charts");
    }
  }
  const calendar = document.createElement("a");
  calendar.href = "/news#calendar";
  calendar.className = "nav-item";
  calendar.innerHTML = icon("calendar") + "<span>Календарь</span>";
  nav.append(calendar);
  const current = location.pathname;
  for (const a of nav.querySelectorAll("a")) {
    const active = a.getAttribute("href") === current && !a.hash;
    a.classList.toggle("active", active);
    if (active) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  if (current !== "/") {
    document
      .querySelector("#sideFavorites")
      ?.addEventListener("click", () => (location.href = "/?favorites=1"));
    document
      .querySelectorAll("[data-side]")
      .forEach((b) =>
        b.addEventListener(
          "click",
          () =>
            (location.href =
              "/?category=" + encodeURIComponent(b.dataset.side)),
        ),
      );
  }
  const mobile = document.querySelector(".mobile-nav");
  if (mobile && !mobile.querySelector('[href="/charts"]')) {
    const a = document.createElement("a");
    a.href = "/charts";
    a.textContent = "Графики";
    mobile.querySelector("a")?.after(a);
  }
  if (current === "/news" || current === "/liquidity") {
    const header = document.querySelector(".news-page-header"),
      mobileNav = document.createElement("nav");
    mobileNav.className = "terminal-mobile-nav";
    mobileNav.setAttribute("aria-label", "Разделы");
    mobileNav.innerHTML =
      '<a href="/">Обзор</a><a href="/charts">Графики</a><a href="/liquidity">Ликвидность</a><a href="/news">Новости</a>';
    header?.after(mobileNav);
  }
  try {
    document.body.classList.toggle(
      "sidebar-collapsed",
      localStorage.getItem("mp-sidebar-collapsed") === "1",
    );
  } catch {}
  document.querySelectorAll("button").forEach((b) => {
    if (!b.type) b.type = "button";
  });
})();
