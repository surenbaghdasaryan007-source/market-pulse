const { test } = require("node:test"),
  assert = require("node:assert/strict"),
  sim = require("../public/simulation-core");
const order = {
  asset: "BTC",
  exchange: "kraken",
  side: "Long",
  quantity: 2,
  leverage: 2,
  feePct: 0.1,
  slippagePct: 0.05,
  time: 1000,
};
test("paper fills only a new real tick, reserves margin, fees and partial closes reconcile", () => {
  const a = sim.account(1000);
  sim.submit(a, order);
  sim.tick(a, { asset: "BTC", exchange: "kraken", price: 100, time: 1000 });
  assert.equal(a.positions.length, 0);
  sim.tick(a, { asset: "BTC", exchange: "kraken", price: 100, time: 1001 });
  assert.equal(a.positions.length, 1);
  assert.equal(a.positions[0].entry, 100.05);
  const p = a.positions[0];
  sim.close(a, p.id, 0.5, { price: 110, time: 2000 });
  assert.equal(p.quantity, 1);
  sim.close(a, p.id, 1, { price: 110, time: 3000 });
  assert.equal(a.positions.length, 0);
  assert(
    Math.abs(
      a.balance - (a.initial + a.trades.reduce((s, t) => s + t.pnl, 0)),
    ) < 1e-8,
  );
});
test("limit never executes beyond limit including slippage, stops trigger on adverse ticks", () => {
  const a = sim.account();
  sim.submit(a, { ...order, type: "limit", price: 100, stop: 90 });
  sim.tick(a, { asset: "BTC", exchange: "kraken", price: 100, time: 2000 });
  assert.equal(a.positions.length, 0);
  sim.tick(a, { asset: "BTC", exchange: "kraken", price: 99, time: 2001 });
  assert.equal(a.positions.length, 1);
  sim.tick(a, { asset: "BTC", exchange: "kraken", price: 85, time: 2002 });
  assert.equal(a.positions.length, 0);
  assert.equal(a.trades[0].reason, "Stop Loss");
  assert(a.trades[0].exit < 90);
});
test("next-bar backtest preserves prefix trades and chooses stop if candle hits stop and take", () => {
  const rows = Array.from({ length: 30 }, (_, i) => ({
    time: (i + 1) * 3600,
    open: 100 + i,
    close: 101 + i,
    high: 102 + i,
    low: 99 + i,
    volume: 10,
  }));
  rows[25] = { ...rows[25], high: 200, low: 50 };
  const options = {
    capital: 10000,
    quantity: 1,
    stopPct: 2,
    takePct: 4,
    side: "Long",
    leverage: 1,
    feePct: 0.1,
    slippagePct: 0,
    asset: "BTC",
    exchange: "kraken",
    seconds: 3600,
    conditions: [{ type: "EMA", period: 2, direction: "bull" }],
  };
  const prefix = sim.backtest(rows.slice(0, 26), options),
    full = sim.backtest(rows, options);
  assert(prefix.trades.length > 0);
  assert.deepEqual(
    prefix.trades,
    full.trades.filter((t) => t.time <= (rows[25].time + 3600) * 1000),
  );
  assert(prefix.trades.some((t) => t.reason.includes("conservative")));
  assert(prefix.trades.every((t) => t.opened >= rows[2].time * 1000));
});
