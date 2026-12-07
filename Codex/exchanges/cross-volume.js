"use strict";

const MINUTE=60_000;
const majors=new Set(["BTC","ETH","XRP","DOGE","TRX"]);
const minTurnover=100_000, minRange=6, maxSpread=40;
const num=Number.isFinite;
const records=q=>q&&!q.error&&q.rows instanceof Map?q.rows:new Map();
function turnover(q) {
  if(num(q?.volume)&&q.volume>=0) return {value:q.volume,estimated:false};
  // OKX derivatives report base currency turnover. It is only a shortlist estimate.
  if(num(q?.baseVolume)&&q.baseVolume>=0&&num(q?.price)&&q.price>0)
    return {value:q.baseVolume*q.price,estimated:true};
  return {value:null,estimated:false};
}

function rank(catalogue, sourceQuotes, targetQuotes, previous, now, count=12) {
  const a=records(sourceQuotes),b=records(targetQuotes);
  const maps=[a,b], picked=[], day=new Map();
  const changed=[new Map(),new Map()];
  const at=[sourceQuotes?.at,targetQuotes?.at];
  const btc=catalogue.get("BTC");
  const btcRange=maps.map((m,i)=>m.get((i?btc?.target:btc?.source)?.raw)?.rangePct);
  const short=(q,old,i)=>{
    const gap=at[i]-(previous?.at[i]??0);
    if (!(gap>=45_000&&gap<=180_000&&now-at[i]<=120_000)) return null;
    return num(q?.price)&&q.price>0&&num(old)&&old>0?100*(q.price/old-1):null;
  };
  const btcShort=maps.map((_,i)=>{
    const raw=(i?btc?.target:btc?.source)?.raw;
    return short(maps[i].get(raw),previous?.prices[i].get(raw),i);
  });
  for(const p of catalogue.values()){
    const ar=a.get(p.source.raw), br=b.get(p.target.raw);
    if(ar?.price>0) changed[0].set(p.source.raw,ar.price);
    if(br?.price>0) changed[1].set(p.target.raw,br.price);
    const qm=[ar,br], vols=qm.map(turnover), ranges=qm.map(x=>num(x?.rangePct)?x.rangePct:null);
    const dayVol=vols.every(x=>num(x.value))?Math.min(...vols.map(x=>x.value)):null;
    const dailySpreads=qm.map(x=>num(x?.spreadBps)?x.spreadBps:null);
    const moves=qm.map((q,i)=>short(q,previous?.prices[i].get((i?p.target:p.source).raw),i));
    const fast=Math.max(0,...moves.map((m,i)=>num(m)?m-Math.max(0,btcShort[i]??0):0));
    const spreadOk=dailySpreads.every(s=>s===null||s<=maxSpread);
    const range=Math.max(0,...ranges.filter(num));
    const excess=Math.max(0,...ranges.map((r,i)=>num(r)?r-(btcRange[i]??0):0));
    const liquidityKnown=dayVol!==null && dayVol>=minTurnover;
    // Missing target liquidity is unknown, never treated as liquid.
    const eligible=!majors.has(p.base)&&spreadOk&&liquidityKnown&&
      ((range>=minRange&&excess>=1)||fast>=0.9);
    const moveCount=dailySpreads.filter(num).length;
    const score=6*Math.min(fast,15)+Math.min(range,35)+0.5*Math.min(excess,35)+
      Math.min(3,Math.max(0,Math.log10((dayVol??1)/minTurnover)))+moveCount*0.25;
    day.set(p.base,{ranges,turnover:vols,spreads:dailySpreads,moves,btcRange,rank:eligible?score:null});
    if(eligible) picked.push({base:p.base,score});
  }
  picked.sort((a,b)=>b.score-a.score||a.base.localeCompare(b.base));
  // Preserve most slots for the highest candidates, rotate the remaining slots
  // so a large common catalogue isn't hard-pinned to the same deep requests.
  const priority=Math.max(0,count-3), head=picked.slice(0,priority), queue=picked.slice(priority);
  const offset=(Math.floor(now/MINUTE)*Math.max(1,count-priority))%Math.max(1,queue.length);
  return {day, eligible:picked.length, priced:[...day.values()].filter(x=>x.ranges.some(num)).length,
    snapshot:{at,prices:changed},
    selected:[...head,...queue.slice(offset).concat(queue.slice(0,offset)).slice(0,count-head.length)].map(x=>x.base)};
}

function rising(flow) {
  // If reported aggressive pressure is sell-side, do not label that a buy impulse.
  return Boolean(flow?.spike&&flow.change>=0.8&&flow.pressure!=="sell");
}

function comparison(flow,r) {
  if(!rising(flow))return "watching";
  if(r?.status==="forming"||r?.status==="pending") return "pending";
  if(r?.status!=="ok"||r.time!==flow.time) return "unavailable";
  if(!num(r.ratio)) return "price-only-data";
  if(r.spike&&r.change>=0.25) return "both-up";
  if(r.ratio<2&&r.change>=0.25) return "price-following";
  if(r.ratio<2&&Math.abs(r.change)<0.25) return "quiet";
  if(r.ratio<2&&r.change<=-0.25) return "diverging";
  return "mixed";
}

module.exports={rank,rising,comparison,minTurnover,minRange,maxSpread};
