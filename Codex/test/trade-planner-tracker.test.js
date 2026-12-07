"use strict";
const {test}=require("node:test"), assert=require("node:assert/strict");
const {createTracker,evaluate,STATUS}=require("../exchanges/trade-planner-tracker");
const base=1_800_000_000;
const market={venue:"gate:perp",product:"BTC_USDT",base:"BTC",quote:"USDT"};
const plan={strategy:"Тест POI",direction:"long",timeframe:"1m",createdAt:base,expiresAt:base+3*60,
  outcomesUntil:base+15*60,entryLow:100,entryHigh:102,stop:95,targets:[112,120],rr:2,
  quality:80,confirm:"Закрытие выше зоны после касания",invalidation:"Закрытие ниже стопа",
  rules:{confirmation:{kind:"closeAbove",level:102,requiresTouch:true},invalidation:{kind:"closeBelow",level:95}}};
const c=(i,o,h,l,close)=>({time:base+i*60,open:o,high:h,low:l,close});
const trigger=c(0,104,125,101,104);
const enter=c(1,104,105,102,104);
const target=c(2,104,113,103,112);
const target2=c(3,113,122,110,120);

test("closed bars confirm before later hypothetical entry and preserve exact TP chronology",()=>{
  const bars=[trigger,enter,target,target2];
  assert.equal(evaluate(plan,bars,base+59).status,"WAITING");
  assert.equal(evaluate(plan,bars,base+60).status,"TRIGGERED");
  assert.equal(evaluate(plan,bars,base+120).status,"ACTIVE");
  assert.equal(evaluate(plan,bars,base+180).status,"TP1");
  const final=evaluate(plan,bars,base+240);
  assert.equal(final.status,"TP2");
  assert.equal(final.terminal,true);
  assert.deepEqual(final.events.map(e=>e.status),["TRIGGERED","ACTIVE","TP1","TP2"]);
});

test("no targets are inferred without a later valid entry; gaps and ambiguous outcomes are explicit",()=>{
  assert.equal(evaluate(plan,[trigger,c(1,104,125,103,120),c(2,120,123,103,118)],base+180).status,"EXPIRED");
  assert.equal(evaluate(plan,[trigger,target],base+180).status,STATUS.UNAVAILABLE);
  const ambiguous=evaluate(plan,[trigger,enter,c(2,104,123,94,103)],base+180);
  assert.equal(ambiguous.status,STATUS.UNAVAILABLE);
  assert.equal(ambiguous.verifiedStatus,STATUS.ACTIVE);
  assert.equal(ambiguous.terminal,true);
  assert.equal(evaluate(plan,[trigger,c(1,104,115,100,103)],base+120).verifiedStatus,STATUS.TRIGGERED);
  assert.equal(evaluate(plan,[c(0,104,110,94,102)],base+60).status,STATUS.INVALID);
  assert.equal(evaluate(plan,[trigger,enter,c(2,104,108,94,103)],base+180).status,STATUS.STOP);
});

test("short mirror confirms through POI; unknown prose never auto-confirms",()=>{
  const short={...plan,direction:"short",stop:110,targets:[93,85],rules:{confirmation:{kind:"closeBelow",level:100}}};
  assert.equal(evaluate(short,[c(0,99,101,98,99)],base+60).status,STATUS.TRIGGERED);
  assert.equal(evaluate({...plan,rules:null},[trigger],base+60).status,STATUS.CONFIRM);
  assert.equal(evaluate(plan,[c(0,106,107,105,106)],base+60).status,STATUS.NEAR);
});

test("accounts are isolated; registration deduplicates, preserves immutable levels, shares source requests and skips past opens",async()=>{
  let time=base, loads=0;
  const t=createTracker({now:()=>time,load:async()=>{loads++;return {candles:[trigger,enter,target]};}});
  const original=structuredClone(plan);
  const a=t.record("user-a",market,[original])[0], b=t.record("user-b",market,[original])[0];
  assert.notEqual(a.id,b.id);
  assert.equal(t.record("user-a",market,[original])[0].id,a.id);
  original.stop=1111;a.rules.confirmation.level=900;
  assert.equal((await t.list("unknown")).rows.length,0);
  assert.equal((await t.list("user-a")).rows[0].status,"WAITING");
  assert.equal(loads,0);
  time+=60;
  const [l1,l2]=await Promise.all([t.list("user-a"),t.list("user-b")]);
  assert.equal(loads,1);
  assert.equal(l1.rows.length,1);
  assert.equal(l1.rows[0].scenario.stop,95);
  assert.equal(l1.rows[0].status,"TRIGGERED");
  assert.equal(l2.rows[0].status,"TRIGGERED");
  assert.notEqual(l1.rows[0].id,l2.rows[0].id);
  time=base+65; t.record("later",market,[plan]);
  time=base+120;
  const later=(await t.list("later")).rows[0];
  assert.equal(later.status,"WAITING");
  assert.equal(later.lastCandle,null);
  assert.equal((await t.list("user-a")).rows[0].status,"ACTIVE");
});
