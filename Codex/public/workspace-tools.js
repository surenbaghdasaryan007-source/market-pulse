(function () {
  const get = (k, f) => {
      try {
        return JSON.parse(localStorage.getItem("mp-" + k)) ?? f;
      } catch {
        return f;
      }
    },
    save = (k, v) => {
      try {
        localStorage.setItem("mp-" + k, JSON.stringify(v));
      } catch {}
    };
  function enhanceTables() {
    document
      .querySelectorAll(".tool-table:not([data-enhanced])")
      .forEach((table) => {
        table.dataset.enhanced = "true";
        const heads = [...table.querySelectorAll("thead th")],
          key =
            "table-" +
            location.pathname +
            "-" +
            heads.map((h) => h.textContent).join("|"),
          prefs = get(key, { hidden: [], sort: null, query: "" }),
          controls = document.createElement("details");
        controls.className = "table-options";
        const summary = document.createElement("summary");
        summary.textContent = "Колонки и поиск";
        controls.append(summary);
        const search = document.createElement("input");
        search.type = "search";
        search.placeholder = "Фильтр строк…";
        search.setAttribute("aria-label", "Фильтр строк таблицы");
        search.value = prefs.query;
        controls.append(search);
        function filter() {
          prefs.query = search.value;
          table
            .querySelectorAll("tbody tr")
            .forEach(
              (tr) =>
                (tr.hidden = !tr.textContent
                  .toLowerCase()
                  .includes(prefs.query.toLowerCase())),
            );
          save(key, prefs);
        }
        search.oninput = filter;
        heads.forEach((th, i) => {
          const label = document.createElement("label"),
            check = document.createElement("input");
          check.type = "checkbox";
          check.checked = !prefs.hidden.includes(i);
          label.append(check, document.createTextNode(th.textContent));
          controls.append(label);
          const visibility = () =>
            table.querySelectorAll("tr").forEach((tr) => {
              if (tr.children[i]) tr.children[i].hidden = !check.checked;
            });
          visibility();
          check.onchange = () => {
            prefs.hidden = check.checked
              ? prefs.hidden.filter((x) => x !== i)
              : [...prefs.hidden, i];
            visibility();
            save(key, prefs);
          };
          th.tabIndex = 0;
          th.setAttribute("role", "columnheader");
          th.title = "Сортировать";
          const sort = () => {
            const direction = prefs.sort?.i === i ? -prefs.sort.direction : 1;
            prefs.sort = { i, direction };
            sortRows(i, direction);
            save(key, prefs);
          };
          th.onclick = sort;
          th.onkeydown = (e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              sort();
            }
          };
        });
        function sortRows(i, dir) {
          const body = table.tBodies[0];
          const rows = [...body.rows];
          const value = (r) => r.children[i]?.textContent.trim() || "";
          rows.sort((a, b) => {
            const x = value(a),
              y = value(b),
              nx = Number(x.replace(/,/g, "")),
              ny = Number(y.replace(/,/g, ""));
            return (
              dir *
              (x !== "" &&
              y !== "" &&
              Number.isFinite(nx) &&
              Number.isFinite(ny)
                ? nx - ny
                : x.localeCompare(y))
            );
          });
          body.append(...rows);
          heads.forEach((h, j) =>
            h.setAttribute(
              "aria-sort",
              j === i ? (dir === 1 ? "ascending" : "descending") : "none",
            ),
          );
        }
        table.parentElement.before(controls);
        if (prefs.sort) sortRows(prefs.sort.i, prefs.sort.direction);
        filter();
      });
  }
  const observer = new MutationObserver(() => {
    if (!scheduled) {
      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        enhanceTables();
      });
    }
  });
  let scheduled = false;
  observer.observe(document.body, { childList: true, subtree: true });
  enhanceTables();
  const header = document.querySelector(
    ".topbar,.terminal-header,.news-page-header,header",
  );
  if (header && !document.querySelector("#allSections")) {
    const b = document.createElement("button");
    b.id = "allSections";
    b.className = "square-btn";
    b.setAttribute("aria-label", "Открыть все разделы");
    b.title = "Все разделы";
    b.textContent = "☰";
    header.prepend(b);
    b.onclick = () => {
      document.body.classList.toggle("nav-open");
      b.setAttribute(
        "aria-expanded",
        String(document.body.classList.contains("nav-open")),
      );
    };
  }
  const backdrop = document.createElement("button");
  backdrop.className = "nav-backdrop";
  backdrop.setAttribute("aria-label", "Закрыть меню");
  backdrop.onclick = () => document.body.classList.remove("nav-open");
  document.body.append(backdrop);
  addEventListener("keydown", (e) => {
    if (e.key === "Escape") document.body.classList.remove("nav-open");
  });
  const context = new URLSearchParams(location.search),
    asset = (
      context.get("asset") ||
      context.get("symbol")?.replace(/(USDT|USDC|USD)$/, "") ||
      "BTC"
    ).toUpperCase();
  if (MPNav.assets.includes(asset)) {
    save(
      "recent-assets",
      [asset, ...get("recent-assets", []).filter((x) => x !== asset)].slice(
        0,
        12,
      ),
    );
  }
  function assetMenu(base) {
    const exchange = context.get("exchange") || "kraken",
      timeframe = context.get("timeframe") || "1H";
    let dialog = document.querySelector("#assetContext");
    if (!dialog) {
      dialog = document.createElement("dialog");
      dialog.id = "assetContext";
      dialog.className = "search-dialog";
      document.body.append(dialog);
    }
    dialog.replaceChildren();
    const close = document.createElement("button");
    close.textContent = "×";
    close.setAttribute("aria-label", "Закрыть");
    close.onclick = () => dialog.close();
    dialog.append(close);
    const h = document.createElement("h2");
    h.textContent = base;
    dialog.append(h);
    const list = document.createElement("div");
    list.className = "search-results";
    for (const [p, t] of [
      ["/charts", "График"],
      ["/liquidity", "Ликвидность"],
      ["/orderflow", "Order Flow"],
      ["/structure", "Структура"],
      ["/#derivativesSection", "Деривативы"],
      ["/alerts", "Создать уведомление"],
      ["/intelligence", "AI-анализ"],
    ]) {
      const a = document.createElement("a");
      a.textContent = t;
      a.href = p.includes("#")
        ? p
        : p +
          "?" +
          new URLSearchParams({
            asset: base,
            exchange,
            timeframe,
            ...(p === "/charts"
              ? { symbol: base + (exchange === "kraken" ? "USD" : "USDT") }
              : {}),
          });
      list.append(a);
    }
    const favorite = document.createElement("button");
    favorite.textContent = "☆ В избранное";
    favorite.onclick = () => {
      save("favorite-assets", [
        ...new Set([...get("favorite-assets", []), base]),
      ]);
      favorite.textContent = "★ Добавлено";
    };
    list.append(favorite);
    dialog.append(list);
    dialog.showModal();
  }
  document.addEventListener("contextmenu", (e) => {
    const tr = e.target.closest("tr[data-chart-pair],.tool-table tbody tr");
    if (!tr) return;
    const base =
      tr.dataset.chartPair?.replace(/(USDT|USD)$/, "") ||
      tr.children[0]?.textContent.trim().split(/[\s↗]/)[0];
    if (MPNav.assets.includes(base)) {
      e.preventDefault();
      assetMenu(base);
    }
  });
  if (location.pathname === "/") {
    const overview = document.querySelector(".overview-chart-panel"),
      widgets = document.createElement("section");
    widgets.className = "home-tools";
    widgets.setAttribute("aria-label", "Быстрые аналитические инструменты");
    const names = {
        radar: "Market Radar",
        structure: "Smart Money",
        liquidations: "Liquidations",
        whales: "Whale Tracker",
        arbitrage: "Арбитраж",
        journal: "Журнал",
      },
      layout = get("home-widgets", Object.keys(names)),
      hidden = get("hidden-widgets", []);
    function render() {
      widgets.replaceChildren();
      for (const id of layout.filter((x) => names[x] && !hidden.includes(x))) {
        const card = document.createElement("article");
        card.className = "home-tool";
        card.draggable = true;
        card.dataset.widget = id;
        const a = document.createElement("a");
        a.href = "/" + id;
        a.textContent = names[id];
        const hide = document.createElement("button");
        hide.textContent = "×";
        hide.setAttribute("aria-label", "Скрыть " + names[id]);
        hide.onclick = () => {
          hidden.push(id);
          save("hidden-widgets", hidden);
          render();
        };
        const text = document.createElement("p");
        text.className = "tool-note";
        text.dataset.widgetContent = id;
        text.textContent = {
          radar: "5 активов · аномалии и причины",
          structure: "Структура, компрессия, снятие уровней",
          liquidations: "Фактические события · покрытие Bybit",
          whales: "Наблюдаемые публичные адреса",
          arbitrage: "Совместимые рынки после расходов",
          journal: "Локальные сделки и статистика",
        }[id];
        card.append(hide, a, text);
        card.ondragstart = (e) => e.dataTransfer.setData("text/plain", id);
        card.ondragover = (e) => e.preventDefault();
        card.ondrop = (e) => {
          e.preventDefault();
          const from = e.dataTransfer.getData("text/plain"),
            i = layout.indexOf(from),
            j = layout.indexOf(id);
          if (i >= 0 && j >= 0) {
            layout.splice(i, 1);
            layout.splice(j, 0, from);
            save("home-widgets", layout);
            render();
          }
        };
        widgets.append(card);
      }
      const settings = document.createElement("a");
      settings.href = "/settings";
      settings.textContent = "Настроить виджеты";
      settings.className = "tool-note";
      widgets.append(settings);
    }
    render();
    overview?.after(widgets);
    async function refreshWidgets() {
      if (document.hidden) return;
      try {
        if (!hidden.includes("radar")) {
          const r = await fetch("/api/lab/radar?exchange=kraken&timeframe=1H");
          if (r.ok) {
            const d = await r.json(),
              node = widgets.querySelector("[data-widget-content=radar]");
            if (node)
              node.textContent = `REST · ${d.events.length} аномалий · ${new Date(d.time).toLocaleTimeString()}`;
          }
        }
      } catch {
        const node = widgets.querySelector("[data-widget-content=radar]");
        if (node) node.textContent = "OFFLINE · источник недоступен";
      }
      try {
        if (!hidden.includes("structure")) {
          const r = await fetch(
            "/api/chart?exchange=kraken&symbol=BTCUSD&timeframe=1H",
          );
          if (r.ok) {
            const d = await r.json();
            if (!window.StructureCore)
              await new Promise((resolve, reject) => {
                const s = document.createElement("script");
                s.src = "/structure-core.js";
                s.onload = resolve;
                s.onerror = reject;
                document.head.append(s);
              });
            const events = StructureCore.scan(d.candles).events.filter(
                (e) => e.status === "active" && e.type === "Compression",
              ),
              node = widgets.querySelector("[data-widget-content=structure]");
            if (node)
              node.textContent = `BTC/USD 1H · активных компрессий: ${events.length} · REST`;
          }
        }
      } catch {}
      const node = widgets.querySelector("[data-widget-content=whales]");
      if (node)
        node.textContent = `Избранных адресов: ${get("whale-wallets", []).length} · локальный список`;
    }
    refreshWidgets();
    const widgetTimer = setInterval(refreshWidgets, 60000);
    addEventListener("pagehide", () => clearInterval(widgetTimer), {
      once: true,
    });
  }
})();
