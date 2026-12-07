"use strict";

const { candles } = require("./candles");
const { refreshMarkets } = require("./universe");
const { instrument } = require("./instrument");
const { tape } = require("./tape");
const { book } = require("./depth");
const { events } = require("./radar");
const { TF } = require("../chart-data");
const { request, cached } = require("../data-hub");

const profiles = Object.freeze({
  scalping: Object.freeze(["15m","5m","1m"]),
  intraday: Object.freeze(["4H","1H","15m","5m"]),
  swing: Object.freeze(["1D","4H","1H"]),
});
const MS = 1000;
const maxBars = 180, minBars = 24, catalystWindow = 15 * 60 * MS;
const n = v => typeof v === "number" && Number.isFinite(v) ? v : null;
const positive = v => Number.isFinite(v) && v > 0;
const nonnegative = v => Number.isFinite(v) && v>=0 ? v : null;
const err = (message, status) => Object.assign(Error(message), {status});
const reason = e => String(e?.message || "Источник временно недоступен").slice(0,180);
const cleanTime = (value,now,ttl) => positive(value) && value <= now + 5000 && now - value <= ttl;

const timeMs = v=>positive(v) ? (v<1e11 ? v*MS:v):null;
const wireNumber = v => typeof v==="number" || (typeof v==="string" && v.trim()) ? nonnegative(Number(v)):null;
const fetchGateStats = product => cached("trade-planner:gate-contract-stats:"+product,30000,()=>request(
  "https://api.gateio.ws/api/v4/futures/usdt/contract_stats?"+new URLSearchParams({contract:product,interval:"5m",limit:"2"})));
function gateSample(data,market,now) {
  if(!Array.isArray(data))return null;
  const samples=data.filter(row=>row && (row.contract==null || row.contract===market.product) &&
    cleanTime(timeMs(wireNumber(row.time)),now,10*60*MS)).sort((a,b)=>b.time-a.time);
  const r=samples[0];
  if(!r || wireNumber(samples[1]?.time)===wireNumber(r.time))return null;
  const asOf=timeMs(wireNumber(r.time)), openInterestNative=wireNumber(r.open_interest);
  const openInterestBase=openInterestNative!==null && positive(market.multiplier)
    ? nonnegative(openInterestNative*market.multiplier):null;
  const openInterestQuote=wireNumber(r.open_interest_usd);
  const longContracts=wireNumber(r.long_liq_size), shortContracts=wireNumber(r.short_liq_size);
  const longBase=wireNumber(r.long_liq_amount), shortBase=wireNumber(r.short_liq_amount);
  const longQuote=wireNumber(r.long_liq_usd_new), shortQuote=wireNumber(r.short_liq_usd_new);
  const liquidations=[longContracts,shortContracts,longBase,shortBase,longQuote,shortQuote].some(v=>v!==null)
    ? {asOf,interval:"5m",longContracts,shortContracts,longBase,shortBase,longQuote,shortQuote,
       baseUnit:market.base,quoteUnit:market.quote,scope:"instrument",clock:"exchange"}:null;
  return {asOf,openInterestBase,openInterestNative,openInterestQuote,liquidations};
}

function normalizedFrame(rows, tf, now) {
  const step = TF[tf] * 60, sorted = new Map(), double = new Set();
  for (const b of rows || []) {
    const time = n(b?.time);
    if (!Number.isSafeInteger(time) || time <= 0 || time % step !== 0 || (time + step) * MS > now ||
        ![b.open,b.high,b.low,b.close].every(positive) || b.high < Math.max(b.open,b.close,b.low) ||
        b.low > Math.min(b.open,b.close) || double.has(time)) continue;
    if (sorted.has(time)) { sorted.delete(time); double.add(time); continue; }
    sorted.set(time,{time,open:b.open,high:b.high,low:b.low,close:b.close,
      volume:nonnegative(b.volume)});
  }
  const all = [...sorted.values()].sort((a,b)=>a.time-b.time);
  const m = all.at(-1);
  if (!m) return {rows:[],status:"unavailable",reason:"Нет закрытых корректных свечей"};
  const asOf = (m.time + step) * MS;
  if (now - asOf > 2 * step * MS) return {rows:[],status:"stale",asOf,reason:"Последняя закрытая свеча устарела"};
  // Gaps cannot act as observed price action. Pass only the current contiguous suffix.
  let j=all.length-1;
  while(j>0 && all.length-j<maxBars && all[j].time-all[j-1].time===step) --j;
  const tail=all.slice(j);
  return {rows:tail,asOf,status:tail.length>=minBars?"ok":"insufficient",
    ...(tail.length>=minBars ? {} : {reason:"Нужно минимум "+minBars+" последовательных закрытых свечей"})};
}

function sampleFlow(data, venue, product, now) {
  if (data?.key !== venue || data.raw !== product || !Array.isArray(data.rows) || !cleanTime(data.at, now, 60*MS)) return null;
  const seen = new Set(), rows=[];
  for (const r of data.rows) {
    if (!r || !["buy","sell"].includes(r.side) || !positive(r.size) || !positive(r.price) ||
        !cleanTime(r.time, now, 5*60*MS) || r.time>now) continue;
    if (r.id!=null && seen.has(r.id)) continue;
    if(r.id!=null) seen.add(r.id);
    rows.push(r);
  }
  if (rows.length < 3) return null;
  let buyBase=0,sellBase=0,buyQuote=0,sellQuote=0,aggregated=0,from=Infinity,to=0;
  for (const r of rows) {
    if(r.side==="buy") {buyBase+=r.size;buyQuote+=r.size*r.price;}
    else {sellBase+=r.size;sellQuote+=r.size*r.price;}
    aggregated+=r.aggregated?1:0;
    from=Math.min(from,r.time);to=Math.max(to,r.time);
  }
  if (![buyBase,sellBase,buyQuote,sellQuote].every(Number.isFinite)) return null;
  return {buyBase,sellBase,deltaBase:buyBase-sellBase,buyQuote,sellQuote,deltaQuote:buyQuote-sellQuote,
    from,to,rows:rows.length,aggregated,partial:true};
}

function sampleBook(data, venue, product, now) {
  if (data?.key !== venue || data.raw !== product || !Array.isArray(data.bids) || !Array.isArray(data.asks) ||
      !cleanTime(data.at,now,45*MS)) return null;
  const asOf = positive(data.time) ? data.time:data.at;
  if(!cleanTime(asOf,now,45*MS))return null;
  const level = r => positive(r?.price) && positive(r.size);
  const b=data.bids.filter(level).sort((a,b)=>b.price-a.price), a=data.asks.filter(level).sort((a,b)=>a.price-b.price);
  const levels=Math.min(10,b.length,a.length);
  if(!levels || b[0].price >= a[0].price)return null;
  const bidBase=b.slice(0,levels).reduce((total,r)=>total+r.size,0), askBase=a.slice(0,levels).reduce((total,r)=>total+r.size,0);
  if(!positive(bidBase+askBase))return null;
  const spreadBps=20000*(a[0].price-b[0].price)/(a[0].price+b[0].price);
  return {imbalance:(bidBase-askBase)/(bidBase+askBase),bidBase,askBase,levels,spreadBps,asOf,
    clock:positive(data.time)?"exchange":"received"};
}

function btcComparison(asset, reference, tf, referenceProduct) {
  const base=new Map(reference.map(b=>[b.time,b.close]));
  const pairs=asset.slice(-61).filter(b=>base.has(b.time)).map(b=>[b.time,b.close,base.get(b.time)]);
  const step=TF[tf] * 60;
  // Compare the same closed interval, never forward-fill a stale reference.
  if(pairs.at(-1)?.[0]!==asset.at(-1)?.time || pairs.at(-1)?.[0]!==reference.at(-1)?.time)return null;
  let start=pairs.length-1;
  while(start>0 && pairs[start][0]-pairs[start-1][0]===step)--start;
  const t=pairs.slice(start);
  if(t.length<21)return null;
  const xs=[],ys=[];
  for(let i=1;i<t.length;i++) {
    xs.push(Math.log(t[i][1]/t[i-1][1]));
    ys.push(Math.log(t[i][2]/t[i-1][2]));
  }
  const mean = arr => arr.reduce((total,r)=>total+r,0)/arr.length;
  const xm=mean(xs), ym=mean(ys);
  let xy=0, xx=0, yy=0;
  for(let i=0;i<xs.length;i++) {const x=xs[i]-xm, y=ys[i]-ym;xy+=x*y;xx+=x*x;yy+=y*y;}
  const c=xx>0&&yy>0?xy/Math.sqrt(xx*yy):null;
  const relativeStrengthPct=100*(t.at(-1)[1]/t[0][1]-t.at(-1)[2]/t[0][2]);
  if(!Number.isFinite(relativeStrengthPct))return null;
  return {correlation:c!==null&&Number.isFinite(c)?Math.max(-1,Math.min(1,c)):null,
    relativeStrengthPct,pairs:xs.length,timeframe:tf,start:(t[0][0]+step)*MS,end:(t.at(-1)[0]+step)*MS,referenceProduct};
}

function passiveAlgo(all,venue,product,now) {
  const reports=[...all.values()].filter(e=>e?.raw===product && e.exchange+":"+e.marketType===venue &&
    cleanTime(e.last,now,catalystWindow) && e.last<=now && typeof e.type==="string" && n(e.score)!==null)
    .sort((a,b)=>b.last-a.last).slice(0,8)
    .map(e=>({type:e.type,side:e.side,score:e.score,last:e.last,
      ...(typeof e.reason==="string"?{reason:e.reason.slice(0,300)}:{})}));
  return reports.length ? {events:reports,observed:true,asOf:reports[0].last}:null;
}

function createLoader({marketLookup=refreshMarkets,fetchCandles=candles,fetchTicker=instrument,
  fetchTape=tape,fetchBook=book,fetchContractStats=fetchGateStats,passiveEvents=events,clock=Date.now,maxJobs=3}={}) {
  const pending=new Map(), memo=new Map(), queued=new Map();
  const backgroundSlots=Math.max(0,maxJobs-1), maxQueued=4;
  let activeBackground=0;
  const canStart = background => pending.size<maxJobs && (!background || activeBackground<backgroundSlots);
  const limited = background => err(background?"Очередь фоновой проверки занята. Повторите позже":
    "Расчёт занят. Повторите через несколько секунд",429);
  function drain() {
    while(queued.size && canStart(true)) {
      const [key,entry]=queued.entries().next().value;
      queued.delete(key);
      clearTimeout(entry.timer);
      start(key,entry.run,true).then(entry.resolve,entry.reject);
    }
  }
  function start(key,run,background) {
    if(background)activeBackground++;
    const job=Promise.resolve().then(run).then(result=>{
      memo.set(key,{at:clock(),result});
      while(memo.size>40)memo.delete(memo.keys().next().value);
      return result;
    }).finally(()=>{
      pending.delete(key);
      if(background)activeBackground--;
      drain();
    });
    pending.set(key,job);
    return job;
  }
  return async function load({venue,product,style="intraday",advanced=false,background=false,backgroundWaitMs=3200}={}) {
    if(typeof venue!=="string" || !/^[a-z]+:(spot|perp)$/.test(venue) ||
        typeof product!=="string" || !product || product.length>100 || !Object.hasOwn(profiles,style))
      throw err("Укажите рынок, точную торговую пару и стиль",400);
    const key=JSON.stringify([venue,product,style,advanced===true]);
    const hit=memo.get(key), requestedAt=clock();
    if(hit && requestedAt-hit.at<8000)return hit.result;
    if(pending.has(key))return pending.get(key);
    const waiting=queued.get(key);
    if(background===true && waiting)return waiting.promise;
    if(background!==true && !canStart(false))throw limited(false);
    const uncached = async () => {
      const state=await marketLookup(venue), rec=state?.markets, item=rec?.rows?.get(product);
      const now=clock(), type=venue.split(":")[1];
      if(!item)throw err(rec?.error?"Каталог биржи временно недоступен":"Инструмент отсутствует в каталоге",rec?.error?503:404);
      if(rec.error || !cleanTime(rec.at,now,30*60*MS))throw err("Каталог биржи устарел. План не рассчитан",503);
      if(item.raw!==product || !item.base || !item.quote)throw err("Каталог не подтвердил точный инструмент",502);
      const market={venue,product,base:item.base,quote:item.quote,type,tick:n(item.tick),lot:n(item.lot),multiplier:n(item.multiplier)};
      const sources=[{id:"catalog",label:"Каталог "+venue,status:"ok",asOf:rec.at}];
      const frames={};
      const context={};
      const explain=(id,label,status,asOf,why)=>({id,label,status,...(positive(asOf)?{asOf}:{}),...(why?{reason:why}:{})});
      async function frame(id,tf) {
        const d=await fetchCandles(venue,id,tf);
        if(d?.symbol!==id || d.exchange!==venue.split(":")[0] || d.market!==type || d.timeframe!==tf ||
           !Array.isArray(d.candles))throw Error("Биржа вернула свечи другого инструмента или периода");
        return normalizedFrame(d.candles,tf,now);
      }
      const stats=advanced===true&&venue==="gate:perp" ? Promise.resolve().then(()=>fetchContractStats(product))
        .then(rows=>({data:gateSample(rows,market,clock())}),e=>({why:reason(e)})) : Promise.resolve({});
      const specs=profiles[style];
      const core=await Promise.all(specs.map(async tf=>{
        try{return [tf,await frame(product,tf)];}
        catch(e){return [tf,{rows:[],status:"unavailable",reason:reason(e)}];}
      }));
      for(const [tf,value] of core) {
        frames[tf]=value.rows;
        sources.push(explain("candles:"+tf,"Закрытые свечи "+tf,value.status,value.asOf,value.reason));
      }
      if (advanced===true) {
        async function attach(id,label,fn) {
          try {
            const {value,why,status,asOf}=await fn();
            return [id,value??null,explain(id,label,status??(value?"ok":"unavailable"),asOf,why)];
          } catch(e) { return [id,null,explain(id,label,"unavailable",null,reason(e))]; }
        }
        const contextAt=clock();

        const ct=await Promise.all([
          attach("derivatives","Фандинг и открытый интерес",async()=>{
            if(type!=="perp")return {status:"not_applicable",why:"На споте фандинга и OI нет"};
            const [tickerResult,gate]=await Promise.all([
              Promise.resolve().then(()=>fetchTicker(venue,product)).then(d=>({d}),e=>({why:reason(e)})),stats,
            ]);
            const d=tickerResult.d;
            const exact=d?.market?.raw===product && d.market.base===market.base && d.market.quote===market.quote;
            const now=clock(), tickerExchangeTime=timeMs(n(d?.ticker?.time)), tickerAt=tickerExchangeTime??n(d?.time);
            const fresh=exact && cleanTime(d.time,now,120*MS) && cleanTime(tickerAt,now,120*MS);
            const q=fresh?(d.ticker||{}):{};
            const rate=n(q.funding), fundingPercent=rate!==null?n(rate*100):null;
            const fundingRate=fundingPercent!==null?rate:null;
            const tickerOI=nonnegative(q.oiBase)!==null || nonnegative(q.oiNative)!==null;
            const openInterestBase=tickerOI?nonnegative(q.oiBase):gate.data?.openInterestBase??null;
            const openInterestNative=tickerOI?nonnegative(q.oiNative):gate.data?.openInterestNative??null;
            const openInterestQuote=tickerOI?null:gate.data?.openInterestQuote??null;
            const hasOI=[openInterestBase,openInterestNative,openInterestQuote].some(x=>x!==null);
            if(fundingRate===null && !hasOI) {
              return {status:exact&&!fresh?"stale":"unavailable",why:tickerResult.why ??
                (!exact?"Биржа не подтвердила точный контракт":!fresh?"Тикер контракта устарел":"Биржа не предоставила фандинг и OI")};
            }
            const fundingAsOf=fundingRate!==null?tickerAt:null;
            const openInterestAsOf=hasOI?(tickerOI?tickerAt:gate.data.asOf):null;
            const asOf=Math.min(...[fundingAsOf,openInterestAsOf].filter(positive));
            const report=fundingRate===null?"Нет свежего фандинга":!hasOI?"Нет подтверждённого OI":d?.errors?.length?"Часть полей недоступна":null;
            return {value:{fundingRate,fundingPercent,openInterestBase,openInterestNative,openInterestQuote,
              openInterestUnit:openInterestBase!==null?market.base:null,
              openInterestQuoteUnit:openInterestQuote!==null?market.quote:null,
              openInterestNativeUnit:gate.data?.openInterestNative!=null && !tickerOI?"contracts":null,
              fundingAsOf,openInterestAsOf,openInterestInterval:!tickerOI&&hasOI?"5m":null,
              asOf,clock:!tickerOI&&hasOI?(fundingAsOf===null?"exchange":"mixed"):(tickerExchangeTime===null?"received":"exchange")},
              asOf,status:report?"partial":"ok",why:report};
          }),
          attach("flow","Недавние сделки · направленный объём",async()=>{
            const sample=sampleFlow(await fetchTape(venue,product),venue,product,clock());
            return sample?{value:sample,asOf:sample.to,why:"Разность по ограниченной выборке, не непрерывная биржевая CVD"}:{why:"Нет свежей выборки агрессорных сделок"};
          }),
          attach("depth","Снимок L2 · дисбаланс",async()=>{
            const data=sampleBook(await fetchBook(venue,product),venue,product,clock());
            return data?{value:data,asOf:data.asOf,why:"Видимые лимитные заявки в снимке, не исполнения"}:{why:"Нет свежего непересечённого стакана L2"};
          }),
          attach("btc","BTC · корреляция и относительная сила",async()=>{
            if(market.base==="BTC")return {status:"not_applicable",why:"Пара уже является BTC"};
            const same=[...rec.rows.values()].filter(m=>m.base==="BTC" && m.quote===market.quote);
            if(same.length!==1)return {why:"Нет однозначного эталона BTC с той же биржей, рынком и валютой котировки"};
            const tf=style==="scalping"?"5m":"1H";
            const actual=frames[tf];
            if(actual.length<21)return {why:"Недостаточно закрытых свечей исходной пары"};
            const ref=await frame(same[0].raw,tf), value=btcComparison(actual,ref.rows,tf,same[0].raw);
            return value?{value,asOf:value.end,...(value.correlation===null?{status:"partial",why:"Корреляция не определена без изменения доходностей"}:{})}:{why:"Недостаточно синхронных закрытых свечей BTC"};
          }),
          attach("algo","Algo Radar · уже наблюдавшиеся события",async()=>{
            const value=passiveAlgo(passiveEvents,venue,product,contextAt);
            return value?{value,asOf:value.asOf}:{status:"unobserved",why:"В пассивном кэше нет подтверждённого наблюдения этой пары"};
          }),
          attach("liquidations","Ликвидации точного инструмента",async()=>{
            if(type!=="perp")return {status:"not_applicable",why:"Ликвидации позиций не относятся к споту"};
            if(venue!=="gate:perp")return {status:"unobserved",why:"Нет наблюдаемой истории ликвидаций именно этого контракта"};
            const gate=await stats, value=gate.data?.liquidations;
            return value?{value,asOf:value.asOf,why:"Биржевая статистика Gate на интервале 5м, не поток сделок"}:
              {status:"unavailable",why:gate.why||"Gate не вернул свежую статистику этого контракта"};
          }),
        ]);
        for(const [id,value,source] of ct){context[id]=value;sources.push(source);}
        const shortTF=specs.at(-1), observed=frames[shortTF].slice(-41);
        if(observed.length>=21){
          const changes=observed.slice(1).map((r,i)=>Math.log(r.close/observed[i].close));
          const avg=changes.reduce((a,b)=>a+b,0)/changes.length;
          const realizedPct=100*Math.sqrt(changes.reduce((s,v)=>s+(v-avg)**2,0)/(changes.length-1));
          if(Number.isFinite(realizedPct)){
            context.volatility={realizedPct,timeframe:shortTF,observations:changes.length};
            sources.push(explain("volatility","Волатильность закрытых свечей","ok",(observed.at(-1).time+TF[shortTF]*60)*MS));
          }
        }
        if(!context.volatility) {
          context.volatility=null;
          sources.push(explain("volatility","Волатильность закрытых свечей","insufficient",null,
            "Нужно минимум 21 закрытая свеча "+shortTF));
        }
      }
      return {market,frames,sources,context};
    };
    if(background!==true) {
      if(!waiting)return start(key,uncached,false);
      // A foreground request promotes an identical queued lookup rather than
      // doing the same network work twice, even when the background lane is full.
      queued.delete(key);
      clearTimeout(waiting.timer);
      const job=start(key,waiting.run,false);
      job.then(waiting.resolve,waiting.reject);
      return job;
    }
    if(canStart(true))return start(key,uncached,true);
    const wait=n(backgroundWaitMs);
    if(!backgroundSlots || queued.size>=maxQueued || wait===null || wait<=0)throw limited(true);
    const entry={run:uncached};
    entry.promise=new Promise((resolve,reject)=>{
      entry.resolve=resolve;entry.reject=reject;
      entry.timer=setTimeout(()=>{
        if(queued.get(key)!==entry)return;
        queued.delete(key);
        reject(limited(true));
      },Math.min(wait,3200));
    });
    queued.set(key,entry);
    return entry.promise;
  };
}

module.exports={load:createLoader(),createLoader,profiles,normalizedFrame,sampleFlow,sampleBook,btcComparison,passiveAlgo,gateSample};
