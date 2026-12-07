const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readPlannerSnapshot, plannerOverlay } = require("../public/charts");

const minute = 60;
const tick = 1720000200;
const timeframe = "15m";
const context = { venue: "bybit:perp", product: "BTCUSDT", timeframe };
const bars = Array.from({ length: 120 }, (_, i) => ({ time: tick + i * 15 * minute }));
const lastClosed = bars.at(-3).time;
const now = (lastClosed + 16 * minute) * 1000;
const long = {
  direction: "long", timeframe, status: "awaiting-confirmation",
  createdAt: lastClosed + 15 * minute, expiresAt: lastClosed + 30 * minute,
  entryLow: 95, entryHigh: 98, stop: 89, targets: [103, 112],
};
const poi = {
  type: "FVG", high: 99, low: 95, timeframe, time: bars.at(-5).time,
  originTime: bars.at(-7).time, direction: "bull", status: "active", reason: "Test",
  fillPct: 11, priority: 88,
};
const payload = {
  market: { venue: context.venue, product: context.product },
  analysis: {
    status: "setup", asOf: now, frames: [{ timeframe, latest: lastClosed }],
    zones: [poi], scenarios: [long],
  },
};
const parse = (p = payload, ctx = context, date = now) =>
  readPlannerSnapshot(JSON.stringify(p), ctx, date);

test("chart snapshot must match the exchange, market type, native product and exact timeframe", () => {
  assert.equal(parse().latest, lastClosed);
  assert.equal(parse(payload, { ...context, venue: "bybit:spot" }), null);
  assert.equal(parse(payload, { ...context, product: "BTCUSDC" }), null);
  assert.equal(parse(payload, { ...context, timeframe: "4H" }), null);
  assert.equal(parse(payload, { ...context, timeframe: "__proto__" }), null);
  assert.equal(parse(payload, context, now + 86400001), null);
  assert.equal(parse(payload, context, now - 300001), null);
  assert.equal(readPlannerSnapshot("{bad json", context, now), null);
  assert.equal(readPlannerSnapshot(" ".repeat(131073), context, now), null);
});

test("malformed zones and unrealistic or mismatched scenarios cannot create chart levels", () => {
  const bad = {
    ...payload, analysis: {
      ...payload.analysis, zones: [{ ...poi, type: "<img>" }, { ...poi, time: now }, poi],
      scenarios: [
        { ...long, stop: 96 },
        { ...long, targets: [97] },
        { ...long, timeframe: "1H" },
        { ...long, expiresAt: now },
      ],
    },
  };
  assert.equal(parse(bad).zones.length, 1);
  assert.deepEqual(parse(bad).plans, []);
  const noSetup = parse({ ...payload, analysis: { ...payload.analysis, status: "no-setup" } });
  assert.deepEqual(noSetup.plans, []);
  assert.equal(noSetup.zones.length, 1);
});

test("plan chart levels stop on real snapshot candles; rank, selection and toggles control overlays", () => {
  const snapshot = parse();
  const plan = snapshot.plans[0];
  const result = plannerOverlay(snapshot, plan, bars, true, true);
  assert.deepEqual(result.events.map((e) => e.type),
    ["POI · FVG", "План · вход", "План · стоп", "План · цель 1", "План · цель 2"]);
  for (const event of result.events) {
    assert.equal(event.endTime, lastClosed);
    assert.ok(event.originTime <= event.endTime);
  }
  assert.equal(result.range.to, bars.at(-1).time);
  assert.deepEqual(plannerOverlay(snapshot, plan, bars.slice(-2), true, true), { events: [], range: null });
  assert.deepEqual(plannerOverlay(snapshot, plan, bars, true, false).events.map((e) => e.type), ["POI · FVG"]);
  assert.equal(plannerOverlay(snapshot, plan, bars, false, true).events.length, 4);
  assert.equal(plannerOverlay(snapshot, plan, bars, false, false).events.length, 0);
  const ranked = {
    ...snapshot, zones: Array.from({ length: 10 }, (_, i) => ({ ...poi, priority: i, low: 90 + i })),
  };
  assert.deepEqual(plannerOverlay(ranked, plan, bars, true, false).events.map((e) => e.low),
    [99, 98, 97, 96, 95, 94]);
});
