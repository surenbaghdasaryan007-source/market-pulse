"use strict";

const { refresh, dollarQuotes } = require("./universe");
const { load } = require("./trade-planner-data");
const { analyze, PROFILES } = require("./trade-planner-engine");

const MAX_SHORTLIST = 8;
const MAX_RESULTS = 24;
const FRESH_QUOTES = 120_000;
const TTL = 50_000;
const MAX_HOT_KEYS = 12;
const ROUTE_TIMEOUT = 6500;
const JOB_WINDOW = 11_000;
const VENUE = /^(binance|bybit|bingx|okx|gate|mexc|bitget|kraken|hyperliquid):(spot|perp)$/;

const known = Number.isFinite;
const number = (value, fallback, lower, upper) => {
  const n = value !== null && value !== undefined && value !== "" ? Number(value) : NaN;
  return Number.isFinite(n) ? Math.min(upper,Math.max(lower,n)) : fallback;
};
const httpError=(message,status)=>Object.assign(Error(message),{status});
function parameters(input={}) {
  const venue=input.venue;
  const style=input.style || "intraday";
  const direction=String(input.direction || "all").toLowerCase();
  if (typeof venue!=="string" || !VENUE.test(venue))
    throw httpError("Выберите поддерживаемую биржу и тип рынка.",400);
  if (!Object.hasOwn(PROFILES,style))
    throw httpError("Неподдерживаемый стиль торговли.",400);
  if(!["all","long","short"].includes(direction))
    throw httpError("Неподдерживаемое направление.",400);
  const rawStrategy=String(input.strategy || "").trim().toLowerCase().slice(0,100);
  return {venue,style,direction,strategy:rawStrategy==="all"?"":rawStrategy,
    minRR:number(input.minRR,2,1,5),minQuality:number(input.minQuality,0,0,100),
    minVolume:number(input.minVolume,0,0,1e12)};
}

function shortlist(catalog,at,limit) {
  const quotes=catalog?.quotes, markets=catalog?.markets;
  if (!quotes || !markets || quotes.error || markets.error ||
      !known(quotes.at) || quotes.at<=0 || at-quotes.at>FRESH_QUOTES ||
      at+5000<quotes.at) return {universe:markets?.rows?.size || 0,eligible:0,selected:[],unavailable:true};
  const entries=[];
  for(const m of markets.rows.values()){
    const q=quotes.rows.get(m.raw);
    if(!dollarQuotes.has(m.quote) || !known(q?.volume) || q.volume<=0)continue;
    entries.push({market:m,volume:q.volume,range:known(q.rangePct)?q.rangePct:null});
  }
  // Start with the most active products. Up to two remaining places cover
  // unusual volatility without scanning the whole price universe.
  const volume=entries.sort((a,b)=>b.volume-a.volume || a.market.raw.localeCompare(b.market.raw));
  const selected=volume.slice(0,Math.max(1,limit-2));
  const seen=new Set(selected.map(e=>e.market.raw));
  const volatile=[...volume.slice(0,Math.max(limit,30))].filter(e=>!seen.has(e.market.raw) && e.range!==null)
    .sort((a,b)=>b.range-a.range || b.volume-a.volume || a.market.raw.localeCompare(b.market.raw));
  for(const row of [...volatile,...volume]) {
    if(selected.length>=limit)break;
    if(seen.has(row.market.raw))continue;
    seen.add(row.market.raw);selected.push(row);
  }
  return {universe:markets.rows.size,eligible:entries.length,selected,unavailable:false};
}

function deadline(task,ms) {
  let timer;
  return Promise.race([Promise.resolve().then(task),new Promise((_, reject)=>{
    timer=setTimeout(()=>reject(Error("Источник не ответил вовремя.")),ms);
  })]).finally(()=>clearTimeout(timer));
}

function createScanner({getUniverse=refresh,getInput=load,evaluate=analyze,now=Date.now,
    limit=MAX_SHORTLIST,concurrency=2,maxJobs=2,ttl=TTL,timeout=ROUTE_TIMEOUT}={}) {
  if(!Number.isInteger(limit)||limit<1||limit>MAX_SHORTLIST || !Number.isInteger(concurrency)||concurrency<1||concurrency>2 ||
      !Number.isInteger(maxJobs)||maxJobs<1||maxJobs>2) throw TypeError("Invalid opportunity budget");
  const cache=new Map();
  async function build(venue,style) {
    const begin=performance.now();
    const catalog=await deadline(()=>getUniverse(venue),timeout);
    const at=now(), choice=shortlist(catalog,at,limit);
    if(choice.unavailable || !choice.selected.length)
      return {venue,style,asOf:Math.floor(at/1000),universe:choice.universe,eligible:choice.eligible,
        checked:0,available:0,failures:0,skipped:0,rows:[],shortlistLimit:limit,
        volumeUnit:"Номинал котировки USD, USDT или USDC без пересчёта.",
        warning:choice.unavailable?"Свежие котировки или каталог выбранного рынка недоступны.":"Нет доступных пар к USD, USDT или USDC с подтверждённым оборотом."};
    const rows=[];
    let cursor=0, failures=0;
    const observed=await Promise.all(Array.from({length:Math.min(concurrency,choice.selected.length)},async()=>{
      let checked=0;
      while(cursor<choice.selected.length){
        const remaining=JOB_WINDOW-(performance.now()-begin);
        if(remaining<200)break;
        const index=cursor++, item=choice.selected[index];
        try {
          const timeBudget=Math.min(timeout,remaining);
          const data=await deadline(()=>getInput({venue,product:item.market.raw,style,advanced:false,
            background:true,backgroundWaitMs:Math.max(0,Math.min(3200,timeBudget-250))}),timeBudget);
          if(data?.market?.venue!==venue || data.market.product!==item.market.raw)
            throw Error("Биржа не подтвердила точный инструмент.");
          // Scanner is intentionally candle-only, unlike the richer exact analysis view.
          const result=evaluate({...data,style,now:now(),minRR:1,advanced:true});
          if(!result || !Array.isArray(result.scenarios) ||
             ["data-unavailable","no-data","unavailable"].includes(result.status)) {
            failures++;continue;
          }
          checked++;
          for(const setup of (result.scenarios || []).slice(0,4)){
            if(!known(setup.quality) || !known(setup.rr) || !known(setup.expiresAt))continue;
            rows.push({market:data.market,scenario:setup,volume:item.volume,
              rangePct:item.range,rank:index+1});
          }
        } catch(e) { failures++; }
      }
      return checked;
    }));
    const available=observed.reduce((a,b)=>a+b,0);
    rows.sort((a,b)=>b.scenario.quality-a.scenario.quality || b.scenario.rr-a.scenario.rr || a.rank-b.rank);
    return {venue,style,asOf:Math.floor(now()/1000),universe:choice.universe,eligible:choice.eligible,
      checked:cursor,available,failures,skipped:choice.selected.length-cursor,rows,shortlistLimit:limit,
      volumeUnit:"Номинал котировки USD, USDT или USDC без пересчёта.",
      warning:[failures?`По ${failures} парам не удалось получить достаточные данные.`:null,
        cursor<choice.selected.length?`По лимиту времени не проверено ещё ${choice.selected.length-cursor} пар из выборки.`:null]
        .filter(Boolean).join(" ") || null};
  }
  async function scan(input) {
    const q=parameters(input), at=now(), key=q.venue+":"+q.style;
    for(const [k,entry] of cache)
      if(!entry.pending&&entry.expires+2*ttl<=at)cache.delete(k);
    let entry=cache.get(key);
    if(!entry?.pending && (!entry?.value || entry.expires<=at)){
      if([...cache.values()].filter(e=>e.pending).length>=maxJobs)
        throw httpError("Сканер занят. Повторите через несколько секунд.",429);
      while(cache.size>=MAX_HOT_KEYS && !cache.has(key)){
        const expired=[...cache.keys()].find(k=>!cache.get(k).pending);
        if(expired===undefined) break;
        cache.delete(expired);
      }
      entry={expires:0,pending:null,value:null};
      cache.set(key,entry);
      entry.pending=build(q.venue,q.style)
        .then(value=>{
          entry.value=value;
          entry.expires=now()+(value.available?ttl:Math.min(15_000,ttl));
          return value;
        }).finally(()=>{entry.pending=null;});
    }
    const result=entry.pending?await entry.pending:entry.value;
    const current=Math.floor(now()/1000);
    const rows=result.rows.filter(r=>{
      const s=r.scenario;
      return s.expiresAt>current && s.rr>=q.minRR && s.quality>=q.minQuality && r.volume>=q.minVolume &&
        (q.direction==="all"||s.direction===q.direction) &&
        (!q.strategy||String(s.strategy||"").toLowerCase().includes(q.strategy));
    }).slice(0,MAX_RESULTS);
    return structuredClone({...result,rows,filters:{direction:q.direction,minRR:q.minRR,minQuality:q.minQuality,minVolume:q.minVolume,strategy:q.strategy},
      warning:result.warning || (!rows.length ? "На проверенной выборке нет сценариев по заданным условиям." : "Проверена ограниченная выборка ликвидных пар, а не весь каталог.")});
  }
  return {scan};
}
module.exports={...createScanner(),createScanner,shortlist};
