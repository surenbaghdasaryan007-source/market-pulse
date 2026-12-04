const { test } = require("node:test");
const assert = require("node:assert/strict");
const math = require("../public/chart-math");
const { candle, normalize, aggregate, history } = require("../chart-data");
test("OHLCV rejects missing, negative, inverted and nonfinite fields", () => {
  assert.equal(candle(100, 10, 12, 9, 11, 3).volume, 3);
  for (const row of [
    [100, 10, 9, 8, 11, 1],
    [100, 10, 12, 11, 11, 1],
    [100, 10, 12, 9, 11, -1],
    [100, 10, 12, 9, 11, null],
    [100, 10, Infinity, 9, 11, 1],
  ])
    assert.equal(candle(...row), null);
});
test("12-hour buckets preserve actual OHLC and sum base volume, omitting incomplete leading bucket", () => {
  const rows = [
    candle(14400, 10, 13, 9, 12, 2),
    candle(43200, 20, 23, 18, 21, 3),
    candle(57600, 21, 24, 19, 22, 4),
    candle(72000, 22, 26, 20, 25, 5),
  ];
  assert.deepEqual(aggregate(rows, 43200), [
    { time: 43200, open: 20, high: 26, low: 18, close: 25, volume: 12 },
  ]);
  assert.deepEqual(
    normalize([rows[2], rows[1], rows[2]]).map((r) => r.time),
    [43200, 57600],
  );
});
test("EMA and SMA have independent warm-up and known values", () => {
  assert.deepEqual(math.sma([1, 2, 3, 4, 5], 3), [null, null, 2, 3, 4]);
  assert.deepEqual(math.ema([1, 2, 3, 4, 5], 3), [null, null, 2, 3, 4]);
  assert.deepEqual(math.ema([10, 10], 3), [null, null]);
});
test("Wilder RSI handles flat, rising and falling sequences without NaN", () => {
  assert.equal(math.rsi(Array(20).fill(10)).at(-1), 50);
  assert.equal(
    math.rsi(Array.from({ length: 20 }, (_, i) => i + 1)).at(-1),
    100,
  );
  assert.equal(
    math.rsi(Array.from({ length: 20 }, (_, i) => 20 - i)).at(-1),
    0,
  );
  assert.equal(math.rsi([1, 2, 3]).at(-1), null);
});
test("VWAP uses typical price and base volume and resets at UTC midnight", () => {
  const rows = [
    { time: 86340, high: 12, low: 9, close: 9, volume: 2 },
    { time: 86350, high: 15, low: 12, close: 12, volume: 1 },
    { time: 86400, high: 21, low: 18, close: 18, volume: 1 },
  ];
  assert.deepEqual(math.vwap(rows), [10, 11, 19]);
  assert.equal(math.vwap([{ ...rows[0], volume: 0 }])[0], null);
});
test("MACD has no invented warm-up and is zero for a constant price", () => {
  const d = math.macd(Array(60).fill(100));
  assert.equal(d.line[24], null);
  assert.equal(d.line[25], 0);
  assert.equal(d.signal[32], null);
  assert.equal(d.signal[33], 0);
  assert.equal(d.histogram.at(-1), 0);
});
test("history disallows arbitrary upstream URLs and cross-exchange quote substitution", async () => {
  await assert.rejects(
    history("unknown", "BTCUSD", "1H"),
    (e) => e.status === 400,
  );
  await assert.rejects(
    history("kraken", "BTCUSDT", "1H"),
    (e) => e.status === 400,
  );
  await assert.rejects(
    history("binance", "BTCUSDT", "2H"),
    (e) => e.status === 400,
  );
});
test("exchange adapters sort, validate and preserve volume; a failed provider is never substituted", async () => {
  const old = global.fetch;
  let url = "";
  try {
    global.fetch = async (u) => {
      url = u;
      return {
        ok: true,
        json: async () => ({
          retCode: 0,
          result: {
            list: [
              ["120000", "11", "13", "10", "12", "4"],
              ["60000", "10", "12", "9", "11", "3"],
            ],
          },
        }),
      };
    };
    const d = await history("bybit", "TSTUSDT", "1m");
    assert.ok(url.startsWith("https://api.bybit.com/"));
    assert.equal(d.candles[0].time, 60);
    assert.equal(d.candles[1].volume, 4);
    assert.equal(d.exchange, "bybit");
    global.fetch = async () => ({ ok: false, status: 403 });
    await assert.rejects(history("binance", "TSTUSDT", "1m"), /HTTP 403/);
  } finally {
    global.fetch = old;
  }
});
