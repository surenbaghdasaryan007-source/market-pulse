"use strict";
const fs=require("node:fs/promises"),path=require("node:path");
const {venues}=require("../exchanges/adapters");
const {VENUES,validProduct}=require("../exchanges/depth-native-sample");
function manifest(venue,list) {
  const rows=new Map();
  for(const row of list)if(validProduct(row.raw))
    rows.set(row.raw,Number.isFinite(row.multiplier)&&row.multiplier>0?row.multiplier:null);
  return {version:1,venue,rows:[...rows].sort(([a],[b])=>a<b?-1:a>b?1:0)};
}
async function productionList(venue,fetchImpl=fetch) {
  const base="https://market-pulse-o3i2.onrender.com/api/lab/universe";
  async function get(offset) {
    const response=await fetchImpl(base+"?"+new URLSearchParams({venue,offset,limit:75,sort:"new"}),
      {signal:AbortSignal.timeout(20000),redirect:"error"});
    if(!response.ok)throw Error("Catalog HTTP "+response.status);
    const r=await response.json();
    if(r.key!==venue||r.offset!==offset||r.limit!==75||!Array.isArray(r.rows)||!r.rows.length||
      !Number.isSafeInteger(r.total)||r.total>12000||!r.marketTime||Date.now()-r.marketTime>30*60000)
      throw Error("Catalog incomplete or stale");
    return r;
  }
  const first=await get(0), rows=[...first.rows];
  for(let offset=75;offset<first.total;offset+=300){
    const pages=await Promise.all(Array.from({length:4},(_,i)=>offset+75*i).filter(i=>i<first.total).map(get));
    for(const r of pages){
      if(r.total!==first.total||r.marketTime!==first.marketTime)throw Error("Catalog changed during paging");
      rows.push(...r.rows);
    }
  }
  if(new Set(rows.map(r=>r.raw)).size!==first.total)throw Error("Missing products in catalog");
  return rows;
}
async function collect(dir,adapters=venues,fallback=productionList) {
  await fs.mkdir(dir,{recursive:true});
  for(let i=0;i<VENUES.length;i+=3)await Promise.all(VENUES.slice(i,i+3).map(async venue=>{
    try{
      let list;
      try{list=await adapters[venue].getMarkets();if(!list.length)throw Error("Empty provider");}
      catch{list=await fallback(venue);}
      const data=manifest(venue,list);
      if(!data.rows.length)throw Error("Empty catalog");
      if(data.rows.length!==new Set(list.map(r=>r.raw)).size)
        throw Error("Catalog has unrecognized product identifiers");
      await fs.writeFile(path.join(dir,venue.replace(":","-")+".json"),JSON.stringify(data)+"\n");
      console.log(venue,data.rows.length);
    }catch(e){console.warn(venue,"catalog unavailable; keeping last verified file:",e.message);}
  }));
}
if(require.main===module)collect(process.argv[2]).then(async()=>{
  try{await require("./save-trade-heartbeat").save(process.argv[2]);}
  catch(e){console.warn("Trade heartbeat skipped:",e.message);}
}).catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={manifest,collect,productionList};
