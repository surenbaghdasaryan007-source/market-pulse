const { test } = require("node:test");
const assert = require("node:assert/strict");
const r = require("../public/radar-core");
test("radar excludes incomplete candles and has a bounded transparent score", () => {
  const rows = Array.from({ length: 25 }, (_, i) => ({
    time: (i + 1) * 3600,
    open: 100,
    high: 101,
    low: 99,
    close: 100,
    volume: 10,
  }));
  rows[24] = { ...rows[24], high: 110, close: 109, volume: 50 };
  assert.equal(r.scan(rows, { now: 25 * 3600000 }).length, 0);
  const events = r.scan(rows, { now: 27 * 3600000 });
  assert(events.some((x) => x.type === "volume"));
  assert(events.some((x) => x.type === "breakout"));
  assert(events.every((x) => x.score >= 0 && x.score <= 100));
});
test("OI divergence never imputes missing OI or compares other assets", () => {
  assert.equal(
    r.derivatives(
      [{ asset: "BTC", price: 90, oi: null, funding: null }],
      [{ asset: "BTC", price: 100, oi: 10 }],
    ).length,
    0,
  );
  assert(
    r
      .derivatives(
        [{ asset: "BTC", price: 90, oi: 12, funding: 0 }],
        [{ asset: "BTC", price: 100, oi: 10 }],
      )
      .some((x) => x.type === "divergence"),
  );
});
