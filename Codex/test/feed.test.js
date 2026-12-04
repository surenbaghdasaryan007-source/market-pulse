const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const fs = require("node:fs");
test("live feed ignores older candles, throttles rendering and releases socket and timers", async () => {
  const timers = new Map(),
    listeners = new Map(),
    sockets = [];
  let next = 0,
    data = [],
    statuses = [];
  class Socket {
    static OPEN = 1;
    constructor() {
      this.readyState = 1;
      sockets.push(this);
    }
    send() {}
    close() {
      this.closed = true;
    }
  }
  const context = {
    window: {},
    document: {
      hidden: false,
      addEventListener: (n, f) => listeners.set(n, f),
      removeEventListener: (n) => listeners.delete(n),
    },
    URLSearchParams,
    AbortController,
    AbortSignal,
    WebSocket: Socket,
    Date,
    JSON,
    Number,
    Object,
    Array,
    Math,
    Map,
    Promise,
    setInterval: (f) => {
      timers.set(++next, f);
      return next;
    },
    clearInterval: (id) => timers.delete(id),
    setTimeout: (f) => {
      timers.set(++next, f);
      return next;
    },
    clearTimeout: (id) => timers.delete(id),
    fetch: async () => ({
      ok: true,
      json: async () => ({
        candles: [
          { time: 60, open: 10, high: 12, low: 9, close: 11, volume: 2 },
        ],
        fetchedAt: new Date().toISOString(),
      }),
    }),
  };
  vm.runInNewContext(
    fs.readFileSync(require.resolve("../public/market-feed.js"), "utf8"),
    context,
  );
  const feed = context.window.MPFeed.start({
    exchange: "binance",
    symbol: "BTCUSDT",
    timeframe: "1m",
    onData: (rows) => data.push(JSON.parse(JSON.stringify(rows))),
    onStatus: (kind) => statuses.push(kind),
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(data.length, 1);
  assert.equal(sockets.length, 1);
  const ws = sockets[0],
    packet = (t, c, v) =>
      JSON.stringify({
        k: { s: "BTCUSDT", t, o: "10", h: "12", l: "9", c, v },
      });
  ws.onmessage({ data: packet(0, "10", "1") });
  assert.equal(data.length, 1);
  ws.onmessage({ data: packet(60000, "12", "3") });
  ws.onmessage({ data: packet(60000, "11", "4") });
  assert.equal(data.length, 1);
  const render = timers.get(2);
  assert.ok(render);
  timers.delete(2);
  render();
  assert.equal(data.length, 2);
  assert.equal(data.at(-1)[0].volume, 4);
  assert.equal(statuses.at(-1), "live");
  feed.stop();
  assert.equal(ws.closed, true);
  assert.equal(listeners.size, 0);
  assert.equal(timers.size, 0);
});
