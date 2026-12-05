const { test } = require("node:test"),
  assert = require("node:assert/strict"),
  vm = require("node:vm"),
  fs = require("node:fs");
test("ten analytical channels share one SSE and release it, preserving observed event history", () => {
  const timers = new Map(),
    events = new Map(),
    sockets = [];
  let n = 0;
  class Source {
    constructor(url) {
      this.url = url;
      sockets.push(this);
    }
    close() {
      this.closed = true;
    }
  }
  const ctx = {
    window: {},
    document: { hidden: false, addEventListener: (k, f) => events.set(k, f) },
    addEventListener: (k, f) => events.set(k, f),
    EventSource: Source,
    setTimeout: (f) => {
      timers.set(++n, f);
      return n;
    },
    clearTimeout: (id) => timers.delete(id),
    console,
    Map,
    Set,
    Date,
    JSON,
    encodeURIComponent,
  };
  vm.runInNewContext(
    fs.readFileSync(require.resolve("../public/data-client.js"), "utf8"),
    ctx,
  );
  const stops = [],
    seen = [];
  for (const exchange of ["binance", "bybit"])
    for (const asset of ["BTC", "ETH", "SOL", "XRP", "DOGE"])
      stops.push(
        ctx.window.MPData.subscribe(
          { exchange, asset, kind: "liquidations" },
          (d) => seen.push(d),
        ),
      );
  for (const f of [...timers.values()]) f();
  assert.equal(sockets.length, 1);
  assert.equal(ctx.window.MPData.activeConnections, 1);
  assert.equal(ctx.window.MPData.activeSubscriptions, 10);
  const source = sockets[0],
    now = Date.now();
  source.onmessage({
    data: JSON.stringify({
      exchange: "bybit",
      asset: "BTC",
      kind: "liquidations",
      rows: [{ id: "1", time: now }],
      lastAt: now,
    }),
  });
  source.onmessage({
    data: JSON.stringify({
      exchange: "bybit",
      asset: "BTC",
      kind: "liquidations",
      rows: [{ id: "2", time: now + 1 }],
      lastAt: now + 1,
    }),
  });
  assert.equal(seen.at(-1).rows.length, 2);
  stops.forEach((stop) => stop());
  assert(source.closed);
  assert.equal(ctx.window.MPData.activeConnections, 0);
  assert.equal(timers.size, 0);
});
