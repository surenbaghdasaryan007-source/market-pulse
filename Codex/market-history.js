"use strict";
const {request,cached}=require("./data-hub");
const {minute}=require("./exchanges/volume-bridge-core");
const {marketOutcome}=require("./exchanges/volume-outcomes");
const {archive}=require("./exchanges/depth-archive");
const sources=["binance:spot","bingx:spot"], bases=["ZEC","BTC","ETH"];
const names={"binance:spot":"Binance Spot","bingx:spot":"BingX Spot"};
const product=(venue,base)=>venue===sources[0]?base+"USDT":base+"-USDT";
const invalid=message=>Object.assign(Error(message),{status:400});
function selection(raw){
  if(!sources.includes(raw?.source)||!sources.includes(raw?.target)||raw.source===raw.target||
     !Array.isArray(raw.bases)||!raw.bases.length||raw.bases.length>bases.length||!raw.bases.every(b=>bases.includes(b))||
     !Number.isInteger(raw.threshold)||raw.threshold<2||raw.threshold>100)throw invalid("Проверь биржи, монеты и порог (от 2 до 100).");
  return {source:raw.source,target:raw.target,bases:[...new Set(raw.bases)],threshold:raw.threshold};
}
function pageUrl(venue,base,start,end,count){
  const url=new URL(venue===sources[0]?"https://data-api.binance.vision/api/v3/klines":"https://open-api.bingx.com/openApi/spot/v2/market/kline");
  url.search=new URLSearchParams({symbol:product(venue,base),interval:"1m",startTime:start,endTime:end-1,limit:count});
  return url.href;
}
function decode(rows,start,end){
  const bars=new Map(),ambiguous=new Set();
  for(const r of rows){
    const [time,open,close,volume]=r.map(x=>x===null||x===""?NaN:Number(x));
    if(!Number.isSafeInteger(time)||time%minute||time<start||time>=end||!(open>0)||!(close>0)||
       ![open,close,volume].every(Number.isFinite)||volume<0||ambiguous.has(time))continue;
    if(bars.delete(time)){ambiguous.add(time);continue;}
    bars.set(time,{time,open,close,volume});
  }
  return bars;
}
async function candles(venue,base,start,end){
  const jobs=[];
  for(let at=start;at<end;at+=750*minute){
    const stop=Math.min(end,at+750*minute), url=pageUrl(venue,base,at,stop,(stop-at)/minute);
    jobs.push(cached(url,65000,async()=>{
      const d=await request(url),rows=venue===sources[0]?d:d?.code===0?d.data:null;
      if(!Array.isArray(rows))throw Error("Биржа не ответила");
      return decode(rows.filter(Array.isArray).map(r=>[r[0],r[1],r[4],r[7]]),at,stop);
    }));
  }
  const pages=await Promise.allSettled(jobs);
  return {bars:new Map(pages.flatMap(p=>p.status==="fulfilled"?[...p.value]:[])),error:pages.some(p=>p.status==="rejected")};
}
function scan(a,b,start,end,threshold){
  const events=[];let eligible=0;
  for(let t=start;t<end;t+=minute){
    const bar=a.get(t);if(!bar)continue;
    const prior=Array.from({length:20},(_,i)=>a.get(t-(i+1)*minute)?.volume);
    if(prior.includes(undefined))continue;
    prior.sort((x,y)=>x-y);
    const baseline=(prior[9]+prior[10])/2;
    if(!baseline)continue;
    eligible++;
    const ratio=bar.volume/baseline,change=100*(bar.close/bar.open-1);
    if(ratio<threshold||change<0.8||bar.volume<25000)continue;
    const reaction=marketOutcome("peer",{bars:b,asOf:end},t+minute,end).horizons;
    const peer=b.get(t);
    events.push({time:t,volume:bar.volume,ratio,change,peerChange:peer?100*(peer.close/peer.open-1):null,reaction});
  }
  return {events:events.reverse(),eligible};
}
async function history(s,base,minutes,now=Date.now()){
  const end=Math.floor(now/minute)*minute,start=end-minutes*minute;
  const [a,b,depthA,depthB]=await Promise.all([
    candles(s.source,base,start-20*minute,end),candles(s.target,base,start,end),
    ...[s.source,s.target].map(v=>minutes===1440?archive(v,product(v,base)).catch(()=>({status:"unavailable",rows:[]})):null)
  ]);
  const {events,eligible}=scan(a.bars,b.bars,start,end,s.threshold);
  for(const event of events){
    event.books=[depthA,depthB].map(d=>!d?"unchecked":d.rows.some(r=>r.time>=event.time&&r.time<event.time+minute)?"observed":d.status==="unavailable"?"unknown":"missing");
  }
  const coverage=o=>({count:[...o.bars.keys()].filter(t=>t>=start).length,last:Math.max(0,...o.bars.keys())||null,error:o.error});
  return {base,source:s.source,target:s.target,sourceProduct:product(s.source,base),targetProduct:product(s.target,base),
    start,end,minutes,eligible,sourceCoverage:coverage(a),targetCoverage:coverage(b),events};
}
module.exports={names,bases,sources,selection,scan,decode,history,minute,pageUrl};
