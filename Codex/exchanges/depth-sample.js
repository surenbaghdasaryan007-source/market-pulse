"use strict";
const CLOUD_MARKETS=Object.freeze([Object.freeze(["hyperliquid:perp","BTC"]),Object.freeze(["kraken:spot","STRKEUR"])]);
const ZEC_MARKETS=Object.freeze([Object.freeze(["binance:spot","ZECUSDT"]),Object.freeze(["bingx:spot","ZEC-USDT"])]);
const levels = (rows,descending) => {
  if(!Array.isArray(rows)) return [];
  return rows.filter(x=>Number.isFinite(x?.price)&&x.price>0&&Number.isFinite(x?.size)&&x.size>0)
    .sort((a,b)=>(descending?-1:1)*(a.price-b.price)).slice(0,10).map(({price,size})=>({price,size}));
};
function snapshot(time,b,a) {
  const bids=levels(b,true),asks=levels(a,false);
  const unique = rows => rows.every((row,i)=>!i||row.price!==rows[i-1].price);
  if(!Number.isSafeInteger(time)||time<1||!bids.length||!asks.length||!unique(bids)||!unique(asks)||
     bids[0].price>=asks[0].price)return null;
  return {time,bids,asks,mid:(bids[0].price+asks[0].price)/2};
}
async function sample(venue,product,{fetchImpl=fetch,now=Date.now}={}) {
  const hyper=venue==="hyperliquid:perp";
  const endpoint=hyper ? "https://api.hyperliquid.xyz/info" : "https://api.kraken.com/0/public/Depth?"+new URLSearchParams({pair:product,count:10});
  const r=await fetchImpl(endpoint,{
    ...(hyper ? {method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({type:"l2Book",coin:product})} : {}),
    signal:AbortSignal.timeout(10000),
  });
  if(!r.ok)throw Error("HTTP "+r.status);
  const d=await r.json();
  if(hyper?(d.coin!==product||!d.levels?.length):(!Array.isArray(d.error)||d.error.length||!d.result?.[product]))throw Error("Unexpected product");
  const b=hyper?d.levels[0]:d.result?.[product]?.bids, a=hyper?d.levels[1]:d.result?.[product]?.asks;
  const levels=(rows)=>rows?.map(l=>({price:Number(hyper?l.px:l[0]),size:Number(hyper?l.sz:l[1])}));
  const time=hyper?Number(d.time):now(); // Kraken timestamps are per level, not the snapshot.
  if(now()-time>30000||time>now()+1000)throw Error("Stale snapshot");
  const result=snapshot(time,levels(b),levels(a));
  if(!result)throw Error("Invalid book");
  return result;
}
module.exports={snapshot,sample,CLOUD_MARKETS,ZEC_MARKETS};
