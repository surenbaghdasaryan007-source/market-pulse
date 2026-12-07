"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const {matchMarkets,describe,reaction,createBridge}=require("../exchanges/multi-volume-bridge");
const minute=60_000, t=28_400_000*minute;
const source="binance:spot", target="bingx:perp";
const market=(base,quote="USDT",raw=base+quote)=>({base,quote,raw});
const map=(...rows)=>new Map(rows.map(m=>[m.raw,m]));
const q=(extra={})=>new URLSearchParams({source,target,...extra});
function sample(time,{unit="USDT", volumeKind="quote", multiple=4, baseline=10_000, close=110,taker=null,trades=null}={}) {
  const result=new Map();
  for(let i=0;i<=20;i++) result.set(time-i*minute,{
    time:time-i*minute,open:100,close:i===0?close:100,volume:baseline*(i===0?multiple:1),
    unit,volumeKind,taker:i===0?taker:null,trades:i===0?trades:null
  });
  return result;
}
test("selects identical stable quote over a mismatched quote while never aliasing bases",()=>{
  const a=map(market("BTC","USD","XBT/USD"),market("BTC","USDT"),market("ETH","USD"),
    market("1000PEPE"),market("DOGE","EUR"),market("LINK","USD","LINK-A"),market("LINK","USD","LINK-B"));
  const b=map(market("BTC","USD","BTC"),market("ETH","USDC","ETH"),market("PEPE"),market("DOGE","USD"),market("LINK","USD"));
  const results=matchMarkets(source,a,target,b);
  assert.deepEqual([...results.keys()],["BTC","ETH"]);
  assert.equal(results.get("BTC").source.raw,"XBT/USD");
  assert.equal(results.get("BTC").target.quote,"USD");
  assert.equal(results.get("ETH").source.quote,"USD");
  assert.equal(results.get("ETH").target.quote,"USDC");
});
test("ratios require 20 contiguous observations in same unit; no fabricated trades or taker shares",()=>{
  const s=sample(t,{taker:27000});
  const good=describe(s,t,t+1000);
  assert.equal(good.ratio,4);assert.equal(good.forming,true);assert.equal(good.spike,true);
  assert.equal(good.trades,null);assert.equal(good.pressure,"buy");
  s.get(t).taker=null;
  assert.equal(describe(s,t,t+minute).pressure,null);
  s.get(t-9*minute).unit="USD";
  assert.equal(describe(s,t,t+minute).ratio,null);
  assert.equal(describe(s,t,t+minute).spike,false);
  s.get(t-9*minute).unit="USDT";s.delete(t-2*minute);
  assert.equal(describe(s,t,t+minute).ratio,null);
  const small=sample(t,{baseline:1000});
  assert.equal(describe(small,t,t+minute).spike,false);
  const byBase=describe(sample(t,{volumeKind:"base",unit:"BTC",baseline:100}),t,t+minute);
  assert.equal(byBase.volume,400);assert.equal(byBase.floorMethod,"base-at-min-endpoint");assert.equal(byBase.spike,true);
});
test("reaction exposes its own target volume, unit and ratio only for the exact closed signal minute",()=>{
  const rows=sample(t,{unit:"BTC",volumeKind:"base",multiple:2,baseline:6});
  const signal={time:t};
  assert.equal(reaction({rows,asOf:t+1},signal,t+1).status,"forming");
  assert.equal(reaction({rows,asOf:t+1},signal,t+minute).status,"pending");
  const ready=reaction({rows,asOf:t+minute},signal,t+minute);
  assert.equal(ready.ratio,2);assert.equal(ready.volume,12);assert.equal(ready.unit,"BTC");
  rows.delete(t);assert.equal(reaction({rows,asOf:t+minute},signal,t+minute).status,"unaligned");
});
test("bounded scanner shares one rotation and journals remain isolated by direction",async()=>{
  let now=t+30000;
  const allowed=new Set([source,target,"kraken:spot","okx:spot","bybit:spot"]);
  const called=[];
  const markets=map(market("BTC"));
  const scanner=createBridge({adapter:{SUPPORTED_KEYS:allowed,bars:async(key,m,asOf,limit)=>{
    called.push({key,asOf,limit});
    return sample(t);
  }},now:()=>now,auto:false,refresh:async()=>({markets:{rows:markets},quotes:{rows:new Map()}}),
  refreshMarkets:async()=>({markets:{rows:markets}})});
  const ready=await scanner.view(q({q:"BTC"}));
  assert.equal(ready.rows[0].source.key,source);
  assert.equal(ready.matches[0].target.key,target);
  await new Promise(setImmediate);
  assert.equal(called.length,1);
  now+=200;assert.equal(scanner.tick(),null);
  now+=400;await scanner.tick();assert.equal(called.length,2);
  assert.equal(called[1].key,target);assert.equal(called[1].limit,35);
  const v=await scanner.view(q());
  assert.equal(v.history.length,1);assert.equal(v.history[0].flow.time,t);
  assert.equal(v.history[0].firstSeen,t+30000);
  const doc=await scanner.outcome(q({base:"BTC",minute:t}));
  assert.equal(doc.status,"pending");
  assert.equal(doc.start,t+minute);
  assert.equal(doc.markets.target.symbol,"BTCUSDT");
  assert.equal((await scanner.outcome(q({base:"BTC",minute:t,source:target,target:source}))).status,"not-found");
  assert.equal((await scanner.view(q({target:source}))).status,"invalid");
  assert.equal((await scanner.view(q({target:"kraken:spot"}))).status,"ok");
  assert.equal((await scanner.view(q({target:"okx:spot"}))).status,"ok");
  assert.equal((await scanner.view(q({target:"bybit:spot"}))).status,"busy");
  now+=39000;
  assert.equal((await scanner.outcome(q({base:"BTC",minute:t}))).signal.firstSeen,t+30000);
  assert.equal((await scanner.view(q({target:"bybit:spot"}))).status,"ok");
});

test("quiet forming window reports prior closed target minute and target errors survive absence of data",async()=>{
  async function scenario(blocked) {
    let now=t+30000;
    const markets=map(market("BTC"));
    const scanner=createBridge({adapter:{SUPPORTED_KEYS:new Set([source,target]),bars:async(key)=>{
      if(blocked && key===target) throw Error("HTTP 403");
      const rows=sample(t- minute,{multiple:1});
      rows.set(t,{...rows.get(t-minute),time:t});
      return rows;
    }},now:()=>now,auto:false,refresh:async()=>({markets:{rows:markets},quotes:{rows:new Map()}}),
    refreshMarkets:async()=>({markets:{rows:markets}})});
    await scanner.view(q());
    await new Promise(setImmediate);
    now+=600;
    await scanner.tick();
    return (await scanner.view(q())).rows[0];
  }
  const ready=await scenario(false);
  assert.equal(ready.flow.time,t);assert.equal(ready.flow.forming,true);assert.equal(ready.flow.spike,false);
  assert.equal(ready.reaction.previous,true);assert.equal(ready.reaction.time,t-minute);
  assert.equal(ready.reaction.ratio,1);
  const blocked=await scenario(true);
  assert.equal(blocked.reaction.status,"unavailable");
  assert.match(blocked.reaction.error,/^bingx:perp: HTTP 403$/);
  assert.equal(blocked.error,null);
});
