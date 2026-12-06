"use strict";
const {refreshMarkets}=require("./universe");
const normalize=value=>String(value??"").trim().toUpperCase().replace(/[\s/_-]+/g,"");
const quoteTail=/(USDT|USDC|USD|EUR|BTC|ETH)$/;
function findPairs(rows,query) {
  const q=normalize(query).slice(0,60);
  if(q.length<2)return {match:"none",rows:[]};
  const markets=[...rows];
  const hits=predicate=>markets.filter(predicate).slice(0,8).map(({raw,base,quote})=>({raw,base,quote}));
  const exact=hits(m=>normalize(m.raw)===q || normalize(m.base)+normalize(m.quote)===q);
  if(exact.length)return {match:"exact",rows:exact};
  const base=hits(m=>normalize(m.base)===q);
  if(base.length)return {match:"base",rows:base};
  const alternate=q.match(quoteTail);
  const guessed=alternate && hits(m=>normalize(m.base)===q.slice(0,-alternate[1].length));
  if(guessed?.length)return {match:"alternate-quote",rows:guessed};
  return {match:"none",rows:[]};
}
async function searchPairs(venue,query) {
  const state=await refreshMarkets(venue);
  const {markets}=state;
  return {
    ...findPairs(markets.rows.values(),query),
    status:markets.error?(markets.at?"stale":"offline"):"ok",
  };
}
module.exports={findPairs,searchPairs};
