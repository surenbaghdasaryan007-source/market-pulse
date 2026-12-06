"use strict";
const test=require("node:test"), assert=require("node:assert/strict");
const {minute,binanceBar,bingxBar,indexBars,summarize,comparison,bridgePairs}=require("../exchanges/volume-bridge-core");
const t=1796599800000;
const make=(time,volume,tradeCount=30,taker=0)=>binanceBar([time,"2","2","2","2.04","800",time+59999,volume,tradeCount,"100",taker]);
const baseline=()=>Array.from({length:20},(_,i)=>make(t-(i+1)*minute,i===0?2e6:10000));
test("unclosed minute compares real quote notional against 20 full, contiguous minutes without extrapolation",()=>{
  const rows=indexBars([...baseline(),make(t,40000,33,32000)]);
  const open=summarize(rows,t,t+1500);
  assert.equal(open.baseline,10000);
  assert.equal(open.ratio,4);
  assert.equal(open.volume,40000);
  assert.equal(open.buyShare,80);
  assert.equal(open.pressure,"buy");
  assert.equal(open.spike,true);
  assert.equal(open.forming,true);
  assert.equal(summarize(rows,t,t+minute).forming,false);
  assert.equal(summarize(rows,t,t-1),null);
});
test("rejects missing baseline, duplicate intervals, high ratio with little money or trades",()=>{
  for(const baselineRows of [baseline().slice(1),[...baseline(),baseline().at(-1)]]) {
    const out=summarize(indexBars([...baselineRows,make(t,40000)]),t,t+1000);
    assert.equal(out.ratio,null);
    assert.equal(out.spike,false);
  }
  const low=Array.from({length:20},(_,i)=>make(t-(i+1)*minute,100));
  assert.equal(summarize(indexBars([...low,make(t,7000)]),t,t+1000).spike,false);
  assert.equal(summarize(indexBars([...low,make(t,70000,19)]),t,t+1000).spike,false);
  assert.equal(make(t,100,30,150).taker,null);
  assert.equal(make(t,null),null);
});
test("consumes BingX spot and futures shapes; pairs only the identical closed candle",()=>{
  const b=bingxBar([t,"2","2","2","2.5"],"spot");
  const p=bingxBar({time:t,open:"4",close:"3.2"},"perp");
  assert.equal(comparison(indexBars([b]),t,t+minute),25);
  assert.ok(Math.abs(comparison(indexBars([p]),t,t+minute)+20)<1e-7);
  assert.equal(comparison(indexBars([p]),t,t+1000),null);
  assert.equal(comparison(indexBars([p]),t-minute,t+minute),null);
});
test("requires real same-quote listings, never maps an alternate denomination",()=>{
  const m=(raw,base,quote)=>({raw,base,quote});
  const bin=new Map([["ZECUSDT",m("ZECUSDT","ZEC","USDT")],["PEPEUSDT",m("PEPEUSDT","PEPE","USDT")]]);
  const derivatives=new Map([["ZEC-USDT",m("ZEC-USDT","ZEC","USDT")],["1000PEPE-USDT",m("1000PEPE-USDT","1000PEPE","USDT")]]);
  const spot=new Map([["ZEC-USDT",m("ZEC-USDT","ZEC","USD")]]);
  assert.deepEqual([...bridgePairs(bin,spot,derivatives).values()],[{base:"ZEC",binance:"ZECUSDT",spot:null,perp:"ZEC-USDT"}]);
});
