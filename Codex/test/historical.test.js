const { test } = require("node:test"),
  assert = require("node:assert/strict"),
  { range } = require("../historical-data");
const start = 1600000000,
  step = 60,
  rows = Array.from({ length: 1800 }, (_, i) => ({
    time: start + i * step,
    open: 100,
    high: 102,
    low: 99,
    close: 101,
    volume: 10,
  }));
test("historical paginator requests strictly earlier pages, deduplicates and never fabricates candles", async () => {
  const cursors = [];
  const r = await range(
    "binance",
    "BTCUSDT",
    "1m",
    { start, end: start + 1800 * step, limit: 1800 },
    async (ex, s, tf, o) => {
      cursors.push(o.before);
      return {
        source: ex,
        candles: rows.filter((c) => c.time < o.before).slice(-600),
      };
    },
  );
  assert.equal(r.candles.length, 1800);
  assert(cursors.every((v, i) => !i || v < cursors[i - 1]));
  assert.deepEqual(r.candles, rows);
  assert.equal(r.coverage.partial, false);
});
test("Kraken limited history and gaps remain explicit; future boundaries rejected", async () => {
  const r = await range(
    "kraken",
    "BTCUSD",
    "1m",
    { start, end: start + 1800 * step, limit: 1800 },
    async () => ({ candles: rows.slice(-600) }),
  );
  assert.equal(r.candles.length, 600);
  assert(r.coverage.partial);
  assert.equal(r.coverage.canPage, false);
  await assert.rejects(
    range("binance", "BTCUSDT", "1m", {
      start,
      end: Math.floor(Date.now() / 1000) + 86400,
      limit: 600,
    }),
    /Проверьте/,
  );
});
