"use strict";

const { book } = require("./depth");
function createDepthHistory({load=book,now=Date.now,maxKeys=20,maxSamples=180,step=10000,ttl=3600000,maxPending=8}={}) {
  const store = new Map(), pending = new Map();
  function observe(venue,product) {
    const key = JSON.stringify([venue,product]);
    if(pending.has(key)) return pending.get(key);
    if(pending.size>=maxPending) throw Object.assign(Error("Лимит запросов стакана; повторите позже"),{status:429});
    const task = (async()=>{
      const d = await load(venue,product);
      const time=now();
      for(const [k,state] of store) if(time-state.touch>=ttl) store.delete(k);
      const history=[...(store.get(key)?.history || [])];
      const bids=d.bids.slice(0,15),asks=d.asks.slice(0,15);
      const good = (levels,descending) => levels.length>0&&levels.every((l,i)=>
        Number.isFinite(l.price)&&l.price>0&&Number.isFinite(l.size)&&l.size>0&&
        (!i||(descending?levels[i-1].price>l.price:levels[i-1].price<l.price)));
      if(!Number.isSafeInteger(d.at)||d.at<=0 || !good(bids,true) || !good(asks,false) || bids[0].price>=asks[0].price)
        throw Error("Некорректный снимок стакана");
      if(!history.length || d.at-history.at(-1).time>=step)
        history.push({time:d.at,mid:(bids[0].price+asks[0].price)/2,bids,asks});
      const bounded=history.filter(x=>time-x.time<ttl).slice(-maxSamples);
      store.delete(key);
      store.set(key,{history:bounded,touch:time});
      while(store.size>maxKeys)store.delete(store.keys().next().value);
      return {key:d.key,raw:d.raw,base:d.base,quote:d.quote,at:d.at,bids,asks,history:bounded,intervalMs:step,retentionMs:ttl,maxSnapshots:maxSamples};
    })().finally(()=>pending.delete(key));
    pending.set(key,task);
    return task;
  }
  return {observe};
}
// A missing cursor means the client was idle too long, or the store was reset.
function historySince(data, rawCursor) {
  if (!rawCursor) return data;
  const cursor=Number(rawCursor);
  if (!Number.isSafeInteger(cursor) || cursor<=0) return data;
  const i=data.history.findIndex(row=>row.time===cursor);
  if (i<0) return data;
  return {...data,history:data.history.slice(i+1),historyAfter:cursor,historyFrom:data.history[0].time};
}
module.exports = {...createDepthHistory(),createDepthHistory,historySince};
