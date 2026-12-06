"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {snapshot,trim,createArchive,HORIZON,INTERVAL}=require("../exchanges/depth-archive");

const now=Date.UTC(2026,11,6), bid={price:90,size:2},ask={price:100,size:5};
test("archive validates real books and retains only the recent six hours",()=>{
  assert.equal(snapshot(now,[ask],[bid]),null);
  assert.equal(snapshot(now,[bid],[]),null);
  const same=snapshot(now-INTERVAL,[bid],[ask]);
  assert.deepEqual(trim([same,same,snapshot(now-HORIZON-1,[bid],[ask]),snapshot(now+4000,[bid],[ask])],now),[same]);
});
test("archive serves only its exact native pair and caches fixed public lookups",async()=>{
  let calls=0;
  const archive=createArchive({now:()=>now,fetchImpl:async url=>{
    calls++;
    assert.match(url,/depth-archive-data\/kraken-spot_STRKEUR\.json$/);
    return {ok:true,json:async()=>({venue:"kraken:spot",product:"STRKEUR",rows:[snapshot(now-INTERVAL,[bid],[ask])]})};
  }});
  const [a,b]=await Promise.all([archive("kraken:spot","STRKEUR"),archive("kraken:spot","STRKEUR")]);
  assert.equal(a.status,"ok");
  assert.equal(a.rows[0].mid,95);
  assert.deepEqual(a,b);
  assert.equal((await archive("kraken:spot","STRKUSD")).status,"not_collected");
  assert.equal(calls,1);
});
test("missing and wrong-product downloads never make a history",async()=>{
  const missing=createArchive({fetchImpl:async()=>({status:404})});
  assert.equal((await missing("hyperliquid:perp","BTC")).status,"warming");
  const bad=createArchive({fetchImpl:async()=>({ok:true,json:async()=>({venue:"kraken:spot",product:"STRKEUR",rows:[]})})});
  assert.equal((await bad("hyperliquid:perp","BTC")).status,"unavailable");
});
