"use strict";
const universe = require("./universe");
const { minute } = require("./volume-bridge-core");
const cross = require("./cross-volume");
const outcomes = require("./volume-outcomes");
const stable = ["USDT", "USD", "USDC"];
const leaseMs = 35_000, groupCap = 3, rowCap = 12, pinCap = 2;
const staleAfterMs = 65_000, scanEveryMs = 13_000, requestSpacingMs = 1100;
const validAsset = value => typeof value === "string" && /^[A-Z0-9]{2,22}$/.test(value);
const slotId = m => m.key + "/" + m.raw;
const publicMarket = m => ({key:m.key,raw:m.raw,quote:m.quote});
const identity = p => ({base:p.base,source:publicMarket(p.source),target:publicMarket(p.target)});
const flipped = p => ({base:p.base,source:p.target,target:p.source});
const eventId = (p,time) => p.base+"@"+time;
const validPrice = n => Number.isFinite(n) && n > 0;
function uniqueMarkets(key, rows) {
  const result = new Map(), ambiguous = new Set();
  for (const m of rows.values()) {
    if (!validAsset(m.base) || !stable.includes(m.quote) || typeof m.raw !== "string" || !m.raw) continue;
    const id = m.base + ":" + m.quote;
    if (ambiguous.has(id)) continue;
    if (result.has(id)) { result.delete(id); ambiguous.add(id); }
    else result.set(id, {...m, key});
  }
  return result;
}
function matchMarkets(sourceKey, sourceRows, targetKey, targetRows) {
  const src = uniqueMarkets(sourceKey,sourceRows), dst = uniqueMarkets(targetKey,targetRows);
  const result = new Map();
  for (const market of src.values()) {
    const exact = dst.get(market.base + ":" + market.quote);
    const target = exact || stable.map(quote=>dst.get(market.base+":"+quote)).find(Boolean);
    if (!target) continue;
    const current = result.get(market.base);
    const priority = (a,b) => (a.quote===b.quote ? 0:stable.length) + stable.indexOf(a.quote);
    if (!current || priority(market,target)<priority(current.source,current.target)) {
      result.set(market.base,{base:market.base,source:market,target});
    }
  }
  return result;
}
function describe(rows, time, asOf) {
  const row = rows?.get(time);
  if (!row || time > asOf || !validPrice(row.open) || !validPrice(row.close)) return null;
  const validVolume = r => r && typeof r.unit === "string" && r.unit.length > 0 &&
    ["quote","base"].includes(r.volumeKind) && Number.isFinite(r.volume) && r.volume >= 0 &&
    r.unit === row.unit && r.volumeKind === row.volumeKind;
  const haveVolume = validVolume(row);
  const history = haveVolume ? Array.from({length:20},(_,i)=>rows.get(time-(i+1)*minute)) : [];
  const ordered = history.length && history.every(validVolume) ? history.map(r=>r.volume).sort((a,b)=>a-b) : [];
  const baseline = ordered.length ? (ordered[9]+ordered[10])/2 : null;
  const ratio = baseline > 0 && Number.isFinite(row.volume/baseline) ? row.volume/baseline : null;
  const buyShare = haveVolume && row.volume>0 && Number.isFinite(row.taker) && row.taker>=0 && row.taker<=row.volume ?
    100 * (row.taker / row.volume) : null;
  const trades = Number.isSafeInteger(row.trades) && row.trades >= 0 ? row.trades : null;
  // Floor uses actual quote turnover or an indicative quote equivalent at the
  // smaller endpoint price (an estimate, not a lower bound on traded turnover).
  // A contract count is not a quote unit.
  const floor = haveVolume && row.volumeKind==="quote" && stable.includes(row.unit) ? row.volume :
    haveVolume && row.volumeKind==="base" ? row.volume*Math.min(row.open,row.close) : null;
  return {time,forming:time+minute>asOf,change:100*(row.close/row.open-1),
    volume:haveVolume ? row.volume : null, unit:haveVolume ? row.unit : null, volumeKind:haveVolume ? row.volumeKind : null,
    baseline,ratio,trades,floorMethod:floor==null?null:row.volumeKind==="base"?"base-at-min-endpoint":"reported-quote",buyShare,pressure:buyShare===null?null:buyShare>=60?"buy":buyShare<=40?"sell":"mixed",
    spike:ratio>=3 && Number.isFinite(floor) && floor>=25_000 && (trades===null || trades>=20)};
}
function chooseFlow(sample, now, risingOnly=false) {
  if (!sample || now-sample.asOf>staleAfterMs) return null;
  const expected = Math.floor(now/minute)*minute, {rows,asOf}=sample;
  const current=describe(rows,expected,asOf), previous=describe(rows,expected-minute,asOf);
  const isEvent=risingOnly?cross.rising:f=>f?.spike;
  return isEvent(current)?current:isEvent(previous)?previous:current||previous;
}
function reaction(sample, signal, now, archived=false) {
  const empty = status => ({status,change:null,time:signal?.time??null,volume:null,unit:null,volumeKind:null,ratio:null});
  if (!signal) return empty("no-source-window");
  if (signal.time+minute>now) return empty("forming");
  if (!sample || (!archived && now-sample.asOf>staleAfterMs)) return empty("unavailable");
  if (sample.asOf < signal.time+minute) return empty("pending");
  const target = describe(sample.rows,signal.time,sample.asOf);
  if (!target) return empty("unaligned");
  return {status:"ok",change:target.change,time:target.time,volume:target.volume,
    unit:target.unit,volumeKind:target.volumeKind,ratio:target.ratio,spike:target.spike,pressure:target.pressure};
}
function createBridge({adapter,refresh=universe.refresh,refreshMarkets=universe.refreshMarkets,now=Date.now,auto=true}={}) {
  const groups=new Map(), journals=new Map(), samples=new Map(), attempts=new Map(), pending=new Set(), venueNext=new Map(), errors=new Map();
  let cursor=0, nextGlobal=0, timer;
  const allowed = key => adapter.SUPPORTED_KEYS.has(key);
  const pairOf = q => ({source:q.get("source")||"binance:spot",target:q.get("target")||"bingx:perp"});
  function prune(t) {
    for (const [id,g] of groups) if (t-g.touch>leaseMs) groups.delete(id);
    for (const [key,s] of samples) if (t-s.asOf>outcomes.retention) samples.delete(key);
    for (const [key,v] of attempts) if (t-v>outcomes.retention) attempts.delete(key);
    for (const [key,v] of errors) if (t-v.asOf>outcomes.retention) errors.delete(key);
    while(samples.size>96) samples.delete(samples.keys().next().value);
    while(attempts.size>160) attempts.delete(attempts.keys().next().value);
    while(errors.size>96) errors.delete(errors.keys().next().value);
    for (const g of groups.values())
      for (const [base,till] of g.pins) if(till<t || !g.catalogue.has(base)) g.pins.delete(base);
    for(const [key,j] of journals){
      for(const [id,r] of j.history) if(t-r.flow.time>outcomes.retention)j.history.delete(id);
      while(j.history.size>100)j.history.delete(j.history.keys().next().value);
      if(!j.history.size && t-j.touch>leaseMs && !groups.has(key))journals.delete(key);
    }
    while(journals.size>18){
      const expired=[...journals.keys()].find(key=>!groups.has(key));
      if(!expired)break;
      journals.delete(expired);
    }
  }
  function members(g) {
    return [...new Set([...g.pins.keys(),...g.selected])].map(base=>g.catalogue.get(base)).filter(Boolean);
  }
  async function catalogue(g,t) {
    if (g.loading) return g.loading;
    if (t < g.nextCatalog) return;
    g.nextCatalog=t+60_000;
    g.loading=(async()=>{
      const [a,b]=await Promise.all([refresh(g.source),g.both?refresh(g.target):refreshMarkets(g.target)]);
      g.issues=[a.markets.error && g.source+": "+a.markets.error,b.markets.error && g.target+": "+b.markets.error].filter(Boolean);
      if(g.both) {
        g.issues.push(...[a.quotes?.error && g.source+": "+a.quotes.error,b.quotes?.error && g.target+": "+b.quotes.error].filter(Boolean));
        if(a.markets.error||b.markets.error) return;
      }
      g.catalogue=matchMarkets(g.source,a.markets.error?new Map():a.markets.rows,
        g.target,b.markets.error?new Map():b.markets.rows);
      if(g.both) {
        const latest=cross.rank(g.catalogue,a.quotes,b.quotes,g.prices,t,rowCap);
        g.day=latest.day;g.eligible=latest.eligible;g.priced=latest.priced;
        if(!g.prices || latest.snapshot.at.some((at,i)=>at!==g.prices.at[i]))
          g.prices=latest.snapshot;
        g.selected=latest.selected;
        return;
      }
      const score = p => {
        const q=a.quotes.rows.get(p.source.raw);
        return Number.isFinite(q?.volume) ? q.volume : 0;
      };
      g.selected=[...g.catalogue.values()].sort((a,b)=>score(b)-score(a)||a.base.localeCompare(b.base))
        .slice(0,rowCap).map(p=>p.base);
    })().catch(e=>{g.issues=[String(e.message||e).slice(0,180)];})
      .finally(()=>{g.loading=null;});
    return g.loading;
  }
  function journalId(g,p,time) {
    return (g.both&&p.source.key!==g.source?"reverse:":"")+eventId(p,time);
  }
  function remember(g,p,t) {
    const s=samples.get(slotId(p.source));
    if (!s || t-s.asOf>staleAfterMs) return;
    const stamp=Math.floor(t/minute)*minute;
    for (const time of [stamp,stamp-minute]) {
      const flow=describe(s.rows,time,s.asOf);
      if (!(g.both?cross.rising(flow):flow?.spike)) continue;
      const id=journalId(g,p,time), existing=g.history.get(id);
      // Never overwrite the identity of a signal when a catalogue changes.
      if (existing && (slotId(existing.target)!==slotId(p.target) || slotId(existing.source)!==slotId(p.source))) continue;
      if (existing?.flow.forming===false && flow.forming) continue;
      g.history.set(id,{...p,flow,firstSeen:existing?.firstSeen??t,checkedAt:s.asOf});
    }
  }
  function tick() {
    const t=now();
    prune(t);
    if(!groups.size){if(timer){clearInterval(timer);timer=null;}return null;}
    if(t<nextGlobal || pending.size>=3) return null;
    const active=[...groups.values()];
    for(let i=0;i<active.length;i++){
      const g=active[(cursor+i)%active.length];
      const due = members(g).flatMap(p=>[p.source,p.target]).filter(m=>{
        const id=slotId(m), tag=m.key.split(":")[0];
        return t-(attempts.get(id)??-Infinity)>=scanEveryMs && t>=(venueNext.get(tag)??0) && !pending.has(id);
      }).sort((a,b)=>(attempts.get(slotId(a))??0)-(attempts.get(slotId(b))??0));
      if(!due.length) continue;
      cursor=(cursor+i+1)%active.length;
      const m=due[0], id=slotId(m), tag=m.key.split(":")[0];
      attempts.delete(id);attempts.set(id,t);pending.add(id);
      venueNext.set(tag,t+requestSpacingMs);nextGlobal=t+400;
      return Promise.resolve().then(()=>adapter.bars(m.key,m,t,35)).then(rows=>{
        if(!(rows instanceof Map) || !rows.size) throw Error("Биржа не вернула минутные свечи");
        const asOf=t, previous=samples.get(id);
        const bounded=new Map([...rows].filter(([time])=>time>=asOf-35*minute && time<=asOf));
        for(const [time,row] of previous?.rows||[])
          if(time>=asOf-35*minute && time+minute<=previous.asOf && !bounded.has(time)) bounded.set(time,row);
        samples.delete(id);samples.set(id,{asOf,rows:bounded});
        errors.delete(id);
        const observedAt=now();
        for (const pool of groups.values())
          for(const p of members(pool)) {
            if(slotId(p.source)===id) remember(pool,p,observedAt);
            else if(pool.both&&slotId(p.target)===id) remember(pool,flipped(p),observedAt);
          }
      }).catch(e=>{
        const message=String(e.message||e).slice(0,150);
        errors.delete(id);errors.set(id,{asOf:t,message});
        if (/429|418|403|451|100410|100429/.test(message)) venueNext.set(tag,t+60_000);
      }).finally(()=>pending.delete(id));
    }
    return null;
  }
  function init() {
    if(auto && !timer) {timer=setInterval(tick,400);timer.unref();}
  }
  function targetStatus(p,signal,t,archived=false) {
    const id=slotId(p.target), label=errors.get(id);
    const res=reaction(samples.get(id),signal,t,archived);
    return label ? {...res,error:p.target.key+": "+label.message} : res;
  }
  function outputStatus(g,p,t) {
    const src=samples.get(slotId(p.source));
    const flow=chooseFlow(src,t,g.both), taggedError=errors.get(slotId(p.source));
    const logged=flow && g.history.get(journalId(g,p,flow.time));
    const firstSeen=logged && slotId(logged.source)===slotId(p.source) && slotId(logged.target)===slotId(p.target)
      ? logged.firstSeen : null;
    // For a quiet forming source window use the last complete target minute.
    // A real spike and every journal entry keep the exactly aligned minute.
    const previous=flow?.forming && !(g.both?cross.rising(flow):flow.spike);
    const reference=previous?{time:flow.time-minute}:flow;
    const compared=targetStatus(p,reference,t);
    return {...identity(p),checkedAt:src?.asOf??null,flow,reaction:previous?{...compared,previous:true}:compared,firstSeen,
      stale:!!src&&t-src.asOf>staleAfterMs,
      error:taggedError ? p.source.key+": "+taggedError.message : src && !flow ? "Нет свежего окна источника" : null};
  }
  function bothRow(g,p,t) {
    const a=outputStatus(g,p,t),b=outputStatus(g,flipped(p),t);
    const qualified=r=>cross.rising(r.flow)&&!r.stale&&!r.error;
    const aa=qualified(a),bb=qualified(b), together=aa&&bb&&a.flow.time===b.flow.time;
    // If dates differ, surface the newer qualified observation. If both qualify
    // in the same minute, candle timing cannot tell who traded first.
    const r=bb&&(!aa||b.flow.time>a.flow.time)?b:a;
    const event=aa||bb;
    const compare=event?cross.comparison(r.flow,r.reaction):"watching";
    return {...r, event, compare:together?"both-up":compare, simultaneous:together,
      peerCheckedAt:samples.get(slotId(r.target))?.asOf??null,
      otherFlow:(r===a?b:a).flow,peerError:(r===a?b:a).error,
      chartPair:identity(p), day:g.day?.get(p.base)??null};
  }
  async function view(q) {
    const t=now(), {source,target}=pairOf(q), both=q.get("both")==="1";
    const id=(both?"both:":"")+source+">"+target;
    const empty=(status,errors)=>({at:t,source,target,coverage:0,scanning:0,cap:rowCap+pinCap,staleAfterMs,focus:null,errors,rows:[],matches:[],history:[],status,both,eligible:0,priced:0});
    if(source===target || !allowed(source) || !allowed(target)) return empty("invalid",["Выберите два разных поддерживаемых рынка"]);
    prune(t);
    let g=groups.get(id);
    if(!g){
      if(groups.size>=groupCap) return empty("busy",["Монитор занят: ограничение на одновременные комбинации"]);
      let journal=journals.get(id);
      if(!journal){journal={touch:t,history:new Map()};journals.set(id,journal);}
      g={source,target,both,touch:t,nextCatalog:0,catalogue:new Map(),selected:[],pins:new Map(),history:journal.history,issues:[]};
      groups.set(id,g);
    }
    g.touch=t;journals.get(id).touch=t;init();
    await catalogue(g,t);
    const watch=(q.get("watch")||"").trim().toUpperCase().slice(0,22);
    if(g.catalogue.has(watch) && !g.selected.includes(watch) && (g.pins.has(watch) || g.pins.size<pinCap))
      g.pins.set(watch,t+leaseMs);
    tick();
    const pattern=(q.get("q")||"").trim().toUpperCase().replace(/[\s/_-]+/g,"").slice(0,40);
    const matches=pattern?[...g.catalogue.values()].filter(p=>[p.base,p.source.raw,p.target.raw].some(id=>id.replace(/[\s/_-]+/g,"").includes(pattern)))
      .sort((a,b)=>(b.base===pattern)-(a.base===pattern)||a.base.localeCompare(b.base)).slice(0,12).map(identity):[];
    const rows=members(g).map(p=>both?bothRow(g,p,t):outputStatus(g,p,t))
      .sort((a,b)=>both?(Number(b.event)-Number(a.event)||
        (b.event?(b.flow.change-a.flow.change):(b.day?.rank??-1)-(a.day?.rank??-1))):
        (b.flow?.ratio??-1)-(a.flow?.ratio??-1));
    const history=[...g.history.values()].sort((a,b)=>b.firstSeen-a.firstSeen).slice(0,30).map(r=>{
      const reaction=targetStatus(r,r.flow,t,true);
      return {...identity(r),flow:r.flow,firstSeen:r.firstSeen,checkedAt:r.checkedAt,
        reaction,compare:both?cross.comparison(r.flow,reaction):null,
        event:true,stale:t-r.checkedAt>staleAfterMs,error:null};
    });
    return {at:t,source,target,both,eligible:g.eligible??0,priced:g.priced??0,coverage:g.catalogue.size,scanning:rows.length,cap:rowCap+pinCap,staleAfterMs,
      focus:watch?(g.selected.includes(watch)||g.pins.has(watch)?"watching":g.catalogue.has(watch)?"busy":"not-found"):null,
      errors:g.issues,rows,matches,history,status:g.catalogue.size?"ok":"unavailable"};
  }
  function outcome(q) {
    const {source,target}=pairOf(q),t=now();
    if(source===target||!allowed(source)||!allowed(target)) return {status:"invalid"};
    const both=q.get("both")==="1", prefix=both?"both:":"";
    const journal=journals.get(prefix+source+">"+target);
    const reverse=both?journals.get(prefix+target+">"+source):null;
    const res=outcomes.outcome(q,id=>{
      const r=journal?.history.get(id)||reverse?.history.get("reverse:"+id);
      return r&&r.source.key===source&&r.target.key===target?{...r,spot:r.target.raw,perp:null}:null;
    },(_type,symbol)=>{
      const s=samples.get(target+"/"+symbol);
      return s?{asOf:s.asOf,bars:s.rows}:null;
    },t);
    if(res.markets){res.markets={target:res.markets.spot};}
    if(res.signal){res.signal={...res.signal,source,target};}
    return res;
  }
  return {view,outcome,tick};
}
let service;
function singleton(){
  if(!service)service=createBridge({adapter:require("./bridge-sources")});
  return service;
}
module.exports={view:q=>singleton().view(q),outcome:q=>singleton().outcome(q),createBridge,matchMarkets,describe,reaction};
