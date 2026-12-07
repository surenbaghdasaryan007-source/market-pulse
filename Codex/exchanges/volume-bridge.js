"use strict";
const {refresh,refreshMarkets,venue}=require("./universe");
const {request}=require("../data-hub");
const {setTimeout:delay}=require("node:timers/promises");
const {minute,binanceBar,bingxBar,indexBars,summarize,comparison,bridgePairs}=require("./volume-bridge-core");
const outcomes=require("./volume-outcomes");
const interval=8_000, activeCap=18, pinCap=4, ageLimit=55_000;
const records=new Map(), pins=new Map(), attempts=new Map(), health=new Map(), recent=new Map();
const outcomeBooks=new Map();
let catalogue=new Map(), shortlist=[], touch=0, nextAt=0, lastSelect=0, lastCatalog=0, working=null, timer;
const bn="https://data-api.binance.vision/api/v3/klines";
const bx="https://open-api.bingx.com/openApi/";
async function source(kind,id,asOf,lookback=5) {
  const pause=health.get(kind);
  if (pause && pause.until>asOf) throw Error("Источник временно на паузе");
  try {
    const data= await request(kind==="binance"
      ? bn+"?symbol="+encodeURIComponent(id)+"&interval=1m&limit=23"
      : bx+(kind==="spot"?"spot/v2/market/kline":"swap/v3/quote/klines")
        +"?symbol="+encodeURIComponent(id)+"&interval=1m&limit="+lookback);
    if (kind!=="binance" && Number(data.code)!==0) throw Error("BingX API "+data.code);
    const rows=kind==="binance"?data:data.data;
    if (!Array.isArray(rows) || !rows.length) throw Error("Пустой ответ источника");
    const result=indexBars(rows.map(kind==="binance"?binanceBar:r=>bingxBar(r,kind)));
    const expected=Math.floor(asOf/minute)*minute;
    if (!result.has(expected) && !result.has(expected-minute)) throw Error("Биржа вернула старые свечи");
    return result;
  } catch(e) {
    if (/HTTP (418|429|403)|API (100410|100429)/i.test(e.message))
      health.set(kind,{until:Date.now()+minute,error:e.message});
    throw e;
  }
}
async function markets(now) {
  const [a,b,c]=await Promise.all([refresh("binance:spot"),refreshMarkets("bingx:spot"),refreshMarkets("bingx:perp")]);
  lastCatalog=now;
  catalogue=bridgePairs(a.markets.error?new Map():a.markets.rows,b.markets.error?new Map():b.markets.rows,c.markets.error?new Map():c.markets.rows);
  if (now-lastSelect<120_000 && shortlist.length) {
    shortlist=shortlist.map(p=>catalogue.get(p.base)).filter(Boolean);
    return;
  }
  const candidates=[...catalogue.values()].map(p=>({...p,q:a.quotes.rows.get(p.binance)}))
    .filter(p=>p.q?.volume>=1_000_000);
  const liquid=candidates.sort((a,b)=>b.q.volume-a.q.volume).slice(0,12);
  const chosen=new Set(liquid.map(p=>p.base));
  const movers=candidates.filter(p=>!chosen.has(p.base)).sort((a,b)=>Math.abs(b.q.change??0)-Math.abs(a.q.change??0)).slice(0,6);
  shortlist=[...liquid,...movers].map(p=>catalogue.get(p.base));
  lastSelect=now;
}
async function scan(pair) {
  const asOf=Date.now();
  // Reuse the scanner's requests. Only instruments with a recorded signal
  // need a longer response; opening the outcome panel adds no API traffic.
  const hasOutcome=[...recent.values()].some(r=>r.base===pair.base && asOf-r.flow.time<=outcomes.retention);
  const lookback=hasOutcome ? 33 : 5;
  const [a,b,c]=await Promise.allSettled([
    source("binance",pair.binance,asOf),
    pair.spot?source("spot",pair.spot,asOf,lookback):null,
    pair.perp?source("perp",pair.perp,asOf,lookback):null,
  ]);
  const now=Date.now(), t=Math.floor(asOf/minute)*minute;
  const current=a.status==="fulfilled"?summarize(a.value,t,asOf):null;
  const closed=a.status==="fulfilled"?summarize(a.value,t-minute,asOf):null;
  // An active anomalous bar takes precedence; otherwise keep the last closed
  // anomaly visible for the next minute, or show the latest available bar.
  const flow=current?.spike?current:closed?.spike?closed:current||closed;
  const reaction = (result,id,window) => !id ? {status:"not-listed",change:null}
    : result.status==="rejected" ? {status:"unavailable",change:null}
    : !window ? {status:"no-binance-window",change:null}
    : window.forming ? {status:"forming",change:null}
    : (()=>{const change=comparison(result.value,window.time,asOf);
        return change===null?{status:"unaligned",change:null}:{status:"ok",change,time:window.time};})();
  const comparisonWindow=flow?.forming&&!flow.spike&&closed?closed:flow;
  const result={...pair,checkedAt:asOf, flow,
    error:a.status==="rejected"?a.reason.message:!flow?"Нет свежего минутного окна":null,
    spotReaction:reaction(b,pair.spot,comparisonWindow),perpReaction:reaction(c,pair.perp,comparisonWindow)};
  records.set(pair.base,result);
  const anomalies=[current,closed].filter(f=>f?.spike);
  if (hasOutcome || anomalies.length) for (const [type, result] of [["spot",b],["perp",c]]) {
    if (result.status!=="fulfilled" || !result.value || !pair[type]) continue;
    const key=type+":"+pair[type], previous=outcomeBooks.get(key);
    // Limit to already-closed minutes at request start, then join older
    // observations so a later sparse response never erases prior evidence.
    const fresh=new Map([...result.value].filter(([time])=>time+minute<=asOf && asOf-time<=outcomes.retention+2*minute));
    for (const [time, row] of previous?.bars || [])
      if (asOf-time<=outcomes.retention+2*minute && !fresh.has(time)) fresh.set(time,row);
    outcomeBooks.delete(key);
    outcomeBooks.set(key,{asOf,bars:fresh});
  }
  while (outcomeBooks.size>96) outcomeBooks.delete(outcomeBooks.keys().next().value);
  for(const anomaly of anomalies) {
    const id=pair.base+"@"+anomaly.time, prior=recent.get(id);
    recent.set(id,{...pair,spot:prior ? prior.spot : pair.spot,perp:prior ? prior.perp : pair.perp,
      flow:anomaly, firstSeen:prior?.firstSeen??now,
      updatedAt:now,spotReaction:reaction(b,pair.spot,anomaly),perpReaction:reaction(c,pair.perp,anomaly)});
  }
}
function run() {
  const now=Date.now();
  if (working || now<nextAt || now-touch>65_000) return;
  nextAt=now+interval;
  working=(async()=>{
    if (!catalogue.size || now-lastSelect>=120_000 || now-lastCatalog>=300_000) await markets(now);
    for(const [p,t] of pins) if (t<=now || !catalogue.has(p)) pins.delete(p);
    const selection=[...new Set([...pins.keys(),...shortlist.map(p=>p.base)])];
    const active=new Set(selection);
    for (const map of [records,attempts]) for(const k of map.keys()) if(!active.has(k)) map.delete(k);
    for(const [k,r] of outcomeBooks) if(now-r.asOf>outcomes.retention)outcomeBooks.delete(k);
    for (const [k,r] of recent) if (now-r.flow.time>30*minute) recent.delete(k);
    while(recent.size>160) recent.delete(recent.keys().next().value);
    const batch=selection.sort((a,b)=>(attempts.get(a)||0)-(attempts.get(b)||0)).slice(0,5);
    await Promise.all(batch.map(async (base,index)=>{
      attempts.set(base,Date.now());
      // BingX Spot publishes 1 request/s per IP on this endpoint.
      if (index) await delay(index*1100,undefined,{ref:false});
      return scan(catalogue.get(base));
    }));
  })().catch(()=>{}).finally(()=>{working=null;});
}
async function view(query) {
  const now=Date.now(), focus=(query.get("watch")||"").toUpperCase().slice(0,22);
  touch=now;
  if (!timer) {timer=setInterval(run, interval);timer.unref();}
  // Catalogue lookups are shared by the other tools and coalesce concurrent loads.
  if (!catalogue.size && !working) await markets(now);
  if (catalogue.has(focus)) {
    for(const [p,t] of pins) if(t<=now) pins.delete(p);
    if (pins.has(focus)||pins.size<pinCap) pins.set(focus,now+65_000);
  }
  run();
  const read=p=>{
    const row=records.get(p.base);
    return row ? {...row,...p,stale: now-row.checkedAt>ageLimit || now-row.flow?.time>2*minute}
      : {...p,checkedAt:null,flow:null};
  };
  const rows=[...new Map([...shortlist,...(catalogue.has(focus)?[catalogue.get(focus)]:[])].map(p=>[p.base,p])).values()]
    .map(read).sort((a,b)=>(b.flow&&!b.stale?b.flow.ratio??-1:-1)-(a.flow&&!a.stale?a.flow.ratio??-1:-1));
  const q=(query.get("q")||"").trim().toUpperCase().replace(/[\s/_-]+/g,"").slice(0,30);
  const matches=q ? [...catalogue.values()].filter(p=>p.base.includes(q)||p.binance.includes(q))
    .sort((a,b)=>(b.base===q||b.binance===q)-(a.base===q||a.binance===q)||a.base.length-b.base.length).slice(0,8) : [];
  const errors=["binance:spot","bingx:spot","bingx:perp"].flatMap(key=>{
    const v=venue(key);
    return v.markets.error?[key+": "+v.markets.error]:v.quotes.error?[key+": "+v.quotes.error]:[];
  });
  return {at:Date.now(),coverage:catalogue.size,scanning:shortlist.length,limit:activeCap,
    focus:focus?(catalogue.has(focus)?(pins.has(focus)||shortlist.some(x=>x.base===focus)?"watching":"busy"):"not-found"):null,
    errors,rows,matches,history:[...recent.values()].filter(r=>now-r.flow.time<=30*minute)
      .sort((a,b)=>b.firstSeen-a.firstSeen).slice(0,30)};
}
function outcome(query) {
  return outcomes.outcome(query,id=>recent.get(id),(type,symbol)=>outcomeBooks.get(type+":"+symbol));
}
module.exports={view,outcome};
