"use strict";
const { candles } = require("./candles");
const { refresh } = require("./universe");
const { ranked, events } = require("./radar");

const jobs = new Map();
const minutes = 60000;
const activeWindow = 90000;
const windows = [5, 15, 60, 240, 1440];
function metrics(bars, step, now = Date.now()) {
  const closed = bars.filter((b) => (b.time + step) * 1000 <= now);
  const last = closed.at(-1);
  if (!last || now - (last.time + step) * 1000 > 2 * step * 1000) return null;
  const byTime = new Map(closed.map((b) => [b.time, b]));
  const out = { time: (last.time + step) * 1000 };
  for (const n of windows) {
    const prior = byTime.get(last.time - n * 60);
    if (prior?.close > 0)
      out["change" + n] = 100 * (last.close / prior.close - 1);
  }
  const latest = closed.slice(-21);
  if (
    latest.length !== 21 ||
    !latest.every((b, i) => !i || b.time - latest[i - 1].time === step)
  )
    return out;
  const ranges = [],
    returns = [];
  for (let i = 1; i < latest.length; i++) {
    const b = latest[i],
      prev = latest[i - 1].close;
    ranges.push(
      Math.max(b.high - b.low, Math.abs(b.high - prev), Math.abs(b.low - prev)),
    );
    returns.push(Math.log(b.close / prev));
  }
  const mean = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;
  out.atrPct = (100 * mean(ranges.slice(-14))) / last.close;
  const avg = mean(returns);
  out.volatility =
    100 *
    Math.sqrt(
      returns.reduce((s, x) => s + (x - avg) ** 2, 0) / (returns.length - 1),
    );
  if (latest.every((b) => typeof b.volume === "number" && b.volume >= 0)) {
    const priorVol = mean(latest.slice(0, -1).map((b) => b.volume));
    if (priorVol > 0) out.relativeVolume = last.volume / priorVol;
  }
  const inside = latest.slice(-6, -1),
    prior = latest.slice(0, -6);
  const width = (rows) =>
    Math.max(...rows.map((b) => b.high)) - Math.min(...rows.map((b) => b.low));
  out.breakout =
    width(inside) < 0.45 * width(prior) &&
    (last.close > Math.max(...inside.map((b) => b.high)) ||
      last.close < Math.min(...inside.map((b) => b.low)));
  return out;
}
// One exchange request at a time per active venue. Keep the work leased to visible clients.
async function run(job, key, markets) {
  job.running = true;
  try {
    for (const m of markets) {
      if (Date.now() - job.touch > activeWindow) break;
      const stored = job.rows.get(m.raw);
      if (stored && Date.now() - stored.checked < 5 * minutes) continue;
      const entry = {
        raw: m.raw,
        base: m.base,
        quote: m.quote,
        checked: Date.now(),
      };
      try {
        const bars = await candles(key, m.raw, "15m");
        const observed = metrics(bars.candles, 900);
        if (observed) Object.assign(entry, observed);
        else entry.error = "Нет свежих закрытых свечей 15m";
        const recent = await candles(key, m.raw, "1m");
        const short = metrics(recent.candles, 60);
        if (short?.change5 != null) entry.change5 = short.change5;
      } catch (e) {
        entry.error = e.message;
      }
      job.rows.set(m.raw, entry);
      await new Promise((resolve) => setTimeout(resolve, 350));
    }
  } finally {
    job.running = false;
  }
}
async function rankings(key) {
  const state = await refresh(key),
    now = Date.now();
  for (const [k, v] of jobs)
    if (!v.running && now - v.touch > 10 * minutes) jobs.delete(k);
  let job = jobs.get(key);
  if (!job) {
    if (
      [...jobs.values()].filter((j) => now - j.touch < activeWindow).length >= 3
    )
      throw Object.assign(
        Error("Заняты три группы аналитики. Повторите позже."),
        { status: 429 },
      );
    job = { rows: new Map(), running: false, touch: 0 };
    jobs.set(key, job);
  }
  job.touch = now;
  const selected = ranked(state);
  const btc = [...state.markets.rows.values()].find(
    (m) =>
      m.base === "BTC" &&
      m.quote ===
        ({ "kraken:spot": "USD", "hyperliquid:perp": "USDC" }[key] || "USDT"),
  );
  const markets = [
    ...new Map(
      [...(btc ? [btc] : []), ...selected].map((m) => [m.raw, m]),
    ).values(),
  ].slice(0, 100);
  const ids = new Set(markets.map((m) => m.raw));
  for (const id of job.rows.keys()) if (!ids.has(id)) job.rows.delete(id);
  if (!job.running) run(job, key, markets).catch(() => {});
  const reference = job.rows.get(btc?.raw);
  const counts = new Map();
  for (const e of events.values())
    if (e.exchange + ":" + e.marketType === key && now - e.last < 15 * minutes)
      counts.set(e.raw, (counts.get(e.raw) || 0) + 1);
  return {
    key,
    at: now,
    universe: state.markets.rows.size,
    selected: markets.length,
    running: job.running,
    rows: [...job.rows.values()].map((r) => ({
      ...r,
      turnover: state.quotes.rows.get(r.raw)?.volume ?? null,
      spread: state.quotes.rows.get(r.raw)?.spreadBps ?? null,
      relativeStrength:
        r.change60 != null &&
        reference?.change60 != null &&
        reference.time === r.time
          ? r.change60 - reference.change60
          : null,
      events: counts.get(r.raw) ?? null,
    })),
  };
}
module.exports = { rankings, metrics };
