"use strict";
const fs=require("node:fs/promises"),path=require("node:path");
async function save(dir){
  const res=await fetch("https://market-pulse-o3i2.onrender.com/api/lab/trade-heartbeat",{signal:AbortSignal.timeout(30000)});
  if(!res.ok)throw Error("HTTP "+res.status);
  const {boot,seen}=await res.json();
  if(!Number.isSafeInteger(boot)||!Number.isSafeInteger(seen)||boot>seen||Math.abs(seen-Date.now())>120000)throw Error("Invalid server checkpoint");
  const file=path.join(dir,"trade-heartbeats.json");
  let list=[];
  try{list=JSON.parse(await fs.readFile(file,"utf8"));}catch(e){if(e.code!=="ENOENT")throw e;}
  const existing=list.find(r=>r.boot===boot);
  if(existing)existing.seen=Math.max(existing.seen,seen);
  else list.push({boot,seen});
  await fs.writeFile(file,JSON.stringify(list.sort((a,b)=>a.boot-b.boot).slice(-180))+"\n");
}
module.exports={save};
