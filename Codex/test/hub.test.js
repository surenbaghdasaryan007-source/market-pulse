const { test } = require("node:test");
const assert = require("node:assert/strict");
const h = require("../data-hub");
test("trade normalizers preserve aggressor sides and reject bad values", () => {
  assert.equal(
    h.normalizeTrade(
      { a: 1, p: "100", q: "2", m: true, T: 1000 },
      "binance",
      "BTC",
    ).side,
    "sell",
  );
  assert.equal(
    h.normalizeTrade(
      { i: 2, p: "100", v: "3", S: "Buy", T: 2000 },
      "bybit",
      "BTC",
    ).side,
    "buy",
  );
  assert.equal(
    h.normalizeTrade({ p: null, q: 2, T: 123 }, "binance", "BTC"),
    null,
  );
  assert.equal(h.num(""), null);
});
test("hub refuses unsupported feeds and shares identical subscriptions", () => {
  assert.throws(() => h.stream("evil", "BTC", "trades"));
  assert.throws(() => h.stream("kraken", "BTC", "liquidations"));
  assert.equal(
    h.stream("kraken", "BTC", "trades"),
    h.stream("kraken", "BTC", "trades"),
  );
  assert.equal(h.stream("kraken", "BTC", "book").envelope().lastAt, null);
});

test("Bybit liquidation acknowledgement, direction, notional and shared socket are explicit", () => {
  const previous = global.WebSocket,
    sockets = [];
  class Socket {
    constructor() {
      this.readyState = 1;
      sockets.push(this);
    }
    send() {}
    close() {
      this.readyState = 3;
      this.onclose?.();
    }
  }
  global.WebSocket = Socket;
  let a, b;
  const s = h.stream("bybit", "DOGE", "liquidations");
  assert.equal(s.envelope().startedAt, null);
  const stop1 = s.subscribe((x) => (a = x)),
    stop2 = s.subscribe((x) => (b = x));
  try {
    assert.equal(sockets.length, 1);
    const ws = sockets[0];
    ws.onopen();
    ws.onmessage({ data: JSON.stringify({ op: "subscribe", success: true }) });
    assert.equal(a.status, "LIVE");
    assert.equal(a.rows.length, 0);
    ws.onmessage({
      data: JSON.stringify({
        topic: "allLiquidation.DOGEUSDT",
        data: [
          { T: Date.now(), S: "Buy", v: "100", p: ".1" },
          { T: Date.now(), S: "Sell", v: "50", p: ".1" },
          { T: Date.now(), S: "unknown", v: "999", p: ".1" },
        ],
      }),
    });
    assert.equal(a.rows.length, 2);
    assert.equal(a.rows[0].side, "long");
    assert.equal(a.rows[1].side, "short");
    assert.equal(a.rows[0].notional, 10);
    assert.equal(a.rows[0].priceType, "bankruptcy");
    assert.equal(a.rows.length, b.rows.length);
    assert(a.startedAt > 0);
  } finally {
    stop1();
    stop2();
    sockets.forEach((x) => x.close());
    global.WebSocket = previous;
  }
});
