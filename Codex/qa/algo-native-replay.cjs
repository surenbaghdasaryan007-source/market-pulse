"use strict";
// Diagnostic replay of an exchange's recent real tape. No ground-truth labels:
// counts below measure throughput and detector output, never precision/recall.
const {performance}=require("node:perf_hooks");
const {refreshMarkets}=require("../exchanges/universe");
const {tape}=require("../exchanges/tape");
const {createDetector}=require("../exchanges/detector");
const examples=[["kraken:spot","XXBTZUSD"],["gate:perp","BTC_USDT"],["binance:spot","BTCUSDT"]];
async function replay(venue,product) {
  const [exchange,type]=venue.split(":");
  const [u,d]=await Promise.all([refreshMarkets(venue),tape(venue,product)]);
  const m=u.markets.rows.get(product);
  if(!m)throw Error("Exact product unavailable");
  const seen=new Map(),start=performance.now();
  const detector=createDetector({...m,exchange,type},e=>seen.set(e.id,e.type));
  for(const trade of d.rows)detector.trade(trade);
  const stats=detector.stats();
  return {venue,product,sourceCount:d.rows.length,accepted:stats.received,
    sourceSpanMs:d.rows.length>1?d.rows.at(-1).time-d.rows[0].time:null,
    replayMs:Number((performance.now()-start).toFixed(2)),events:[...seen.values()],labelsAvailable:false};
}
(async()=>{
  for(const row of examples){
    try{console.log(JSON.stringify(await replay(...row)));}
    catch(e){console.log(JSON.stringify({venue:row[0],product:row[1],error:e.message}));}
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
