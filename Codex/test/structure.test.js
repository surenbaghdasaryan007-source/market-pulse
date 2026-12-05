const { test } = require("node:test");
const assert = require("node:assert/strict");
const core = require("../public/structure-core");
const rows = Array.from({ length: 120 }, (_, i) => {
  const close = 100 + Math.sin(i * 0.7) * 5 + i * 0.1;
  return {
    time: 3600 * (i + 1),
    open: close - 0.3,
    close,
    high: close + 1,
    low: close - 1,
    volume: 10,
  };
});
test("structure events do not repaint their confirmation timestamps with future candles", () => {
  const full = core.scan(rows, { now: 1e15 }).events;
  const prefix = core.scan(rows.slice(0, 80), { now: 1e15 }).events;
  assert(prefix.length > 0);
  assert.deepEqual(
    prefix.map((e) => [e.id, e.type, e.time, e.originTime]),
    full
      .filter((e) => e.time <= rows[79].time)
      .map((e) => [e.id, e.type, e.time, e.originTime]),
  );
  assert(prefix.every((e) => e.originTime <= e.confirmedAt));
});
test("incomplete candles never trigger structure and zones expire by configured lifetime", () => {
  const a = core.scan(rows, { now: rows[80].time * 1000 });
  const b = core.scan(rows.slice(0, 80), { now: 1e15 });
  assert.deepEqual(a.events, b.events);
  const result = core.scan(rows, { now: 1e15, zoneLife: 5 });
  assert(result.events.some((e) => e.status === "expired"));
});
test("exact FVG bounds, mitigation, IFVG and BPR are causal on controlled OHLCV", () => {
  const candles = Array.from({ length: 25 }, (_, i) => ({
    time: (i + 1) * 3600,
    open: 100,
    close: 100,
    high: 101,
    low: 99,
    volume: 10,
  }));
  const bar = (o, h, l, c) => ({
    time: (candles.length + 1) * 3600,
    open: o,
    high: h,
    low: l,
    close: c,
    volume: 10,
  });
  candles.push(bar(101, 105, 101, 104));
  candles.push(bar(104, 106, 103, 105));
  const formed = core
    .scan(candles, { now: 1e15, minGapATR: 0 })
    .events.find((e) => e.type === "FVG" && e.time === candles.at(-1).time);
  assert(formed);
  assert.equal(formed.low, 101);
  assert.equal(formed.high, 103);
  assert.equal(formed.fillPct, 0);
  candles.push(bar(104, 105, 102, 104));
  let gap = core
    .scan(candles, { now: 1e15, minGapATR: 0 })
    .events.find((e) => e.id === formed.id);
  assert.equal(gap.fillPct, 50);
  assert.equal(gap.lifecycle, "Partially Mitigated");
  assert.equal(gap.retests, 1);
  candles.push(bar(102, 103, 100, 102));
  gap = core
    .scan(candles, { now: 1e15, minGapATR: 0 })
    .events.find((e) => e.id === formed.id);
  assert.equal(gap.fillPct, 100);
  assert.equal(gap.lifecycle, "Fully Mitigated");
  candles.push(bar(100, 101, 98, 99));
  const full = core.scan(candles, { now: 1e15, minGapATR: 0 });
  assert.equal(
    full.events.find((e) => e.id === formed.id).lifecycle,
    "Invalidated",
  );
  assert(
    full.events.some(
      (e) => e.type === "Inverse FVG" && e.low === 101 && e.high === 103,
    ),
  );
});
test("BOS endpoints begin at a confirmed swing, OB requires displacement", () => {
  const forced = [
    ...rows,
    {
      time: 121 * 3600,
      open: 110,
      high: 140,
      low: 108,
      close: 139,
      volume: 100,
    },
  ];
  const s = core.scan(forced, { now: 1e15 });
  const breaks = s.events.filter((e) => ["BOS", "CHoCH"].includes(e.type));
  assert(breaks.length > 0);
  assert(breaks.every((e) => e.originTime < e.time));
  const strict = core.scan(rows, { now: 1e15, displacement: 100 });
  assert(!strict.events.some((e) => e.type === "Order Block"));
});
test("bearish FVG and BPR use exact opposite-gap overlap", () => {
  const base = Array.from({ length: 25 }, (_, i) => ({
    time: (i + 1) * 3600,
    open: 100,
    close: 100,
    high: 101,
    low: 99,
    volume: 10,
  }));
  function push(o, h, l, c) {
    base.push({
      time: (base.length + 1) * 3600,
      open: o,
      high: h,
      low: l,
      close: c,
      volume: 10,
    });
  }
  push(101, 105, 101, 104);
  push(104, 106, 103, 105);
  push(104, 105, 102, 104);
  push(102, 102, 101.2, 101.5);
  const events = core.scan(base, { now: 1e15, minGapATR: 0 }).events,
    bear = events.find(
      (e) =>
        e.type === "FVG" &&
        e.direction === "bear" &&
        e.time === base.at(-1).time,
    ),
    bpr = events.find((e) => e.type === "BPR");
  assert(bear);
  assert.equal(bear.low, 102);
  assert.equal(bear.high, 103);
  assert(bpr);
  assert.equal(bpr.low, 102);
  assert.equal(bpr.high, 103);
});
