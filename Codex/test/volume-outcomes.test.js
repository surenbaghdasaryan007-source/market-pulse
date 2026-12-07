"use strict";
const {test}=require("node:test"), assert=require("node:assert/strict");
const {outcome,retention}=require("../exchanges/volume-outcomes");
const {minute}=require("../exchanges/volume-bridge-core");
const t=28_000_000*minute;
const query=(base="BTC",time=t)=>new URLSearchParams({base,minute:String(time)});
const record=(extra={})=>({base:"BTC", binance:"BTCUSDT", spot:"BTC-USDT", perp:"BTC-USDT",
  firstSeen:t+minute+8_000,flow:{time:t,spike:true},...extra});
function candles(start,num,open=100,step=1) {
  return new Map(Array.from({length:num},(_,i)=>[
    start+i*minute,{time:start+i*minute,open:i===0?open:open+i*step,close:open+(i+1)*step},
  ]));
}
const lookup=(r)=>id=>id===r.base+"@"+r.flow.time?r:null;
test("outcome is keyed by an observed spike, not request-supplied date or market",()=>{
  let called=0;
  const absent=()=>{called++;return null;};
  assert.equal(outcome(query("btc"),absent,()=>null,t+minute).status,"invalid");
  assert.equal(outcome(query("BTC",t+1),absent,()=>null,t+minute).status,"invalid");
  assert.equal(outcome(query("BTC",t+2*minute),absent,()=>null,t+minute).status,"invalid");
  assert.equal(called,0);
  assert.equal(outcome(query("ETH"),lookup(record()),()=>null,t+minute).status,"not-found");
  assert.equal(outcome(query(),()=>record({flow:{time:t,spike:false}}),()=>null,t+minute).status,"not-found");
  assert.equal(outcome(query(),lookup(record()),()=>assert.fail("expired result fetched"),t+retention+1).status,"expired");
});
test("analysis starts after first observation, measures exact symbols and closed real paths",()=>{
  const r=record(), start=t+2*minute, now=start+15*minute, keys=[];
  const spot=candles(start,15), perp=candles(start,15,200,-2);
  // The candle that was already open at firstSeen cannot set the anchor.
  spot.set(start-minute,{time:start-minute,open:10,close:80});
  const data=outcome(query(),lookup(r),(kind,symbol)=>{
    keys.push(kind+":"+symbol);return {asOf:now,bars:kind==="spot"?spot:perp};
  },now);
  assert.equal(data.start,start);
  assert.equal(data.signal.firstSeen,r.firstSeen);
  assert.deepEqual(keys,["spot:BTC-USDT","perp:BTC-USDT"]);
  assert.deepEqual(data.markets.spot.horizons.map(x=>[x.minutes,x.end,x.status,Math.round(x.change)]),[
    [1,start+minute,"ok",1],[5,start+5*minute,"ok",5],[15,start+15*minute,"ok",15],
  ]);
  assert.deepEqual(data.markets.perp.horizons.map(x=>Math.round(x.change)),[-1,-5,-15]);
});
test("gaps remain unavailable, even if all closing endpoints exist",()=>{
  const start=t+2*minute, now=start+15*minute;
  const bars=candles(start,15); bars.delete(start+3*minute);
  const data=outcome(query(),lookup(record({perp:null})),()=>({asOf:now,bars}),now);
  assert.deepEqual(data.markets.spot.horizons.map(h=>h.status),["ok","unavailable","unavailable"]);
  assert.deepEqual(data.markets.perp.horizons.map(h=>[h.status,h.change]),Array(3).fill(["not-listed",null]));
});
test("source visibility and request clock independently prevent use of future closes",()=>{
  const start=t+2*minute;
  const bars=candles(start,15), now=start+minute;
  const data=outcome(query(),lookup(record()),()=>({asOf:now-1,bars}),now);
  assert.equal(data.status,"pending");
  assert.equal(data.markets.spot.horizons[0].change,null);
  const delayed=outcome(query(),lookup(record()),()=>({asOf:now-1,bars}),now+minute+1);
  assert.equal(delayed.markets.perp.horizons[0].status,"unavailable");
  assert.equal(delayed.markets.perp.horizons[0].change,null);
  const premature=outcome(query(),lookup(record()),()=>({asOf:now+20*minute,bars}),now);
  assert.equal(premature.markets.perp.horizons[1].status,"pending");
});
