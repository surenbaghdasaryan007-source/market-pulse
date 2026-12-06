"use strict";
const {request} = require("../data-hub");
// Both public hostnames are documented for Bybit global mainnet. The
// documented alternative also serves the same public market data.
const BYBIT_MARKET="https://api.bytick.com/v5/market/";
function bybitRows(d,category) {
  if (d?.retCode!==0) throw Error("Bybit: "+(d?.retMsg||"ответ не получен"));
  if (d.result?.category!==category || !Array.isArray(d.result.list))
    throw Error("Bybit: неожиданный рынок или формат ответа");
  return d.result.list;
}
async function bybitCatalog(category,load=request) {
  if (!["spot","linear"].includes(category)) throw Error("Некорректный рынок Bybit");
  const seen=new Set(), all=new Map();
  let cursor="";
  for (let page=0;page<12;page++) {
    const params=new URLSearchParams({category});
    // Bybit Spot does not use cursor pagination.
    if(category==="linear"){
      params.set("limit","1000");
      if(cursor)params.set("cursor",cursor);
    }
    const d=await load(BYBIT_MARKET+"instruments-info?"+params);
    for(const row of bybitRows(d,category))if(row?.symbol)all.set(row.symbol,row);
    const next=d.result.nextPageCursor;
    if(category==="spot" || !next)return [...all.values()];
    if(typeof next!=="string" || next.length>1000 || seen.has(next))throw Error("Bybit: ошибочный курсор каталога");
    seen.add(next);cursor=next;
  }
  throw Error("Bybit: превышен предел страниц каталога");
}
module.exports={BYBIT_MARKET,bybitCatalog,bybitRows};
