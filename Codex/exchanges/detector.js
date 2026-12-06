"use strict";
const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const cv = (a) => {
  const m = avg(a);
  return m > 0 ? Math.sqrt(avg(a.map((v) => (v - m) ** 2))) / m : Infinity;
};
// Lag correlation of interval residuals, normalized on each overlapping window.
// A repeated alternating or multi-leg gap pattern can look phased at the mean
// period, even when it is really a recurring burst rather than single cadence.
function gapCorrelation(delays, lag) {
  const n = delays.length - lag;
  if (n < 5) return null;
  let x = 0, y = 0, xx = 0, yy = 0, xy = 0;
  for (let i = 0; i < n; i++) {
    const a = delays[i], b = delays[i + lag];
    x += a; y += b; xx += a * a; yy += b * b; xy += a * b;
  }
  const variances = (xx - x * x / n) * (yy - y * y / n);
  return variances > 0 ? Math.max(-1, Math.min(1, (xy - x * y / n) / Math.sqrt(variances))) : null;
}
const clamp = (n) => Math.min(100, Math.max(0, Math.round(n)));
function summary(rows) {
  const first = rows[0],
    last = rows.at(-1);
  let amount = 0,
    volume = 0,
    delta = 0;
  for (const t of rows) {
    amount += t.size;
    volume += t.price * t.size;
    delta += (t.side === "buy" ? 1 : -1) * t.size;
  }
  return {
    start: first.time,
    last: last.time,
    count: rows.length,
    amount,
    volume,
    average: volume / rows.length,
    interval:
      rows.length > 1 ? (last.time - first.time) / (rows.length - 1) : null,
    delta,
    change: 100 * (last.price / first.price - 1),
    price: last.price,
    low: Math.min(...rows.map((t) => t.price)),
    high: Math.max(...rows.map((t) => t.price)),
    prints: rows
      .slice(-12)
      .map((t) => ({ time: t.time, price: t.price, volume: t.price * t.size })),
  };
}
function validBook(s) {
  if (!s || !Number.isFinite(s.time) || s.time <= 0 ||
      !Array.isArray(s.bids) || !Array.isArray(s.asks) ||
      !s.bids.length || !s.asks.length) return false;
  const validSide = (rows, descending) => rows.every((r, i) =>
    Number.isFinite(r.price) && r.price > 0 && Number.isFinite(r.size) &&
    r.size > 0 && (!i || (descending ? rows[i-1].price > r.price : rows[i-1].price < r.price)));
  return validSide(s.bids, true) && validSide(s.asks, false) &&
    s.bids[0].price < s.asks[0].price;
}
function createDetector(market, publish) {
  const seen = new Set(),
    recentIds = [],
    groups = new Map(),
    bins = [],
    episodes = new Map();
  let bookSince = 0,
    lastTime = 0,
    current = null,
    previousBook = null,
    levels = new Map(),
    drops = 0,
    received = 0,
    bookUpdates = 0,
    bookSamples = 0,
    lastSampleTime = null,
    bookDrops = 0,
    bookInvalid = 0,
    bookRepeated = 0,
    bookOutOfOrder = 0,
    lastBookTime = null;
  const bucketMs = 5000;
  function event(type, side, s, score, reason, key = "", period = 15000) {
    const k = type + ":" + side + ":" + key,
      old = episodes.get(k);
    const continuing =
      old && s.start <= old.last + period && s.last >= old.last;
    const start = continuing ? old.start : s.start;
    const id = continuing
      ? old.id
      : [market.exchange, market.type, market.raw, k, start].join(":");
    // Summary describes exactly its evidence window, even when an episode spans several windows.
    const e = {
      ...market,
      ...s,
      id,
      type,
      marketType: market.type,
      side,
      start,
      windowStart: s.start,
      score: clamp(score),
      reason,
      idleMs: Math.max(period, 5000),
      quality: market.quality || "Публичные исполнения · неполное покрытие",
    };
    episodes.delete(k);
    episodes.set(k, e);
    if (episodes.size > 128) episodes.delete(episodes.keys().next().value);
    publish(e);
    return e;
  }
  function cadence(t) {
    const key = t.side + ":" + Math.round(Math.log(t.size) / Math.log(1.12));
    const rows = groups.get(key) || [];
    groups.delete(key);
    groups.set(key, rows);
    if (groups.size > 96) groups.delete(groups.keys().next().value);
    if (
      t.aggregated || t.noId || t.id == null ||
      rows.at(-1)?.time === t.time || rows.blockedAt === t.time
    ) {
      // Do not build cadence from an unambiguous subset of a same-time batch,
      // nor through publication aggregates with the same side and size.
      rows.length = 0;
      rows.blockedAt = t.time;
      return;
    }
    if (t.time - (rows.at(-1)?.time || 0) > 330000) rows.length = 0;
    rows.push(t);
    if (rows.length > 20) rows.shift();
    // Eight complete gaps give lags 1–3 at least five overlapping observations.
    if (rows.length < 9) return;
    const sizes = rows.map((x) => x.size),
      delays = rows.slice(1).map((x, i) => x.time - rows[i].time);
    const interval = avg(delays),
      regularity = cv(delays),
      sizeCV = cv(sizes);
    if (
      interval < 1000 ||
      interval > 300000 ||
      Math.min(...delays) < 450 ||
      sizeCV > 0.08
    )
      return;
    const s = summary(rows);
    if (s.volume < 10000 || bins.length < 6) return;
    const other =
      bins.reduce((n, b) => n + b.volume, 0) /
      Math.max(
        1,
        bins.reduce((n, b) => n + b.count, 0),
      );
    if (s.volume < 12 * other) return;
    // Periodic phase concentration rejects runs with similar local intervals but drifting phase.
    const phase = rows.map(
      (r) => (2 * Math.PI * (r.time - rows[0].time)) / interval,
    );
    const coherence = Math.hypot(
      avg(phase.map(Math.cos)),
      avg(phase.map(Math.sin)),
    );
    const opposite =
      groups.get(
        (t.side === "buy" ? "sell" : "buy") + key.slice(key.indexOf(":")),
      ) || [];
    if (
      opposite.filter((x) => x.time >= rows[0].time).length >
      rows.length * 0.4
    )
      return;
    const correlations = [1, 2, 3].map((lag) => gapCorrelation(delays, lag));
    const strongest = Math.max(...correlations.map((r) => Math.abs(r ?? 0)));
    // Small timestamp jitter is expected even on a genuine schedule; only
    // reject pronounced and repeated long/short gap structures.
    if (regularity >= 0.08 && strongest >= 0.92) return;
    const twap = regularity <= 0.22 && coherence >= 0.75;
    if (!twap && (rows.length < 12 || sizeCV > 0.025 || regularity > 0.6))
      return;
    event(
      twap ? "TWAP" : "Order Slicing",
      t.side,
      s,
      45 + Math.min(25, s.count) + 25 * (1 - Math.min(1, regularity)),
      s.count +
        " исполнений; фазовая согласованность " +
        coherence.toFixed(2) +
        "; CV интервала " +
        regularity.toFixed(2) +
        ", CV размера " +
        sizeCV.toFixed(2) +
        "; max |автокорреляция лагов 1–3| " + strongest.toFixed(2) +
        ".",
      key,
      3 * interval,
    );
  }
  function participation(b) {
    const sample = [...bins.slice(-5), b];
    if (
      bins.length < 12 ||
      !sample.every(
        (x, i) =>
          x.count >= 6 && (!i || x.stamp - sample[i - 1].stamp === bucketMs),
      )
    )
      return;
    const total = sample.reduce((n, x) => n + x.volume, 0);
    if (total < 50000) return;
    const share = sample.reduce((n, x) => n + x.buy, 0) / total,
      side = share >= 0.5 ? "buy" : "sell";
    const fraction = sample.map((x) => x[side] / x.volume);
    const first = sample[0],
      count = sample.reduce((n, x) => n + x.count, 0);
    const s = {
      start: first.startTrade,
      last: b.last,
      count,
      amount: sample.reduce((n, x) => n + x.amount, 0),
      volume: total,
      average: total / count,
      interval: (b.last - first.startTrade) / (count - 1),
      delta: sample.reduce((n, x) => n + x.delta, 0),
      change: 100 * (b.close / first.open - 1),
      price: b.close,
      low: Math.min(...sample.map((x) => x.low)),
      high: Math.max(...sample.map((x) => x.high)),
      prints: b.prints,
    };
    const dominant = avg(fraction),
      prevShare = avg(bins.slice(0, -5).map((x) => x[side] / x.volume));
    if (dominant < prevShare + 0.12 || dominant < 0.65) return;
    if (fraction.every((v) => v >= 0.6) && Math.abs(s.change) < 0.18)
      event(
        side === "buy" ? "Accumulation" : "Distribution",
        side,
        s,
        45 + dominant * 40,
        "Шесть интервалов с перевесом taker и изменением цены менее 0,18%.",
      );
    if (
      dominant < 0.93 &&
      cv(fraction) < 0.07 &&
      cv(sample.map((x) => x.volume)) > 0.35
    )
      event(
        "VWAP Execution",
        side,
        s,
        45 + dominant * 30 + 12,
        "Стабильная доля стороны в шести интервалах при переменном общем обороте. Измерены все сделки окна.",
      );
  }
  function finish(b) {
    participation(b);
    if (bins.length >= 10 && b.count >= 8 && b.volume >= 10000) {
      const mean = avg(bins.map((v) => v.volume)),
        ratio = b.volume / mean;
      const share = Math.max(b.buy, b.sell) / b.volume,
        side = b.buy > b.sell ? "buy" : "sell";
      const deltaPct = (b.close / b.open - 1) * 100,
        direction = side === "buy" ? 1 : -1;
      if (
        ratio >= 2.5 &&
        share >= 0.78 &&
        b.count >= 1.5 * avg(bins.map((v) => v.count))
      ) {
        const stats = {
          start: b.startTrade,
          last: b.last,
          count: b.count,
          volume: b.volume,
          amount: b.amount,
          average: b.volume / b.count,
          interval: (b.last - b.startTrade) / (b.count - 1),
          delta: b.delta,
          change: deltaPct,
          price: b.close,
          low: b.low,
          high: b.high,
          prints: b.prints,
        };
        const reason =
          "Оборот 5с / среднее " +
          ratio.toFixed(2) +
          "×; доля агрессора " +
          (share * 100).toFixed(0) +
          "%; Δ цены " +
          deltaPct.toFixed(3) +
          "%.";
        event(
          "Aggressive " + (side === "buy" ? "Buying" : "Selling"),
          side,
          stats,
          35 + share * 30 + Math.min(35, ratio * 6),
          reason,
        );
        const normal = avg(
          bins.map((x) => Math.abs(x.close / x.open - 1) * 100),
        );
        if (direction * deltaPct > Math.max(0.2, 3 * normal))
          event(
            side === "buy" ? "Pump Activity" : "Dump Activity",
            side,
            stats,
            50 + Math.min(50, ratio * 8),
            reason,
          );
        else if (
          Math.abs(deltaPct) < Math.max(0.025, normal * 0.4) &&
          previousBook &&
          Math.abs(previousBook.time - b.last) < 3000
        ) {
          const passive = side === "buy" ? "sell" : "buy",
            level =
              passive === "buy" ? previousBook.bids[0] : previousBook.asks[0];
          const key = (passive === "buy" ? "bid:" : "ask:") + level?.price;
          const depth = levels.get(key), executions = b.passiveFills.get(key);
          if (
            depth && executions &&
            depth.observations >= 3 &&
            depth.start <= b.startTrade + 500 &&
            Math.abs(depth.time - b.last) <= 750 &&
            executions.count >= 3 &&
            executions.notional >= (side === "buy" ? b.buy : b.sell) * 0.25 &&
            level.price >= b.low && level.price <= b.high
          )
            event(
              "Absorption",
              passive,
              stats,
              45 + Math.min(45, ratio * 8),
              reason + " Встречный уровень удерживался по L2; на нём наблюдалось " +
                executions.count + " исполнений агрессора. Оценка, не подтверждение скрытого ордера.",
              key,
            );
        }
      }
    }
    bins.push(b);
    if (bins.length > 60) bins.shift();
  }
  function trade(t) {
    if (
      !t ||
      !["buy", "sell"].includes(t.side) ||
      !(t.size > 0 && t.price > 0 && t.time > 0) ||
      !Number.isFinite(t.price * t.size) ||
      !Number.isFinite(t.time)
    )
      return;
    if (seen.has(t.id)) return;
    if (t.time < lastTime) {
      drops++;
      return;
    }
    lastTime = t.time;
    received++;
    seen.add(t.id);
    recentIds.push(t.id);
    if (recentIds.length >= 8192)
      for (const id of recentIds.splice(0, 4096)) seen.delete(id);
    const stamp = Math.floor(t.time / bucketMs) * bucketMs;
    if (current && stamp !== current.stamp) {
      if (stamp - current.stamp > bucketMs * 2) {
        bins.length = 0;
      } else finish(current);
      current = null;
    }
    if (!current)
      current = {
        stamp,
        startTrade: t.time,
        open: t.price,
        close: t.price,
        low: t.price,
        high: t.price,
        count: 0,
        volume: 0,
        delta: 0,
        buy: 0,
        sell: 0,
        amount: 0,
        prints: [],
        passiveFills: new Map(),
      };
    const b = current,
      volume = t.price * t.size;
    b.close = t.price;
    b.last = t.time;
    b.low = Math.min(b.low, t.price);
    b.high = Math.max(b.high, t.price);
    b.count++;
    b.amount += t.size;
    b.volume += volume;
    b[t.side] += volume;
    b.delta += (t.side === "buy" ? 1 : -1) * t.size;
    if (b.prints.length < 12)
      b.prints.push({ time: t.time, price: t.price, volume });
    const levelKey = (t.side === "buy" ? "ask:" : "bid:") + t.price;
    const l = levels.get(levelKey);
    if (l && t.time >= l.time && t.time - l.time <= 3000 && !t.aggregated && !t.noId && t.id != null) {
      l.filled += t.size;
      l.count++;
      l.last = t.time;
      // Absorption requires real, identified, unaggregated executions at this
      // exact opposite-side level within this trade bucket, not at nearby prices.
      const fill = b.passiveFills.get(levelKey);
      if (fill) { fill.count++; fill.notional += volume; }
      else if (b.passiveFills.size < 32)
        b.passiveFills.set(levelKey, { count: 1, notional: volume });
    }
    cadence(t);
    return true;
  }
  function book(s) {
    // A publish-time sample can show that depth arrived, but cannot be
    // sequenced against matching-time trades to prove replenishment.
    if (s?.sampled === true) {
      if (!validBook(s) || s.time <= (lastSampleTime ?? 0)) return false;
      bookSamples++;
      lastSampleTime = s.time;
      return true;
    }
    if (!validBook(s)) {
      bookDrops++;
      bookInvalid++;
      levels.clear();
      bookSince = 0;
      previousBook = null;
      lastBookTime = null;
      return false;
    }
    if (previousBook && s.time <= previousBook.time) {
      bookDrops++;
      if (s.time === previousBook.time) bookRepeated++;
      else bookOutOfOrder++;
      return false;
    }
    bookUpdates++;
    lastBookTime = s.time;
    if (!bookSince) bookSince = s.time;
    const next = new Map();
    for (const [bookSide, rows] of [
      ["bid", s.bids],
      ["ask", s.asks],
    ]) {
      for (const { price, size } of rows.slice(0, 12)) {
        if (!(size > 0 && price > 0)) continue;
        const k = bookSide + ":" + price,
          old = levels.get(k);
        if (!old || s.time - old.time > 3000 || s.time - old.start > 120000) {
          next.set(k, {
            start: s.time,
            time: s.time,
            size,
            price,
            wall:
              !!previousBook &&
              rows.length >= 5 &&
              size >
                6 *
                  avg(rows.filter((r) => r.price !== price).map((r) => r.size)),
            first: size,
            total: 0,
            count: 0,
            filled: 0,
            reloads: 0,
            observations: 1,
          });
          continue;
        }
        old.total += old.filled;
        if (
          old.filled >= old.size * 0.25 &&
          size >= old.size - old.filled * 0.5
        )
          old.reloads++;
        if (
          old.filled &&
          old.reloads >= 3 &&
          old.total >= 2 * old.first &&
          price * old.total >= 10000
        ) {
          const side = bookSide === "bid" ? "buy" : "sell";
          event(
            "Iceberg",
            side,
            {
              start: old.start,
              last: old.last,
              price,
              low: price,
              high: price,
              count: old.count,
              amount: old.total,
              volume: price * old.total,
              average: (price * old.total) / old.count,
              interval: null,
              delta: (side === "buy" ? -1 : 1) * old.total,
              change: 0,
              prints: [],
            },
            48 + Math.min(45, old.reloads * 8),
            old.reloads +
              " пополнения уровня " +
              price +
              " после агрессивных исполнений; исполнено / исходный L2 " +
              (old.total / old.first).toFixed(2) +
              "×.",
            k,
          );
        }
        old.filled = 0;
        old.size = size;
        old.time = s.time;
        old.observations++;
        next.set(k, old);
      }
    }
    if (
      market.exchange === "kraken" &&
      previousBook &&
      s.time - bookSince > 30000 &&
      Math.abs(s.time - lastTime) < 2000
    )
      for (const [key, l] of levels) {
        if (
          next.has(key) ||
          l.filled ||
          l.total ||
          l.size * l.price < 10000 ||
          !l.wall ||
          s.time - l.start > 1500 ||
          s.time - l.start < 100
        )
          continue;
        const bid = key.startsWith("bid:"),
          rows = bid ? s.bids : s.asks;
        if (
          !rows.length ||
          (bid ? l.price < rows.at(-1).price : l.price > rows.at(-1).price)
        )
          continue;
        event(
          "Spoofing Suspected",
          bid ? "buy" : "sell",
          {
            start: l.start,
            last: s.time,
            price: l.price,
            low: l.price,
            high: l.price,
            count: 0,
            amount: 0,
            volume: 0,
            average: null,
            interval: null,
            delta: null,
            change: null,
            prints: [],
          },
          60,
          "Крупный уровень исчез за ≤1,5с. Исполнения здесь не наблюдались; намерение неизвестно.",
          key,
        );
      }
    levels = next;
    previousBook = s;
    return true;
  }
  function gap() {
    groups.clear();
    bins.length = 0;
    episodes.clear();
    levels.clear();
    bookSince = 0;
    current = null;
    previousBook = null;
    lastBookTime = null;
    lastSampleTime = null;
    lastTime = 0;
  }
  return { trade, book, gap, stats: () => ({ received, drops, bookUpdates, bookSamples, lastSampleTime, bookDrops, bookInvalid, bookRepeated, bookOutOfOrder, lastBookTime }) };
}
function status(e, now, online) {
  if (!online) return "DATA UNAVAILABLE";
  const age = now - e.last;
  return age <= e.idleMs
    ? "ACTIVE"
    : age <= e.idleMs * 3
      ? "PAUSED"
      : "INACTIVE";
}
module.exports = { createDetector, status, summary, validBook };
