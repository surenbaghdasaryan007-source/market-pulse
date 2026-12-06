"use strict";
const universe = require("./universe");
const {venues} = require("./adapters");
const {urls} = require("./streams");
const {L2} = require("./live-depth");
const fundingHistory = new Set(["gate:perp","bybit:perp","hyperliquid:perp","okx:perp","bitget:perp"]);
const oiHistory = new Set(["gate:perp","bybit:perp"]);
const field = {
  currentFunding:["funding"], openInterest:["oiBase","oiNative"], mark:["mark"], index:["index"], turnover:["volume"],
};
function observed(cache,now) {
  if(!cache.at) return cache.error?"unavailable":"not_checked";
  if(cache.error || now-cache.at>=120000) return "stale";
  return "available";
}
function wsBook(key) {
  if(key.startsWith("bybit:"))return "top-1";
  if (key.startsWith("gate:"))return "sequence-checked L2";
  if (key==="kraken:spot")return "checksum L2";
  if (key==="hyperliquid:perp")return "L2 snapshots";
  if (key.startsWith("bingx:"))return "top-10 snapshots";
  if (key.startsWith("okx:") || key.startsWith("bitget:"))return "top-5 snapshots";
  if (key==="binance:spot")return "sequence-checked L2 · fallback top-20";
  return null;
}
function capabilities(now=Date.now()) {
  return {
    at:now, note:"Capability means implemented, not live. Catalog and tickers reflect only last actual cache results.",
    rows:Object.entries(venues).map(([key,adapter])=>{
      const {markets,quotes}=universe.venue(key);
      const marketState=!markets.at ? (markets.error?"unavailable":"not_checked") :
        markets.error || now-markets.at>=900000 ? "stale":"available";
      const observedFields=Object.fromEntries(Object.keys(field).map(name=>[name,0]));
      if(observed(quotes,now)==="available")for(const r of quotes.rows.values()) {
        for(const [name,keys] of Object.entries(field)) if(keys.some(k=>Number.isFinite(r[k])))observedFields[name]++;
      }
      return {
        key, market:adapter.type, exactListings:markets.at?markets.rows.size:null,
        marketTime:markets.at||null, quoteTime:quotes.at||null, marketState, quoteState:observed(quotes,now),
        errors:[markets.error,quotes.error].filter(Boolean),
        rest:{catalog:true,tickers:true,candles:true,depth:true,trades:true,fundingHistory:fundingHistory.has(key),oiHistory:oiHistory.has(key),longShortRatio:false},
        ws:{trades:!!urls[key],book:wsBook(key),liquidations:key==="bybit:perp",tickers:false},
        liveBookUI:L2.has(key),
        observedTickerFields:observed(quotes,now)==="available"?observedFields:null,
      };
    }),
  };
}
module.exports={capabilities,wsBook};
