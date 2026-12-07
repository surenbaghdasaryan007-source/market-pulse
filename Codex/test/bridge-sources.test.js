"use strict";

const {test}=require("node:test");
const assert=require("node:assert/strict");
const {createBars,SUPPORTED_KEYS}=require("../exchanges/bridge-sources");
const {venues}=require("../exchanges/adapters");
const MIN=60_000, t=1_800_000_000_000, asOf=t+20_000;
const market={raw:"EXAMPLE",base:"BTC",quote:"USDC",multiplier:0.01};
const row=(time=t)=>[time,"100","105","98","102","15",time+MIN-1,"1500",9,"3","500"];

test("adapter covers exactly the registered exchange/market combinations",()=>{
  assert.deepEqual([...SUPPORTED_KEYS].sort(),Object.keys(venues).sort());
});

test("only actual aligned, bounded rows are used, retaining the forming minute",async()=>{
  let queried;
  const candles=createBars(async address=>{
    queried=new URL(address);
    return [row(t+MIN),row(t-4*MIN),row(t),row(t-2*MIN),row(t-999),null];
  });
  const out=await candles("binance:spot",market,asOf,2);
  assert.deepEqual([...out.keys()],[t-2*MIN,t]);
  assert.deepEqual(out.get(t),{time:t,open:100,close:102,volume:1500,taker:500,trades:9,unit:"USDC",volumeKind:"quote"});
  assert.equal(queried.hostname,"data-api.binance.vision");
  assert.equal(queried.searchParams.get("symbol"),market.raw);
  assert.equal(queried.searchParams.get("limit"),"3");
  assert.equal(queried.searchParams.get("endTime"),String(asOf));
});

test("Bybit validates the exact native instrument and category",async()=>{
  const spot=createBars(async uri=>{
    assert.equal(new URL(uri).host,"api.bytick.com");
    return {retCode:0,result:{symbol:market.raw,category:"spot",list:[[t,"1","2","1","2","3","4"]]}};
  });
  const out=await spot("bybit:spot",market,asOf,10);
  assert.equal(out.get(t).volume,4);
  assert.equal(out.get(t).taker,null);
  await assert.rejects(spot("bybit:perp",market,asOf,10),/неожиданный рынок/);
  await assert.rejects(spot("bybit:spot",{...market,raw:"OTHER"},asOf,10),/другой инструмент/);
});

test("OKX and Gate skip a stale unfinished bar; use true quote turnover for swaps",async()=>{
  const okx=createBars(async()=>({code:"0",data:[
    [t,"100","102","99","102","999","8","808","0"],
    [t-MIN,"100","102","99","102","888","8","888","0"],
    [t-2*MIN,"100","102","99","102","777","8","777","1"],
  ]}));
  const o=await okx("okx:perp",market,asOf,10);
  assert.deepEqual([...o.values()].map(x=>x.volume),[777,808]);
  const gate=createBars(async uri=>new URL(uri).pathname.includes("/spot/")
    ? [[(t-MIN)/1000,"1000","100","101","99","99","10","true"],
       [(t-2*MIN)/1000,"1200","100","101","99","99","12","false"]]
    : [{t:t/1000,o:"100",c:"101",v:12,sum:"999"}]);
  assert.deepEqual([...(await gate("gate:spot",market,asOf,10)).values()].map(x=>x.volume),[1000]);
  assert.equal((await gate("gate:perp",market,asOf,10)).get(t).volume,999);
});

test("Bitget uses the quote-denominated classic Spot value, not its USDT conversion",async()=>{
  const spot=createBars(async()=>({code:"00000",data:[[t,"100","101","99","100","10","999.5","1000"]]}));
  const perp=createBars(async()=>({code:"00000",data:[[t,"100","101","99","100","10","1000"]]}));
  assert.equal((await spot("bitget:spot",market,asOf)).get(t).volume,1000);
  assert.equal((await perp("bitget:perp",market,asOf)).get(t).volume,1000);
});

test("Kraken, Hyperliquid and BingX use actual base quantities, not approximate turnover",async()=>{
  const kraken=createBars(async()=>({error:[],result:{PAIR:[[t/1000,"100","101","99","100","100.123","2.5",4]],last:t/1000}}));
  const hyper=createBars(async(_,body)=>{
    assert.equal(body.req.coin,market.raw);
    return [{t,s:market.raw,i:"1m",o:"100",c:"102",v:"8",n:7},{t:t-MIN,s:"wrong",i:"1m",o:"100",c:"101",v:"3"}];
  });
  const bingx=createBars(async address=>{
    const url=new URL(address);
    assert.equal(url.hostname,"open-api.bingx.com");
    assert.equal(url.searchParams.get("symbol"),market.raw);
    return {code:0,data:[{time:t,open:"100",close:"101",volume:"3.5",quoteVolume:888}]};
  });
  for (const [api,key,volume,trades] of [[kraken,"kraken:spot",2.5,4],[hyper,"hyperliquid:perp",8,7],[bingx,"bingx:perp",3.5,null]]) {
    const out=await api(key,market,asOf);
    assert.equal(out.size,1);
    assert.equal(out.get(t).unit,"BTC");
    assert.equal(out.get(t).volume,volume);
    assert.equal(out.get(t).trades,trades);
    assert.equal(out.get(t).volumeKind,"base");
    assert.equal(out.get(t).taker,null);
  }
});

test("unverified metrics stay null and provider failures are not converted into zero volume",async()=>{
  const perp=createBars(async()=>({success:true,code:0,data:{time:[t/1000],open:[100],close:[101],vol:[800],amount:[800]}}));
  assert.deepEqual((await perp("mexc:perp",market,asOf)).get(t),{time:t,open:100,close:101,volume:null,taker:null,trades:null,unit:null,volumeKind:null});
  const o=createBars(async()=>[[t,"100","101","99","100","2",t+MIN-1,"bad",1,"2","2"], [t-MIN,"100","101","99","100","0",t-1,"0",0,"0","0"]]);
  assert.equal((await o("binance:spot",market,asOf)).get(t).volume,null);
  assert.equal((await o("binance:spot",market,asOf)).get(t).taker,null);
  assert.equal((await o("binance:spot",market,asOf)).get(t-MIN).volume,0);
  await assert.rejects(createBars(async()=>{throw Error("503");})("mexc:spot",market,asOf),/503/);
  await assert.rejects(o("kraken:perp",market,asOf),/Неподдерживаемый/);
});

test("ambiguous duplicate minutes are discarded rather than overwritten or counted twice",async()=>{
 const bars=createBars(async()=>[row(t),row(t-MIN),row(t),row(t),row(t-2*MIN)]);
 const result=await bars("binance:perp",market,asOf,10);
 assert.deepEqual([...result.keys()],[t-2*MIN,t-MIN]);
});
