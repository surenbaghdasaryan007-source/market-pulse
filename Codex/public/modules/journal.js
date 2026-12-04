import { content, esc, fmt, table, row, store, script } from "/workbench.js";
export async function mount() {
  await script("/journal-core.js");
  const db = await new Promise((resolve, reject) => {
    const r = indexedDB.open("market-pulse-private", 1);
    r.onupgradeneeded = () =>
      r.result.createObjectStore("trades", { keyPath: "id" });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () =>
      reject(new Error("Браузер запретил локальную базу журнала"));
  });
  const transact = (mode, fn) =>
    new Promise((resolve, reject) => {
      const t = db.transaction("trades", mode),
        r = fn(t.objectStore("trades"));
      t.oncomplete = () => resolve(r?.result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  let trades = await transact("readonly", (s) => s.getAll()),
    editing = null,
    screenshot = null;
  content.innerHTML = `<section class="tool-panel"><h2>Сделка · хранится только на этом устройстве</h2><form id="tradeForm" class="tool-form">${[
    ["asset", "Актив", "text"],
    ["exchange", "Биржа", "text"],
    ["entry", "Вход", "number"],
    ["exit", "Выход (пусто = открыта)", "number"],
    ["size", "Размер базового актива", "number"],
    ["stop", "Stop Loss", "number"],
    ["take", "Take Profit", "number"],
    ["fees", "Все комиссии, котировка", "number"],
    ["opened", "Дата входа UTC", "datetime-local"],
    ["closed", "Дата выхода UTC", "datetime-local"],
    ["strategy", "Стратегия", "text"],
  ]
    .map(
      ([k, t, type]) =>
        `<label>${t}<input name="${k}" type="${type}" ${type === "number" ? 'step="any" min="0"' : ""} ${["asset", "entry", "size", "opened"].includes(k) ? "required" : ""}></label>`,
    )
    .join(
      "",
    )}<label>Направление<select name="side"><option>Long</option><option>Short</option></select></label><label>Котировка<select name="quote"><option>USDT</option><option>USD</option><option>USDC</option></select></label><label>Причина входа<textarea name="reason" maxlength="4000"></textarea></label><label>Заметки<textarea name="notes" maxlength="8000"></textarea></label><label>Скриншот PNG/JPEG/WebP ≤2МБ<input id="tradeScreenshot" type="file" accept="image/png,image/jpeg,image/webp"></label><button type="submit">Сохранить сделку</button><button type="button" id="cancelEdit">Новая сделка</button></form><p id="journalMessage" class="tool-status"></p></section><div class="tool-toolbar"><label>Статистика в <select id="journalQuote"><option>USDT</option><option>USD</option><option>USDC</option></select></label><label>Начальный капитал <input id="journalCapital" type="number" min="1" value="${store.get("journal-capital", 10000)}"></label><label>Импорт CSV <input id="journalImport" type="file" accept=".csv,text/csv"></label><button id="journalExport">Экспорт CSV</button><button id="journalBackup">Резервная копия JSON со скриншотами</button><label>Восстановить JSON<input id="journalRestore" type="file" accept=".json,application/json"></label></div><p class="tool-note">CSV: asset,exchange,side,entry,exit,size,stop,take,fees,quote,opened,closed,strategy,reason,notes. Время — ISO UTC. Размер в базовом активе; ROI к стоимости входа, без предположения о плече. Котировки не суммируются. Нет передачи сделок или скриншотов на сервер. Очистка данных браузера удалит журнал; сохраняйте резервные копии.</p><div id="journalStats" class="tool-grid"></div><svg id="equityCurve" viewBox="0 0 1000 180" role="img" aria-label="Кривая капитала" style="width:100%;height:180px"></svg><div id="journalTable"></div><div class="tool-grid"><section class="tool-panel"><h2>По стратегиям</h2><div id="strategyStats"></div></section><section class="tool-panel"><h2>Сессии по часу входа UTC</h2><div id="sessionStats"></div></section></div><section class="tool-panel"><h2>Календарь прибыльности · закрытые сделки UTC</h2><label>Месяц <input id="journalMonth" type="month" value="${new Date().toISOString().slice(0, 7)}"></label><div id="profitCalendar"></div></section>`;
  const form = document.querySelector("#tradeForm"),
    msg = (t) => (document.querySelector("#journalMessage").textContent = t);
  form.elements.opened.value = new Date().toISOString().slice(0, 16);
  form.elements.fees.value = 0;
  document.querySelector("#tradeScreenshot").onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    if (
      f.size > 2000000 ||
      !["image/png", "image/jpeg", "image/webp"].includes(f.type)
    ) {
      msg("Недопустимый файл");
      e.target.value = "";
      return;
    }
    screenshot = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = reject;
      r.readAsDataURL(f);
    });
  };
  const reset = () => {
    editing = null;
    screenshot = null;
    form.reset();
    form.elements.opened.value = new Date().toISOString().slice(0, 16);
    form.elements.fees.value = 0;
  };
  document.querySelector("#cancelEdit").onclick = reset;
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const raw = Object.fromEntries(new FormData(form));
      raw.opened = raw.opened ? raw.opened + "Z" : "";
      raw.closed = raw.closed ? raw.closed + "Z" : "";
      const trade = JournalCore.trade({
        ...raw,
        id: editing || crypto.randomUUID(),
        screenshot,
      });
      if (!trade.asset) throw new Error("Введите актив");
      await transact("readwrite", (s) => s.put(trade));
      trades = trades.filter((x) => x.id !== trade.id);
      trades.push(trade);
      reset();
      render();
      msg("Сохранено локально");
    } catch (e) {
      msg(e.message);
    }
  };
  function download(name, text, type) {
    const u = URL.createObjectURL(new Blob([text], { type })),
      a = document.createElement("a");
    a.href = u;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(u), 1000);
  }
  document.querySelector("#journalExport").onclick = () =>
    download("market-pulse-journal.csv", JournalCore.csv(trades), "text/csv");
  document.querySelector("#journalBackup").onclick = () =>
    download(
      "market-pulse-private-journal.json",
      JSON.stringify({ version: 1, trades }),
      "application/json",
    );
  async function importRows(rows) {
    if (rows.length + trades.length > 5000)
      throw new Error("Лимит 5000 сделок");
    const normalized = rows.map((r) =>
      JournalCore.trade({ ...r, id: crypto.randomUUID() }),
    );
    await transact("readwrite", (s) => {
      for (const t of normalized) s.put(t);
    });
    trades.push(...normalized);
    render();
    msg(`Импортировано ${normalized.length} сделок; существующие сохранены`);
  }
  document.querySelector("#journalImport").onchange = async (e) => {
    try {
      const f = e.target.files[0];
      if (!f) return;
      if (f.size > 15000000) throw new Error("Файл слишком большой");
      await importRows(JournalCore.parseCSV(await f.text()));
    } catch (e) {
      msg(e.message);
    }
  };
  document.querySelector("#journalRestore").onchange = async (e) => {
    try {
      const f = e.target.files[0];
      if (!f || f.size > 30000000) throw new Error("Лимит 30МБ");
      const data = JSON.parse(await f.text());
      if (data.version !== 1 || !Array.isArray(data.trades))
        throw new Error("Неверный формат");
      await importRows(data.trades);
    } catch (e) {
      msg(e.message);
    }
  };
  function render() {
    const quote = document.querySelector("#journalQuote").value,
      capital = +document.querySelector("#journalCapital").value || 10000;
    store.set("journal-capital", capital);
    const selected = trades.filter((t) => t.quote === quote),
      stats = JournalCore.stats(selected, capital);
    document.querySelector("#journalStats").innerHTML = Object.entries({
      Сделок: stats.count,
      "Winrate %": stats.winrate,
      "Profit Factor": stats.profitFactor,
      PnL: stats.pnl,
      "Ожидание / сделку": stats.expectancy,
      "Средняя прибыль": stats.averageWin,
      "Средний убыток": stats.averageLoss,
      "Max DD": stats.maxDD,
      "Max DD %": stats.maxDDPct,
      "Серия побед": stats.winStreak,
      "Серия убытков": stats.lossStreak,
    })
      .map(
        ([k, v]) =>
          `<div class="tool-panel"><span>${k}</span><div class="tool-metric">${v === Infinity ? "∞" : fmt(v)}</div></div>`,
      )
      .join("");
    const curve = stats.curve,
      low = Math.min(...curve.map((p) => p.value)),
      high = Math.max(...curve.map((p) => p.value)),
      points = curve
        .map(
          (p, i) =>
            `${10 + (i / Math.max(1, curve.length - 1)) * 980},${160 - ((p.value - low) / Math.max(1, high - low)) * 140}`,
        )
        .join(" ");
    document.querySelector("#equityCurve").innerHTML =
      `<polyline fill="none" stroke="var(--accent)" stroke-width="2" points="${points}"/><text x="10" y="14" fill="var(--text-3)">${esc(quote)} · ${fmt(low)} — ${fmt(high)}</text>`;
    document.querySelector("#journalTable").innerHTML = table(
      [
        "Актив",
        "Биржа",
        "Сторона",
        "Вход / выход",
        "Размер",
        "PnL",
        "ROI %",
        "План R/R",
        "Факт R",
        "Стратегия",
        "Заметки / причина",
        "Скриншот",
        "Действия",
      ],
      selected
        .slice()
        .sort((a, b) => Date.parse(b.opened) - Date.parse(a.opened))
        .slice(0, 500)
        .map((t) =>
          row([
            esc(t.asset),
            esc(t.exchange),
            t.side,
            fmt(t.entry) + " / " + fmt(t.exit),
            fmt(t.size, 6),
            fmt(t.pnl),
            fmt(t.roi),
            fmt(t.rr),
            fmt(t.realizedR),
            esc(t.strategy),
            `<details><summary>Открыть</summary><p>${esc(t.reason)}</p><p>${esc(t.notes)}</p></details>`,
            t.screenshot
              ? `<a href="${t.screenshot}" download="journal-screenshot"><img class="journal-image" alt="Скриншот сделки" src="${t.screenshot}"></a>`
              : "—",
            `<button data-edit="${t.id}">Изменить</button><button data-remove="${t.id}">Удалить</button>`,
          ]),
        ),
    );
    document.querySelectorAll("[data-edit]").forEach(
      (b) =>
        (b.onclick = () => {
          const t = trades.find((t) => t.id === b.dataset.edit);
          editing = t.id;
          screenshot = t.screenshot;
          for (const [k, v] of Object.entries(t))
            if (form.elements[k])
              form.elements[k].value = ["opened", "closed"].includes(k)
                ? v?.slice(0, 16) || ""
                : (v ?? "");
          form.scrollIntoView({ behavior: "smooth" });
        }),
    );
    document.querySelectorAll("[data-remove]").forEach(
      (b) =>
        (b.onclick = async () => {
          await transact("readwrite", (s) => s.delete(b.dataset.remove));
          trades = trades.filter((t) => t.id !== b.dataset.remove);
          render();
          msg("Сделка удалена из локальной базы");
        }),
    );
    const group = (key) => {
      const groups = new Map();
      for (const t of selected) {
        const k = key(t);
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(t);
      }
      return table(
        ["Группа", "Сделок", "PnL", "Winrate %"],
        [...groups].map(([k, rs]) => {
          const s = JournalCore.stats(rs, capital);
          return row([esc(k), s.count, fmt(s.pnl), fmt(s.winrate)]);
        }),
      );
    };
    document.querySelector("#strategyStats").innerHTML = group(
      (t) => t.strategy || "Без стратегии",
    );
    document.querySelector("#sessionStats").innerHTML = group((t) => {
      const h = new Date(t.opened).getUTCHours();
      return h < 8 ? "00–08 UTC" : h < 16 ? "08–16 UTC" : "16–24 UTC";
    });
    calendar(selected);
  }
  function calendar(
    selected = trades.filter(
      (t) => t.quote === document.querySelector("#journalQuote").value,
    ),
  ) {
    const month = document.querySelector("#journalMonth").value,
      days = new Date(+month.slice(0, 4), +month.slice(5, 7), 0).getDate();
    document.querySelector("#profitCalendar").innerHTML = table(
      ["Дата UTC", "PnL", "Закрытых сделок"],
      Array.from({ length: days }, (_, i) => {
        const date = month + "-" + String(i + 1).padStart(2, "0"),
          rs = selected.filter((t) => t.closed?.startsWith(date));
        return row([
          date,
          rs.length
            ? `<span class="${rs.reduce((s, t) => s + t.pnl, 0) >= 0 ? "positive" : "negative"}">${fmt(rs.reduce((s, t) => s + t.pnl, 0))}</span>`
            : "—",
          rs.length,
        ]);
      }),
    );
  }
  document.querySelector("#journalMonth").onchange = () => calendar();
  document.querySelector("#journalQuote").onchange = document.querySelector(
    "#journalCapital",
  ).onchange = render;
  render();
  addEventListener("pagehide", () => db.close(), { once: true });
}
