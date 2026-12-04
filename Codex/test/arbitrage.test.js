const { test } = require("node:test");
const assert = require("node:assert/strict");
const a = require("../public/arbitrage-core");
const market = (exchange, quote, ask, bid, size = 10) => ({
  asset: "BTC",
  exchange,
  quote,
  market: "spot",
  time: 1000,
  asks: [{ price: ask, size }],
  bids: [{ price: bid, size }],
});
test("arbitrage never equates quote currencies and refuses stale or insufficient depth", () => {
  const rows = [market("a", "USD", 100, 99), market("b", "USDT", 102, 101)];
  assert.equal(a.compare(rows, { capital: 100, now: 1000 }).length, 0);
  rows[1].quote = "USD";
  assert.equal(a.compare(rows, { capital: 100, now: 100000 }).length, 0);
  assert(
    a
      .compare(rows, { capital: 100000, now: 1000 })
      .every((x) => x.net === null),
  );
});
test("net includes depth and two fees, funding is normalized by actual period", () => {
  const rows = [market("a", "USDT", 100, 99), market("b", "USDT", 103, 102)];
  rows[0].funding = 0.001;
  rows[0].fundingHours = 1;
  const r = a.compare(rows, {
    capital: 100,
    fees: { a: 1, b: 1 },
    slippageBps: 0,
    now: 1000,
  })[0];
  assert.equal(r.gross, 2.0000000000000018);
  assert(Math.abs(r.net + 0.02) < 1e-8);
  assert.equal(r.funding8buy, 0.8);
});
