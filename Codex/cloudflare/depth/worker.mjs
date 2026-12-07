import depth from "../../exchanges/depth-sample.js";
import {batchSize,rotate,readRotation,isPilot,VENUES,validProduct,ROTATION_WINDOW} from "./rotation.mjs";

const {sample,CLOUD_MARKETS} = depth;
const MINUTE=60_000, WINDOW=360*MINUTE, KEEP=24*60*MINUTE;
const headers={"Cache-Control":"no-store"};
const json=(body,status=200)=>Response.json(body,{status,headers});

export async function collect(db,scheduledAt,{observe=sample,now=Date.now}={}) {
  const slot=Math.floor(scheduledAt/MINUTE)*MINUTE;
  if(!Number.isSafeInteger(slot)||scheduledAt>now()+1000||slot<now()-2*MINUTE)return 0;
  const written=await Promise.allSettled(CLOUD_MARKETS.map(async ([venue,product])=>{
    const row=await observe(venue,product);
    if(row.time<slot-30_000||row.time>now()+1000||row.time>=slot+MINUTE)
      throw new Error("Snapshot outside collection slot");
    await db.prepare("INSERT OR IGNORE INTO depth (venue,product,slot,observed,payload) VALUES (?,?,?,?,?)")
      .bind(venue,product,slot,row.time,JSON.stringify(row)).run();
  }));
  // Hourly bounded cleanup; the primary key and age index avoid full scans.
  if(slot%3_600_000===0)await db.prepare("DELETE FROM depth WHERE slot < ?").bind(slot-KEEP).run();
  for(let i=0;i<written.length;i++)if(written[i].status==="rejected")
    console.warn("Depth collection unavailable",...CLOUD_MARKETS[i]);
  return written.filter(x=>x.status==="fulfilled").length;
}

export async function read(request,env,now=Date.now) {
  const url=new URL(request.url);
  if(request.method!=="GET"||url.pathname!=="/v1/depth")return json({error:"Not found"},404);
  if(!env.ARCHIVE_READ_TOKEN||request.headers.get("Authorization")!=="Bearer "+env.ARCHIVE_READ_TOKEN)
    return json({error:"Not authorized"},401);
  const venue=url.searchParams.get("venue"),product=url.searchParams.get("product");
  const fast=isPilot(venue,product);
  if(!fast&&(!VENUES.includes(venue)||!validProduct(product)||env.ROTATION_ENABLED!=="1"))
    return json({error:"Market is not collected"},404);
  const at=now();
  try {
    if(!fast)return json({version:1,venue,product,mode:"rotation",intervalMs:null,horizonMs:ROTATION_WINDOW,rows:await readRotation(env.DB,venue,product,at)});
    const {results}=await env.DB.prepare("SELECT payload FROM depth WHERE venue=? AND product=? AND slot>=? AND slot<=? ORDER BY slot DESC LIMIT 361")
      .bind(venue,product,at-WINDOW-MINUTE,at).all();
    const rows=results.map(r=>JSON.parse(r.payload)).filter(r=>r.time>=at-WINDOW&&r.time<=at+1000).sort((a,b)=>a.time-b.time);
    return json({version:1,venue,product,intervalMs:MINUTE,rows});
  } catch {
    return json({error:"Archive temporarily unavailable"},503);
  }
}
export default {
  fetch: (request,env)=>read(request,env),
  scheduled: (controller,env,ctx)=>{
    ctx.waitUntil(collect(env.DB,controller.scheduledTime).then(count=>{
      if(!count)throw new Error("No priority snapshots collected");
    }));
    if(env.ROTATION_ENABLED==="1")ctx.waitUntil(rotate(env.DB,controller.scheduledTime,{limit:batchSize(env.ROTATION_BATCH)}).then(result=>{
      if(result)console.log("Depth rotation",result);
    }));
  },
};
