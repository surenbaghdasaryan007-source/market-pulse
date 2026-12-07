(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.TradeScenariosCore = factory();
})(globalThis, () => {
  "use strict";
  const periods = Object.freeze({"15m":900,"1H":3600});
  const baselineSize=20, requiredVolume=1.5, breakoutBufferAtr=0.1;
  const positive=n=>Number.isFinite(n)&&n>0;
  const mean=values=>values.reduce((sum,n)=>sum+n,0)/values.length;
  const validCandle=c=>positive(c.open)&&positive(c.high)&&positive(c.low)&&positive(c.close)&&
    c.high>=Math.max(c.open,c.close,c.low)&&c.low<=Math.min(c.open,c.close)&&
    Number.isFinite(c.volume)&&c.volume>=0;

  function detect(candles,{timeframe="15m",market="spot",now=Date.now()}={}) {
    const base={timeframe,market,latest:null,latestCloseAt:null,expiresAt:null,direction:null,levels:null,metrics:null};
    const result=(status,code,reasons,extra={})=>({...base,status,code,reasons,...extra});
    const noData=(code,reason)=>result("no-data",code,[reason]);
    if (!Object.hasOwn(periods,timeframe) || !["spot","perp"].includes(market) ||
        !Number.isSafeInteger(now) || now<=0 || !Array.isArray(candles))
      return noData("INPUT","Нужны свечи 15m или 1H, тип рынка и корректное время.");
    const seconds=periods[timeframe];
    const latest=Math.floor(now/1000/seconds)*seconds-seconds, start=latest-baselineSize*seconds;
    if (start<=0) return noData("INPUT","Некорректное время для окна свечей.");
    const indexed=new Map();
    for(const bar of candles){
      // Never inspect the open UTC candle, even if the provider already returned its provisional OHLCV.
      const time=bar?.time;
      if(!Number.isSafeInteger(time)||time<start||time>latest||time%seconds!==0)continue;
      if(indexed.has(time)) return noData("DUPLICATE","Биржа вернула несколько свечей за один интервал.");
      indexed.set(time,bar);
    }
    if(!indexed.has(latest))
      return noData("STALE","Последняя завершённая свеча ещё не получена или данные устарели.");
    const ordered=[];
    for(let time=start;time<=latest;time+=seconds){
      const bar=indexed.get(time);
      if(!bar)return noData("GAP","В окне из 21 завершённой свечи есть пропуски.");
      if(!validCandle(bar)) return noData("INVALID_CANDLE","Свеча без подтверждённых цены или объёма.");
      ordered.push(bar);
    }
    const current=ordered.pop(), prior=ordered;
    const sortedVolume=prior.map(c=>c.volume).sort((a,b)=>a-b);
    const median=sortedVolume[9]/2+sortedVolume[10]/2;
    if(!positive(median)) return noData("VOLUME","У предыдущих 20 свечей нет положительного медианного объёма.");
    const atr=mean(prior.map((c,i)=>i?Math.max(c.high-c.low,Math.abs(c.high-prior[i-1].close),
      Math.abs(c.low-prior[i-1].close)):c.high-c.low));
    const early=mean(prior.slice(0,5).map(c=>c.close)), recent=mean(prior.slice(-5).map(c=>c.close));
    const rangeHigh=Math.max(...prior.map(c=>c.high)), rangeLow=Math.min(...prior.map(c=>c.low));
    const trendChange=100*(recent/early-1), relativeVolume=current.volume/median;
    if(![atr,early,recent,trendChange,relativeVolume].every(Number.isFinite))
      return noData("NUMERIC","Диапазон или объём нельзя надёжно рассчитать по полученным свечам.");
    const context={latest,latestCloseAt:latest+seconds,expiresAt:latest+2*seconds,
      metrics:{rangeHigh,rangeLow,relativeVolume,trendChange,atr,latestClose:current.close}};
    const direction=current.close>rangeHigh && current.close-rangeHigh>=breakoutBufferAtr*atr?"long":
      current.close<rangeLow && rangeLow-current.close>=breakoutBufferAtr*atr?"short":null;
    if(!direction)
      return result("no-setup","NO_BREAKOUT",["Последняя свеча не закрылась достаточно далеко за границей диапазона."],context);
    if(direction==="short" && market==="spot")
      return result("no-setup","SPOT_SHORT",["На споте нисходящий пробой не считается сценарием шорта."],context);
    const sign=direction==="long"?1:-1;
    const conditions=[];
    if(sign*(recent-early)<=0) conditions.push("Средние закрытия предыдущих свечей не подтверждают направление.");
    if(relativeVolume<requiredVolume) conditions.push("Объём пробоя меньше 1,5× медианы 20 предыдущих свечей.");
    if(conditions.length) return result("no-setup","NO_CONFIRMATION",conditions,context);
    const entry=sign===1?rangeHigh:rangeLow;
    // Hypothetical retest. The invalidation lies within the preceding range.
    const risk=Math.min(atr,0.5*(rangeHigh-rangeLow));
    const invalidation=entry-sign*risk, target=entry+sign*2*risk;
    if(![risk,entry,invalidation,target].every(positive) || sign*(entry-invalidation)<=0 ||
       sign*(target-entry)<=0) return result("no-setup","LEVELS",["По этому диапазону нельзя построить положительные уровни 2R."],context);
    if (sign*(current.close-target)>=0)
      return result("no-setup","ALREADY_EXTENDED",["К закрытию цена уже прошла учебную цель. Это не новый сценарий для входа."],context);
    return result("setup","CONFIRMED_BREAKOUT",[
      "Завершённая свеча закрылась за диапазоном 20 предыдущих свечей.",
      "Средние закрытия последних пяти свечей диапазона подтверждают направление относительно первых пяти.",
      "Объём пробоя не меньше 1,5× медианы 20 предыдущих свечей.",
      "Уровень входа относится к условному ретесту; 2R показан до комиссий и проскальзывания.",
    ],{...context,direction,levels:{entry,invalidation,target,risk,rewardRisk:2}});
  }
  return {detect};
});
