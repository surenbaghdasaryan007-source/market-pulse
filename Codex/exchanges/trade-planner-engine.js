"use strict";
const { scan } = require("../public/structure-core");
const PROFILES = Object.freeze({
  scalping:Object.freeze(["15m","5m","1m"]),
  intraday:Object.freeze(["4H","1H","15m","5m"]),
  swing:Object.freeze(["1D","4H","1H"]),
});
const secondsOf = Object.freeze({"1m":60,"5m":300,"15m":900,"1H":3600,"4H":14400,"1D":86400});
const structureTypes = new Set(["BOS","CHoCH","MSS","Displacement","Liquidity Sweep","False Breakout",
  "FVG","Inverse FVG","BPR","Order Block","Breaker Block","Rejection Block","Compression","Compression Breakout",
  "BSL","SSL","Equal Highs","Equal Lows","High Cluster","Low Cluster","HH","HL","LH","LL","Premium","Discount",
  "Equilibrium","OTE","Previous Day High","Previous Day Low","Previous Week High","Previous Week Low"]);
const upper = new Set(["BSL","Equal Highs","High Cluster","HH","LH","Previous Day High","Previous Week High"]);
const lower = new Set(["SSL","Equal Lows","Low Cluster","HL","LL","Previous Day Low","Previous Week Low"]);
const blocks = new Set(["FVG","Order Block","Breaker Block","Inverse FVG"]);
const trendOf = d => d==="bull"?"long":d==="bear"?"short":null;
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const finite=n=>typeof n==="number"&&Number.isFinite(n);
const positive=n=>finite(n)&&n>0;
const epoch=n=>Number.isSafeInteger(n)&&n>0;
function candleOK(c) {
  return positive(c?.open)&&positive(c.high)&&positive(c.low)&&positive(c.close)&&
    c.high>=Math.max(c.open,c.close,c.low)&&c.low<=Math.min(c.open,c.close)&&
    finite(c.volume)&&c.volume>=0;
}
function trueRange(c,p){return Math.max(c.high-c.low,Math.abs(c.high-p),Math.abs(c.low-p));}
function atr(rows,n=14) {
  if (rows.length<n+1)return null;
  let v=0;
  for(let i=rows.length-n;i<rows.length;i++)v+=trueRange(rows[i],rows[i-1].close)/n;
  return positive(v)?v:null;
}
function inspect(frame, tf, now, tick) {
  const step=secondsOf[tf];
  const latest=Math.floor(now/(step*1000))*step-step;
  const result={timeframe:tf,status:"no-data",trend:null,bars:0,latest:null,close:null,atr:null,issues:[]};
  if(!Array.isArray(frame)) {result.issues.push("Источник не вернул свечи.");return {result};}
  const map=new Map(), ambiguous=new Set();
  for(const row of frame){
    const t=row?.time;
    if(!epoch(t)||t%step!==0||t>latest||t<latest-step*359||ambiguous.has(t))continue;
    if(map.has(t)){map.delete(t);ambiguous.add(t);}
    else map.set(t,row);
  }
  if(!map.has(latest)||!candleOK(map.get(latest))) {
    result.issues.push("Нет свежей закрытой свечи или она неоднозначна.");
    return {result};
  }
  const rows=[];
  for(let t=latest;map.has(t)&&candleOK(map.get(t));t-=step)rows.push(map.get(t));
  rows.reverse();
  Object.assign(result,{bars:rows.length,latest,close:rows.at(-1).close});
  if(rows.length<40){result.issues.push("Нужно 40 последовательных закрытых свечей без пропусков.");return {result};}
  const volatility=atr(rows.slice(0,-1));
  if(!volatility){result.issues.push("Недостаточно движения для расчёта ATR.");return {result};}
  const structure=scan(rows,{timeframe:tf,seconds:step,now,tickSize:positive(tick)?tick:0});
  Object.assign(result,{status:"ok",trend:structure.trend,atr:volatility});
  return {result,rows,structure,step};
}
function volumeRatio(rows,n=20) {
  const volumes=rows.slice(-n-1,-1).map(c=>c.volume).sort((a,b)=>a-b);
  if(volumes.length!==n)return null;
  const middle=volumes[n/2-1]/2+volumes[n/2]/2;
  const ratio=rows.at(-1).volume/middle;
  return positive(middle)&&finite(ratio)?ratio:null;
}
function relevantEvents(f) {
  return f.structure.events.filter(e=>structureTypes.has(e.type)&&positive(e.low)&&positive(e.high)&&e.high>=e.low);
}
function rankedZones(usable, current) {
  const list=[];
  for(const [i,f] of usable.entries()){
    const latestByType=new Map();
    for (const e of relevantEvents(f)) {
      if(["Premium","Discount","OTE","Equilibrium"].includes(e.type))latestByType.set(e.type,e);
    }
    for(const e of relevantEvents(f)){
      const cap=upper.has(e.type)||lower.has(e.type)?110:40;
      if(f.result.latest-e.time>cap*f.step && !e.type.startsWith("Previous "))continue;
      if(latestByType.has(e.type)&&latestByType.get(e.type)!==e)continue;
      if(!["active","filled","swept"].includes(e.status))continue;
      const distance=Math.min(Math.abs(current/e.low-1),Math.abs(current/e.high-1));
      const priority=clamp(Math.round(88-500*distance-0.4*(f.result.latest-e.time)/f.step-i*3+
        (e.status==="active"?4:0)),0,100);
      list.push({type:e.type,low:e.low,high:e.high,timeframe:f.result.timeframe,time:e.time,originTime:e.originTime,
        direction:e.direction,status:e.status,reason:e.reason,fillPct:e.fillPct??null,priority});
    }
  }
  return list.sort((a,b)=>b.priority-a.priority||b.time-a.time).slice(0,36);
}
function structureTargets(usable, sign, threshold, knownBefore) {
  const types=sign===1?upper:lower;
  const result=[];
  for(const f of usable){
    for(const e of relevantEvents(f)){
      // A target must be a confirmed, still-unvisited level known before the trigger closed.
      if(!types.has(e.type)||e.status!=="active"||e.time+f.step>knownBefore)continue;
      const price=sign===1?e.low:e.high;
      if(sign*(price-threshold)<=0)continue;
      const traversed=f.rows.some(c=>c.time>e.originTime&&c.time<=f.result.latest&&
        (sign===1?c.high>price:c.low<price));
      if(traversed)continue;
      result.push({price,type:e.type,timeframe:f.result.timeframe});
    }
  }
  result.sort((a,b)=>sign*(a.price-b.price));
  return result.filter((x,i)=>!i||Math.abs(x.price-result[i-1].price)>x.price*1e-8).slice(0,3);
}
const qualityWeights=Object.freeze({structure:20,mtf:15,poi:15,liquidity:10,volume:10,flow:10,algo:10,derivatives:10});
const directionalAlgo = new Set(["TWAP","Order Slicing","VWAP Execution","Accumulation","Distribution",
  "Aggressive Buying","Aggressive Selling"]);
function contextEvidence(context, sign, createdAt, now) {
  const result={flow:0,algo:0,reasons:[]}, f=context?.flow;
  if(f && Number.isSafeInteger(f.rows) && f.rows>=20 && finite(f.buyQuote) && finite(f.sellQuote) &&
     f.buyQuote>=0 && f.sellQuote>=0 && epoch(f.from) && epoch(f.to) && f.to>=f.from+5000 && f.to<=now &&
     f.to>=createdAt*1000-60_000 && now-f.to<=60_000 && now-f.from<=300_000 &&
     Number.isSafeInteger(f.aggregated) && f.aggregated>=0 && f.aggregated<=f.rows*.2) {
    const total=f.buyQuote+f.sellQuote;
    const edge=positive(total)?sign*(f.buyQuote-f.sellQuote)/total:0;
    if(edge>=.25) {
      result.flow=edge>=.60?10:7;
      result.reasons.push("Ограниченная свежая выборка "+f.rows+" сделок подтверждает направление объёма; это не непрерывная CVD.");
    }
  }
  const a=context?.algo, same=sign===1?"buy":"sell";
  if(a?.observed===true && Array.isArray(a.events)) {
    const credible=a.events.slice(0,20).filter(e=>directionalAlgo.has(e?.type)&&finite(e.score)&&e.score>=65&&e.score<=100 &&
      ["buy","sell"].includes(e.side)&&epoch(e.last)&&e.last<=now&&now-e.last<=300_000&&e.last>=createdAt*1000-300_000);
    const aligned=credible.filter(e=>e.side===same).sort((x,y)=>y.score-x.score)[0];
    const contrary=credible.some(e=>e.side!==same&&e.score>=(aligned?.score??Infinity)-5);
    if(aligned&&!contrary) {
      result.algo=aligned.score>=85?10:6;
      result.reasons.push("Свежая направленная гипотеза Algo Radar: "+aligned.type+". Не подтверждение скрытого ордера.");
    }
  }
  return result;
}
function candidate(f, source, market, witnesses, minRR, boxes, context, now) {
  const sign=source.direction==="long"?1:-1;
  const miss=(code,reason)=>({code,reason});
  if(sign===-1&&market.type==="spot")return miss("SPOT_SHORT","На споте сценарий шорта не строится.");
  const trigger=f.rows.at(-1), createdAt=trigger.time+f.step;
  const tick=positive(market.tick)?market.tick:0;
  const buffer=Math.max(tick,f.result.atr*.12);
  let {entryLow,entryHigh,stop}=source;
  if(tick>0){
    entryLow=Math.floor(entryLow/tick+1e-9)*tick;
    entryHigh=Math.ceil(entryHigh/tick-1e-9)*tick;
    stop=sign===1?Math.floor(stop/tick+1e-9)*tick:Math.ceil(stop/tick-1e-9)*tick;
  }
  const atWorst=sign===1?entryHigh:entryLow;
  if(![entryLow,entryHigh,stop].every(positive)||entryLow>entryHigh||
     sign===1&&stop>=entryLow||sign===-1&&stop<=entryHigh)return miss("LEVELS","Границы входа и отмены не образуют положительный риск.");
  const risk=sign*(atWorst-stop);
  const threshold=sign===1?Math.max(entryHigh,trigger.close,trigger.high):Math.min(entryLow,trigger.close,trigger.low);
  const target=structureTargets(boxes,sign,threshold,createdAt-f.step);
  if(risk<buffer)return miss("LEVELS","Стоп слишком близко относительно шага цены и диапазона свечей.");
  if(!target.length)return miss("TARGET","Нет подтверждённой структурной цели дальше цены.");
  const targets=target.map(t=>tick>0?(sign===1?Math.floor(t.price/tick+1e-9):Math.ceil(t.price/tick-1e-9))*tick:t.price).filter(positive);
  if(!targets.length||sign*(targets[0]-threshold)<=0)return miss("TARGET","После округления нет доступной структурной цели.");
  // Do not hop over the first opposing structure to advertise a prettier R/R.
  const rr=sign*(targets[0]-atWorst)/risk;
  if(!finite(rr)||rr<minRR)return miss("RR","До ближайшей структурной цели не хватает заданного R/R."+(finite(rr)?" Наблюдаемое R/R: "+rr.toFixed(2)+".":""));
  if(sign*(trigger.close-atWorst)>Math.max(f.result.atr*3,risk*2))
    return miss("EXTENDED","Цена слишком далеко ушла от области ретеста.");
  const cleanTargets=targets.filter((v,i)=>!i||v!==targets[i-1]);
  const evidence=contextEvidence(context,sign,createdAt,now);
  const structured=source.strategy!=="Пробой диапазона";
  const qualityBreakdown={structure:structured?20:15,mtf:Math.min(15,7*witnesses),
    poi:structured?15:9,liquidity:rr>=3?10:8,
    volume:source.relativeVolume>=2?10:source.relativeVolume>=1.5?8:positive(source.relativeVolume)?5:0,
    flow:evidence.flow,algo:evidence.algo,derivatives:0};
  const quality=Object.values(qualityBreakdown).reduce((sum,n)=>sum+n,0);
  return {plan:{strategy:source.strategy,direction:source.direction,timeframe:f.result.timeframe,
    entryLow,entryHigh,stop,targets:cleanTargets,rr,
    confirm:source.confirm+" Свеча должна коснуться зоны, закрыться за ближней границей по направлению и не задеть стоп. Вход моделируется только при последующем касании, не внутри этой свечи.",
    invalidation:source.invalidation,
    expiresAt:createdAt+3*f.step,createdAt,outcomesUntil:createdAt+15*f.step,
    backtestable:true,confirmation:"retest-close",
    rules:{confirmation:{kind:sign===1?"closeAbove":"closeBelow",level:sign===1?entryHigh:entryLow,requiresTouch:true,requiresRetest:false,requiresNoStopTouch:true},
      invalidation:{kind:sign===1?"closeBelow":"closeAbove",level:stop}},
    quality,qualityBreakdown,qualityWeights,
    status:"awaiting-confirmation",reasons:[...source.reasons,...evidence.reasons,
      "Ближайшая цель: "+target[0].type+" · "+target[0].timeframe+". R/R по худшей границе входа до издержек.",
      "Стоп отмечает отмену сценария, а не обещанную цену исполнения."],
  }};
}
function contextCoverage(context) {
  const known=["flow","algo","derivatives","book","liquidity","liquidations","bitcoin"];
  return Object.fromEntries(known.map(name=>{
    const v=context?.[name] ?? (name==="book"?context?.depth:name==="bitcoin"?context?.btc:null);
    const status=!v?"unavailable":typeof v.status==="string"?v.status:"observed";
    return [name,{status:["ok","partial","live","observed"].includes(status)?status:"unavailable",usedForScenario:false,usedInQuality:false}];
  }));
}
const families=Object.freeze({
  "range-breakout":["Пробой диапазона","Нет закрытия за диапазоном последних 20 свечей."],
  "structure-breakout":["Пробой структуры","Нет свежего подтверждённого BOS, CHoCH или MSS."],
  "compression":["Пробой компрессии","Нет закрытия после сужения диапазона."],
  "pullback":["Откат и возобновление","Нет подтверждённой реакции на существующую зону или пробитый уровень."],
  "sweep-reclaim":["Снятие и возврат","Нет подтверждённого прокола экстремума с возвратом или разворотом структуры."],
});
const diagnosticsFor=(status="no-setup",code="NO_PATTERN",text=null)=>Object.fromEntries(
  Object.entries(families).map(([id,[label,defaultReason]])=>[id,{id,label,status,code,reason:text||defaultReason,direction:null}]));
function analyze({frames,style="intraday",market,now=Date.now(),minRR=2,context,advanced=false,historical=false}={}) {
  const asOf=epoch(now)?now:Date.now(),coverage=contextCoverage(context);
  const empty=(reasons,view=[])=>({status:"no-data",asOf,frames:view,zones:[],scenarios:[],reasons,coverage,
    diagnostics:Object.values(diagnosticsFor("no-data","DATA",reasons[0]))});
  const tfs=Object.hasOwn(PROFILES,style)?PROFILES[style]:null;
  if(!tfs||!epoch(now)||!market||!["spot","perp"].includes(market.type)||typeof market.venue!=="string"||typeof market.product!=="string")
    return empty(["Выберите поддерживаемые стиль, рынок и торговую пару."]);
  const threshold=finite(minRR)?clamp(minRR,1,5):2;
  const inspected=tfs.map(tf=>inspect(frames?.[tf],tf,now,market.tick));
  const summary=inspected.map(f=>f.result), usable=inspected.filter(f=>f.result.status==="ok");
  const trigger=inspected.at(-1);
  if(trigger.result.status!=="ok"||usable.length<2)
    return empty(["Для сценария нужны свежие закрытые свечи входного и хотя бы одного старшего таймфрейма."],summary);
  const c=trigger.rows.at(-1), sr=trigger.structure, relativeVolume=volumeRatio(trigger.rows);
  const zones=rankedZones(usable,c.close), older=usable.filter(f=>f!==trigger);
  const long=older.filter(f=>f.result.trend==="bull").length, short=older.filter(f=>f.result.trend==="bear").length;
  const bias=long>0&&short===0?"long":short>0&&long===0?"short":null;
  const scores={bias,confirmation:bias==="long"?long:bias==="short"?short:0,relativeVolume,minimumRR:threshold};
  const diagnostics=diagnosticsFor();
  const out=(status,reasons,scenarios=[])=>({status,asOf,frames:summary,zones,scenarios,reasons,scores,coverage,
    diagnostics:Object.values(diagnostics)});
  const a=trigger.result.atr, tick=positive(market.tick)?market.tick:0;
  const pad=Math.max(tick,a*.13), prior=trigger.rows.slice(-21,-1), picked=[];
  const diagnosticRank={CONFIRMED:10,RR:7,TARGET:6,EXTENDED:5,LEVELS:4,VOLUME:3,HTF:2,SPOT_SHORT:2,HOLD:1};
  function note(id,code,reason,direction) {
    const old=diagnostics[id];
    if((diagnosticRank[old.code]||0)>=(diagnosticRank[code]||0))return;
    Object.assign(old,{status:code==="CONFIRMED"?"setup":code==="SPOT_SHORT"?"no-setup":"watch",code,reason,direction});
  }
  for(const [direction,sign,support,opposing] of [["long",1,long,short],["short",-1,short,long]]) {
    const current=sr.events.filter(e=>e.time===c.time&&trendOf(e.direction)===direction);
    const continuation=bias===direction;
    const nearest=older.at(-1)?.result.trend, local=trendOf(sr.trend);
    const localContinuation=continuation || (local===direction&&trendOf(nearest)===direction&&support>=opposing);
    function offer(id,source,{volume=1.2,allowed=true,seniorNote}={}) {
      if(sign===-1&&market.type==="spot")return note(id,"SPOT_SHORT","На споте такой шорт не строится.",direction);
      if(!allowed)return note(id,"HTF",seniorNote||"Старшие таймфреймы не подтверждают направление пробоя.",direction);
      if(relativeVolume===null || relativeVolume<volume)
        return note(id,"VOLUME",relativeVolume===null?"Нет проверенной медианы объёма для подтверждения.":
          "Объём подтверждения ниже "+volume+"× медианы 20 предыдущих свечей.",direction);
      const res=candidate(trigger,{...source,direction,relativeVolume},market,support,threshold,usable,advanced?context:null,now);
      if(!res.plan)return note(id,res.code,res.reason,direction);
      note(id,"CONFIRMED","Условия последней закрытой свечи выполнены. Дальше нужен ретест.",direction);
      if(!picked.some(x=>x.direction===direction&&x.strategy===res.plan.strategy))picked.push(res.plan);
    }
    const range=sign===1?Math.max(...prior.map(x=>x.high)):Math.min(...prior.map(x=>x.low));
    const band=level=>({entryLow:sign===1?level:level-pad,entryHigh:sign===1?level+pad:level});
    const breakout=(id,level,strategy,reason,volume)=>offer(id,{
      strategy,...band(level),
      stop:sign===1?Math.min(c.low-pad,level-pad):Math.max(c.high+pad,level+pad),
      confirm:"Дождаться ретеста и закрытия новой свечи по сторону пробоя; не входить вслед за ценой.",
      invalidation:"Закрытие за стоп-границей или истечение срока без подтверждения.",
      reasons:[reason,"Направление на старших таймфреймах согласовано."],
    },{volume,allowed:continuation});
    if(sign*(c.close-range)>a*.1)
      breakout("range-breakout",range,"Пробой диапазона","Закрытие за пределами 20 предыдущих свечей и объём ≥1,5× медианы.",1.5);
    const broken=current.find(e=>["BOS","CHoCH","MSS"].includes(e.type));
    if(broken)
      breakout("structure-breakout",broken.low,broken.type+" · ретест",broken.reason+"; объём ≥1,3× медианы.",1.3);
    const compression=current.find(e=>e.type==="Compression Breakout");
    if(compression)
      breakout("compression",sign===1?compression.high:compression.low,"Пробой компрессии",compression.reason+"; объём ≥1,5× медианы.",1.5);

    // A pullback stands on a pre-existing point of interest, not on today's range break.
    const currentBody=sign*(c.close-c.open);
    const existing=sr.zones.filter(z=>blocks.has(z.type)&&trendOf(z.direction)===direction&&z.time<c.time&&c.time-z.time<=25*trigger.step);
    for(const z of existing){
      if(!(c.low<=z.high&&c.high>=z.low))continue;
      const held=sign===1?c.low>z.low-pad&&c.close>z.high:c.high<z.high+pad&&c.close<z.low;
      if(!held||currentBody<a*.15) {
        note("pullback","HOLD","Цена коснулась зоны, но нет закрытой свечи с подтверждённым отбоем.",direction);
        continue;
      }
      offer("pullback",{strategy:z.type+" · отбой",entryLow:z.low,entryHigh:z.high,
        stop:sign===1?z.low-pad:z.high+pad,confirm:"Только повторная реакция в отмеченной зоне на закрытой свече.",
        invalidation:"Закрытие за дальней границей зоны/стопа или истечение срока.",
        reasons:[z.reason,"Последняя закрытая свеча задела зону и закрылась обратно по направлению структуры."]},
      {volume:1.15,allowed:localContinuation,seniorNote:"Реакция видна, но локальная и ближайшая старшая структуры не согласованы."});
    }
    const priorBreak=sr.events.findLast(e=>["BOS","CHoCH","MSS"].includes(e.type)&&trendOf(e.direction)===direction&&
      e.time<c.time&&c.time-e.time<=16*trigger.step);
    if(priorBreak){
      const level=priorBreak.low, range=band(level);
      const since=trigger.rows.filter(x=>x.time>priorBreak.time&&x.time<c.time);
      const remained=since.every(x=>sign*(x.close-level)>=0);
      const tested=c.low<=range.entryHigh&&c.high>=range.entryLow;
      if(remained&&tested&&sign*(c.close-level)>a*.15&&currentBody>=a*.2)
        offer("pullback",{strategy:"Откат к пробитому уровню",...range,
          stop:sign===1?Math.min(c.low-pad,range.entryLow-pad):Math.max(c.high+pad,range.entryHigh+pad),
          confirm:"Повторное удержание ранее пробитого уровня, только после новой закрытой свечи.",
          invalidation:"Возврат за границу отмены или истечение срока.",
          reasons:[priorBreak.reason,"Ранее пробитый уровень удерживался закрытиями и протестирован закрытой свечой."]},
        {volume:1.15,allowed:localContinuation,seniorNote:"Виден локальный ретест, но старшая структура его не поддерживает."});
    }

    const reclaim=current.find(e=>e.type==="False Breakout"), wick=current.find(e=>e.type==="Liquidity Sweep");
    const shift=current.find(e=>e.type==="MSS"), sweep=sr.events.findLast(e=>e.type==="Liquidity Sweep"&&
      trendOf(e.direction)===direction&&e.time<c.time&&c.time-e.time<=4*trigger.step);
    // A local reversal need not agree with all senior frames; a contrary senior frame raises the proof bar.
    if(shift&&sweep&&currentBody>=a*(opposing ? .45 : .25))
      offer("sweep-reclaim",{strategy:"Снятие ликвидности → MSS",...band(shift.low),
        stop:sign===1?sweep.low-pad:sweep.high+pad,
        confirm:"Дождаться подтверждённого ретеста уровня MSS после зафиксированного снятия.",
        invalidation:"Закрытие за экстремумом снятия или истечение срока.",
        reasons:[sweep.reason,shift.reason,"Снятие и сдвиг подтверждены разными закрытыми свечами.",
          ...(opposing?["Локальный разворот против части старших таймфреймов: повышенное требование к подтверждению."]:[])]},
      {volume:opposing?1.55:1.3});
    if(reclaim&&wick) {
      const level=reclaim.low;
      const penetrated=sign===1?level-c.low:c.high-level;
      const good=penetrated>=Math.max(tick,a*.10)&&sign*(c.close-level)>=a*.15&&currentBody>=a*(opposing ? .45 : .25);
      if(!good)note("sweep-reclaim","HOLD","Экстремум проколот, но закрытие не показывает достаточно сильного возврата.",direction);
      else offer("sweep-reclaim",{strategy:"Снятие ликвидности · возврат",...band(level),
        stop:sign===1?c.low-pad:c.high+pad,
        confirm:"Не гнаться за возвратом: дождаться ретеста снятого уровня и новой подтверждающей свечи.",
        invalidation:"Закрытие за экстремумом снятия или истечение срока.",
        reasons:[wick.reason,"Возврат удержан закрытой свечой с достаточным телом.",
          ...(opposing?["Подтверждён локальный возврат против части старших таймфреймов; это не смена общего тренда."]:[])]},
      {volume:opposing?1.55:1.3});
    }
  }
  picked.sort((a,b)=>b.quality-a.quality||b.rr-a.rr);
  const distinct=[];
  for(const plan of picked)
    if(!distinct.some(other=>other.direction===plan.direction &&
      ["entryLow","entryHigh","stop"].every(k=>Math.abs(plan[k]-other[k])<=Math.max(tick,plan[k]*1e-8))&&
      Math.abs(plan.targets[0]-other.targets[0])<=Math.max(tick,plan.targets[0]*1e-8)))distinct.push(plan);
  const published=distinct.slice(0,(advanced||historical)?4:1);
  for(const k of ["algo","flow"])coverage[k].usedInQuality=published.some(s=>s.qualityBreakdown[k]>0);
  return published.length?out("setup",["Гипотезы по закрытым свечам; качество условий по фиксированной шкале, не вероятность."],published):
    out("no-setup",Object.values(diagnostics).some(d=>d.status==="watch")?
      ["Есть условия для наблюдения, но не для готового сценария. Причины указаны по каждому правилу."]:
      ["Ни одно из проверенных независимых правил пока не подтверждено закрытыми свечами."]);
}
module.exports={PROFILES,analyze};
