"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {DatabaseSync}=require("node:sqlite");
const {page}=require("../exchanges/trade-history-page");
const {recovery}=require("../exchanges/trade-recovery");
const m={raw:"BTCUSDT",multiplier:1,quote:"USDT"};
const now=1800000000000;
const trade=(id,time,price=100)=>({id,time,price,size:2,notional:price*2,side:"buy",aggregated:false});

test("history pagination preserves native cursors and restricts fills to the frozen interval",async()=>{
  const kraken=Array.from({length:1000},(_,i)=>["11","2",(now+i)/1000,"b","m","",i]);
  const last="1800000000999000999";
  const first=await page("kraken:spot",m,now,now+2000,{},async url=>{
    assert.equal(new URL(url).searchParams.get("since"),String(BigInt(now-1)*1000000n));
    return {result:{XBTUSD:kraken,last}};
  });
  assert.equal(first.next.id,last);
  const tail=await page("kraken:spot",m,now,now+2000,first.next,async url=>{
    assert.equal(new URL(url).searchParams.get("since"),last);
    return {result:{XBTUSD:[["11","2",(now+3000)/1000,"s","m","",2345]],last}};
  });
  assert.equal(tail.next,null);assert.deepEqual(tail.rows,[]);
  const bounded=await page("hyperliquid:perp",m,now,now+3000,{},null,async()=>[trade("1",now-1),trade("2",now),trade("3",now+3001)]);
  assert.deepEqual(bounded.rows.map(x=>x.id),["2"]);assert.ok(bounded.partial);
});
test("Bitget preserves mixed-case taker directions and exact IDs",async()=>{
  const id="1514003116359172098";
  const r=await page("bitget:perp",m,now,now+5,{},async()=>({code:"00000",data:[{tradeId:id,side:"Sell",size:"2",price:"100",ts:now}]}));
  assert.equal(r.rows[0].side,"sell");assert.equal(r.rows[0].id,id);
});
test("restart restores the gap with a shared job, idempotent pages, threshold and market isolation",async()=>{
  const db=new DatabaseSync(":memory:");let clock=now;
  const resolve=async()=>({markets:{rows:new Map([[m.raw,m]])}});
  const seen=[];
  const options={db,now:()=>clock,resolve,backup:async()=>now-2000,fetchPage:async(key,market,start,end,cursor)=>{
    seen.push([key,start,end]);
    return {rows:cursor.id?[trade("b",end,1000),trade("c",end)]:[trade("a",start),trade("b",end,1000)],next:cursor.id?null:{id:"b"},partial:""};
  }};
  const one=recovery({...options,boot:clock});
  clock+=1000;one.beat();one.close();const last=clock;clock+=90000;
  const two=recovery({...options,boot:clock}),q=new URLSearchParams({venue:"binance:spot",product:m.raw,min:"1000"});
  const ids=await Promise.all([two.ensure("binance:spot",m.raw),two.ensure("binance:spot",m.raw)]);
  assert.equal(ids[0].id,ids[1].id);
  await two.step(ids[0].id);await two.step(ids[0].id);
  const result=await two.view(q);
  assert.equal(result.start,last);assert.equal(result.end,clock);assert.equal(result.state,"finished");
  assert.deepEqual(result.rows.map(t=>t.id),["b"]);assert.equal(result.count,1);
  q.set("min",0);assert.equal((await two.view(q)).count,3);
  assert.equal((await two.ensure("binance:perp",m.raw)).venue,"binance:perp");
  await assert.rejects(two.ensure("bad:venue",m.raw));
  assert.ok(seen.every(([,start,end])=>start===last&&end===clock));
  two.close();db.close();
});

test("MEXC splits saturated time windows without dropping fills sharing a millisecond",async()=>{
  const v={p:"11",q:"2",T:now,m:false};
  const full=await page("mexc:spot",m,now,now+2,{},async()=>Array(1000).fill(v));
  assert.deepEqual(full.rows,[]);assert.deepEqual(full.next,{start:now,end:now+1,partial:""});
  const part=await page("mexc:spot",m,now,now+2,full.next,async()=>[v,v]);
  assert.notEqual(part.rows[0].id,part.rows[1].id);
  assert.equal(part.next.start,now+2);
  const clipped=await page("mexc:spot",m,now,now,{},async()=>Array(1000).fill(v));
  assert.ok(clipped.partial);assert.equal(clipped.next,null);
});


test("adjacent Gate windows preserve fractional millisecond trade timestamps",async()=>{
  const end=now+3600000, boundary=now+1;
  const gateTrade=(id,time)=>({id,price:"100",amount:"2",side:"buy",create_time_ms:String(time)});
  const newer=await page("gate:spot",m,now,end,{},async()=>[
    gateTrade("12",boundary+0.5),gateTrade("11",boundary)
  ]);
  assert.equal(newer.next.end,boundary);
  const older=await page("gate:spot",m,now,end,newer.next,async()=>[
    gateTrade("11",boundary),gateTrade("10",boundary-0.5)
  ]);
  assert.equal(older.next,null);
  const merged=new Map([...newer.rows,...older.rows].map(t=>[t.id,t]));
  assert.deepEqual([...merged.keys()],["12","11","10"]);
  assert.equal(merged.get("10").time,boundary-0.5);
});
