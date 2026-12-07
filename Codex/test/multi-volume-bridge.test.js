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

test("two-way view flags a BingX burst when Binance stays quiet and opens the reverse journal event",async()=>{
  let now=t+minute+5000;
  const markets=map(market("BTC"),market("ZEC"),market("TRX"));
  const refresh=async()=>({markets:{rows:markets},quotes:{at:now,rows:new Map([
    ["BTCUSDT",{rangePct:1,volume:999_000_000}],["TRXUSDT",{rangePct:50,volume:999_000_000}],
    ["ZECUSDT",{rangePct:12,volume:1_000_000,spreadBps:5}],
  ])}});
  const scanner=createBridge({adapter:{SUPPORTED_KEYS:new Set([source,target]),bars:async(key)=>key===target
    ? sample(t,{close:102,taker:30_000})
    : sample(t,{close:100.1,multiple:1})},now:()=>now,auto:false,refresh});
  const query=q({both:"1"});
  assert.equal((await scanner.view(query)).scanning,1);
  await new Promise(setImmediate);
  now+=600;await scanner.tick();
  const v=await scanner.view(query);
  assert.equal(v.coverage,3);assert.equal(v.eligible,1);
  const [r]=v.rows;
  assert.equal(r.base,"ZEC");assert.equal(r.source.key,target);assert.equal(r.target.key,source);
  assert.equal(r.event,true);assert.equal(r.compare,"quiet");assert.equal(r.reaction.ratio,1);
  assert.equal(v.history.length,1);
  const journal=scanner.outcome(q({source:target,target:source,both:"1",base:"ZEC",minute:t}));
  assert.equal(journal.signal.source,target);
  assert.equal(journal.markets.target.symbol,"ZECUSDT");
  assert.equal((await scanner.view(q({both:"1",q:"BTCUSDT",watch:"BTC"}))).matches[0].base,"BTC");
});

test("classifies reaction from the same candle only; missing or sell-side data does not imply an origin",()=>{
  const {comparison,rising}=require("../exchanges/cross-volume");
  const flow={time:t,spike:true,change:1};
  assert.equal(rising({...flow,pressure:"sell"}),false);
  assert.equal(rising({...flow,change:0.79}),false);
  assert.equal(comparison(flow,{status:"pending"}),"pending");
  assert.equal(comparison(flow,{status:"ok",time:t-minute,ratio:0.6,change:0}),"unavailable");
  assert.equal(comparison(flow,{status:"ok",time:t,ratio:null,change:0}),"price-only-data");
  assert.equal(comparison(flow,{status:"ok",time:t,ratio:0.6,change:0.3}),"price-following");
  assert.equal(comparison(flow,{status:"ok",time:t,ratio:3.2,change:1.2,spike:true}),"both-up");
});

test("ranks fast altcoins rather than volume leaders, and doesn't assume liquidity or narrow spreads",()=>{
  const {rank}=require("../exchanges/cross-volume");
  const alt=market("HYPE"), slow=market("SLOW"), btc=market("BTC"), doge=market("DOGE"),
    wide=market("WIDE"), dust=market("DUST"), missing=market("VOID"), fast=market("FAST");
  const markets=map(alt,slow,btc,doge,wide,dust,missing,fast);
  const matched=matchMarkets(source,markets,target,markets);
  const m=(a,rangePct,volume,spreadBps=5,price=100)=>[a.raw,{rangePct,volume,spreadBps,price}];
  const snapshot={at:t+minute,rows:new Map([m(alt,8,1e6),m(slow,3,1e9),m(btc,3,1e9),m(doge,45,1e9),
    m(wide,50,1e6,50),m(dust,50,1e4),m(missing,25,1e6),m(fast,4,1e6,5,104)])};
  const targetQuotes={...snapshot,rows:new Map(snapshot.rows)};
  targetQuotes.rows.delete(missing.raw);
  const oldPrices=new Map([alt,slow,btc,doge,wide,dust,missing,fast].map(a=>[a.raw,100]));
  const latest=rank(matched,snapshot,targetQuotes,{at:[t,t],prices:[oldPrices,oldPrices]},t+minute);
  assert.deepEqual(latest.selected,["FAST","HYPE"]);
  assert.equal(latest.priced,8);assert.equal(latest.eligible,2);
  assert.equal(latest.day.get(missing.base).rank,null);
});
