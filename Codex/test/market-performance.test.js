"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),http=require("node:http");
const { gunzipSync }=require("node:zlib");
const {createMarketCache}=require("../market-snapshot-cache");

test("warm quote requests do not block on a slow refresh and preserve the source timestamp",async()=>{
  let time=1000,calls=0, release;
  const get=createMarketCache({now:()=>time,freshMs:60,staleMs:300,load:async()=>{
    calls++;
    if(calls===1)return {rows:[{price:25}],fetchedAt:"original"};
    return new Promise(r=>{release=r;});
  }});
  assert.deepEqual(await Promise.all([get(),get()]),[
    {rows:[{price:25}],fetchedAt:"original"},{rows:[{price:25}],fetchedAt:"original"}
  ]);
  assert.equal(calls,1);
  time=1061;
  const stale=await get();
  assert.equal(stale.stale,true);
  assert.equal(stale.refreshing,true);
  assert.equal(stale.fetchedAt,"original");
  assert.equal((await get()).fetchedAt,"original");
  assert.equal(calls,2);
  release({rows:[{price:26}],fetchedAt:"new"});
  await new Promise(r=>setImmediate(r));
  assert.equal((await get()).fetchedAt,"new");
});

test("missing quotes cannot replace real saved prices indefinitely",async()=>{
  let time=0,calls=0;
  const get=createMarketCache({now:()=>time,freshMs:60,staleMs:300,retryMs:15,load:async()=>{
    if(!calls++)return {rows:[{price:25}],fetchedAt:"first"};
    return {rows:[]};
  }});
  await get();
  time=62;
  assert.equal((await get()).stale,true);
  await new Promise(r=>setImmediate(r));
  assert.equal((await get()).refreshing,false);
  time=301;
  await assert.rejects(get(),/No quotes/);
});

test("cold market quotes are available even with a pending headline candle request",async(t)=>{
  const actual=global.fetch, pending=[];
  t.after(()=>{global.fetch=actual;for(const resolve of pending)resolve({ok:false});});
  global.fetch=async input=>{
    const u=new URL(input);
    if(u.pathname.endsWith("/AssetPairs"))return Response.json({result:{XXBTZUSD:{altname:"XBTUSD"},XETHZUSD:{altname:"ETHUSD"}}});
    if(u.pathname.endsWith("/Ticker"))return Response.json({result:{XXBTZUSD:{c:["80000"],o:"79000"},XETHZUSD:{c:["3000"],o:"2950"}}});
    if(u.pathname.endsWith("/OHLC"))return new Promise(r=>pending.push(r));
    if(u.hostname==="query1.finance.yahoo.com")throw Error("Unnecessary Yahoo request: "+u);
    throw Error("Unexpected network request "+u);
  };
  const {loadMarkets}=require("../server");
  const d=await loadMarkets();
  assert.equal(pending.length,2);
  assert.deepEqual(d.rows.map(r=>r.symbol),["BTC","ETH"]);
  assert.equal(d.rows[0].price,80000);
});

test("async compression honors gzip preferences and sends valid GET and HEAD responses",async(t)=>{
  const {server}=require("../server");
  await new Promise(r=>server.listen(0,"127.0.0.1",r));
  t.after(()=>new Promise(r=>server.close(r)));
  const url="http://127.0.0.1:"+server.address().port+"/";
  const request=(encoding,method="GET")=>new Promise((resolve,reject)=>{
    const req=http.request(url,{method,headers:{"Accept-Encoding":encoding}},r=>{
      const data=[];r.on("data",b=>data.push(b));r.on("end",()=>resolve({headers:r.headers,body:Buffer.concat(data),status:r.statusCode}));
    });req.on("error",reject);req.end();
  });
  const zip=await request("gzip"), plain=await request("gzip;q=0, identity"), head=await request("gzip","HEAD");
  assert.equal(zip.status,200);
  assert.equal(zip.headers["content-encoding"],"gzip");
  assert.equal(plain.headers["content-encoding"],undefined);
  assert.deepEqual(gunzipSync(zip.body),plain.body);
  assert.equal(head.headers["content-length"],zip.headers["content-length"]);
  assert.equal(head.body.length,0);
});
