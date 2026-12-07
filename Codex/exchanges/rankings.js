"use strict";
const { candles } = require("./candles");
const { refresh, dollarQuotes } = require("./universe");
const { ranked, events } = require("./radar");

const jobs = new Map();
const minutes = 60000;
const activeWindow = 90000;
const windows = [5, 15, 60, 240, 1440];
function metrics(bars, step, now = Date.now()) {
  if(!Array.isArray(bars)||!Number.isSafeInteger(step)||step<=0)return null;
  const unique=new Map(),ambiguous=new Set();
  for(const b of bars){
    const t=b?.time;
    if(!Number.isSafeInteger(t)||t<=0||(t+step)*1000>now||ambiguous.has(t))continue;
    if(unique.has(t)){unique.delete(t);ambiguous.add(t);}
    else if([b.open,b.high,b.low,b.close].every(v=>Number.isFinite(v)&&v>0)&&
      b.high>=Math.max(b.open,b.low,b.close)&&b.low<=Math.min(b.open,b.close))unique.set(t,b);
  }
  const closed=[...unique.values()].sort((a,b)=>a.time-b.time);
  const last = closed.at(-1);
  if (!last || now - (last.time + step) * 1000 > 2 * step * 1000) return null;
  const byTime = new Map(closed.map((b) => [b.time, b]));
  const out = { time: (last.time + step) * 1000 };
  for (const n of windows) {
    const prior = byTime.get(last.time - n * 60);
    if (prior?.close > 0 && (n*60)%step===0 &&
        Array.from({length:(n*60)/step},(_,i)=>last.time-i*step).every(t=>byTime.has(t)))
      out["change" + n] = 100 * (last.close / prior.close - 1);
  }
  const latest = closed.slice(-21);
  if (
    latest.length !== 21 ||
    !latest.every((b, i) => !i || b.time - latest[i - 1].time === step)
  )
    return out;
  const ranges = [],
    returns = [];
  for (let i = 1; i < latest.length; i++) {
    const b = latest[i],
      prev = latest[i - 1].close;
    ranges.push(
      Math.max(b.high - b.low, Math.abs(b.high - prev), Math.abs(b.low - prev)),
    );
    returns.push(Math.log(b.close / prev));
  }
  const mean = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;
  out.atrPct = (100 * mean(ranges.slice(-14))) / last.close;
  const avg = mean(returns);
  out.volatility =
    100 *
    Math.sqrt(
      returns.reduce((s, x) => s + (x - avg) ** 2, 0) / (returns.length - 1),
    );
  if (latest.every((b) => Number.isFinite(b.volume) && b.volume >= 0)) {
    const priorVol = mean(latest.slice(0, -1).map((b) => b.volume));
    if (priorVol > 0) out.relativeVolume = last.volume / priorVol;
  }
  const inside = latest.slice(-6, -1),
    prior = latest.slice(0, -6);
  const width = (rows) =>
    Math.max(...rows.map((b) => b.high)) - Math.min(...rows.map((b) => b.low));
  const compressed=width(inside)<0.45*width(prior);
  out.compression=compressed ? last.close>Math.max(...inside.map(b=>b.high)) ? "up" :
    last.close<Math.min(...inside.map(b=>b.low)) ? "down" : "inside" : "none";
  out.breakout=out.compression==="up"||out.compression==="down";
  return out;
}
const PRESETS=[0,100000,500000,1000000,5000000];
const ORDERS=new Set(["turnover","rangePct","change24","losers","spread","atrPct","volatility","relativeVolume","relativeStrength","compression"]);
const TECH=new Set(["atrPct","volatility","relativeVolume","relativeStrength","compression"]);
const numeric = v=>Number.isFinite(v)?v:null;
const nonnegative = v=>Number.isFinite(v)&&v>=0?v:null;
function quoteReferences(state) {
  const refs=new Map(),ambiguous=new Set();
  for(const m of state.markets.rows.values()){
    if(m.base!=="BTC"||!dollarQuotes.has(m.quote)||ambiguous.has(m.quote))continue;
    if(refs.has(m.quote)){refs.delete(m.quote);ambiguous.add(m.quote);}
    else refs.set(m.quote,m);
  }
  return refs;
}
function visibleObservation(rows, market, refs, now) {
  const r=rows?.get(market.raw), ref=rows?.get(refs.get(market.quote)?.raw);
  if(!r || !r.time || r.time>now || now-r.time>30*minutes)return null;
  return {time:r.time,atrPct:numeric(r.atrPct),volatility:numeric(r.volatility),
    relativeVolume:numeric(r.relativeVolume),change15:numeric(r.change15),change60:numeric(r.change60),
    relativeStrength:finiteReturn(r.change60)&&finiteReturn(ref?.change60)&&ref?.time===r.time?r.change60-ref.change60:null,
    compression:r.compression??null};
}
const finiteReturn=n=>Number.isFinite(n);
function marketRanking(key,state,params,observations,now=Date.now()){
  const threshold=Number(params.get("min")||0);
  const min=PRESETS.includes(threshold)?threshold:0;
  const requested=params.get("order"),order=ORDERS.has(requested)?requested:"turnover";
  const q=(params.get("q")||"").toUpperCase().replace(/[\s/_-]+/g,"").slice(0,60);
  const focus=params.get("focus")||null, refs=quoteReferences(state);
  const quoteTime=state.quotes.at||null;
  const quoteFresh=!!quoteTime && now-quoteTime<120_000 && quoteTime<=now+5000 && !state.quotes.error;
  const errors=[state.markets.error,state.quotes.error].filter(Boolean);
  function record(m) {
    const tick=quoteFresh?state.quotes.rows.get(m.raw):null;
    const universeTurnover=nonnegative(tick?.volume), turnover=dollarQuotes.has(m.quote)?universeTurnover:null;
    const raw=observations?.get(m.raw);
    return {raw:m.raw,base:m.base,quote:m.quote,turnover,quoteTurnover:universeTurnover,
      change24:numeric(tick?.change),rangePct:nonnegative(tick?.rangePct),spread:nonnegative(tick?.spreadBps),
      measured:visibleObservation(observations,m,refs,now),measurementError:raw?.error??null};
  }
  const rows=[];
  for(const m of state.markets.rows.values()){
    if(q && ![m.raw,m.base+m.quote].some(v=>String(v).toUpperCase().replace(/[\s/_-]+/g,"").includes(q)))continue;
    const row=record(m);
    if(min>0 && !(row.turnover!==null&&row.turnover>=min))continue;
    rows.push(row);
  }
  function sortValue(r){
    if(order==="compression")return ({up:3,down:3,inside:2,none:0})[r.measured?.compression]??null;
    if(TECH.has(order))return r.measured?.[order]??null;
    return r[order==="losers"?"change24":order];
  }
  rows.sort((a,b)=>{
    const x=sortValue(a),y=sortValue(b);
    return x===null?(y===null?a.raw.localeCompare(b.raw):1):y===null?-1:
      (order==="spread"||order==="losers"?x-y:y-x)||a.raw.localeCompare(b.raw);
  });
  const limit=Math.max(1,Math.min(75,Math.trunc(Number(params.get("limit"))||40)));
  const offset=Math.max(0,Math.trunc(Number(params.get("offset"))||0));
  const exact=focus&&state.markets.rows.get(focus);
  return {key,at:now,quoteTime,quoteFresh,errors,order,min,total:rows.length,
    universe:state.markets.rows.size,measured:rows.filter(r=>r.measured).length,
    mode:TECH.has(order)?"measured":"market",offset,limit,rows:rows.slice(offset,offset+limit),
    focus:exact?record(exact):null,focusMissing:!!focus&&!exact};
}
// One exchange request at a time per active venue. Keep the work leased to visible clients.
async function run(job, key, markets) {
  job.running = true;
  try {
    for (const m of markets) {
      if (Date.now() - job.touch > activeWindow) break;
      const stored = job.rows.get(m.raw);
      if (stored && Date.now() - stored.checked < 5 * minutes) {
        if(job.minuteTouch+activeWindow>Date.now() && (stored.shortChecked??0)+5*minutes<Date.now()){
          stored.shortChecked=Date.now();
          try{
            const short=metrics((await candles(key,m.raw,"1m")).candles,60);
            if(short?.change5!=null)stored.change5=short.change5;
            else delete stored.change5;
          }catch{delete stored.change5;}
          await new Promise(resolve=>setTimeout(resolve,350));
        }
        continue;
      }
      const entry = {
        raw: m.raw,
        base: m.base,
        quote: m.quote,
        checked: Date.now(),
      };
      try {
        const bars = await candles(key, m.raw, "15m");
        const observed = metrics(bars.candles, 900);
        if (observed) Object.assign(entry, observed);
        else entry.error = "Нет свежих закрытых свечей 15m";
        if(job.minuteTouch+activeWindow>Date.now()){
          entry.shortChecked=Date.now();
          try{
            const short=metrics((await candles(key,m.raw,"1m")).candles,60);
            if(short?.change5!=null)entry.change5=short.change5;
          }catch{}
        }
      } catch (e) {
        entry.error = e.message;
      }
      job.rows.set(m.raw, entry);
      await new Promise((resolve) => setTimeout(resolve, 350));
    }
  } finally {
    job.running = false;
  }
}
async function rankings(key,params) {
  const state = await refresh(key),
    now = Date.now();
  const marketView=params?.get("view")==="market";
  const exact=marketView?state.markets.rows.get(params.get("focus")):null;
  const measure=marketView&&params.get("measure")==="1";
  if(marketView&&!measure)return marketRanking(key,state,params,jobs.get(key)?.rows,now);
  for (const [k, v] of jobs)
    if (!v.running && now - v.touch > 10 * minutes) jobs.delete(k);
  let job = jobs.get(key);
  if (!job) {
    if (
      [...jobs.values()].filter((j) => now - j.touch < activeWindow).length >= 3
    )
      if(marketView)return {...marketRanking(key,state,params,null,now),measurementBusy:true};
      else throw Object.assign(Error("Заняты три группы аналитики. Повторите позже."),{ status:429 });
    job = { rows: new Map(), running: false, touch: 0, minuteTouch:0, pins:new Map() };
    jobs.set(key, job);
  }
  job.touch = now;
  if(!marketView)job.minuteTouch=now;
  for(const [id,end] of job.pins)if(end<now||!state.markets.rows.has(id))job.pins.delete(id);
  if(exact&&(job.pins.has(exact.raw)||job.pins.size<2))job.pins.set(exact.raw,now+activeWindow);
  const shortList=marketView?(TECH.has(params.get("order"))?24:0):100;
  const selected=shortList?ranked(state).slice(0,shortList):[], refs=quoteReferences(state);
  const requested=[...job.pins.keys()].map(id=>state.markets.rows.get(id)).filter(Boolean);
  const references=[...new Set([...requested,...selected].map(m=>refs.get(m.quote)).filter(Boolean))];
  const markets=[...new Map([...requested,...references,...selected].map(m=>[m.raw,m])).values()].slice(0,100);
  const ids = new Set(markets.map((m) => m.raw));
  for (const id of job.rows.keys()) if (!state.markets.rows.has(id)) job.rows.delete(id);
  while(job.rows.size>110)job.rows.delete(job.rows.keys().next().value);
  if (!job.running) run(job, key, markets).catch(() => {});
  if(marketView)return {...marketRanking(key,state,params,job.rows,now),running:job.running,measurementScope:markets.length,
    focusQueued:!!exact&&job.pins.has(exact.raw)};
  const counts = new Map();
  for (const e of events.values())
    if (e.exchange + ":" + e.marketType === key && now - e.last < 15 * minutes)
      counts.set(e.raw, (counts.get(e.raw) || 0) + 1);
  return {
    key,
    at: now,
    universe: state.markets.rows.size,
    selected: markets.length,
    running: job.running,
    rows: [...job.rows.values()].filter(r=>ids.has(r.raw)).map((r) => ({
      ...r,
      turnover: state.quotes.rows.get(r.raw)?.volume ?? null,
      spread: state.quotes.rows.get(r.raw)?.spreadBps ?? null,
      relativeStrength:
        visibleObservation(job.rows,r,refs,now)?.relativeStrength??null,
      events: counts.get(r.raw) ?? null,
    })),
  };
}
module.exports = { rankings, metrics, marketRanking, quoteReferences };
