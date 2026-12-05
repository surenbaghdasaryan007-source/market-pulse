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
        const viewport = table.closest('.table-scroll');
        if (viewport) {
          viewport.tabIndex = 0;
          viewport.setAttribute('role', 'region');
          viewport.setAttribute('aria-label', 'Таблица данных. Прокрутка стрелками при фокусе.');
        }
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
})();
