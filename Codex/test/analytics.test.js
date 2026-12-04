const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parseHyperliquid } = require("../public/derivatives-core");
const { analyze } = require("../public/flow-core");

test("derivatives preserve units, absent values, and omit delisted instruments", () => {
  const result = parseHyperliquid([
    {
      universe: [
        { name: "BTC" },
        { name: "OLD", isDelisted: true },
        { name: "ETH" },
      ],
    },
    [
      {
        markPx: "100",
        prevDayPx: "80",
        funding: "0.0001",
        openInterest: "5",
        dayNtlVlm: "10000",
      },
      { markPx: "1" },
      {
        markPx: "10",
        prevDayPx: "",
        funding: null,
        openInterest: null,
        dayNtlVlm: "0",
      },
    ],
  ]);
  assert.equal(result.length, 2);
  assert.equal(result[0].funding, 0.01);
  assert.equal(result[0].openInterestValue, 500);
  assert.equal(result[0].change, 25);
  assert.equal(result[1].funding, null);
  assert.equal(result[1].openInterestValue, null);
  assert.equal(result[1].volume, 0);
  assert.throws(() => parseHyperliquid([{ universe: [{ name: "BTC" }] }, []]));
});

test("trade delta and value area use only valid sampled trades", () => {
  const timestamp = "2026-01-01T00:00:00Z";
  const result = analyze(
    [
      { price: 100, size: 10, side: "buy", timestamp },
      { price: 101, size: 3, side: "sell", timestamp },
      { price: 102, size: 2, side: "unknown", timestamp },
      { price: 0, size: 100, side: "buy", timestamp },
      { price: 99, size: 100, side: "buy", timestamp: "bad" },
    ],
    3,
  );
  assert.equal(result.count, 3);
  assert.equal(result.delta, 7);
  assert.equal(result.unknown, 2);
  assert.equal(result.total, 15);
  assert.ok(result.valueAreaShare >= 0.7);
  assert.ok(result.val <= result.pocLow && result.vah >= result.pocHigh);
  assert.equal(analyze([]), null);
});

test("single-price trades do not divide by zero", () => {
  const data = analyze([
    { price: 50, size: 1, side: "sell", timestamp: "2026-01-01T00:00:00Z" },
  ]);
  assert.equal(data.pocLow, 50);
  assert.equal(data.pocHigh, 50);
  assert.equal(data.val, 50);
  assert.equal(data.vah, 50);
  assert.equal(data.delta, -1);
});
