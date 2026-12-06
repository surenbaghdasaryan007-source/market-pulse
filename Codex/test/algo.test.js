const { test } = require("node:test"),
  assert = require("node:assert/strict");
const { createDetector, status } = require("../exchanges/detector");
const { fill, milliseconds } = require("../exchanges/tape");
function rig() {
  const events = [],
    d = createDetector(
      {
        exchange: "kraken",
        raw: "BTCUSD",
        type: "spot",
        base: "BTC",
        quote: "USD",
      },
      (e) => events.push(e),
    );
  let id = 0;
  const origin = 1700000000000;
  const send = (t, size, side = "buy", price = 100, extra = {}) => {
    const r = {
      time: origin + t,
      id: String(++id),
      side,
      size,
      price,
      ...extra,
    };
    d.trade(r);
    return r;
  };
  for (let i = 0; i < 100; i++)
    send(i * 500, 1 + (i % 11), i % 2 ? "buy" : "sell");
  return { events, d, send, origin };
}
test("periodic slices use exchange time, quote notional and stable episode identity", () => {
  for (const side of ["buy", "sell"]) {
    const { events, send, d } = rig();
    for (let i = 0; i < 16; i++) {
      const row = send(51000 + i * 2000 + (i % 2) * 50, 35, side);
      d.trade(row);
    }
    const e = events.filter((e) => e.type === "TWAP");
    assert(e.length);
    assert.equal(new Set(e.map((x) => x.id)).size, 1);
    assert.equal(e.at(-1).side, side);
    assert.equal(e.at(-1).count, 16);
    assert.equal(e.at(-1).volume, 56000);
    assert.equal(status(e[0], e[0].last + 1e7, true), "INACTIVE");
    assert.equal(status(e[0], e[0].last, false), "DATA UNAVAILABLE");
  }
});
test("batch delivery, duplicate ids, reconnect and aggregated trades do not produce TWAP", () => {
  for (const scenario of [
    "same timestamp",
    "aggregated",
    "gaps",
    "duplicates",
  ]) {
    const { send, d, events } = rig();
    for (let i = 0; i < 30; i++) {
      if (scenario === "gaps" && !(i % 5)) d.gap();
      send(
        51000 + (scenario === "same timestamp" ? 0 : i * 2000),
        40,
        "buy",
        100,
        {
          aggregated: scenario === "aggregated",
          ...(scenario === "duplicates" ? { id: "duplicate" } : {}),
        },
      );
    }
    assert(!events.some((e) => e.type === "TWAP"), scenario);
  }
});
test("three observed replenishments with opposite aggressor produce suspected passive iceberg", () => {
  const { d, events, origin, send } = rig();
  function snapshot(time) {
    d.book({
      time: origin + time,
      bids: [{ price: 100, size: 60 }],
      asks: [{ price: 101, size: 100 }],
    });
  }
  snapshot(51000);
  for (let i = 1; i <= 4; i++) {
    send(51000 + i * 500 - 100, 45, "sell");
    snapshot(51000 + i * 500);
  }
  const e = events.find((x) => x.type === "Iceberg");
  assert(e);
  assert.equal(e.side, "buy");
  assert(e.delta < 0);
});
test("pressure score requires observed baseline; both aggressive directions, pump and dump", () => {
  for (const side of ["buy", "sell"]) {
    const { events, send } = rig();
    for (let i = 0; i < 40; i++)
      send(
        50000 + 100 * i,
        70,
        side,
        100 + (side === "buy" ? 1 : -1) * 0.02 * i,
      );
    send(55000, 1);
    assert(
      events.some(
        (e) =>
          e.type === "Aggressive " + (side === "buy" ? "Buying" : "Selling"),
      ),
    );
    assert(
      events.some(
        (e) => e.type === (side === "buy" ? "Pump Activity" : "Dump Activity"),
      ),
    );
  }
});
test("linear contract quantity and timestamp units", () => {
  assert(
    Math.abs(
      fill({ multiplier: 0.0001 }, 1, 50000, 300, "sell", 1700000000000)
        .notional - 1500,
    ) < 1e-8,
  );
  assert.equal(
    fill({ multiplier: null }, 1, 50000, 300, "sell", 1700000000000),
    null,
  );
  assert.equal(milliseconds(1700000000.25), 1700000000250);
});
test("independent randomized controls: irregular executions with varying quantities", () => {
  let positives = 0,
    seed = 71283;
  const rnd = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < 100; i++) {
    const { events, send } = rig();
    let t = 50100;
    for (let j = 0; j < 100; j++) {
      t += rnd() * 4000 + 10;
      send(t, rnd() * 160 + 0.1, rnd() > 0.5 ? "buy" : "sell");
    }
    if (events.some((e) => e.type === "TWAP" || e.type === "Order Slicing"))
      positives++;
  }
  console.log(
    "Random sequence controls with cadence alerts:",
    positives,
    "/ 100",
  );
  assert(positives <= 5);
});
test("rankings measure aligned closed returns, isolate gaps and reject stale history", () => {
  const { metrics } = require("../exchanges/rankings");
  const start = 1700000000;
  const bars = Array.from({ length: 110 }, (_, i) => ({
    time: start + 900 * i,
    open: 100 + i,
    close: 101 + i,
    high: 102 + i,
    low: 99 + i,
    volume: i === 109 ? 300 : 100,
  }));
  const now = (bars.at(-1).time + 900) * 1000;
  const extra = { ...bars.at(-1), time: now / 1000, close: 100000 };
  const r = metrics([...bars, extra], 900, now);
  assert.equal(r.relativeVolume, 3);
  assert.equal(r.change60, 100 * (210 / 206 - 1));
  assert(r.atrPct > 0 && r.volatility > 0);
  assert.equal(metrics(bars, 900, now + 3600000), null);
  assert.equal(
    metrics(
      bars.filter((_, i) => i !== 105),
      900,
      now,
    ).change60,
    undefined,
  );
});
test("MEXC spot protobuf requires a public trade id and bounded wire framing", () => {
  const { decode } = require("../exchanges/mexc-proto");
  const field = (id, str) => [id * 8 + 2, str.length, ...Buffer.from(str)];
  const item = [
    ...field(1, "100"),
    ...field(2, "2"),
    24,
    1,
    32,
    55,
    ...field(5, "42"),
  ];
  const body = [10, item.length, ...item];
  const frame = Buffer.from([
    ...field(3, "BTCUSDT"),
    210,
    19,
    body.length,
    ...body,
  ]);
  assert.deepEqual(decode(frame), {
    symbol: "BTCUSDT",
    deals: [{ price: "100", size: "2", side: "buy", time: 55, id: "42" }],
  });
  assert.throws(() => decode(frame.subarray(0, -1)));
});

test("liquid reference prefers observed turnover over extreme thin-market range", () => {
  const { liquidReference } = require("../exchanges/radar");
  const markets = [
    {raw:"BTCUSD",quote:"USD",multiplier:1},
    {raw:"THINUSD",quote:"USD",multiplier:1},
    {raw:"UNKNOWNUSD",quote:"USD",multiplier:null},
    {raw:"ALTETH",quote:"ETH",multiplier:1},
  ];
  const v = {markets:{rows:new Map(markets.map(m=>[m.raw,m]))},quotes:{rows:new Map([
    ["BTCUSD",{volume:5000000,rangePct:2}],
    ["THINUSD",{volume:100,rangePct:100}],
    ["UNKNOWNUSD",{volume:100000000}],
    ["ALTETH",{volume:100000000}],
  ])}};
  assert.equal(liquidReference(v).raw,"BTCUSD");
  assert.equal(liquidReference({...v,quotes:{rows:new Map()}}),null);
});

test("offline empty venue never consumes a deep-monitor group slot", async (t) => {
  const universe = require("../exchanges/universe");
  const radar = require("../exchanges/radar");
  t.mock.method(universe, "refresh", async () => ({
    markets:{rows:new Map(),error:"HTTP 403"},
    quotes:{rows:new Map(),error:"HTTP 403",at:0}
  }));
  for (const key of ["bybit:spot","bybit:perp","binance:spot","kraken:spot"]) {
    const result = await radar.snapshot(key);
    assert.equal(result.instruments.length,0);
    assert.match(result.issue,/HTTP 403/);
    assert.equal(radar.health().some(p=>p.key===key),false);
  }
});
test("ranking excludes contracts with unknown size conversion", () => {
  const radar = require("../exchanges/radar");
  const markets = [{raw:"A",quote:"USDT",multiplier:null},{raw:"B",quote:"USDT",multiplier:1}];
  const v = {markets:{rows:new Map(markets.map(m=>[m.raw,m]))},quotes:{rows:new Map(markets.map(m=>[m.raw,{volume:10000,rangePct:10}]))}};
  assert.deepEqual(radar.ranked(v).map(m=>m.raw),["B"]);
});

test("invalid or crossed L2 snapshots do not become iceberg evidence", () => {
  const {validBook,createDetector}=require("../exchanges/detector");
  const events=[],d=createDetector({exchange:"kraken",type:"spot",raw:"BTCUSD"},e=>events.push(e));
  const b={time:1700000000000,bids:[{price:100,size:10}],asks:[{price:101,size:10}]};
  assert.equal(validBook(b),true);
  assert.equal(d.book(b),true);
  assert.equal(d.book(b),false);
  assert.equal(d.book({...b,time:b.time+100,asks:[{price:99,size:10}]}),false);
  assert.equal(d.stats().bookUpdates,1);
  assert.equal(d.stats().bookDrops,2);
  assert.equal(d.stats().lastBookTime,null);
  assert.equal(validBook({...b,bids:[{price:100,size:Infinity}]}),false);
  assert.equal(validBook({...b,bids:[{price:99,size:1},{price:100,size:1}]}),false);
  assert.equal(events.length,0);
  assert.equal(d.book({...b,time:b.time+200}),true);
  d.gap();
  assert.equal(d.stats().lastBookTime,null);
});

test("Kraken exchange timestamps retain fractional milliseconds and distinct book events", () => {
  const {exchangeTimestamp}=require("../exchanges/streams");
  const {createDetector}=require("../exchanges/detector");
  const a=exchangeTimestamp("2026-12-06T20:00:00.123100Z");
  const b=exchangeTimestamp("2026-12-06T20:00:00.123900Z");
  assert(b>a && b-a<1);
  assert.equal(exchangeTimestamp("2026-12-06T20:00:00.123Z"),Date.parse("2026-12-06T20:00:00.123Z"));
  assert(Number.isNaN(exchangeTimestamp("invalid")));
  const d=createDetector({exchange:"kraken",type:"spot",raw:"BTCUSD"},()=>{});
  const book={bids:[{price:100,size:10}],asks:[{price:101,size:10}]};
  assert.equal(d.book({...book,time:a}),true);
  assert.equal(d.book({...book,time:b}),true);
  assert.equal(d.book({...book,time:b}),false);
  assert.equal(d.book({...book,time:a}),false);
  assert.equal(d.book({...book,time:b+1,asks:[{price:99,size:1}]}),false);
  assert.equal(d.stats().bookRepeated,1);
  assert.equal(d.stats().bookOutOfOrder,1);
  assert.equal(d.stats().bookInvalid,1);
});

test("BingX spot subscribes to trades and timestamped depth, routes compressed snapshots by exact symbol", () => {
  const {connect,bingxSpotDepth}=require("../exchanges/streams");
  const {gzipSync}=require("node:zlib");
  let socket;
  class FakeSocket {
    constructor(){ socket=this; this.readyState=1; this.sent=[]; }
    send(value){this.sent.push(JSON.parse(value));}
    close(){this.readyState=3;this.onclose?.();}
  }
  const books=[],trades=[],issues=[];
  const market={raw:"BTC-USDT",base:"BTC",quote:"USDT",multiplier:1};
  const stop=connect("bingx:spot",[market],{book:(m,b)=>books.push({m,b}),trade:(m,t)=>trades.push(t),issue:e=>issues.push(e),gap:()=>{}},FakeSocket);
  try {
    socket.onopen();
    assert.deepEqual(socket.sent.map(s=>s.dataType),["BTC-USDT@trade","BTC-USDT@depth10"]);
    const packet={dataType:"BTC-USDT@depth10",data:{T:1700000000000,bids:[["100","2"]],asks:[["101","3"]]}};
    socket.onmessage({data:gzipSync(JSON.stringify(packet))});
    assert.equal(books.length,1);
    assert.equal(books[0].m,market);
    assert.deepEqual(books[0].b,{time:1700000000000,bids:[{price:100,size:2}],asks:[{price:101,size:3}]});
    socket.onmessage({data:JSON.stringify({...packet,dataType:"ETH-USDT@depth10"})});
    assert.equal(books.length,1);
    assert.equal(bingxSpotDepth({...packet,data:{...packet.data,T:undefined}}),null);
    assert.equal(bingxSpotDepth({...packet,dataType:"BTC-USDT@incrDepth"}),null);
    socket.onmessage({data:JSON.stringify({dataType:"BTC-USDT@trade",data:[{s:"BTC-USDT",t:"42",p:"100",q:"2",m:false,T:1700000000001}]})});
    assert.equal(trades.length,1);
    assert.deepEqual(issues,[]);
  } finally {stop();}
});

test("BingX live spot and perp publication-time depth feeds are measured but excluded from Iceberg evidence", () => {
  const { connect } = require("../exchanges/streams");
  const { createDetector } = require("../exchanges/detector");
  const { gzipSync } = require("node:zlib");
  for (const type of ["spot", "perp"]) {
    let socket;
    class FakeSocket {
      constructor() { socket = this; this.readyState = 1; this.sent = []; }
      send(value) { this.sent.push(JSON.parse(value)); }
      close() { this.readyState = 3; this.onclose?.(); }
    }
    const market = { exchange: "bingx", type, raw: "BTC-USDT", base: "BTC", quote: "USDT", multiplier: 1 };
    const events = [], books = [], trades = [], issues = [];
    const detector = createDetector(market, (event) => events.push(event));
    const stop = connect("bingx:" + type, [market], {
      book: (m, book) => { assert.equal(m, market); books.push(book); detector.book(book); },
      trade: (m, t) => { trades.push(t); detector.trade(t); },
      gap: () => detector.gap(),
      issue: (issue) => issues.push(issue),
    }, FakeSocket);
    const topic = type === "spot" ? "BTC-USDT@depth10" : "BTC-USDT@depth10@500ms";
    const emit = (packet) => socket.onmessage({ data: gzipSync(JSON.stringify(packet)) });
    try {
      socket.onopen();
      assert.deepEqual(socket.sent.map((s) => s.dataType), ["BTC-USDT@trade", topic]);
      const start = 1700000000000;
      for (let i = 0; i < 5; i++) {
        const time = start + i * 500;
        const sample = {
          code: 0, dataType: topic,
          [type === "spot" ? "timestamp" : "ts"]: time,
          data: { bids: [["99", "200"]], asks: [["105", "100"], ["100", "100"]] },
        };
        emit(sample);
        emit({ ...sample, dataType: topic.replace("BTC", "ETH") });
        emit({ ...sample, data: { ...sample.data, asks: [["100", "bad"]] } });
        emit({ dataType: "BTC-USDT@trade", data: [{ s: "BTC-USDT", t: String(i + 1), p: "100", q: "100", m: false, T: time + 20 }] });
      }
      assert.equal(books.length, 5);
      assert.equal(trades.length, 5);
      assert.deepEqual(issues, []);
      assert.equal(books[0].sampled, true);
      assert.deepEqual(books[0].asks.map((r) => r.price), [100, 105]);
      assert.equal(detector.stats().bookSamples, 5);
      assert.equal(detector.stats().bookUpdates, 0);
      assert.equal(detector.stats().lastSampleTime, start + 2000);
      assert.equal(detector.stats().lastBookTime, null);
      assert.equal(events.some((e) => e.type === "Iceberg"), false);
      assert.equal(detector.book(books[0]), false); // stale sample
      detector.gap();
      assert.equal(detector.stats().lastSampleTime, null);
    } finally { stop(); }
  }
});
