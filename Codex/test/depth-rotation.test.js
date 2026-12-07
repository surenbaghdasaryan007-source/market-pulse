"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs");
const {DatabaseSync}=require("node:sqlite");
const {createArchive}=require("../exchanges/depth-archive");
const {manifest}=require("../scripts/collect-depth-universe");
const {parse,source,VENUES}=require("../exchanges/depth-native-sample");
const t=1_800_000_000_000, minute=60000;
const book=time=>({time,bids:[{price:10,size:1}],asks:[{price:11,size:1}],mid:10.5});
function database(){
  const raw=new DatabaseSync(":memory:");
  for(const file of ["0001_depth.sql","0002_universe.sql"])
    raw.exec(fs.readFileSync(require.resolve("../cloudflare/depth/migrations/"+file),"utf8"));
  const db={batch:async cmds=>{raw.exec("BEGIN");try{for(const q of cmds)await q.run();raw.exec("COMMIT");}catch(e){raw.exec("ROLLBACK");throw e;}},
    prepare(query){const stmt=raw.prepare(query),bind=(...a)=>({all:async()=>({results:stmt.all(...a)}),run:async()=>stmt.run(...a),first:async()=>stmt.get(...a)});return {...bind(),bind};}};
  return {raw,db};
}
test("archive catalog walks beyond default batches and resumes safely after a replay",async()=>{
  const {select,rotate}=await import("../cloudflare/depth/rotation.mjs");
  const {db,raw}=database(),rows=Array.from({length:27},(_,i)=>["TOKEN"+String(i).padStart(2,"0"),1]);
  const data=manifest(VENUES[0],rows.map(([raw,multiplier])=>({raw,multiplier})));
  assert.deepEqual(select(data,VENUES[0],"TOKEN11",12).chosen,rows.slice(12,24));
  for(const venue of VENUES.slice(1))raw.prepare("INSERT INTO universe_cursor VALUES (?,0,'',0,0,1)").run(venue);
  const opt=at=>({limit:12,now:()=>at,fetchImpl:async()=>Response.json(data),
    observe:async(_v,p)=>{if(p==="TOKEN13")throw Error("source");return book(at);}});
  assert.equal((await rotate(db,t,opt(t))).written,12);
  assert.equal(await rotate(db,t,opt(t)),null);
  assert.equal((await rotate(db,t+minute,opt(t+minute))).written,11);
  assert.equal((await rotate(db,t+2*minute,opt(t+2*minute))).written,3);
  assert.equal(raw.prepare("SELECT count(*) AS n FROM universe_depth").get().n,26);
  assert.equal(raw.prepare("SELECT venue_index FROM universe_cursor WHERE name='depth'").get().venue_index,1);
  const {read}=await import("../cloudflare/depth/worker.mjs");
  const url=product=>"https://test.example/v1/depth?venue=binance%3Aspot&product="+product;
  const env={DB:db,ARCHIVE_READ_TOKEN:"test",ROTATION_ENABLED:"1"};
  assert.equal((await read(new Request(url("TOKEN12")),env,()=>t+minute)).status,401);
  const req=p=>new Request(url(p),{headers:{Authorization:"Bearer test"}});
  const found=await (await read(req("TOKEN12"),env,()=>t+minute)).json();
  assert.equal(found.mode,"rotation");assert.deepEqual(found.rows,[book(t+minute)]);
  assert.deepEqual((await (await read(req("TOKEN13"),env,()=>t+minute)).json()).rows,[]);
});
test("missing catalog advances to the next venue without generating data",async()=>{
  const {rotate}=await import("../cloudflare/depth/rotation.mjs");
  const {raw,db}=database();
  const result=await rotate(db,t,{now:()=>t,fetchImpl:async()=>new Response(null,{status:404}),observe:async()=>assert.fail()});
  assert.equal(result.manifestStatus,"unavailable");
  assert.equal(raw.prepare("SELECT venue_index FROM universe_cursor WHERE name='depth'").get().venue_index,1);
});
test("worker has a fixed public depth endpoint per venue and checks native unit conversions",()=>{
  for(const v of VENUES.slice(0,-2)) assert.match(source(v,"BTC-USDT"),/^https:\/\//);
  assert.throws(()=>source("gate:perp","../test"));
  const p={bids:[{p:"100",s:"20"}],asks:[{p:"101",s:"30"}]};
  assert.equal(parse("gate:perp","BTC_USDT",0.01,p,t).bids[0].size,0.2);
  assert.equal(parse("gate:perp","BTC_USDT",null,p,t),null);
  assert.equal(parse("bybit:perp","BTCUSDT",1,{retCode:0,result:{s:"OTHER"}},t),null);
  const bx={code:0,data:{bidsCoin:[["100","2"]],asksCoin:[["101","3"]]}};
  assert.equal(parse("bingx:perp","BTC-USDT",2,bx,t).bids[0].size,2);
});
test("a known exact instrument outside the old shortlist reads sparse archive without labelling it minute data",async()=>{
  const venue="gate:perp",product="ACT_USDT";
  const archive=createArchive({now:()=>t,rotation:true,cloudUrl:"https://m.workers.dev",cloudToken:"test",
    fetchImpl:async(url)=>{assert.equal(new URL(url).searchParams.get("product"),product);
      return Response.json({version:1,venue,product,mode:"rotation",intervalMs:null,horizonMs:48*60*minute,rows:[book(t-32*60*minute)]});}});
  const r=await archive(venue,product);
  assert.equal(r.sources.cloudflare.mode,"rotation");
  assert.equal(r.intervalMs,null);
  assert.equal(r.rows[0].source,"cloudflare");
  assert.equal((await archive("invalid",product)).status,"not_collected");
});
