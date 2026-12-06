"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parseDiff, createBinanceSpotBook } = require("../exchanges/binance-spot-book");

const seed = lastUpdateId => ({lastUpdateId,bids:[["100","1"],["99","2"]],asks:[["101","2"],["102","3"]]});
const delta = (U,u,extra={}) => ({e:"depthUpdate",s:"BTCUSDT",U,u,E:1700000000000+u,b:[],a:[],...extra});
const flush = () => new Promise(resolve=>setImmediate(resolve));

test("Binance native depth binds the instrument to the combined stream envelope",()=>{
  const payload=delta(101,102);
  assert.equal(parseDiff({stream:"btcusdt@depth@100ms",data:payload}),payload);
  assert.equal(parseDiff({stream:"btcusdt@depth20@100ms",data:payload}),null);
  assert.equal(parseDiff({stream:"ethusdt@depth@100ms",data:payload}),null);
  assert.equal(parseDiff(payload),null);
});

test("Binance buffers before the seed, handles overlap/deletion and suppresses duplicates",async ()=>{
  let load, fills=[];
  const b=createBinanceSpotBook({symbol:"BTCUSDT",publish:r=>fills.push(r),load:()=>new Promise(resolve=>load=resolve)});
  assert.equal(b.ready(),false);
  b.receive(delta(98,100));
  b.receive(delta(101,103,{b:[["100","0"],["99","5"]]}));
  b.receive(delta(102,104,{a:[["101","4"]]}));
  assert.equal(fills.length,0);
  load(seed(100)); await flush();
  assert.equal(b.ready(),true);
  assert.deepEqual(fills,[{bids:[[99,5]],asks:[[101,4],[102,3]],time:1700000000104,sequence:104}]);
  b.receive(delta(104,104,{a:[["98","4"]]}));
  assert.equal(fills.length,1);
  b.receive(delta(105,106,{b:[["100","3"]]}));
  assert.deepEqual(fills.at(-1).bids,[[100,3],[99,5]]);
  b.close();
});

test("Binance re-seeds after a sequence gap and rejects crossed rows before publication",async ()=>{
  const emitted=[], gaps=[];
  let futureSeed=100;
  const b=createBinanceSpotBook({symbol:"BTCUSDT",publish:r=>emitted.push(r),gap:()=>gaps.push(1),load:async()=>seed(futureSeed)});
  b.receive(delta(100,101)); await flush();
  assert.equal(emitted.length,1);
  futureSeed=104;
  b.receive(delta(104,105)); await flush();
  assert.deepEqual(emitted.map(x=>x.sequence),[101,105]);
  assert.equal(gaps.length,1);
  futureSeed=105;
  b.receive(delta(106,106,{a:[["99","3"]]})); await flush();
  assert.equal(b.ready(),false);
  assert.deepEqual(emitted.map(x=>x.sequence),[101,105]);
  assert.equal(gaps.length,2);
  b.close();
});

test("Binance does not publish an unmatched REST seed and aborts a pending seed when closed",async ()=>{
  let signal, load;
  const b=createBinanceSpotBook({symbol:"BTCUSDT",publish:()=>assert.fail("published incomplete chain"),
    load:(_,s)=>{signal=s;return new Promise(resolve=>load=resolve);}});
  b.receive(delta(500,501)); b.close();
  assert.equal(signal.aborted,true);
  load(seed(499)); await flush();
  assert.equal(b.ready(),false);
});

test("Binance waits for a sequence-valid seed and rejects rolled-back exchange times",async ()=>{
  let sampleClock=0, loaded=495;
  const emitted=[], gaps=[];
  const b=createBinanceSpotBook({symbol:"BTCUSDT",now:()=>sampleClock,publish:r=>emitted.push(r),gap:()=>gaps.push(1),load:async()=>seed(loaded)});
  b.receive(delta(500,501)); await flush();
  assert.equal(b.ready(),false);
  sampleClock=900;loaded=500;
  b.receive(delta(502,503)); await flush();
  assert.equal(b.ready(),true);
  assert.equal(emitted.at(-1).sequence,503);
  // A fresh seed may not correlate backwards in the same episode.
  loaded=510;
  b.receive(delta(504,505,{E:1700000000499})); await flush();
  assert.equal(b.ready(),false);
  assert.equal(gaps.length,1);
  assert.equal(emitted.length,1);
  b.close();
});
