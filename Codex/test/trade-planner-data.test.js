"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {TF}=require("../chart-data");
const {createLoader,normalizedFrame,sampleFlow,sampleBook,btcComparison,profiles}=require("../exchanges/trade-planner-data");

const NOW=1_800_000_000_000, VENUE="binance:perp", PRODUCT="ETHUSDT";
const MARKET={raw:PRODUCT,base:"ETH",quote:"USDT",tick:.01,lot:.001,multiplier:1};
const BTC={raw:"BTCUSDT",base:"BTC",quote:"USDT"};
const frame=(tf,count=40,mark=100,startOffset=0)=>{
  const step=TF[tf]*60, end=Math.floor(NOW/1000/step)*step;
  return Array.from({length:count},(_,i)=>{
    const time=end-(count-i+startOffset)*step;
    const v=mark+Math.sin(i/5)*5+i/2;
    return {time,open:v-1,close:v,high:v+1,low:v-2,volume:400+i};
  });
};
const registry=({at=NOW,error=null,items=[MARKET,BTC]}={})=>async()=>({markets:{at,error,rows:new Map(items.map(r=>[r.raw,r]))}});
const venueBars=async(key,raw,tf)=>({exchange:key.split(":")[0],market:key.split(":")[1],symbol:raw,timeframe:tf,candles:frame(tf,40,raw===PRODUCT?100:50000)});

test("normalizes closed candle suffix without inventing duplicate, missing or forming observations",()=>{
 const rs=frame("5m",40), current=Math.floor(NOW/300000)*300;
 const extra={...rs.at(-1),time:current,close:1_000,high:1_010};
 const out=normalizedFrame([...rs,extra,rs.at(-5)],"5m",NOW);
 assert.equal(out.status,"insufficient");
 assert.equal(out.rows.length,4);
 assert.equal(out.rows.at(-1).time,current-300);
 assert.equal(out.asOf,current*1000);
 assert.equal(normalizedFrame(frame("5m",40,100,6),"5m",NOW).status,"stale");
 assert.equal(normalizedFrame([extra],"5m",NOW).status,"unavailable");
});

test("Free fetches the exact selected profile only and never requests premium context",async()=>{
 const queries=[];
 const fail=async()=>assert.fail("premium context was requested");
 const load=createLoader({clock:()=>NOW,marketLookup:registry(),fetchCandles:async (...args)=>{queries.push(args);return venueBars(...args);},
  fetchTicker:fail,fetchTape:fail,fetchBook:fail,passiveEvents:new Map()});
 const r=await load({venue:VENUE,product:PRODUCT,style:"scalping"});
 assert.deepEqual(queries.map(x=>x[2]),profiles.scalping);
 assert.ok(queries.every(x=>x[0]===VENUE && x[1]===PRODUCT));
 assert.deepEqual(Object.keys(r.frames),profiles.scalping);
 assert.deepEqual(r.context,{});
 assert.equal(r.market.tick,.01);
 assert.ok(r.sources.every(s=>s.status==="ok"));
});

test("refuses stale or missing exact instruments and does not substitute a candle route for a wrong symbol",async()=>{
 const q={venue:VENUE,product:PRODUCT,style:"scalping"};
 await assert.rejects(createLoader({clock:()=>NOW,marketLookup:registry({at:NOW-60*60*1000}),fetchCandles:venueBars})(q),{status:503});
 await assert.rejects(createLoader({clock:()=>NOW,marketLookup:registry({items:[BTC]}),fetchCandles:venueBars})(q),{status:404});
 const wrong=await createLoader({clock:()=>NOW,marketLookup:registry(),fetchCandles:(key,_,tf)=>venueBars(key,BTC.raw,tf)})(q);
 assert.deepEqual(Object.values(wrong.frames),[[],[],[]]);
 assert.ok(wrong.sources.slice(1).every(s=>s.status==="unavailable"));
});

test("tracks a partial verified aggressor sample and a fresh noncrossed top book, then omits stale inputs",()=>{
 const raw={key:VENUE,raw:PRODUCT,at:NOW,rows:[
  {id:"a",time:NOW-3000,side:"buy",size:3,price:100},
  {id:"b",time:NOW-2000,side:"sell",size:1,price:101},
  {id:"c",time:NOW-1000,side:"sell",size:1,price:102,aggregated:true},
  {id:"c",time:NOW-1000,side:"sell",size:1,price:102,aggregated:true},
  {id:"d",time:NOW+10,side:"buy",size:99,price:100},
 ]};
 const flow=sampleFlow(raw,VENUE,PRODUCT,NOW);
 assert.equal(flow.rows,3);assert.equal(flow.deltaBase,1);assert.equal(flow.deltaQuote,97);
 assert.equal(flow.aggregated,1);
 assert.equal(sampleFlow(raw,VENUE,"BTCUSDT",NOW),null);
 const b={key:VENUE,raw:PRODUCT,at:NOW,time:NOW-10,bids:[{price:100,size:4}],asks:[{price:101,size:1}]};
 assert.equal(sampleBook(b,VENUE,PRODUCT,NOW).imbalance,.6);
 assert.equal(sampleBook({...b,asks:[{price:98,size:1}]},VENUE,PRODUCT,NOW),null);
 assert.equal(sampleBook({...b,time:NOW-120000},VENUE,PRODUCT,NOW),null);
});

test("BTC reference uses same matched returns window and no forward fill",()=>{
 const a=frame("1H"), btc=a.map(r=>({...r,close:r.close*100}));
 const r=btcComparison(a,btc,"1H",BTC.raw);
 assert.equal(r.pairs,39);
 assert.ok(Math.abs(r.correlation-1)<1e-10);
 assert.equal(r.relativeStrengthPct,0);
 assert.equal(btcComparison(a,btc.slice(0,-1),"1H",BTC.raw),null);
 assert.equal(btcComparison(a,btc.slice(-10),"1H",BTC.raw),null);
});

test("PRO assembles source-labeled exact context while leaving liquidation provenance unobserved",async()=>{
 const pEvents=new Map([
 ["a",{raw:PRODUCT,exchange:"binance",marketType:"perp",type:"TWAP Buy",side:"buy",score:68,last:NOW-1000}],
 ["spot",{raw:PRODUCT,exchange:"binance",marketType:"spot",type:"TWAP Sell",side:"sell",score:90,last:NOW-1000}],
 ]);
 const load=createLoader({clock:()=>NOW,marketLookup:registry(),fetchCandles:venueBars,passiveEvents:pEvents,
  fetchTicker:async()=>({market:MARKET,ticker:{funding:.0001,oiBase:123,oiNative:-1},time:NOW}),
  fetchTape:async()=>({key:VENUE,raw:PRODUCT,at:NOW,rows:[]}),
  fetchBook:async()=>({key:VENUE,raw:PRODUCT,at:NOW,bids:[{price:100,size:4}],asks:[{price:101,size:1}]})
 });
 const r=await load({venue:VENUE,product:PRODUCT,advanced:true});
 assert.equal(r.context.derivatives.fundingPercent,.01);
 assert.equal(r.context.derivatives.openInterestBase,123);
 assert.equal(r.context.derivatives.openInterestNative,null);
 assert.equal(r.context.derivatives.openInterestUnit,"ETH");
 assert.equal(r.context.flow,null);
 assert.equal(r.context.depth.imbalance,.6);
 assert.equal(r.context.btc.referenceProduct,"BTCUSDT");
 assert.deepEqual(r.context.algo.events.map(e=>e.type),["TWAP Buy"]);
 assert.equal(r.context.liquidations,null);
 assert.equal(r.sources.find(x=>x.id==="liquidations").status,"unobserved");
});

test("deduplicates exact in-flight reads, bounds distinct jobs, and briefly caches finished responses",async()=>{
 let begin;
 const gate=new Promise(resolve=>begin=resolve);
 let reads=0;
 const lookup=async x=>{reads++;await gate;return registry()(x);};
 const load=createLoader({clock:()=>NOW,marketLookup:lookup,fetchCandles:venueBars,maxJobs:1});
 const q={venue:VENUE,product:PRODUCT,style:"scalping"};
 const a=load(q), b=load(q);
 await assert.rejects(load({...q,style:"swing"}),{status:429});
 begin();
 const [one,two]=await Promise.all([a,b]);
 assert.equal(one,two);
 assert.equal(await load(q),one);
 assert.equal(reads,1);
});

test("Gate attaches one exact fresh stats sample for OI and liquidation while preserving observed zero",async()=>{
 const gate="gate:perp", item={...MARKET,raw:"ETH_USDT",multiplier:0.01};
 const reading=NOW-4*60*1000;
 let reads=0;
 const row={time:reading/1000,contract:item.raw,open_interest:"78954724",open_interest_usd:1164826938.6444,
           long_liq_size:0,short_liq_size:"1538.6",long_liq_amount:"0",short_liq_amount:15.386,
           long_liq_usd_new:"0",short_liq_usd_new:"22699.11966"};
 const load=createLoader({clock:()=>NOW,marketLookup:registry({items:[item]}),fetchCandles:venueBars,passiveEvents:new Map(),
  fetchTicker:async()=>({market:item,ticker:{funding:-0.0001,time:NOW-3000},time:NOW}),
  fetchTape:async()=>null,fetchBook:async()=>null,
  fetchContractStats:async raw=>{reads++;assert.equal(raw,item.raw);return [
    {...row,time:NOW/1000,contract:"WRONG",open_interest:99},row
  ];}
 });
 const r=await load({venue:gate,product:item.raw,advanced:true});
 assert.equal(reads,1);
 assert.equal(r.context.derivatives.openInterestBase,789547.24);
 assert.equal(r.context.derivatives.openInterestNative,78954724);
 assert.equal(r.context.derivatives.openInterestNativeUnit,"contracts");
 assert.equal(r.context.derivatives.openInterestAsOf,reading);
 assert.equal(r.context.derivatives.openInterestInterval,"5m");
 assert.equal(r.context.derivatives.fundingAsOf,NOW-3000);
 assert.equal(r.context.liquidations.longQuote,0);
 assert.equal(r.context.liquidations.shortQuote,22699.11966);
 assert.equal(r.context.liquidations.quoteUnit,"USDT");
 assert.equal(r.sources.find(x=>x.id==="liquidations").asOf,reading);
});

test("drops stale native ticker readings despite a fresh receipt; missing stats and volatility stay explicit",async()=>{
 const load=createLoader({clock:()=>NOW,marketLookup:registry(),fetchCandles:async(key,raw,tf)=>({
  ...await venueBars(key,raw,tf),candles:frame(tf,10)
 }),passiveEvents:new Map(),fetchTape:async()=>null,fetchBook:async()=>null,
 fetchTicker:async()=>({market:MARKET,ticker:{funding:0,oiBase:0,time:NOW-10*60*1000},time:NOW,derivativesChecked:NOW})});
 const r=await load({venue:VENUE,product:PRODUCT,advanced:true});
 assert.equal(r.context.derivatives,null);
 assert.equal(r.sources.find(x=>x.id==="derivatives").status,"stale");
 assert.equal(r.context.volatility,null);
 assert.equal(r.sources.find(x=>x.id==="volatility").status,"insufficient");
});

test("bounded background lanes reserve an exact planner request and promote a queued duplicate",async()=>{
 const calls=[];
 let release;
 const hold=new Promise(resolve=>release=resolve);
 const load=createLoader({clock:()=>NOW,maxJobs:3,marketLookup:async v=>{
   calls.push(v);await hold;return registry()(v);
 },fetchCandles:venueBars});
 const q={venue:VENUE,product:PRODUCT,advanced:false};
 const a=load({...q,style:"scalping",background:true});
 const b=load({...q,style:"intraday",background:true});
 const queued=load({...q,style:"swing",background:true});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(calls.length,2);
 const foreground=load({...q,style:"swing"});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(calls.length,3);
 await assert.rejects(load({...q,style:"scalping",advanced:true}),{status:429});
 release();
 const [,,fromQueue,fromExact]=await Promise.all([a,b,queued,foreground]);
 assert.equal(fromQueue,fromExact);
});

test("background jobs time out before a caller-supplied deadline rather than leak in the queue",async()=>{
 let release;
 const hold=new Promise(resolve=>release=resolve), started=[];
 const load=createLoader({clock:()=>NOW,maxJobs:2,marketLookup:async v=>{
   started.push(v);await hold;return registry()(v);
 },fetchCandles:venueBars});
 const q={venue:VENUE,product:PRODUCT,background:true};
 const running=load({...q,style:"intraday"});
 const timeout=load({...q,style:"swing",backgroundWaitMs:15});
 await assert.rejects(timeout,{status:429});
 assert.equal(started.length,1);
 release();
 await running;
 assert.equal(started.length,1);
});
