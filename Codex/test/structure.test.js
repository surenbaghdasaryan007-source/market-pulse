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
