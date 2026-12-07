"use strict";

const { createHash } = require("node:crypto");
const { TF } = require("../chart-data");
const { candles } = require("./candles");

const STATUS = Object.freeze({
  WAITING: "WAITING",
  NEAR: "APPROACHING POI",
  CONFIRM: "CONFIRMATION REQUIRED",
  TRIGGERED: "TRIGGERED",
  ACTIVE: "ACTIVE",
  STOP: "STOP HIT",
  INVALID: "INVALIDATED",
  EXPIRED: "EXPIRED",
  UNAVAILABLE: "DATA UNAVAILABLE",
});
const DAY = 86400, MAX_EVENTS = 20, SOURCE_TIMEOUT = 9000;
const dir = value => String(value || "").toLowerCase();
const seconds = () => Math.floor(Date.now() / 1000);
const finite = value => Number.isFinite(value);
const goodPrice = value => finite(value) && value > 0;
const stamp = value => Number.isSafeInteger(value) && value > 0;
const overlap = (bar, low, high) => bar.low <= high && bar.high >= low;
const adverse = (side, observed, threshold) => side === "long" ? observed <= threshold : observed >= threshold;
const favorable = (side, observed, threshold) => side === "long" ? observed >= threshold : observed <= threshold;
const same = (a, b) => a === b;
const tfSeconds = timeframe => Object.hasOwn(TF,timeframe) ? TF[timeframe] * 60 : 0;

function marketDescriptor(m) {
  const venue = m?.venue ?? m?.key, product = m?.product ?? m?.raw;
  if (typeof venue !== "string" || !/^[a-z]+:(?:spot|perp)$/.test(venue) ||
      typeof product !== "string" || !product || product.length > 100) return null;
  return {venue,product,...Object.fromEntries(["base","quote"].flatMap(k=>typeof m[k]==="string" ? [[k,m[k].slice(0,64)]]:[]))};
}

function validScenario(s) {
  const d = dir(s?.direction);
  if (!s || !["long","short"].includes(d) || !tfSeconds(s.timeframe) ||
      !stamp(s.createdAt) || !stamp(s.expiresAt) || s.expiresAt<=s.createdAt ||
      (s.outcomesUntil!=null && (!stamp(s.outcomesUntil) || s.outcomesUntil<s.expiresAt || s.outcomesUntil-s.createdAt>14*DAY)) ||
      s.expiresAt-s.createdAt>14*DAY || typeof s.strategy !== "string" || s.strategy.length>100 ||
      ![s.entryLow,s.entryHigh,s.stop].every(goodPrice) || s.entryLow>s.entryHigh ||
      !Array.isArray(s.targets) || ![1,2,3].includes(s.targets.length) || !s.targets.every(goodPrice)) return false;
  if (d === "long")
    return s.stop < s.entryLow && s.targets.every((v,i) => v > (i ? s.targets[i-1] : s.entryHigh));
  return s.stop > s.entryHigh && s.targets.every((v,i) => v < (i ? s.targets[i-1] : s.entryLow));
}

function isBar(c) {
  return c && stamp(c.time) && [c.open,c.high,c.low,c.close].every(goodPrice) &&
    c.high >= Math.max(c.open,c.low,c.close) && c.low <= Math.min(c.open,c.high,c.close);
}

function initialState() {
  return {status:STATUS.WAITING,verifiedStatus:STATUS.WAITING,checkedAt:null,lastCandle:null,
    reason:"Ожидаем закрытые свечи после публикации сценария.",events:[],terminal:false,touched:false,triggered:false,active:false,targetsHit:0};
}

function copyResult(s) { return {...s,events:s.events.slice()}; }
function unavailable(s,reason,checkedAt,permanent = false) {
  return {...s,status:STATUS.UNAVAILABLE,reason,checkedAt,terminal:permanent};
}
function setStatus(state,status,time,reason,terminal=false) {
  if(!same(state.verifiedStatus,status)) {
    state.events.push({status,time,reason});
    if (state.events.length>MAX_EVENTS) state.events.shift();
  }
  state.status=status;
  state.verifiedStatus=status;
  state.reason=reason;
  state.terminal=terminal;
}

// Closed bars can prove a price condition but cannot prove trades, fills, or
// intrabar ordering. An unknown or free-form confirmation is never inferred.
function confirmationMet(rule,side,bar,previous,touched,justTouched) {
  if (!rule || typeof rule !== "object" || !goodPrice(rule.level)) return false;
  const cross = rule.kind === "closeAbove" || rule.kind === "closeBelow";
  if (!cross) return false;
  if ((rule.kind === "closeAbove") !== (side==="long")) return false;
  if (rule.requiresRetest && (!touched || justTouched)) return false;
  const passes = side==="long" ? bar.close>rule.level : bar.close<rule.level;
  if (!passes || (rule.requireCross && (!previous ||
    (side==="long" ? previous.close>rule.level : previous.close<rule.level)))) return false;
  return true;
}

function initialStart(createdAt,step) {
  // ISO weeks open at Monday 00:00 UTC; all shorter supported planner bars use UNIX alignment.
  const offset = step===604800 ? 345600 : 0;
  return Math.ceil((createdAt-offset)/step)*step+offset;
}

function evaluate(s, source, now, previousState=initialState(), observedFrom=s.createdAt) {
  if (previousState.terminal) return previousState;
  const step = tfSeconds(s.timeframe);
  if (!step) return unavailable(previousState,"Неподдерживаемый период проверки.",now);
  const state = copyResult(previousState), side=dir(s.direction);
  state.checkedAt=now;
  state.status=state.verifiedStatus;
  const deadline = () => state.active ? s.outcomesUntil ?? s.expiresAt : s.expiresAt;
  const end = Math.min(now,s.outcomesUntil ?? s.expiresAt);
  let next = state.lastCandle==null ? initialStart(observedFrom,step) : state.lastCandle+step;
  const byTime = new Map();
  for (const c of Array.isArray(source) ? source : []) {
    if (!isBar(c) || c.time+step>end) continue;
    const old=byTime.get(c.time);
    if (old===null) continue;
    if (old && ["open","high","low","close"].some(k=>old[k]!==c[k])) byTime.set(c.time,null);
    else if (!old) byTime.set(c.time,c);
  }
  if (!state.lastCandle && next+step>Math.min(now,deadline())) {
    if(now>=s.expiresAt)setStatus(state,STATUS.EXPIRED,s.expiresAt,"Срок сценария истёк до закрытия проверяемой свечи.",true);
    return state;
  }
  for (;next+step<=Math.min(now,deadline());next+=step) {
    const bar=byTime.get(next), closedAt=next+step;
    if (!bar) return unavailable(state,"Разрыв или несовпадение закрытых свечей; последовательность уровней не подтверждена.",now);
    const past=byTime.get(next-step);
    state.lastCandle=next;
    if (!state.triggered) {
      const invalid=s.rules?.invalidation ?? s.invalidation;
      const invalidClose=invalid && goodPrice(invalid.level) && (
        (invalid.kind==="closeBelow" && side==="long" && bar.close<invalid.level) ||
        (invalid.kind==="closeAbove" && side==="short" && bar.close>invalid.level));
      if (invalidClose || adverse(side,side==="long"?bar.low:bar.high,s.stop)) {
        setStatus(state,STATUS.INVALID,closedAt,"До подтверждения цена нарушила уровень отмены сценария.",true);
        return state;
      }
      const touchedNow=overlap(bar,s.entryLow,s.entryHigh), justTouched=touchedNow && !state.touched;
      state.touched ||= touchedNow;
      // The default is to require an observed POI touch. A machine rule may
      // explicitly allow a pure breakout without a retest.
      const rule=s.rules?.confirmation ?? s.confirm;
      if ((touchedNow || rule?.requiresTouch===false) &&
          confirmationMet(rule,side,bar,past,state.touched,justTouched)) {
        state.triggered=true;
        setStatus(state,STATUS.TRIGGERED,closedAt,"Закрытая свеча подтвердила заданное условие. Это наблюдение, не вход в позицию.");
        continue; // Do not apply this candle's earlier high/low to a newly confirmed scenario.
      }
      const threshold = Math.max((s.entryHigh-s.entryLow)*2,(s.entryLow+s.entryHigh)*0.0025);
      const distance = Math.max(s.entryLow-bar.close,bar.close-s.entryHigh,0);
      if (state.touched)
        setStatus(state,STATUS.CONFIRM,closedAt,"Закрытая свеча пересекла POI; условие подтверждения пока не доказано.");
      else if (distance<=threshold)
        setStatus(state,STATUS.NEAR,closedAt,"Закрытие свечи находится в окрестности POI.");
      else setStatus(state,STATUS.WAITING,closedAt,"Ни касание зоны, ни подтверждение пока не наблюдались.");
      continue;
    }
    const stop=adverse(side,side==="long"?bar.low:bar.high,s.stop);
    let reached=state.targetsHit;
    while (reached<s.targets.length && favorable(side,side==="long"?bar.high:bar.low,s.targets[reached])) reached++;
    if (!state.active) {
      const edge=side==="long" ? s.entryHigh : s.entryLow;
      const reachedEntry=overlap(bar,edge,edge);
      if (reachedEntry && (stop || reached>state.targetsHit))
        return unavailable(state,"Свеча охватила гипотетический вход и стоп или цель. Порядок касаний неизвестен.",now,true);
      if (stop) {
        setStatus(state,STATUS.INVALID,closedAt,"После подтверждения, но до касания уровня входа, нарушен уровень отмены сценария.",true);
        return state;
      }
      if (reachedEntry) {
        state.active=true;
        setStatus(state,STATUS.ACTIVE,closedAt,"Последующая закрытая свеча достигла гипотетического уровня входа; биржевого исполнения нет.");
      }
      continue;
    }
    if (stop && reached>state.targetsHit)
      return unavailable(state,"Одна закрытая свеча охватила стоп и следующую цель. Порядок касаний неизвестен.",now,true);
    if (stop) {
      setStatus(state,STATUS.STOP,closedAt,"Закрытая свеча достигла уровня стопа; исполнение ордера не подтверждается.",true);
      return state;
    }
    if (reached>state.targetsHit) {
      for (let j=state.targetsHit;j<reached;j++)
        setStatus(state,"TP"+(j+1),closedAt,"Закрытая свеча достигла уровня цели "+(j+1)+"; это не исполнение ордера.",j===s.targets.length-1);
      state.targetsHit=reached;
      if(state.terminal)return state;
    }
  }
  if (now>=deadline())
    setStatus(state,STATUS.EXPIRED,deadline(),"Истёк срок сценария без нового подтверждённого касания.",true);
  return state;
}

function withTimeout(task,ms=SOURCE_TIMEOUT) {
  let alarm;
  return Promise.race([
    Promise.resolve().then(task),
    new Promise((_,reject)=>{alarm=setTimeout(()=>reject(Error("Истекло время ожидания свечей")),ms);}),
  ]).finally(()=>clearTimeout(alarm));
}

function createTracker({load=candles, now=seconds, maxSubjects=150, maxRows=18, maxSources=4, retrySeconds=15}={}) {
  const subjects=new Map(), sources=new Map();

  function prune(at) {
    for(const [key,rows] of subjects){
      for(const [id,record] of rows)
        if ((record.s.outcomesUntil ?? record.s.expiresAt)+DAY<at)rows.delete(id);
      if(!rows.size)subjects.delete(key);
    }
    for (const [key,s] of sources)
      if(!s.pending && s.next+60<at)sources.delete(key);
  }
  const sourceKey = r => JSON.stringify([r.market.venue,r.market.product,r.s.timeframe]);
  async function barsFor(r,at) {
    const key=sourceKey(r);
    let s=sources.get(key);
    if(s?.pending)return s.pending;
    if(s && at<s.next) {
      if (s.error) throw s.error;
      return s.rows;
    }
    if ([...sources.values()].filter(x=>x.pending).length>=maxSources)
      throw Error("Лимит одновременных запросов свечей; повторите позже.");
    if(!s){s={next:0,pending:null};sources.set(key,s);}
    s.pending=withTimeout(()=>load(r.market.venue,r.market.product,r.s.timeframe))
      .then(data=>{
        const rows=Array.isArray(data)?data:data?.candles;
        const [exchange,market]=r.market.venue.split(":");
        const mismatch=!Array.isArray(data) && Object.entries({symbol:r.market.product,timeframe:r.s.timeframe,exchange,market})
          .some(([name,value])=>data && Object.hasOwn(data,name) && data[name]!==value);
        if (mismatch) throw Error("Источник вернул другой рынок.");
        if(!Array.isArray(rows) || !rows.length)throw Error("Нет свечей на выбранном рынке.");
        s.rows=rows.slice(-600);s.error=null;return s.rows;
      }).catch(e=>{s.error=e;s.rows=null;throw e;})
      .finally(()=>{s.pending=null;s.next=now()+retrySeconds;});
    return s.pending;
  }

  function record(subject,market,scenarios) {
    const m=marketDescriptor(market),at=now();
    if(typeof subject!=="string" || !subject || subject.length>512 || !m || !Array.isArray(scenarios))return [];
    prune(at);
    let rows=subjects.get(subject);
    if(!rows)rows=new Map();
    subjects.delete(subject);subjects.set(subject,rows);
    while(subjects.size>maxSubjects)subjects.delete(subjects.keys().next().value);
    const added=[];
    for(const input of scenarios.slice(0,8)){
      if(!validScenario(input) || input.createdAt>at+5 || input.expiresAt<=at)continue;
      // Accept only server-built candidates (the route never forwards client
      // scenarios); copy the public fields and drop unknown attributes.
      const s={...Object.fromEntries(["strategy","direction","timeframe","entryLow","entryHigh","stop",
        "targets","rr","confirm","invalidation","rules","expiresAt","outcomesUntil","createdAt","quality","status","reasons"]
        .filter(k=>Object.hasOwn(input,k)).map(k=>[k,structuredClone(input[k])]))};
      const units=JSON.stringify([subject,m.venue,m.product,s.strategy,s.direction,s.timeframe,s.createdAt,
        s.expiresAt,s.outcomesUntil??null,s.entryLow,s.entryHigh,s.stop,s.targets,s.rules??s.confirm??null,s.invalidation??null]);
      const id=createHash("sha256").update(units).digest("hex").slice(0,32);
      if (!rows.has(id)) rows.set(id,{id,market:m,s,state:initialState(),observedFrom:Math.max(s.createdAt,at),next:0,pending:null});
      added.push({id,...structuredClone(s)});
      while(rows.size>maxRows)rows.delete(rows.keys().next().value);
    }
    if(!rows.size)subjects.delete(subject);
    return added;
  }

  async function list(subject) {
    const at=now();
    prune(at);
    const items=[...(subjects.get(subject)?.values() || [])].reverse();
    // Limit bursts across many separate instruments. Remaining rows are
    // refreshed oldest-check-first on subsequent requests.
    const due=items.filter(r=>!r.state.terminal && at>=r.next)
      .sort((a,b)=>(a.state.checkedAt??0)-(b.state.checkedAt??0)).slice(0,maxSources);
    await Promise.all(due.map(async r=>{
      if(r.pending)return r.pending;
      r.pending=Promise.resolve().then(async()=>{
        try {
          const step=tfSeconds(r.s.timeframe);
          const deadline=r.state.active ? r.s.outcomesUntil ?? r.s.expiresAt : r.s.expiresAt;
          const next=r.state.lastCandle!=null ? r.state.lastCandle+step : initialStart(r.observedFrom,step);
          const bars=next+step>Math.min(at,deadline) ? [] : await barsFor(r,at);
          r.state=evaluate(r.s,bars,at,r.state,r.observedFrom);
        } catch(e) {
          r.state=unavailable(r.state,"Биржевые свечи недоступны; последний проверенный статус сохранён.",at);
        }
      }).finally(()=>{
        r.next=now()+retrySeconds;
        r.pending=null;
      });
      return r.pending;
    }));
    return {asOf:now(),rows:items.map(r=>{
      const {status,verifiedStatus,checkedAt,lastCandle,reason,events}=r.state;
      return structuredClone({id:r.id,market:r.market,scenario:r.s,status,verifiedStatus,checkedAt,lastCandle,reason,events});
    })};
  }
  return {record,list};
}
module.exports={...createTracker(),createTracker,evaluate,STATUS,confirmationMet};
