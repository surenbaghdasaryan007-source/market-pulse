const { test } = require("node:test");
const assert = require("node:assert/strict");
const r = require("../public/radar-core");
test("radar excludes incomplete candles and has a bounded transparent score", () => {
  const rows = Array.from({ length: 25 }, (_, i) => ({
    time: (i + 1) * 3600,
    open: 100,
    high: 101,
    low: 99,
    close: 100,
    volume: 10,
  }));
  rows[24] = { ...rows[24], high: 110, close: 109, volume: 50 };
  assert.equal(r.scan(rows, { now: 25 * 3600000 }).length, 0);
  const events = r.scan(rows, { now: 27 * 3600000 });
  assert(events.some((x) => x.type === "volume"));
  assert(events.some((x) => x.type === "breakout"));
  assert(events.every((x) => x.score >= 0 && x.score <= 100));
});
test("OI divergence never imputes missing OI or compares other assets", () => {
  assert.equal(
    r.derivatives(
      [{ asset: "BTC", price: 90, oi: null, funding: null }],
      [{ asset: "BTC", price: 100, oi: 10 }],
    ).length,
    0,
  );
  assert(
    r
      .derivatives(
        [{ asset: "BTC", price: 90, oi: 12, funding: 0 }],
        [{ asset: "BTC", price: 100, oi: 10 }],
      )
      .some((x) => x.type === "divergence"),
  );
});

test("regular execution patterns are directional and reject stale, duplicate and irregular observations", () => {
  const now = 1000000;
  const trades = Array.from({length: 8}, (_, i) => ({
    id: String(i), time: now - 15000 + i * 1000, price: 100, size: 2, side: "buy"
  }));
  const events = r.executionPatterns(trades, {now});
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "algo-buy-pattern");
  assert.equal(events[0].value, 1600);
  assert.equal(events[0].score, 100);
  assert.equal(r.executionPatterns(trades.map(t => ({...t, side: "sell"})), {now})[0].type, "algo-sell-pattern");
  assert.equal(r.executionPatterns(trades, {now: now + 60000}).length, 0);
  assert.equal(r.executionPatterns(trades.map(t => ({...t, id: "duplicate"})), {now}).length, 0);
  assert.equal(r.executionPatterns(trades.map((t,i) => ({...t, size: i === 3 ? 20 : 2})), {now}).length, 0);
  assert.equal(r.executionPatterns(trades.map((t,i) => ({...t, time: i === 3 ? t.time + 900 : t.time})), {now}).length, 0);
  assert.equal(r.executionPatterns([...trades, ...trades.map((t,i) => ({...t,id:"sell"+i,side:"sell",time:t.time+100}))], {now}).length, 0);
});

test("pressure signals require a populated baseline and meaningful directional volume", () => {
  const now = 120000;
  const baseline = Array.from({length: 12}, (_,i) => ({
    id:"base"+i, time:now-59000+i*2000, price:100, size:1, side:i%2?"buy":"sell"
  }));
  const burst = Array.from({length: 12}, (_,i) => ({
    id:"burst"+i, time:now-29000+i*2000, price:100+i*0.1, size:4, side:"buy"
  }));
  const events = r.pressurePatterns([...baseline,...burst],{now});
  assert.deepEqual(events.map(e=>e.type), ["aggressive-buy","pump-activity"]);
  assert(events.every(e=>e.score>=0 && e.score<=100));
  assert.equal(r.pressurePatterns(burst,{now}).length,0);
  assert.equal(r.pressurePatterns([...baseline,...burst.map((t,i)=>({...t,side:i%2?"buy":"sell"}))],{now}).length,0);
  assert.equal(r.pressurePatterns([...baseline,...burst.map(t=>({...t,id:"repeat"}))],{now}).length,0);
  const down = burst.map((t,i)=>({...t,price:100-i*0.1,side:"sell"}));
  assert.deepEqual(r.pressurePatterns([...baseline,...down],{now}).map(e=>e.type),["aggressive-sell","dump-activity"]);
  const flat = burst.map(t=>({...t,price:100}));
  assert.deepEqual(r.pressurePatterns([...baseline,...flat],{now}).map(e=>e.type),["aggressive-buy"]);
});
