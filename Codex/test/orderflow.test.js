const { test } = require("node:test");
const assert = require("node:assert/strict");
const f = require("../public/orderflow-core");
test("CVD and footprint use deduplicated aggressor trades, never unknown-side volume", () => {
  const trades = [
    { id: "a", time: 60000, price: 100, size: 2, side: "buy" },
    { id: "b", time: 61000, price: 101, size: 1, side: "sell" },
    { id: "c", time: 120000, price: 100, size: 4, side: "buy" },
    { id: "z", time: 120000, price: 100, size: 100, side: "unknown" },
  ];
  const d = f.analyze([...trades, trades[0]], { priceStep: 1 });
  assert.equal(d.buy, 6);
  assert.equal(d.sell, 1);
  assert.equal(d.cvd, 5);
  assert.equal(d.delta[0].cvd, 1);
  assert.equal(
    d.footprint.reduce((s, x) => s + x.buy - x.sell, 0),
    5,
  );
  assert.equal(d.poc, 100);
  assert.equal(d.candles[0].close, 101);
});
