"use strict";
const {test}=require("node:test"), assert=require("node:assert/strict");
const {DatabaseSync}=require("node:sqlite");
const fs=require("node:fs");
const {createArchive}=require("../exchanges/depth-archive");
const {sample}=require("../exchanges/depth-sample");
const windowMs=360*60000;
const t=1_800_000_000_000;
const book=time=>({time,bids:[{price:10,size:1}],asks:[{price:11,size:1}],mid:10.5});
function db() {
  const sql=new DatabaseSync(":memory:");
  sql.exec(fs.readFileSync(require.resolve("../cloudflare/depth/migrations/0001_depth.sql"),"utf8"));
  return {prepare(query){const s=sql.prepare(query);return {bind(...a){return {
    run:async()=>s.run(...a),all:async()=>({results:s.all(...a)})};}};}};
}
test("Cloudflare scheduled storage is idempotent and reads are scoped/authenticated",async()=>{
  const {collect,read}=await import("../cloudflare/depth/worker.mjs");
  const DB=db(), env={DB,ARCHIVE_READ_TOKEN:"test"};
  const timing={now:()=>t,observe:async()=>book(t)};
  await collect(DB,t,timing);await collect(DB,t,timing);
  const url="https://worker.example/v1/depth?venue=kraken%3Aspot&product=STRKEUR";
  assert.equal((await read(new Request(url),env,()=>t)).status,401);
  const request=url=>new Request(url,{headers:{Authorization:"Bearer test"}});
  const result=await (await read(request(url),env,()=>t)).json();
  assert.deepEqual(result.rows,[book(t)]);
  assert.equal((await read(request(url.replace("STRKEUR","NEARUSD")),env,()=>t)).status,404);
  const expired=await (await read(request(url),env,()=>t+windowMs+1)).json();
  assert.deepEqual(expired.rows,[]);
});
test("archive reads Cloudflare's full six-hour density and preserves GitHub on outage",async()=>{
  let at=t,fail=false,cloudRequests=0;
  const points=Array.from({length:360},(_,i)=>book(t-(359-i)*60000));
  const venue="kraken:spot",product="STRKEUR";
  const archive=createArchive({
    cloudUrl:"https://my.worker.workers.dev",
    cloudToken:"test",now:()=>at,
    fetchImpl:async(url,options)=>{
      if(url.includes("workers.dev")) {
        cloudRequests++;
        assert.equal(options.headers.authorization,"Bearer test");
        if(fail)return new Response(null,{status:503});
        return Response.json({version:1,venue,product,intervalMs:60000,rows:points});
      }
      assert.equal(options.headers.authorization,undefined);
      return Response.json({venue,product,rows:[book(t-70001)]});
    },
  });
  const [a,b]=await Promise.all([archive(venue,product),archive(venue,product)]);
  assert.equal(a.rows.length,361);
  assert.equal(a.sources.cloudflare.count,360);
  assert.equal(b.sources.github.count,1);
  assert.equal(cloudRequests,1);
  at+=60001;fail=true;
  const c=await archive(venue,product);
  assert.equal(c.sources.cloudflare.status,"stale");
  assert.equal(c.sources.github.count,1);
  assert.equal(c.sources.cloudflare.count,359);
  assert.equal(c.rows.length,360);
});
test("exchange sample rejects crossed, stale and wrong instrument observations",async()=>{
  const levels=[[{px:"10",sz:"1"}],[{px:"11",sz:"1"}]];
  const options=payload=>({now:()=>t,fetchImpl:async()=>Response.json(payload)});
  assert.deepEqual(await sample("hyperliquid:perp","BTC",options({coin:"BTC",time:t,levels})),book(t));
  await assert.rejects(sample("hyperliquid:perp","BTC",options({coin:"ETH",time:t,levels})));
  await assert.rejects(sample("hyperliquid:perp","BTC",options({coin:"BTC",time:t-31000,levels})));
  await assert.rejects(sample("hyperliquid:perp","BTC",options({coin:"BTC",time:t,levels:[...levels].reverse()})));
});
test("ZEC uses the existing budget, writes once per minute and reads the exact priority archive",async()=>{
  const {allocation,collect,read}=await import("../cloudflare/depth/worker.mjs");
  const markets=require("../exchanges/depth-sample").ZEC_MARKETS,DB=db();
  for(const budget of [1,2,12]){
    const turns=[0,1,2].map(n=>allocation(budget,t+n*60000));
    assert.ok(turns.every(x=>x.zec.length+x.rotation===budget));
    assert.equal(new Set(turns.flatMap(x=>x.zec.map(([v])=>v))).size,2);
    assert.ok(turns.some(x=>x.rotation>0));
  }
  const options={markets,now:()=>t,observe:async()=>book(t)};
  assert.equal(await collect(DB,t,options),2);
  assert.equal(await collect(DB,t,options),0);
  for(const [venue,product] of markets){
    const q=new URLSearchParams({venue,product,priority:"1"});
    const req=new Request("https://example.test/v1/depth?"+q,{headers:{Authorization:"Bearer test"}});
    const body=await (await read(req,{DB,ARCHIVE_READ_TOKEN:"test",ROTATION_ENABLED:"1"},()=>t)).json();
    assert.deepEqual(body.rows,[book(t)]);
    assert.equal(body.intervalMs,60000);
  }
});
