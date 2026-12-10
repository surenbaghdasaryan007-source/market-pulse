"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {createAccess}=require("../planner-access");
const {route,material,report}=require("../market-products");
const {scan,decode,minute,selection}=require("../market-history");
const key="market-products-local-integration-key";
const defaults=selection({source:"binance:spot",target:"bingx:spot",bases:["ZEC","ETH"],threshold:4});
const url=new URL("https://demo.test/api/lab/trade-planner/products/profile");
const req=(method,cookie="")=>({method,headers:{cookie,host:"demo.test",origin:"https://demo.test","content-type":"application/json"}});
const cookie=(access,sub,kind)=>access.exchange(access.issue(sub,24,kind)).split(";")[0];
test("case preview omits gated rows, two actual series cover all three continuous reaction windows",()=>{
  const p=report(false),r=report(true);
  assert.equal(p.time,Date.UTC(2026,11,9,7,8));assert.ok(p.ratio>36.9&&p.ratio<37);
  assert.equal(p.series,undefined);assert.equal(p.reaction,undefined);
  assert.deepEqual(r.series.map(s=>s.points.length),[36,36]);
  assert.deepEqual(r.reaction.map(h=>Math.round(h.change*100)),[-42,-29,73]);
});
test("gaps, duplicate minutes and late horizons never become measured reactions",()=>{
  const sample=require("../data/zec-spike.json"),t=sample.time,end=t+15*minute;
  const source=decode(sample.rows[sample.source],t-20*minute,end);
  const peer=decode(sample.rows[sample.target],t,end);
  peer.delete(t+2*minute);
  let e=scan(source,peer,t,end,3).events.find(e=>e.time===t);
  assert.deepEqual(e.reaction.map(x=>x.status),["ok","unavailable","pending"]);
  source.delete(t-minute);assert.equal(scan(source,peer,t,end,3).events.find(x=>x.time===t),undefined);
  const r=[t,1,1,1];assert.equal(decode([r,r],t,end).size,0);
});
test("one material never grants Pro; a subscription expires without losing separately granted material",async()=>{
  let now=1800000000;
  const accounts={reader:{materials:[material]},tester:{materials:[material],proUntil:now+100}};
  const auth=()=>createAccess(key,{accounts,clock:()=>now});
  const a=auth(), reader=req("GET",cookie(a,"reader","login")),pro=req("GET",cookie(a,"tester","login")),old=req("GET",cookie(a,"legacy","grant"));
  const full=new URL("report",url);
  assert.ok((await route(reader,full,null,a)).data.series);
  await assert.rejects(route(reader,url,null,a),{status:403});
  await assert.rejects(route(old,full,null,a),{status:403});
  assert.equal(a.owns(reader,"different-case"),false);
  assert.ok(a.session(pro));now+=101;
  assert.equal(auth().session(pro),null);assert.equal(auth().owns(pro,material),true);
  assert.equal(auth().session(old),"legacy");
});
test("save survives a new process identity and re-entry, another account receives no saved preferences",async t=>{
  const prev=process.env.MP_PLANNER_PRO_SECRET;process.env.MP_PLANNER_PRO_SECRET=key;
  t.after(()=>{if(prev===undefined)delete process.env.MP_PLANNER_PRO_SECRET;else process.env.MP_PLANNER_PRO_SECRET=prev;});
  const a=createAccess(key),user=cookie(a,"owner","grant");
  const saved=await route(req("POST",user),url,()=>JSON.stringify(defaults),a);
  const after=createAccess(key),preferences=saved.cookie.split(";")[0];
  assert.deepEqual((await route(req("GET",cookie(after,"owner","grant")+"; "+preferences),url,null,after)).data.profile,defaults);
  assert.equal((await route(req("GET",cookie(after,"other","grant")+"; "+preferences),url,null,after)).data.profile,null);
  await assert.rejects(route(req("GET",preferences),url,null,after),{status:403});
  const bad=req("POST",user);bad.headers.origin="https://other.test";
  await assert.rejects(route(bad,url,()=>JSON.stringify(defaults),a),{status:403});
});
test("a scoped sample invitation can open one report on an unconfigured beta account, never the subscription",()=>{
  let now=1800000000;
  const a=createAccess(key,{clock:()=>now});
  const grant=a.issue("sample_reader",1,"login",material);
  const r=req("GET",a.exchange(grant).split(";")[0]);
  assert.equal(a.owns(r,material),true);
  assert.equal(a.owns(r,"other"),false);assert.equal(a.session(r),null);
  now+=3600;assert.equal(a.owns(r,material),false);assert.equal(a.exchange(grant),null);
});
test("private account store loads from another browser and confirms a save only after upstream acknowledgement",async t=>{
  const settings={MP_PLANNER_PRO_SECRET:key,MP_MARKETS_KV_URL:"https://mock.invalid",MP_MARKETS_KV_TOKEN:"test-only"};
  const previous=Object.fromEntries(Object.keys(settings).map(k=>[k,process.env[k]]));
  Object.assign(process.env,settings);
  t.after(()=>{for(const [k,v] of Object.entries(previous)){if(v==null)delete process.env[k];else process.env[k]=v;}});
  const rows=new Map();let available=true;
  t.mock.method(globalThis,"fetch",async(_url,init)=>{
    const [operation,k,v]=JSON.parse(init.body);
    assert.equal(init.headers.Authorization,"Bearer test-only");
    if(!available)return new Response("unavailable",{status:503});
    if(operation==="SET")rows.set(k,v);
    return Response.json({result:operation==="SET"?"OK":rows.get(k)??null});
  });
  const a=createAccess(key);
  const call=(method,sub)=>route(req(method,cookie(a,sub,"grant")),url,()=>JSON.stringify(defaults),createAccess(key));
  assert.equal((await call("POST","private_owner")).data.storage,"account");
  assert.deepEqual((await call("GET","private_owner")).data.profile,defaults);
  assert.equal((await call("GET","other_owner")).data.profile,null);
  available=false;await assert.rejects(call("POST","private_owner"),{status:503});
});
test("digest scans only completed minutes since the visit and returns the newest three across the saved pairs",async()=>{
  const {digest}=require("../market-history"), end=Date.UTC(2026,11,10,12);
  const s={...defaults,bases:["ZEC","BTC"]},calls=[];
  const load=async(sel,base,minutes,until,withDepth)=>{
    calls.push({base,minutes,until,withDepth});
    const times=base==="ZEC"?[1,4]:[2,3];
    return {...sel,base,sourceProduct:base+"USDT",eligible:minutes,sourceCoverage:{},targetCoverage:{count:minutes},
      events:times.map(n=>({time:end-n*minute,ratio:4,reaction:[]}))};
  };
  const d=await digest(s,end-5*minute,end+30000,load);
  assert.deepEqual(d.events.map(e=>[e.base,e.time]),[["ZEC",end-minute],["BTC",end-2*minute],["BTC",end-3*minute]]);
  assert.ok(calls.every(c=>c.minutes===5&&c.until===end&&c.withDepth===false));
  assert.equal(d.incomplete,false);
  const prior=await digest(s,end-1441*minute,end,load);
  assert.equal(prior.nextBefore,end-1440*minute);
  assert.equal((await digest(s,end-1441*minute,end,load,prior.nextBefore)).nextBefore,null);
  assert.deepEqual((await digest(s,end,end,()=>assert.fail())).events,[]);
  await assert.rejects(digest(s,end+minute,end,load),{status:400});
});
test("event chart requests the exact historical minute, discards duplicates and out-of-window bars",async t=>{
  const {eventChart}=require("../market-history"), time=Date.UTC(2026,11,10,10);
  const row=ms=>[ms,10,12,9,11,5,0,55];
  t.mock.method(globalThis,"fetch",async url=>{
    assert.equal(new URL(url).searchParams.get("symbol"),"ZEC-USDT");
    return Response.json({code:0,data:[row(time+minute),row(time),row(time+minute),row(time-29*minute),row(time-minute)]});
  });
  const {candles}=await eventChart("bingx:spot","ZEC-USDT",time,time+4*minute);
  assert.deepEqual(candles.map(c=>c.time),[(time-minute)/1000,time/1000]);
  assert.equal(candles[1].volume,5);
  await assert.rejects(eventChart("bingx:spot","ZECUSDT",time,time+minute),{status:400});
  await assert.rejects(eventChart("binance:spot","ZECUSDT",time,time),{status:400});
});
