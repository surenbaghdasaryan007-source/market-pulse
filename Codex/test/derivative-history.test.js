"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const {createDerivativeHistory} = require("../exchanges/derivative-history");

const at = 1796598000000;
const T = 1796594400000;
const deps = (fetchJSON) => ({
  now: () => at, cache: async (_key,_ttl,load) => load(), fetchJSON,
  lookup: async () => ({ markets: { rows: new Map([
    ["BTC_USDT",{base:"BTC",multiplier:0.0001}],
    ["BTCUSDT",{base:"BTC",multiplier:1}],
    ["BTC",{base:"BTC",multiplier:1}],
  ]) }}),
});
test("Gate settled funding and OI preserve timestamp, true zero and base unit", async () => {
  const history = createDerivativeHistory(deps(async url => url.includes("funding_rate")
    ? [{t:T/1000,r:"-0.0002"},{t:T/1000-3600,r:"0"},{t:T/1000-99,r:null}]
    : [{time:T/1000,open_interest:"100000",open_interest_usd:400000},{time:T/1000-60,open_interest:"-3"}]));
  const funding = await history("gate:perp","BTC_USDT","funding");
  assert.equal(funding.interval,null);
  assert.equal(funding.unit,"%");
  assert.deepEqual(funding.rows,[{time:T-3600000,value:0},{time:T,value:-0.02}]);
  const oi = await history("gate:perp","BTC_USDT","oi");
  assert.equal(oi.interval,"1h");
  assert.equal(oi.unit,"BTC");
  assert.deepEqual(oi.rows,[{time:T,value:10}]);
});
test("Bybit OI requests the exact linear contract and rejects provider mismatches", async () => {
  let symbol = "BTCUSDT";
  const history = createDerivativeHistory(deps(async url => {
    assert.equal(new URL(url).searchParams.get("intervalTime"),"1h");
    return {retCode:0,result:{symbol,category:"linear",list:[{timestamp:String(T),openInterest:"10.25"}]}};
  }));
  assert.deepEqual((await history("bybit:perp","BTCUSDT","oi")).rows,[{time:T,value:10.25}]);
  symbol = "ETHUSDT";
  await assert.rejects(history("bybit:perp","BTCUSDT","oi"),{status:502});
});
test("Hyperliquid uses a bounded funding window and does not fabricate historical OI", async () => {
  const history = createDerivativeHistory(deps(async (url,body) => {
    assert.equal(url,"https://api.hyperliquid.xyz/info");
    assert.deepEqual(body,{type:"fundingHistory",coin:"BTC",startTime:at-96*3600000,endTime:at});
    return [{coin:"BTC",time:T,fundingRate:"0.00015"}];
  }));
  const funding = await history("hyperliquid:perp","BTC","funding");
  assert.deepEqual(funding.rows,[{time:T,value:0.015}]);
  assert.equal((await history("hyperliquid:perp","BTC","oi")).status,"unsupported");
});
test("Unknown contracts and requests fail; missing data is not represented by zeros",async()=>{
  const history = createDerivativeHistory(deps(async () => [{t:T/1000,r:""}]));
  await assert.rejects(history("gate:perp","DOGE_USDT","oi"),{status:404});
  await assert.rejects(history("gate:perp","BTC_USDT","depth"),{status:400});
  await assert.rejects(history("gate:perp","BTC_USDT","funding"),{status:502});
  const empty = createDerivativeHistory(deps(async () => []));
  assert.equal((await empty("gate:perp","BTC_USDT","funding")).status,"empty");
});

test("Bybit's official alternate mainnet verifies the market when bulk catalog is unavailable",async()=>{
 const calls=[];
 const load=createDerivativeHistory({...deps(async url=>{
   const parsed=new URL(url); calls.push(parsed);
   if(parsed.pathname.endsWith("/instruments-info")) return {retCode:0,result:{category:"linear",list:[{symbol:"BTCUSDT",contractType:"LinearPerpetual",status:"Trading",baseCoin:"BTC"}]}};
   return {retCode:0,result:{symbol:"BTCUSDT",category:"linear",list:[{timestamp:T,openInterest:"7"}]}};
 }),lookup:async()=>({markets:{rows:new Map(),error:"HTTP 403"}})});
 const result=await load("bybit:perp","BTCUSDT","oi");
 assert.equal(result.unit,"BTC");
 assert.equal(result.rows[0].value,7);
 assert.equal(calls.length,2);
 assert.ok(calls.every(x=>x.hostname==="api.bytick.com" && x.searchParams.get("symbol")==="BTCUSDT"));
 await assert.rejects(load("bybit:perp","ETHUSDT","oi"),{status:404});
});

test("OKX settled and Bitget reported funding preserve exact products",async()=>{
  const now=1800000000000;
  const helper=createDerivativeHistory({
    lookup:async()=>({markets:{rows:new Map([["BTC-USDT-SWAP",{base:"BTC"}],["BTCUSDT",{base:"BTC"}]])}}),
    cache:(_,__,fn)=>fn(), now:()=>now,
    fetchJSON:async url=>url.includes("okx.com") ? {code:"0",data:[
      {instId:"BTC-USDT-SWAP",instType:"SWAP",fundingTime:String(now-1000),fundingRate:"0.02",realizedRate:"-0.0008"}
    ]} : {code:"00000",data:[{symbol:"BTCUSDT",fundingTime:String(now-1000),fundingRate:"0.0005"}]}
  });
  assert.equal((await helper("okx:perp","BTC-USDT-SWAP","funding")).rows[0].value,-.08);
  assert.equal((await helper("bitget:perp","BTCUSDT","funding")).rows[0].value,.05);
});
