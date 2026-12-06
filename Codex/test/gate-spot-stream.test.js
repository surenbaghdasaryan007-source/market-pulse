"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { connect } = require("../exchanges/streams");

test("Gate Spot shares native L2 and trade transport and recovers only from a new snapshot", async () => {
  let socket;
  class FakeSocket {
    constructor(url, options) {
      socket = this; this.url = url; this.options = options;
      this.sent = []; this.readyState = 1;
    }
    send(frame) { this.sent.push(JSON.parse(frame)); }
    close() { this.readyState = 3; this.onclose?.(); }
  }
  const market = { raw: "BTC_USDT", multiplier: 1 };
  const books = [], trades = [], problems = [], gaps = [];
  const stop = connect("gate:spot", [market], {
    book: (m, b) => books.push([m, b]),
    trade: (m, t) => trades.push([m, t]),
    issue: issue => problems.push(issue),
    gap: () => gaps.push(1),
  }, FakeSocket);
  try {
    socket.onopen();
    assert.match(socket.url, /^wss:\/\/api\.gateio\.ws\/ws\/v4\//);
    assert.deepEqual(socket.options.headers, { timeUnit: "microsecond" });
    assert.deepEqual(socket.sent.map(({ channel, payload }) => [channel, payload]), [
      ["spot.trades", ["BTC_USDT"]], ["spot.obu", ["ob.BTC_USDT.50"]],
    ]);
    const emit = (channel, result) => socket.onmessage({ data: JSON.stringify({ channel, event: "update", result }) });
    const t = 1700000000000, s = "ob.BTC_USDT.50";
    const snapshot = { full: true, s, t, u: 123, b: [["100","0.02"], ["99","2"]], a: [["101","0.005"]] };
    emit("spot.obu", { s, t, U: 122, u: 123, b: [["100", "1"]] });
    emit("spot.obu", { ...snapshot, s: "ob.ETH_USDT.50" });
    emit("futures.obu", snapshot);
    assert.equal(books.length, 0);
    emit("spot.obu", snapshot);
    emit("spot.obu", { s, t: t + 170, U: 124, u: 127, b: [["100","0"], ["99","0.01"]], a: [] });
    emit("spot.trades", { currency_pair: "BTC_USDT", id: 1, price: "101", amount: "0.01", side: "buy", create_time_ms: String(t) });
    assert.deepEqual(books.at(-1), [market, {
      bids: [{ price: 99, size: 0.01 }], asks: [{ price: 101, size: 0.005 }], time: t + 170,
    }]);
    assert.equal(trades.at(-1)[1].size, 0.01);
    emit("spot.obu", { s, t: t + 300, U: 129, u: 130, b: [] });
    assert.equal(gaps.length, 1);
    assert.match(problems[0], /пропуск/);
    emit("spot.obu", snapshot);
    assert.equal(books.length, 2);
    // Reconnection clears the old builder and its sequence suppressor.
    await new Promise(resolve => setTimeout(resolve, 1100));
    socket.onopen();
    emit("spot.obu", { s, t: t + 300, U: 129, u: 130, b: [] });
    assert.equal(books.length, 2);
    emit("spot.obu", { ...snapshot, t: t + 500, u: 160 });
    assert.equal(books.length, 3);
  } finally {
    stop();
  }
});
