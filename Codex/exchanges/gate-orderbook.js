"use strict";

const TOPIC=/^ob\.([A-Za-z0-9_]+)\.50$/;
const symbolFromTopic=value=>typeof value==="string" ? TOPIC.exec(value)?.[1] : undefined;
function gateBookTime(packet) {
  if(!packet||typeof packet!=="object")return NaN;
  const micros=Number(packet.t_us);
  return Number.isSafeInteger(micros)&&micros>0 ? micros/1000 : Number(packet.t);
}

function createGateBook({publishMs=160,maxRows=300}={}) {
  // All deltas are applied; only downstream snapshots are sampled.
  let bids=new Map(),asks=new Map(),last=null,receivedTime=0,publishedTime=-Infinity;
  const reset=()=>{
    bids.clear();asks.clear();last=null;receivedTime=0;publishedTime=-Infinity;
  };
  const reject=(reason)=>{reset();return {status:"resync",reason};};
  function decode(rows,allowMissing) {
    if(rows===undefined&&allowMissing)return [];
    if(!Array.isArray(rows)||rows.length>maxRows)return null;
    const out=[];
    for(const row of rows){
      const numeric=v=>(typeof v==="number"||(typeof v==="string"&&v.trim()!==""))?Number(v):NaN;
      const price=numeric(row?.[0]),size=numeric(row?.[1]);
      if(!Array.isArray(row)||!Number.isFinite(price)||price<=0||!Number.isFinite(size)||size<0)return null;
      out.push([price,size]);
    }
    return out;
  }
  function apply(packet) {
    const full=packet?.full===true;
    const end=Number(packet?.u), start=Number(packet?.U);
    if(!Number.isSafeInteger(end)||end<=0)return reject("некорректный номер обновления");
    if(!full&&last===null)return {status:"waiting"};
    if(!full&&end<=last)return {status:"duplicate"};
    if(!full&&(!Number.isSafeInteger(start)||start<=0||start>end||start>last+1))
      return reject("пропуск обновлений Gate L2");
    const time=gateBookTime(packet);
    if(!Number.isFinite(time)||time<=0||(!full&&time<receivedTime))return reject("невалидное время Gate L2");
    const b=decode(packet.b,!full),a=decode(packet.a,!full);
    if(!b||!a)return reject("некорректные уровни Gate L2");
    if(full)reset();
    for(const [map,updates] of [[bids,b],[asks,a]])for(const [price,size] of updates){
      if(size===0)map.delete(price);else map.set(price,size);
    }
    if(bids.size>maxRows||asks.size>maxRows)return reject("неожиданная глубина Gate L2");
    last=end;receivedTime=time;
    if(time-publishedTime<publishMs)return {status:"queued"};
    const top=(map,dir)=>[...map].sort((x,y)=>dir*(x[0]-y[0])).slice(0,12);
    const sendBids=top(bids,-1),sendAsks=top(asks,1);
    if(!sendBids.length||!sendAsks.length||sendBids[0][0]>=sendAsks[0][0])return reject("стакан Gate L2 пересечён или пуст");
    publishedTime=time;
    return {status:"book",bids:sendBids,asks:sendAsks,time,sequence:end};
  }
  return {apply};
}
module.exports={createGateBook,symbolFromTopic};
