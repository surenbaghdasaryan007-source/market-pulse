"use strict";
const fs=require("node:fs/promises"),path=require("node:path");
const {MARKETS,id,snapshot,trim}=require("../exchanges/depth-archive");

async function sample(venue,product) {
  const hyper=venue==="hyperliquid:perp";
  const endpoint=hyper ? "https://api.hyperliquid.xyz/info" : "https://api.kraken.com/0/public/Depth?"+new URLSearchParams({pair:product,count:10});
  const r=await fetch(endpoint,{
    ...(hyper ? {method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({type:"l2Book",coin:product})} : {}),
    signal:AbortSignal.timeout(10000),
  });
  if(!r.ok)throw Error("HTTP "+r.status);
  const d=await r.json();
  if(hyper&&(d.coin!==product||!d.levels?.length))throw Error("Unexpected product");
  const b=hyper?d.levels[0]:d.result?.[product]?.bids, a=hyper?d.levels[1]:d.result?.[product]?.asks;
  const levels=(rows)=>rows?.map(l=>({price:Number(hyper?l.px:l[0]),size:Number(hyper?l.sz:l[1])}));
  const time=hyper?Number(d.time):Date.now(); // Kraken timestamps are per level, not the snapshot.
  if(Date.now()-time>30000||time>Date.now()+1000)throw Error("Stale snapshot");
  const result=snapshot(time,levels(b),levels(a));
  if(!result)throw Error("Invalid book");
  return result;
}
async function run(dir) {
  await fs.mkdir(dir,{recursive:true});
  let saved=0;
  for(let i=0;i<MARKETS.length;i+=3) await Promise.all(MARKETS.slice(i,i+3).map(async ([venue,product])=>{
    const file=path.join(dir,id(venue,product)+".json");
    try{
      const row=await sample(venue,product);
      let existing=[];
      try{const d=JSON.parse(await fs.readFile(file,"utf8"));if(d.venue===venue&&d.product===product)existing=d.rows;}catch(e){if(e.code!=="ENOENT")throw e;}
      const rows=trim([...existing,row],Date.now());
      await fs.writeFile(file,JSON.stringify({version:1,venue,product,rows})+"\n");
      saved++;
      console.log(venue,product,rows.length+" snapshots");
    }catch(e){console.error(venue,product,e.message);}
  }));
  if(!saved)throw Error("No market samples collected");
}
if(require.main===module){
  if(!process.argv[2]) throw Error("Specify the output directory");
  run(process.argv[2]).catch(e=>{console.error(e.message);process.exitCode=1;});
}
module.exports={sample,run};
