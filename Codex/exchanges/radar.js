"use strict";
const { recentPrints } = require("./recent-prints");
const universe = require("./universe"),
  { venues } = require("./adapters"),
  { connect, urls } = require("./streams"),
  { createDetector, status } = require("./detector");
const pools = new Map(),
  events = new Map(),
  maxGroups = 3,
  maxInstruments = 8;
function retain(e) {
  events.delete(e.id);
  events.set(e.id, e);
  while (events.size > 1000) events.delete(events.keys().next().value);
}
// Cross-venue attribution is restricted to explicitly identified native assets.
const canonical = new Set(["BTC", "ETH", "SOL", "XRP", "DOGE"]);
const latestPressure = new Map();
function record(e) {
  retain(e);
  if (
    !canonical.has(e.base) ||
    !e.type.startsWith("Aggressive ") ||
    !universe.dollarQuotes.has(e.quote)
  )
    return;
  const key = e.base + ":" + e.side;
  const other = latestPressure.get(key);
  if (
    other &&
    other.exchange !== e.exchange &&
    Math.abs(other.last - e.last) <= 5000
  ) {
    retain({
      ...e,
      type: "Cross-Exchange Activity",
      id: e.id + ":cross:" + other.exchange,
      reason:
        "Синхронное давление " +
        other.exchange +
        " " +
        other.marketType +
        " и " +
        e.exchange +
        " " +
        e.marketType +
        ". Метрики относятся к выбранному инструменту.",
    });
  }
  latestPressure.set(key, e);
}
function sweep(now = Date.now()) {
  for (const [k, p] of pools)
    if (now - p.touch > 75000) {
      p.stop?.();
      pools.delete(k);
    }
  for (const [id, e] of events) if (now - e.last > 3600000) events.delete(id);
}
const timer = setInterval(sweep, 15000);
timer.unref();
function ranked(v) {
  const turnover = (q) =>
    q?.volume ?? (q?.baseVolume > 0 ? q.baseVolume * q.price : null);
  const eligible = [...v.markets.rows.values()].filter(
    (m) =>
      universe.dollarQuotes.has(m.quote) &&
      m.multiplier > 0 &&
      turnover(v.quotes.rows.get(m.raw)) > 0,
  );
  const score = (m) => {
    const q = v.quotes.rows.get(m.raw);
    return (
      Math.log1p(turnover(q)) * Math.sqrt(Math.min(70, q.rangePct ?? 0) + 1)
    );
  };
  return eligible.sort((a, b) => score(b) - score(a)).slice(0, 100);
}
// Reserve a liquid reference market to verify actual trade ingestion even
// when highly volatile, thinly traded products dominate the anomaly shortlist.
function liquidReference(v) {
  const turnover = m => {
    const q = v.quotes.rows.get(m.raw);
    return q?.volume ?? (q?.baseVolume > 0 ? q.baseVolume * q.price : 0);
  };
  return [...v.markets.rows.values()]
    .filter(m => universe.dollarQuotes.has(m.quote) && m.multiplier > 0 && turnover(m) > 0)
    .sort((a,b) => turnover(b)-turnover(a))[0] || null;
}
function health() {
  const now = Date.now();
  return [...pools.values()].map((p) => ({
    key: p.key,
    selected: p.markets.length,
    received: [...p.detectors.values()].reduce(
      (n, d) => n + d.stats().received,
      0,
    ),
    dropped: [...p.detectors.values()].reduce((n, d) => n + d.stats().drops, 0),
    bookUpdates: [...p.detectors.values()].reduce((n,d) => n + d.stats().bookUpdates,0),
    bookSamples: [...p.detectors.values()].reduce((n,d) => n + d.stats().bookSamples,0),
    latestSample: Math.max(0,...[...p.detectors.values()].map(d => d.stats().lastSampleTime || 0)) || null,
    bookDrops: [...p.detectors.values()].reduce((n,d) => n + d.stats().bookDrops,0),
    bookInvalid: [...p.detectors.values()].reduce((n,d) => n + d.stats().bookInvalid,0),
    bookRepeated: [...p.detectors.values()].reduce((n,d) => n + d.stats().bookRepeated,0),
    bookOutOfOrder: [...p.detectors.values()].reduce((n,d) => n + d.stats().bookOutOfOrder,0),
    latestBook: Math.max(0,...[...p.detectors.values()].map(d => d.stats().lastBookTime || 0)) || null,
    gaps: p.gaps,
    latest: p.last.size ? Math.max(...p.last.values()) : null,
    cpuMs: p.cpuMs,
    work: p.work,
    leaseSeconds: Math.max(0, Math.ceil((p.touch + 75000 - now) / 1000)),
    issue: p.issue,
  }));
}
function monitor(key, v, priority) {
  if (!urls[key]) return null;
  const now = Date.now();
  sweep(now);
  let p = pools.get(key);
  if (!p && pools.size >= maxGroups) return null;
  if (!p) {
    p = {
      key,
      touch: now,
      lastSelection: 0,
      markets: [],
      detectors: new Map(),
      pins: new Map(),
      last: new Map(),
      prints: new Map(),
      gaps: 0,
      issue: null,
      cpuMs: 0,
      work: 0,
      liqs: new Map(),
      oi: new Map(),
    };
    pools.set(key, p);
  }
  p.touch = now;
  if (p.quoteAt !== v.quotes.at) {
    p.quoteAt = v.quotes.at;
    for (const m of p.markets) {
      const t = v.quotes.rows.get(m.raw);
      if (!(t?.oiBase > 0 && t.price > 0)) continue;
      const history = p.oi.get(m.raw) || [];
      history.push({ value: t.oiBase, price: t.price, time: p.quoteAt });
      p.oi.set(
        m.raw,
        history.filter((x) => p.quoteAt - x.time < 16 * 60000),
      );
    }
  }
  if (priority && v.markets.rows.get(priority)?.multiplier > 0) p.pins.set(priority, now);
  for (const [k, t] of p.pins)
    if (now - t > 90000 || !(v.markets.rows.get(k)?.multiplier > 0)) p.pins.delete(k);
  while (p.pins.size > 4) p.pins.delete(p.pins.keys().next().value);
  const removedMarket = p.markets.some((m) => !(v.markets.rows.get(m.raw)?.multiplier > 0));
  if (
    !removedMarket && now - p.lastSelection < 60000 &&
    (!priority || p.detectors.has(priority) || now - p.lastSelection < 10000)
  )
    return p;
  const reference = liquidReference(v);
  const active = ranked(v),
    previous = new Set(p.markets.map((m) => m.raw)),
    limit = process.memoryUsage().rss > 350 * 1048576 ? 4 : maxInstruments;
  // Keep previous members within a 2× rank band before promoting replacements.
  const keep = active.slice(0, limit * 2).filter((m) => previous.has(m.raw));
  const selected = [
    ...new Map(
      [
        ...Array.from(p.pins.keys(), (id) => v.markets.rows.get(id)).filter(
          Boolean,
        ),
        ...(reference ? [reference] : []),
        ...keep,
        ...active,
      ].map((m) => [m.raw, m]),
    ).values(),
  ].slice(0, limit);
  p.lastSelection = now;
  p.activeCount = active.length;
  if (
    selected.length > 0 && selected
      .map((m) => m.raw)
      .sort()
      .join("|") ===
      p.markets
        .map((m) => m.raw)
        .sort()
        .join("|")
  )
    return p;
  p.stop?.();
  p.stop = null;
  p.last.clear();
  for (const raw of p.prints.keys())
    if (!selected.some((m) => m.raw === raw)) p.prints.delete(raw);
  p.liqs.clear();
  for (const raw of p.oi.keys())
    if (!selected.some((m) => m.raw === raw)) p.oi.delete(raw);
  p.markets = selected;
  p.detectors.clear();
  p.issue = null;
  if (!selected.length) {
    p.issue = [v.markets.error, v.quotes.error].filter(Boolean).join("; ") || "Нет подходящих активных инструментов";
    // Failed/empty venues have no upstream subscription and must not consume a group slot.
    pools.delete(key);
    return p;
  }
  for (const m of selected)
    p.detectors.set(
      m.raw,
      createDetector(
        { ...m, exchange: venues[key].name, type: venues[key].type },
        (e) => {
          if (e.type === "Pump Activity" || e.type === "Dump Activity") {
            const dir = e.type === "Pump Activity" ? "short" : "long",
              liq = p.liqs.get(m.raw + ":" + dir);
            const oi = p.oi.get(m.raw);
            if (liq && Math.abs(e.last - liq.time) <= 15000) {
              e.reason +=
                " Bybit также сообщил о ликвидации " +
                dir +
                " (≈" +
                liq.notional.toFixed(2) +
                " " +
                m.quote +
                " по bankruptcy price).";
              if (
                oi?.length >= 2 &&
                oi.at(-1).time - oi[0].time >= 60000 &&
                e.last - oi.at(-1).time < 90000 &&
                oi.at(-1).value < oi[0].value * 0.995
              )
                e.reason +=
                  " Возможный " +
                  dir +
                  " squeeze: OI за наблюдаемое окно снизился более чем на 0,5%.";
            }
          }
          record(e);
        },
      ),
    );
  p.stop = connect(key, selected, {
    trade(m, t) {
      const d = p.detectors.get(m.raw),
        start = performance.now();
      if (d?.trade(t)) {
        p.last.set(m.raw, t.time);
        if (!p.prints.has(m.raw)) p.prints.set(m.raw, recentPrints());
        p.prints.get(m.raw).push(t);
        p.issue = null;
      }
      p.cpuMs += performance.now() - start;
      p.work++;
    },
    liquidation(m, l) {
      p.liqs.set(m.raw + ":" + l.position, l);
    },
    book(m, b) {
      p.detectors.get(m.raw)?.book(b);
    },
    gap() {
      p.gaps++;
      p.last.clear();
      p.liqs.clear();
      for (const d of p.detectors.values()) d.gap();
    },
    issue(msg) {
      p.issue = msg;
    },
  });
  return p;
}
async function snapshot(key, priority) {
  const v = await universe.refresh(key),
    p = monitor(key, v, priority);
  const now = Date.now(),
    online = (m) => now - (p?.last.get(m) || 0) < 60000;
  return {
    at: now,
    key,
    supported: !!urls[key],
    issue:
      p?.issue || [v.markets.error, v.quotes.error].filter(Boolean).join("; ") || (!p && urls[key] ? "Лимит групп или нет подписки" : null),
    catalogErrors: [v.markets.error, v.quotes.error].filter(Boolean),
    priorityMissing: !!priority && !v.markets.rows.has(priority),
    gaps: p?.gaps ?? null,
    capacity: maxGroups * maxInstruments,
    activeCount: p?.activeCount || 0,
    rssMB: Math.round(process.memoryUsage().rss / 1048576),
    instruments: (p?.markets || []).map((m) => ({
      raw: m.raw,
      last: p.last.get(m.raw) || null,
      ...p.detectors.get(m.raw).stats(),
    })),
    ...(priority ? { tape: p?.detectors.has(priority) ? p.prints.get(priority)?.newest() || [] : [] } : {}),
    events: [...events.values()]
      .filter((e) => e.exchange + ":" + e.marketType === key)
      .reverse()
      .map((e) => ({ ...e, status: status(e, now, online(e.raw)) })),
  };
}
module.exports = { snapshot, ranked, liquidReference, events, health };
