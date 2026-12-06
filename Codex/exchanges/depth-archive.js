"use strict";
const HORIZON = 6 * 60 * 60 * 1000, INTERVAL = 10 * 60 * 1000;
const LEGACY = {
  kraken: {BTC:"XXBTZUSD",ETH:"XETHZUSD",SOL:"SOLUSD",XRP:"XXRPZUSD",DOGE:"XDGUSD"},
  hyperliquid:{BTC:"BTC",ETH:"ETH",SOL:"SOL",XRP:"XRP",DOGE:"DOGE"}
};
const MARKETS = [
  ...Object.values(LEGACY.kraken).map(product=>["kraken:spot",product]),
  ...["STRKEUR","ALGOUSD","VVVUSD"].map(product=>["kraken:spot",product]),
  ...Object.values(LEGACY.hyperliquid).map(product=>["hyperliquid:perp",product]),
];
const id=(venue,product)=>venue.replace(":","-")+"_"+product;
const markets=new Map(MARKETS.map(([venue,product])=>[JSON.stringify([venue,product]),id(venue,product)]));
const levels = (rows,descending) => {
  if(!Array.isArray(rows)) return [];
  return rows.filter(x=>Number.isFinite(x?.price)&&x.price>0&&Number.isFinite(x?.size)&&x.size>0)
    .sort((a,b)=>(descending?-1:1)*(a.price-b.price)).slice(0,10);
};
function snapshot(time,b,a) {
  const bids=levels(b,true),asks=levels(a,false);
  if(!Number.isSafeInteger(time)||time<1||!bids.length||!asks.length||bids[0].price>=asks[0].price)return null;
  return {time,bids,asks,mid:(bids[0].price+asks[0].price)/2};
}
function trim(rows,now) {
  if(!Array.isArray(rows)) return [];
  const entries=new Map();
  for(const x of rows.slice(-100)) {
    const s=snapshot(x?.time,x?.bids,x?.asks);
    if(s&&s.time>=now-HORIZON&&s.time<=now+1000)entries.set(s.time,s);
  }
  return [...entries.values()].sort((a,b)=>a.time-b.time).slice(-60);
}
function createArchive({fetchImpl=fetch,now=Date.now}={}) {
  const cache=new Map(),pending=new Map();
  return async function archive(venue,product) {
    const key=markets.get(JSON.stringify([venue,product]));
    if(!key)return {status:"not_collected",rows:[],intervalMs:INTERVAL,horizonMs:HORIZON};
    const present=cache.get(key);
    if(present&&now()-present.at<60000)return present.value;
    if(pending.has(key))return pending.get(key);
    const task=(async()=>{
      let value;
      try{
        const url="https://raw.githubusercontent.com/surenbaghdasaryan007-source/market-pulse/depth-archive-data/"+key+".json";
        const r=await fetchImpl(url,{signal:AbortSignal.timeout(5000),headers:{accept:"application/json"}});
        if(r.status===404)value={status:"warming",rows:[]};
        else {
          if(!r.ok)throw Error("archive");
          const body=await r.json();
          if(body.venue!==venue||body.product!==product||!Array.isArray(body.rows))throw Error("archive");
          const rows=trim(body.rows,now());
          value={status:rows.length?"ok":"warming",rows};
        }
      }catch{
        value={status:"unavailable",rows:trim(present?.value.rows,now())};
      }
      Object.assign(value,{intervalMs:INTERVAL,horizonMs:HORIZON});
      cache.set(key,{at:now(),value});
      return value;
    })().finally(()=>pending.delete(key));
    pending.set(key,task);
    return task;
  };
}
module.exports={HORIZON,INTERVAL,MARKETS,LEGACY,id,snapshot,trim,createArchive,archive:createArchive()};
