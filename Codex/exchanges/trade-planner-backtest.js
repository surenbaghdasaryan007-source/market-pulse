"use strict";

const { TF } = require("../chart-data");
const SECONDS = Object.fromEntries(Object.entries(TF).map(([tf,mins])=>[tf,mins*60]));
const BASE = Object.freeze({scalping:"1m", intraday:"5m", swing:"1H"});
const MIN_WARMUP = 40;
const MIN_EVAL = 12;
const MAX_EVAL = 240;
const METHOD = "Хронологический holdout: последние 30% закрытых свечей, без оптимизации; только доступные к моменту сигнала данные OHLCV. Вход только после отдельной закрытой свечи подтверждения. SL при SL+TP; TP в свече входа не засчитывается. Только первый TP; позиции без достоверного исхода в окне наблюдения не входят в итоговую статистику.";
const UNSUPPORTED = ["Исторические стакан L2, Order Flow, Algo Radar и ликвидации не подставляются.", "Очередь лимитных заявок, финансирование и фактические исполнения не моделируются."];

const round = n => Math.round(n*1e6)/1e6;
const valid = b => Number.isSafeInteger(b?.time) && b.time>0 &&
  [b.open,b.high,b.low,b.close,b.volume].every(Number.isFinite) &&
  b.low>0 && b.volume>=0 && b.high>=Math.max(b.open,b.close) && b.low<=Math.min(b.open,b.close);
function observations(frames, asOf) {
  const result={};
  for(const [tf,source] of Object.entries(frames||{})){
    const dt=SECONDS[tf];
    if(!Object.hasOwn(SECONDS,tf))continue;
    const input=Array.isArray(source)?source:source?.candles;
    if(!Array.isArray(input))continue;
    const seen=new Map(), duplicates=new Set();
    for(const b of input)if(valid(b)&&b.time+dt<=asOf){
      if(seen.has(b.time))duplicates.add(b.time);
      seen.set(b.time,b);
    }
    result[tf]=[...seen.values()].filter(b=>!duplicates.has(b.time)).sort((a,b)=>a.time-b.time).slice(-600);
  }
  return result;
}
function number(n,fallback,maximum,label) {
  if(n===undefined || n===null)return fallback;
  if(!Number.isFinite(n)||n<0||n>maximum)throw Object.assign(Error("Некорректный параметр: "+label),{status:400});
  return n;
}
function scenario(s,at,market) {
  if(!s || typeof s.strategy!=="string" || !s.strategy || !["long","short"].includes(s.direction) ||
    (s.direction==="short" && (market?.type==="spot" || market?.market==="spot" || market?.venue?.endsWith(":spot"))))return null;
  const side=s.direction==="long"?1:-1;
  const high=s.entryHigh, low=s.entryLow, stop=s.stop, target=s.targets?.[0],
    createdAt=s.createdAt, expiresAt=s.expiresAt, outcomesUntil=Number.isFinite(s.outcomesUntil)?s.outcomesUntil:null;
  if(![high,low,stop,target,createdAt,expiresAt].every(n=>Number.isFinite(n)&&n>0) ||
    high<low || createdAt>at || expiresAt<=at)return null;
  const entry=side===1?high:low;
  if((low-stop)*side<=0 || (high-stop)*side<=0 ||
    (target-low)*side<=0 || (target-high)*side<=0)return null;
  const key=[s.strategy,s.direction,high,low,stop,target].join("|");
  return {key,side,entry,low,high,stop,target,createdAt:at,expiresAt,outcomesUntil,risk:Math.abs(entry-stop),confirmed:false};
}
const makeStats=id=>({id,signals:0,confirmed:0,completed:0,skipped:0,unfilled:0,unclosed:0,wins:0,losses:0,flat:0,targetsHit:0,stopsHit:0,ambiguousExitStops:0,sameBarTargetsSkipped:0,gapSkipped:0,grossPositiveR:0,grossNegativeR:0,cumulativeR:0,peakR:0,maxDrawdownR:0,position:null});
function close(stat,position,price,reason,costs) {
  const {side,entry,risk}=position;
  const slip=costs.slippagePct/100, fee=costs.feePct/100;
  const paid=entry*(1+side*slip), received=price*(1-side*slip);
  const net=((received-paid)*side - (received+paid)*fee)/risk;
  stat.completed++;
  if(reason==="target")stat.targetsHit++;else stat.stopsHit++;
  if(net>0){stat.wins++;stat.grossPositiveR+=net;}
  else if(net<0){stat.losses++;stat.grossNegativeR-=net;}
  else stat.flat++;
  stat.cumulativeR+=net;
  stat.peakR=Math.max(stat.peakR,stat.cumulativeR);
  stat.maxDrawdownR=Math.max(stat.maxDrawdownR,stat.peakR-stat.cumulativeR);
  stat.position=null;
}
function step(stat,b,dt,gap,costs) {
  const p=stat.position;
  if(!p)return;
  if(gap){stat.gapSkipped++;stat.skipped++;stat.position=null;return;}
  if (p.open && Number.isFinite(p.outcomesUntil) && b.time+dt>p.outcomesUntil){
    stat.unclosed++;stat.position=null;return;
  }
  const high=b.high, low=b.low, {side,entry,stop,target}=p;
  const stopTouched=side===1?low<=stop:high>=stop;
  const targetTouched=side===1?high>=target:low<=target;
  if(!p.open) {
    if(b.time>=p.expiresAt || b.time+dt>p.expiresAt){
      stat.unfilled++;stat.position=null;return;
    }
    // Skip gaps through the stop before any entry could be demonstrated.
    if((b.open-stop)*side<=0){stat.skipped++;stat.position=null;return;}
    if(!p.confirmed){
      // No entry on or before the final tick of the confirmation candle.
      if(stopTouched){stat.unfilled++;stat.position=null;return;}
      const retested=low<=p.high && high>=p.low;
      const confirmClose=side===1?b.close>p.high:b.close<p.low;
      if(b.time+dt<p.expiresAt && retested && confirmClose){
        p.confirmed=true;
        stat.confirmed++;
      }
      return;
    }
    if(low>entry || high<entry)return;
    p.open=true;
    // In the fill candle we can't prove TP occurred after entry. In contrast,
    // assume the worse path when a same-candle stop could have followed entry.
    if(targetTouched)stat.sameBarTargetsSkipped++;
    if(stopTouched){
      if(targetTouched)stat.ambiguousExitStops++;
      close(stat,p,stop,"stop",costs);
    }
    return;
  }
  // Stops can gap; use the worse open. A target limit gets no improvement.
  if((b.open-stop)*side<=0){close(stat,p,b.open,"stop",costs);return;}
  if(stopTouched){
    if(targetTouched)stat.ambiguousExitStops++;
    close(stat,p,stop,"stop",costs);return;
  }
  if(targetTouched)close(stat,p,target,"target",costs);
}
function finalize(stat) {
  if(stat.position?.open)stat.unclosed++;
  else if(stat.position)stat.unfilled++;
  const {position,grossPositiveR,grossNegativeR,cumulativeR,peakR,...data}=stat;
  const n=data.completed;
  return {...data,netR:n?round(cumulativeR):null,
    profitFactor:grossNegativeR?round(grossPositiveR/grossNegativeR):null,
    expectancyR:n?round(cumulativeR/n):null,
    maxDrawdownR:n?round(data.maxDrawdownR):null,
    takeProfitHitRate:n?round(data.targetsHit/n):null,
    sampleStatus:n===0?"unexecuted":n<20?"small_sample":"observed"};
}
function run({frames,market,style="intraday",now,minRR,feePct,slippagePct}={}, {
  analyze=(input)=>require("./trade-planner-engine").analyze(input),
}={}) {
  const costs={feePct:number(feePct,0,10,"feePct"),slippagePct:number(slippagePct,0,10,"slippagePct")};
  const timeframe=BASE[style];
  if(!Object.hasOwn(BASE,style) || !Number.isFinite(now) || now<=0)throw Object.assign(Error("Неверный стиль или время отчёта"),{status:400});
  const all=observations(frames,Math.floor(now/1000));
  const candles=all[timeframe]||[], dt=SECONDS[timeframe];
  const warmup=Math.max(MIN_WARMUP,Math.floor(candles.length*.7),candles.length-MAX_EVAL);
  const coverage={timeframe,from:candles[0]?.time??null,to:candles.length?candles.at(-1).time+dt:null,
    evaluationFrom:candles[warmup]?.time??null,evaluatedBars:0,gaps:0};
  const result={status:"insufficient_history",method:METHOD,costs,coverage,strategies:[],unsupported:[...UNSUPPORTED]};
  if(candles.length-warmup<MIN_EVAL)return result;
  const seen=new Set(), stats=new Map(), excluded=new Set();
  const endIndices=Object.fromEntries(Object.keys(all).map(tf=>[tf,0]));
  for(let i=warmup;i<candles.length;i++){
    const b=candles[i], at=b.time+dt, gap=b.time-candles[i-1].time!==dt;
    coverage.evaluatedBars++;
    if(gap)coverage.gaps++;
    for(const stat of stats.values())step(stat,b,dt,gap,costs);
    const frames={};
    for(const [tf,bars] of Object.entries(all)){
      let end=endIndices[tf];
      while(end<bars.length && bars[end].time+SECONDS[tf]<=at)end++;
      endIndices[tf]=end;
      frames[tf]=bars.slice(0,end);
    }
    const output=analyze({frames,market,style,now:at*1000,minRR,context:null,advanced:false,historical:true});
    for(const raw of output?.scenarios||[]){
      if(!raw?.strategy)continue;
      if(!eligible(raw)){excluded.add(raw.strategy);continue;}
      const s=scenario(raw,at,market);
      if(!s || seen.has(s.key))continue;
      if(!stats.has(raw.strategy))stats.set(raw.strategy,makeStats(raw.strategy));
      const stat=stats.get(raw.strategy);
      if(stat.position)continue;
      seen.add(s.key);
      stat.signals++;
      stat.position=s;
    }
  }
  result.strategies=[...stats.values()].map(finalize);
  if(excluded.size)result.unsupported.push("Не моделируются правила без формализованного подтверждения: "+[...excluded].join(", ")+".");
  result.status=result.strategies.some(s=>s.completed)?"ok":"no_executed_trades";
  return result;
}
function eligible(raw) {
  return raw.backtestable===true && raw.confirmation==="retest-close";
}
module.exports={run};
