"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const {marketRanking,metrics}=require("../exchanges/rankings");
const now=1_740_000_000_000, key="fixture:spot";
const q=values=>new URLSearchParams(values);
const m=(raw,base,quote)=>({raw,base,quote});
function fixture(markets,rawQuotes,quoted=now-100,error=null){
  return {markets:{rows:new Map(markets.map(x=>[x.raw,x])),error:null},quotes:{rows:new Map(rawQuotes),error,at:quoted}};
}
const common=[m("BTC-USD","BTC","USD"),m("BTC-USDT","BTC","USDT"),m("ETH-USDT","ETH","USDT"),
  m("ALGO-USD","ALGO","USD"),m("STRK-EUR","STRK","EUR"),m("NODATA-USDT","NODATA","USDT"),m("ZERO-USDT","ZERO","USDT")];
const sample=fixture(common,[
  ["BTC-USD",{volume:6000000,change:2,spreadBps:3}],["BTC-USDT",{volume:12e6,change:-2,spreadBps:4}],
  ["ETH-USDT",{volume:700000,change:3,spreadBps:2}],["ALGO-USD",{volume:100000,change:0,rangePct:9}],
  ["STRK-EUR",{volume:12e6,change:-4,spreadBps:1}],["ZERO-USDT",{volume:0,change:0,spreadBps:0}],
]);
test("minimum turnover is native dollar quote not converted; unknown never replaces observed zero",()=>{
  const all=marketRanking(key,sample,q({}),null,now);
  assert.equal(all.total,7);
  assert.equal(all.rows.find(r=>r.raw==="ZERO-USDT").turnover,0);
  assert.equal(all.rows.find(r=>r.raw==="NODATA-USDT").turnover,null);
  assert.equal(all.rows.find(r=>r.raw==="STRK-EUR").turnover,null);
  assert.equal(all.rows.find(r=>r.raw==="STRK-EUR").quoteTurnover,12e6);
  for(const [minimum,count] of [[100000,4],[500000,3],[1000000,2],[5000000,2]]) {
    const filtered=marketRanking(key,sample,q({min:minimum}),null,now);
    assert.equal(filtered.total,count);
    assert.equal(filtered.rows.some(r=>r.quote==="EUR"),false);
  }
  const exact=marketRanking(key,sample,q({min:500000,focus:"STRK-EUR"}),null,now);
  assert.equal(exact.focus.raw,"STRK-EUR");
  assert.equal(exact.rows.some(r=>r.raw===exact.focus.raw),false);
  assert.equal(marketRanking(key,sample,q({order:"spread"}),null,now).rows[0].raw,"ZERO-USDT");
  assert.equal(marketRanking(key,sample,q({order:"losers"}),null,now).rows[0].raw,"STRK-EUR");
});
test("all catalogue pages remain reachable and exact search names keep the native venue identifier",()=>{
  const huge=fixture(Array.from({length:1412},(_,i)=>m("C"+(10000+i)+"/EUR","C"+(10000+i),"EUR")),[]);
  const last=marketRanking(key,huge,q({offset:1400,limit:75,focus:"C11411/EUR"}),null,now);
  assert.equal(last.universe,1412);assert.equal(last.total,1412);assert.equal(last.rows.length,12);
  assert.equal(last.focus.raw,"C11411/EUR");
  const search=marketRanking(key,huge,q({q:"C11411/EUR"}),null,now);
  assert.deepEqual(search.rows.map(r=>r.raw),["C11411/EUR"]);
});
test("stale and provider-failed tickers leave a usable catalogue but no pretend dollar rankings",()=>{
  const stale=fixture(common,[["BTC-USD",{volume:1e8}]],now-120500);
  const all=marketRanking(key,stale,q({}),null,now);
  assert.equal(all.quoteFresh,false);assert.equal(all.total,common.length);
  assert.ok(all.rows.every(r=>r.turnover===null));
  assert.equal(marketRanking(key,stale,q({min:100000}),null,now).total,0);
  const outage=fixture(common,[["BTC-USD",{volume:1e8}]],now,"HTTP 403");
  assert.deepEqual(marketRanking(key,outage,q({}),null,now).errors,["HTTP 403"]);
});
test("hour return comparison requires one same-quote BTC reference at the same close",()=>{
  const time=now-20_000;
  const asOf=new Map([["BTC-USD",{time,change60:1}],["BTC-USDT",{time,change60:8}],
    ["ETH-USDT",{time,change60:10,relativeVolume:1.7}],["ALGO-USD",{time:time-1,change60:10}],
    ["STRK-EUR",{time,change60:12}]]);
  const d=marketRanking(key,sample,q({order:"relativeStrength",focus:"ETH-USDT"}),asOf,now);
  assert.equal(d.focus.measured.relativeStrength,2);
  assert.equal(d.rows.find(r=>r.raw==="ALGO-USD").measured.relativeStrength,null);
  assert.equal(d.rows.find(r=>r.raw==="STRK-EUR").measured.relativeStrength,null);
  const ambiguous=fixture([...common,m("ALT-BTC-USDT","BTC","USDT")],[...sample.quotes.rows]);
  assert.equal(marketRanking(key,ambiguous,q({focus:"ETH-USDT"}),asOf,now).focus.measured.relativeStrength,null);
});
test("breakout and hourly return use closed contiguous observations (forming/future volume ignored)",()=>{
  const step=900,last=Math.floor(now/(step*1000))*step-step;
  const bars=Array.from({length:21},(_,j)=>{
    const price=j===20?103:j>=15?100+(j%2)*.05:96+(j%5)*2;
    return {time:last-(20-j)*step,open:price,close:price,high:price+.5,
      low:price-.5,volume:j===20?180:100};
  });
  const partial={...bars.at(-1),time:last+step,volume:1e9};
  const d=metrics([...bars,partial],step,now);
  assert.equal(d.compression,"up");assert.equal(d.breakout,true);
  assert.equal(d.relativeVolume,1.8);
  assert.equal(metrics(bars.filter((_,j)=>j!==18),step,now).change60,undefined);
  assert.equal(metrics([...bars,bars[18]],step,now).relativeVolume,undefined);
});
