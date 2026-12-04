(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.JournalCore = factory();
})(globalThis, () => {
  const numeric = (v) =>
    v === null || v === undefined || v === "" ? null : Number(v);
  function trade(raw) {
    const entry = numeric(raw.entry),
      exit = numeric(raw.exit),
      size = numeric(raw.size),
      fees = numeric(raw.fees) ?? 0,
      side =
        raw.side === "Short" ? "Short" : raw.side === "Long" ? "Long" : null,
      opened = Date.parse(raw.opened),
      closed = raw.closed ? Date.parse(raw.closed) : null;
    if (
      !side ||
      !(entry > 0) ||
      !(size > 0) ||
      !Number.isFinite(fees) ||
      fees < 0 ||
      !Number.isFinite(opened) ||
      (exit !== null &&
        (!(exit > 0) || !Number.isFinite(closed) || closed < opened)) ||
      !["USD", "USDT", "USDC"].includes(raw.quote)
    )
      throw new Error(
        "Проверьте направление, цены, размер, комиссии, валюту и даты",
      );
    const stop = numeric(raw.stop),
      take = numeric(raw.take),
      direction = side === "Long" ? 1 : -1;
    if (
      stop !== null &&
      (!Number.isFinite(stop) || !(stop > 0) || (entry - stop) * direction <= 0)
    )
      throw new Error("Stop Loss должен быть со стороны убытка");
    if (
      take !== null &&
      (!Number.isFinite(take) || !(take > 0) || (take - entry) * direction <= 0)
    )
      throw new Error("Take Profit должен быть со стороны прибыли");
    const pnl = exit === null ? null : (exit - entry) * size * direction - fees,
      risk = stop === null ? null : Math.abs(entry - stop) * size;
    return {
      id: raw.id || null,
      asset: String(raw.asset || "")
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, "")
        .slice(0, 16),
      exchange: String(raw.exchange || "").slice(0, 40),
      side,
      entry,
      exit,
      size,
      stop,
      take,
      fees,
      pnl,
      roi: pnl === null ? null : (pnl / (entry * size)) * 100,
      rr:
        stop !== null && take !== null
          ? Math.abs(take - entry) / Math.abs(entry - stop)
          : null,
      realizedR: pnl !== null && risk > 0 ? pnl / risk : null,
      opened: new Date(opened).toISOString(),
      closed: exit === null ? null : new Date(closed).toISOString(),
      quote: raw.quote,
      strategy: String(raw.strategy || "").slice(0, 100),
      reason: String(raw.reason || "").slice(0, 4000),
      notes: String(raw.notes || "").slice(0, 8000),
      screenshot:
        typeof raw.screenshot === "string" &&
        /^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/=]+$/.test(
          raw.screenshot,
        ) &&
        raw.screenshot.length < 3000000
          ? raw.screenshot
          : null,
    };
  }
  function stats(input, capital = 10000) {
    const rows = input
        .filter((t) => t.pnl !== null && Number.isFinite(t.pnl))
        .sort((a, b) => Date.parse(a.closed) - Date.parse(b.closed)),
      wins = rows.filter((t) => t.pnl > 0),
      losses = rows.filter((t) => t.pnl < 0),
      positive = wins.reduce((s, t) => s + t.pnl, 0),
      negative = losses.reduce((s, t) => s - t.pnl, 0);
    let equity = capital,
      peak = capital,
      maxDD = 0,
      maxDDPct = 0,
      winStreak = 0,
      lossStreak = 0,
      w = 0,
      l = 0;
    const curve = [
      {
        time: rows.length ? Date.parse(rows[0].closed) - 1 : Date.now(),
        value: capital,
      },
    ];
    for (const t of rows) {
      equity += t.pnl;
      peak = Math.max(peak, equity);
      maxDD = Math.max(maxDD, peak - equity);
      if (peak > 0)
        maxDDPct = Math.max(maxDDPct, ((peak - equity) / peak) * 100);
      if (t.pnl > 0) {
        w++;
        l = 0;
      } else if (t.pnl < 0) {
        l++;
        w = 0;
      } else {
        w = 0;
        l = 0;
      }
      winStreak = Math.max(w, winStreak);
      lossStreak = Math.max(l, lossStreak);
      curve.push({ time: Date.parse(t.closed), value: equity });
    }
    return {
      count: rows.length,
      winrate: rows.length ? (wins.length / rows.length) * 100 : null,
      profitFactor:
        negative > 0 ? positive / negative : positive > 0 ? Infinity : null,
      expectancy: rows.length ? (positive - negative) / rows.length : null,
      averageWin: wins.length ? positive / wins.length : null,
      averageLoss: losses.length ? -negative / losses.length : null,
      pnl: rows.length ? positive - negative : null,
      maxDD,
      maxDDPct,
      winStreak,
      lossStreak,
      curve,
    };
  }
  function parseCSV(text) {
    if (text.length > 15000000) throw new Error("CSV слишком большой");
    const rows = [];
    let row = [],
      field = "",
      quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (c === '"') {
        if (quoted && text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = !quoted;
      } else if (c === "," && !quoted) {
        row.push(field);
        field = "";
      } else if ((c === "\n" || c === "\r") && !quoted) {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(field);
        if (row.some((x) => x !== "")) rows.push(row);
        row = [];
        field = "";
      } else field += c;
      if (rows.length > 5001) throw new Error("Максимум 5000 сделок");
    }
    if (quoted) throw new Error("Незакрытая кавычка CSV");
    row.push(field);
    if (row.some((x) => x !== "")) rows.push(row);
    const headers = (rows.shift() || []).map((x) => x.replace(/^\uFEFF/, ""));
    if (
      !["asset", "side", "entry", "size", "opened", "quote"].every((k) =>
        headers.includes(k),
      )
    )
      throw new Error("Нужны колонки asset,side,entry,size,opened,quote");
    return rows.map((r, i) => {
      try {
        return trade(
          Object.fromEntries(headers.map((h, j) => [h, r[j] ?? ""])),
        );
      } catch (e) {
        throw new Error(`Строка ${i + 2}: ${e.message}`);
      }
    });
  }
  function csv(rows) {
    const keys = [
      "asset",
      "exchange",
      "side",
      "entry",
      "exit",
      "size",
      "stop",
      "take",
      "fees",
      "quote",
      "opened",
      "closed",
      "strategy",
      "reason",
      "notes",
    ];
    const cell = (v) =>
      '"' +
      String(v ?? "")
        .replace(/^[=+@]/, "'$&")
        .replace(/^-(?=[A-Za-z])/, "'-$&")
        .replace(/"/g, '""') +
      '"';
    return (
      keys.join(",") +
      "\n" +
      rows.map((r) => keys.map((k) => cell(r[k])).join(",")).join("\n")
    );
  }
  return { trade, stats, parseCSV, csv };
});
