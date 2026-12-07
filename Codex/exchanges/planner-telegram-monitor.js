"use strict";

const { createHash } = require("node:crypto");
const { scan } = require("./trade-planner-opportunities");
const { createTracker, STATUS } = require("./trade-planner-tracker");
const { candles } = require("./candles");
const { book } = require("./depth");
const { TF } = require("../chart-data");

const markets=Object.freeze([
  Object.freeze({venue:"binance:spot",label:"Binance Spot"}),
  Object.freeze({venue:"gate:perp",label:"Gate Futures"}),
]);
const style="intraday", runSubject="planner-telegram-monitor";
const MAX_ROWS=6, MAX_RECIPIENTS=80, MAX_AGE=60, MIN_VOLUME=10_000_000, MIN_QUALITY=60;
const QUOTES=new Set(["USD","USDT","USDC"]);
const defaultClock=()=>Math.floor(Date.now()/1000);
const positive=n=>Number.isFinite(n)&&n>0;
const stamp=n=>Number.isSafeInteger(n)&&n>0;
const clean=(value,length=100)=>String(value??"").replace(/[\u0000-\u001f\u007f]+/g," ").trim().slice(0,length);
const timeframeSeconds=tf=>Object.hasOwn(TF,tf)?60*TF[tf]:0;
const sourceKey=(m,tf)=>JSON.stringify([m.venue,m.product,tf]);
function signalKey(m,s) {
  // Do not double-publish the same directional move under several strategy labels.
  return createHash("sha256").update(JSON.stringify([m.venue,m.product,s.direction,s.timeframe,s.createdAt])).digest("hex");
}
function rrWorst(s) {
  const long=s.direction==="long", entry=long?s.entryHigh:s.entryLow;
  const distance=long?entry-s.stop:s.stop-entry, gain=long?s.targets?.[0]-entry:entry-s.targets?.[0];
  return positive(distance)&&positive(gain)?gain/distance:null;
}
function eligible(row,venue,now) {
  const m=row?.market, s=row?.scenario;
  if(m?.venue!==venue || !m.product || typeof m.product!=="string" || m.product.length>100 ||
    !QUOTES.has(m.quote) || row.volume<MIN_VOLUME || !positive(row.volume) ||
    !s || s.status!=="awaiting-confirmation" || !["long","short"].includes(s.direction) ||
    s.direction==="short" && !venue.endsWith(":perp"))return false;
  const step=timeframeSeconds(s.timeframe), rule=s.rules?.confirmation;
  return !!step && stamp(s.createdAt) && stamp(s.expiresAt) && s.createdAt<=now &&
    now-s.createdAt<=Math.min(step,120) && s.expiresAt>now &&
    positive(s.entryLow)&&positive(s.entryHigh)&&s.entryLow<=s.entryHigh&&positive(s.stop)&&
    Array.isArray(s.targets)&&s.targets.length>=1&&s.targets.length<=3&&s.targets.every(positive)&&
    Number.isFinite(rrWorst(s))&&rrWorst(s)>=2&&Number.isFinite(s.quality)&&
    s.quality>=MIN_QUALITY&&s.quality<=100 && rule?.requiresTouch===true &&
    (s.direction==="long"?rule.kind==="closeAbove"&&rule.level===s.entryHigh:rule.kind==="closeBelow"&&rule.level===s.entryLow);
}
function recipientsOf(value,at) {
  const safe=new Map();
  for(const r of Array.isArray(value)?value.slice(0,MAX_RECIPIENTS):[]){
    const chat=String(r?.chatId??"");
    if(typeof r?.subject!=="string" || !r.subject || r.subject.length>512 || !/^[1-9][0-9]{0,19}$/.test(chat) ||
      (r.linkedAt!=null && (!stamp(r.linkedAt)||r.linkedAt>at)) || r.active===false)continue;
    safe.set(r.subject,{chatId:chat,linkedAt:r.linkedAt??null});
  }
  return safe;
}
function matchedBook(b,m,s,at) {
  const receipt=b?.at, clock=positive(b?.time)?(b.time>1e12?b.time:b.time*1000):receipt, now=at*1000;
  if(b?.key!==m.venue||b.raw!==m.product||b.quote!==m.quote||b.base!==m.base||
      !positive(receipt)||!positive(clock)||receipt>now+2000||clock>now+2000||
      now-Math.min(clock,receipt)>15000||b.partial)return false;
  function side(rows,order){
    if(!Array.isArray(rows)||rows.length<3)return null;
    const top=rows.slice(0,5);
    if(!top.every((r,i)=>positive(r?.price)&&positive(r.size)&&positive(r.price*r.size)&&
      (!i || order*(r.price-top[i-1].price)>0)))return null;
    const value=top.reduce((sum,r)=>sum+r.price*r.size,0);
    return Number.isFinite(value)&&value>=5000?top[0].price:null;
  }
  const bid=side(b.bids,-1),ask=side(b.asks,1),middle=bid/2+ask/2;
  if(!bid||!ask||bid>=ask||(ask-bid)/middle*10000>20)return false;
  return s.direction==="long"?bid>s.stop&&ask<s.targets[0]:ask<s.stop&&bid>s.targets[0];
}
const unit=new Intl.NumberFormat("en-US",{maximumSignificantDigits:15,useGrouping:false});
const rrNum=new Intl.NumberFormat("en-US",{maximumFractionDigits:2,useGrouping:false});
function message(m,s,verified,origin) {
  const analysis=new URL("/trade-planner",origin);
  analysis.search=new URLSearchParams({venue:m.venue,product:m.product,style,mode:"free",auto:"1"});
  const risk=new URL("/risk",origin);
  risk.search=new URLSearchParams({venue:m.venue,product:m.product,timeframe:s.timeframe,source:"telegram",
    entry:String(s.direction==="long"?s.entryHigh:s.entryLow),stop:String(s.stop),target:String(s.targets[0]),side:s.direction});
  const venue=markets.find(x=>x.venue===m.venue)?.label??m.venue;
  const price=v=>unit.format(v);
  return [
    "Market Pulse · подтверждённое условие",
    venue+" · "+clean(m.product)+" · "+(s.direction==="long"?"LONG":"SHORT")+" · "+s.timeframe,
    clean(s.strategy,80),
    "Закрытие свечи: "+new Date(verified*1000).toISOString().replace("T"," ").slice(0,16)+" UTC.",
    "Зона ретеста: "+price(s.entryLow)+" – "+price(s.entryHigh)+" "+m.quote,
    "Уровень отмены: "+price(s.stop)+" "+m.quote,
    s.targets.map((v,i)=>"Цель "+(i+1)+": "+price(v)+" "+m.quote).join("\n"),
    "Риск / прибыль до первой цели: 1 : "+rrNum.format(rrWorst(s))+" по худшей границе входа, до издержек.",
    "Закрытие подтвердило условие, не биржевой вход. Для гипотетического входа нужен следующий ретест; ордер не выставлен.",
    "Маржа не рассчитана: укажи баланс, допустимый риск и, для фьючерсов, плечо.",
    "Анализ: "+analysis.href,
    "Калькулятор (проверь уровни из ссылки): "+risk.href,
  ].join("\n");
}
function createMonitor({telegram,origin="https://market-pulse-o3i2.onrender.com/",scanCandidates=scan,
  loadCandles=candles,getBook=book,now=defaultClock,pollMs=15_000,scanSeconds=60}={}) {
  if(!telegram||!["status","recipients","claim","send"].every(k=>typeof telegram[k]==="function"))
    throw TypeError("Missing Telegram monitor transport");
  const website=new URL(origin);
  if(website.protocol!=="https:"||website.username||website.password)throw TypeError("Expected HTTPS planner origin");
  const captured=new Map(), tracked=new Map(), seen=new Map();
  const tracker=createTracker({
    now,maxSubjects:1,maxRows:MAX_ROWS,maxSources:2,retrySeconds:12,
    async load(venue,product,tf) {
      const data=await loadCandles(venue,product,tf), rows=Array.isArray(data)?data:data?.candles;
      if(Array.isArray(rows)){
        const key=sourceKey({venue,product},tf);
        captured.delete(key);captured.set(key,{at:now(),rows:rows.slice(-15)});
        while(captured.size>MAX_ROWS*2)captured.delete(captured.keys().next().value);
      }
      return data;
    },
  });
  let nextScan=0, index=0, timer=null, busy=null, generation=0, processed=0, sent=0, failures=0;
  async function work(token) {
    const live=()=>token===generation;
    if(!live())return;
    const status=await telegram.status();
    if(!live())return;
    if(status?.configured!==true||status.ready===false){tracked.clear();captured.clear();return;}
    const at=now(), peers=recipientsOf(await telegram.recipients(),at);
    if(!live())return;
    if(!peers.size){tracked.clear();captured.clear();return;}
    for(const [key,deadline] of seen)if(at>deadline)seen.delete(key);
    for(const [id,rec] of tracked)if(at>rec.scenario.expiresAt)tracked.delete(id);
    // A single public shortlist job per minute shared by all linked accounts.
    if(at>=nextScan){
      nextScan=at+scanSeconds;
      const {venue}=markets[index++%markets.length];
      try {
        const d=await scanCandidates({venue,style,minRR:2,minQuality:MIN_QUALITY,minVolume:MIN_VOLUME});
        const observed=now(), age=observed-d?.asOf;
        if(live()&&d?.venue===venue&&stamp(d.asOf)&&age>=0&&age<=30&&Array.isArray(d.rows)){
          const pick=d.rows.find(r=>eligible(r,venue,observed)&&!seen.has(signalKey(r.market,r.scenario)));
          if(pick){
            const {market,scenario}=pick,key=signalKey(market,scenario);
            const added=tracker.record(runSubject,market,[scenario])[0];
            if(added){
              seen.set(key,scenario.expiresAt+300);
              while(seen.size>64)seen.delete(seen.keys().next().value);
              tracked.set(added.id,{market,scenario,key,observed,peers});
              while(tracked.size>MAX_ROWS)tracked.delete(tracked.keys().next().value);
            }
          }
        }
      } catch {failures++;}
    }
    if(!live()||!tracked.size)return;
    const current=await tracker.list(runSubject), confirmed=[];
    if(!live())return;
    for(const row of current.rows){
      const rec=tracked.get(row.id);
      if(!rec)continue;
      if([STATUS.EXPIRED,STATUS.INVALID,STATUS.STOP,STATUS.ACTIVE].includes(row.status)||/^TP\d+$/.test(row.status)){
        tracked.delete(row.id);continue;
      }
      if(row.status!==STATUS.TRIGGERED||row.verifiedStatus!==STATUS.TRIGGERED)continue;
      // Each newly confirmed observation is considered once. Old/replayed
      // transitions and candles with conflicting levels are never broadcast.
      tracked.delete(row.id);
      const last=row.events.at(-1), verified=last?.time, step=timeframeSeconds(rec.scenario.timeframe), t=now();
      if(last?.status!==STATUS.TRIGGERED||!stamp(verified)||verified>t||t-verified>MAX_AGE||
        verified-step<rec.observed||verified>rec.scenario.expiresAt||row.lastCandle!==verified-step||
        !stamp(row.checkedAt)||row.checkedAt>t||t-row.checkedAt>MAX_AGE||
        row.market?.venue!==rec.market.venue||row.market?.product!==rec.market.product)continue;
      const sample=captured.get(sourceKey(rec.market,rec.scenario.timeframe));
      const observations=sample?.rows.filter(c=>c.time===row.lastCandle);
      if(!sample||sample.at>t||t-sample.at>MAX_AGE||observations.length!==1)continue;
      const candle=observations[0], s=rec.scenario;
      if(s.direction==="long"?candle.high>=s.targets[0]||candle.low<=s.stop:
        candle.low<=s.targets[0]||candle.high>=s.stop)continue;
      confirmed.push({...rec,verified});
    }
    confirmed.sort((a,b)=>b.scenario.quality-a.scenario.quality||b.verified-a.verified);
    const choice=confirmed[0];
    if(!choice||!live())return;
    processed++;
    let depth;
    try {depth=await getBook(choice.market.venue,choice.market.product);} catch {failures++;return;}
    const deliveryTime=now();
    if(!live()||deliveryTime-choice.verified>MAX_AGE||deliveryTime>=choice.scenario.expiresAt||
       !matchedBook(depth,choice.market,choice.scenario,deliveryTime))return;
    const subscribed=recipientsOf(await telegram.recipients(),now());
    const text=message(choice.market,choice.scenario,choice.verified,website);
    for(const [subject,link] of subscribed){
      const original=choice.peers.get(subject), t=now();
      if(!live()||t-choice.verified>MAX_AGE||t>=choice.scenario.expiresAt)break;
      if(!original||original.chatId!==link.chatId||original.linkedAt!==link.linkedAt||
        (link.linkedAt!==null&&link.linkedAt>choice.observed))continue;
      try {
        if(!await telegram.claim(subject,choice.key,t,{chatId:link.chatId,linkedAt:link.linkedAt}))continue;
        if(!live()||now()-choice.verified>MAX_AGE||now()>=choice.scenario.expiresAt)break;
        const result=await telegram.send(link.chatId,text,{subject,linkedAt:link.linkedAt});
        if(result===false || result?.sent===false)failures++;
        else sent++;
      } catch {failures++;} // No retry after a durable claim; timeout outcome may be ambiguous.
    }
  }
  function tick() {
    if(busy)return busy;
    const token=generation;
    busy=Promise.resolve().then(()=>work(token)).catch(()=>{failures++;}).finally(()=>{busy=null;});
    return busy;
  }
  function start() {
    if(timer)return;
    timer=setInterval(tick,pollMs);
    timer.unref();
    tick();
  }
  function stop() {
    generation++;
    if(timer)clearInterval(timer);
    timer=null;
    tracked.clear();captured.clear();
  }
  function info(){return {markets,style,running:!!timer,pending:tracked.size,processed,sent,failures};}
  return {start,stop,tick,info};
}
module.exports={createMonitor,markets};
