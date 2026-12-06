"use strict";
const {test}=require("node:test"), assert=require("node:assert/strict");
const {createDetector}=require("../exchanges/detector");
const cadence = e => ["TWAP", "Order Slicing"].includes(e.type);
function exercise(delays, mutate, side="buy") {
  const events = [];
  const detector = createDetector({exchange:"fixture",type:"spot",raw:"BTCUSD"}, e=>events.push(e));
  let id = 0;
  const put=(time, s, size, extra={})=>detector.trade({id:++id, price:100, time:1700000000000+time, side:s, size, ...extra});
  for (let i=0;i<100;i++) put(i*500, i%2 ? "buy":"sell", 1+i%11);
  let t=51000;
  put(t,side,35);
  for (let i=0;i<delays.length;i++) {
    t+=delays[i];
    put(t,side,35,mutate?.(i));
  }
  return events.filter(cadence);
}
test("pronounced alternating and multi-leg burst timing is not a TWAP or slice signal",()=>{
  for (const gaps of [[1800,2200],[1500,2300,2200]]) {
    assert.equal(exercise(Array.from({length:18},(_,i)=>gaps[i%gaps.length])).length,0);
  }
});
test("small timestamp jitter preserves TWAP and non-cyclic irregular quantity patterns preserve slicing",()=>{
  const twap=exercise(Array.from({length:15},(_,i)=>i%2?1960:2040),null,"sell");
  assert.ok(twap.some(e=>e.type==="TWAP" && e.side==="sell"));
  assert.match(twap.at(-1).reason,/автокорреляция/);
  const irregular=[1200,3600,1600,2200,1900,3200,1400,1700,4000,1900,1300,2600,3300,1400,2200,1300];
  assert.ok(exercise(irregular).some(e=>e.type==="Order Slicing"));
});
test("aggregates and unreliable identifiers interrupt mixed cadence in the same side-size lane",()=>{
  for (const field of ["aggregated","noId"]) {
    assert.equal(exercise(Array(24).fill(2000),i=>i%4===2 ? {[field]:true} : {}).length,0);
  }
});
