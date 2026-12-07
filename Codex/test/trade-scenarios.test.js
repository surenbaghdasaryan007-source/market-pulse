"use strict";
const {test}=require("node:test"), assert=require("node:assert/strict");
const {detect}=require("../public/trade-scenarios-core");
const start=480_000*3600;
function fixture({seconds=900,side=1,volume=60,extra={}}={}) {
  const prior=Array.from({length:20},(_,i)=>{
    const price=side===1?99+i*.15:102-i*.15;
    return {time:start+i*seconds,open:price,high:price+.3,low:price-.3,close:price,volume:30};
  });
  const price=side===1?102.4:98.4;
  const breakout={time:start+20*seconds,open:price,high:price+.4,low:price-.3,close:price,volume,...extra};
  return {rows:[...prior,breakout],now:(start+21*seconds)*1000+800,breakout};
}
test("closed 15m upside breakout produces hypothetical retest and a two-risk target",()=>{
  const {rows,now,breakout}=fixture();
  const value=detect(rows,{now,timeframe:"15m",market:"spot"});
  assert.equal(value.status,"setup");assert.equal(value.direction,"long");
  assert.equal(value.latest,breakout.time);assert.equal(value.latestCloseAt,breakout.time+900);
  assert.equal(value.expiresAt,breakout.time+1800);
  assert.equal(value.levels.entry,value.metrics.rangeHigh);
  assert.ok(value.levels.invalidation<value.levels.entry);
  assert.ok(Math.abs(value.levels.target-value.levels.entry-2*value.levels.risk)<1e-10);
  assert.equal(value.metrics.relativeVolume,2);
});
test("confirmed downside breakout can be illustrative on perp but never a spot short",()=>{
  const {rows,now}=fixture({seconds:3600,side:-1});
  const a=detect(rows,{now,timeframe:"1H",market:"perp"});
  assert.equal(a.status,"setup");assert.equal(a.direction,"short");
  assert.equal(a.levels.entry,a.metrics.rangeLow);
  assert.ok(a.levels.invalidation>a.levels.entry && a.levels.target<a.levels.entry);
  assert.ok(Math.abs(a.levels.entry-a.levels.target-2*a.levels.risk)<1e-10);
  const b=detect(rows,{now,timeframe:"1H",market:"spot"});
  assert.equal(b.code,"SPOT_SHORT");assert.equal(b.levels,null);
});
test("wick-only breakouts, weak relative volume and countertrend closes are not scenarios",()=>{
  const wick=fixture({extra:{open:101.7,close:101.8,high:103,low:101.5}});
  assert.equal(detect(wick.rows,{now:wick.now}).code,"NO_BREAKOUT");
  const low=fixture({volume:40});
  const volume=detect(low.rows,{now:low.now});
  assert.equal(volume.code,"NO_CONFIRMATION");assert.equal(volume.direction,null);assert.equal(volume.levels,null);
  const counter=fixture({side:-1,extra:{open:103,close:103,high:103.3,low:102.8}});
  assert.equal(detect(counter.rows,{now:counter.now}).code,"NO_CONFIRMATION");
});
test("missing, duplicate, stale or malformed evidence abstains rather than returning levels",()=>{
  const {rows,now}=fixture();
  assert.equal(detect(rows.filter((_,i)=>i!==9),{now}).code,"GAP");
  assert.equal(detect([...rows,rows[7]],{now}).code,"DUPLICATE");
  assert.equal(detect(rows,{now:now+900_000}).code,"STALE");
  const missing=rows.map((r,i)=>i===11?{...r,volume:null}:r);
  assert.equal(detect(missing,{now}).code,"INVALID_CANDLE");
  const noVolume=rows.map((r,i)=>i<20?{...r,volume:0}:r);
  assert.equal(detect(noVolume,{now}).code,"VOLUME");
  assert.equal(detect(rows,{now,timeframe:"5m"}).code,"INPUT");
});
test("putative open candle and even malformed future observations do not influence result",()=>{
  const {rows,now,breakout}=fixture();
  const open={...breakout,time:breakout.time+900,close:99999,volume:Infinity};
  const future={...open,time:open.time+1800};
  assert.deepEqual(detect([...rows,open,open,future],{now}),detect(rows,{now}));
  const earlier=(breakout.time+900)*1000-1;
  assert.equal(detect(rows,{now:earlier}).status,"no-data");
});

test("a breakout already past the illustrative target is not a new scenario",()=>{
  const {rows,now}=fixture({extra:{open:105,high:106,low:104,close:105.2}});
  const result=detect(rows,{now});
  assert.equal(result.code,"ALREADY_EXTENDED");
  assert.equal(result.levels,null);
});
