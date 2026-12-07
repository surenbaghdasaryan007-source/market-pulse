"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {snapshot,trim,createArchive,createArchiveSampler,coverage,MARKETS,HORIZON,INTERVAL,LOCAL_INTERVAL}=require("../exchanges/depth-archive");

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

test("shared runtime collector is bounded, coalesces runs, and rejects stale or wrong books",async ()=>{
  let clock=now, active=0, peak=0;
  const requests=[];
  const sampler=createArchiveSampler({now:()=>clock,concurrency:9,sample:async(venue,product)=>{
    requests.push([venue,product]);active++;peak=Math.max(active,peak);
    await new Promise(resolve=>setImmediate(resolve));active--;
    if(product==="STRKEUR")return {...snapshot(clock,[bid],[ask]),product:"STRKUSD"};
    if(product==="ALGOUSD")return snapshot(clock-31000,[bid],[ask]);
    if(product==="VVVUSD")return {time:clock,bids:[ask],asks:[bid]};
    if(venue==="hyperliquid:perp"&&product==="BTC")return snapshot(clock,[{price:99,size:4}],[ask]);
    return snapshot(clock,[bid],[ask]);
  }});
  const a=sampler.collect(), b=sampler.collect();
  assert.equal(a,b);
  assert.equal(await a,MARKETS.length-3);
  assert.equal(requests.length,MARKETS.length);
  assert.equal(peak,3);
  assert.equal(sampler.read("kraken:spot","STRKEUR").rows.length,0);
  assert.equal(sampler.read("kraken:spot","ALGOUSD").rows.length,0);
  assert.equal(sampler.read("kraken:spot","VVVUSD").rows.length,0);
  assert.equal(sampler.read("kraken:spot","XXBTZUSD").rows[0].bids[0].price,90);
  assert.equal(sampler.read("hyperliquid:perp","BTC").rows[0].bids[0].price,99);
  await sampler.collect();
  assert.equal(sampler.read("hyperliquid:perp","BTC").rows.length,1); // duplicate times not fabricated
  clock+=LOCAL_INTERVAL;
  await sampler.collect();
  assert.equal(sampler.read("hyperliquid:perp","BTC").rows.length,2);
  clock+=HORIZON+1;
  assert.equal(sampler.read("hyperliquid:perp","BTC").rows.length,0);
});

test("runtime stop discards an in-flight result and does not start new waves",async()=>{
  let release, calls=0;
  const held=new Promise(resolve=>release=resolve);
  const sampler=createArchiveSampler({now:()=>now,sample:async()=>{
    calls++;await held;return snapshot(now,[bid],[ask]);
  }});
  const p=sampler.collect();
  sampler.stop();release();
  assert.equal(await p,0);
  assert.equal(calls,3);
  assert.deepEqual(sampler.read("kraken:spot","XXBTZUSD").rows,[]);
});

test("archive blends only matching observations, identifies origins, and counts empty buckets",async()=>{
  const venue="kraken:spot",product="STRKEUR";
  let clock=now, fetches=0, fails=false;
  const sampler=createArchiveSampler({now:()=>clock,sample:async()=>snapshot(clock,[bid],[ask])});
  await sampler.collect();
  const read=createArchive({now:()=>clock,local:sampler,fetchImpl:async()=>{
    fetches++;
    if(fails)throw new Error("cloud unavailable");
    return {ok:true,json:async()=>({venue,product,rows:[
      snapshot(now-2*INTERVAL,[bid],[ask]),snapshot(now,[{price:91,size:3}],[ask])
    ]})};
  }});
  const initial=await read(venue,product);
  assert.deepEqual(initial.rows.map(r=>r.source),["github","github"]); // same-time local duplicate prefers durable
  assert.equal(initial.rows[1].bids[0].price,91);
  clock+=LOCAL_INTERVAL;
  fails=true;
  await sampler.collect();
  const merged=await read(venue,product);
  assert.equal(merged.status,"partial");
  assert.deepEqual(merged.rows.map(r=>r.source),["github","github","runtime"]);
  assert.equal(merged.sources.github.status,"stale");
  assert.equal(merged.sources.runtime.count,1);
  assert.equal(merged.coverage.latestAt,clock);
  assert.equal(merged.coverage.latestAgeMs,0);
  assert.equal(merged.coverage.maxInteriorGapMs,2*INTERVAL);
  assert.equal(merged.coverage.maxGapMs,HORIZON-3*INTERVAL);
  assert.equal(merged.coverage.totalBins,36);
  assert.equal(merged.coverage.binsWithObservation,2);
  assert.equal(fetches,2);
  assert.equal((await read(venue,"STRKUSD")).status,"not_collected");
});

test("coverage reports use actual timestamps only, with leading and trailing gaps",()=>{
  const a=snapshot(now-4*INTERVAL,[bid],[ask]),b=snapshot(now-INTERVAL,[bid],[ask]);
  const c=coverage([a,b],now);
  assert.equal(c.leadingGapMs,HORIZON-4*INTERVAL);
  assert.equal(c.trailingGapMs,INTERVAL);
  assert.equal(c.observedWindowMs,3*INTERVAL);
  assert.equal(c.maxInteriorGapMs,3*INTERVAL);
  assert.equal(c.binsWithObservation,2);
  assert.equal(coverage([],now).latestAgeMs,null);
});

test("timer starts warm targets first and rotates only three per two-minute tick",async()=>{
  const sched=[], calls=[];
  let clock=now;
  const sampler=createArchiveSampler({now:()=>clock,schedule:(fire,delay)=>{
    const timer={fire,delay,unref(){}};sched.push(timer);return timer;
  },cancel:()=>{},sample:async(venue,product)=>{
    calls.push([venue,product]);return snapshot(clock,[bid],[ask]);
  }});
  sampler.start();
  sampler.start();
  assert.equal(sched.length,1);
  for(let i=0;i<5;i++){
    await sched[i].fire();clock+=120000;
    assert.equal(calls.length,(i+1)*3);
  }
  assert.deepEqual(calls.slice(0,3),[
    ["hyperliquid:perp","BTC"],["kraken:spot","STRKEUR"],["kraken:spot","XXBTZUSD"]
  ]);
  assert.equal(new Set(calls.slice(0,13).map(x=>JSON.stringify(x))).size,13);
  assert.equal(sched[1].delay,120000);
  assert.equal(sampler.read("kraken:spot","STRKEUR").intervalMs,10*60000);
  sampler.stop();
  await sched[5].fire();
  assert.equal(calls.length,15);
});
