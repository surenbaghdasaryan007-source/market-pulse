import depth from "../../exchanges/depth-sample.js";
import native from "../../exchanges/depth-native-sample.js";
import {batchSize,rotate,readRotation,isPilot,VENUES,validProduct,ROTATION_WINDOW} from "./rotation.mjs";

const {CLOUD_MARKETS,ZEC_MARKETS} = depth;
const MINUTE=60_000, WINDOW=360*MINUTE, KEEP=24*60*MINUTE;
const headers={"Cache-Control":"no-store"};
const json=(body,status=200)=>Response.json(body,{status,headers});

// Allocate ZEC observations from the configured rotation budget. Even a
// one-request budget retains a catalog turn, and both control pairs keep their cadence.
export function allocation(limit,slot){
  if(limit>=3)return {zec:ZEC_MARKETS,rotation:limit-2};
  const phase=Math.floor(slot/MINUTE)%3;
  if(phase===2)return {zec:[],rotation:limit};
  return {zec:[ZEC_MARKETS[phase]],rotation:limit-1};
}
export async function collect(db,scheduledAt,{markets=CLOUD_MARKETS,observe=(v,p)=>native.sampleMarket(v,p,1),now=Date.now}={}) {
  const slot=Math.floor(scheduledAt/MINUTE)*MINUTE;
  if(!Number.isSafeInteger(slot)||scheduledAt>now()+1000||slot<now()-2*MINUTE)return 0;
  const written=await Promise.allSettled(markets.map(async ([venue,product])=>{
    const row=await observe(venue,product);
    if(row.time<slot-30_000||row.time>now()+1000||row.time>=slot+MINUTE)
      throw new Error("Snapshot outside collection slot");
    const write=await db.prepare("INSERT OR IGNORE INTO depth (venue,product,slot,observed,payload) VALUES (?,?,?,?,?)")
      .bind(venue,product,slot,row.time,JSON.stringify(row)).run();
    if(write.success===false)throw Error("D1 insert failed");
    return Number(write.meta?.changes??write.changes);
  }));
  // Hourly bounded cleanup; the primary key and age index avoid full scans.
  if(slot%3_600_000===0)await db.prepare("DELETE FROM depth WHERE slot < ?").bind(slot-KEEP).run();
  for(let i=0;i<written.length;i++)if(written[i].status==="rejected")
    console.warn("Depth collection unavailable",...markets[i],String(written[i].reason?.message).slice(0,140));
  if(written.every(x=>x.status==="rejected"))throw Error("No priority archive writes succeeded");
  return written.filter(x=>x.status==="fulfilled"&&x.value===1).length;
}

export async function read(request,env,now=Date.now) {
  const url=new URL(request.url);
  if(request.method!=="GET"||url.pathname!=="/v1/depth")return json({error:"Not found"},404);
  if(!env.ARCHIVE_READ_TOKEN||request.headers.get("Authorization")!=="Bearer "+env.ARCHIVE_READ_TOKEN)
    return json({error:"Not authorized"},401);
  const venue=url.searchParams.get("venue"),product=url.searchParams.get("product");
  const tracked=ZEC_MARKETS.some(([v,p])=>v===venue&&p===product);
  const fast=isPilot(venue,product)||(env.ROTATION_ENABLED==="1"&&tracked&&url.searchParams.get("priority")==="1");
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
    const {zec,rotation}=env.ROTATION_ENABLED==="1"
      ?allocation(batchSize(env.ROTATION_BATCH),controller.scheduledTime):{zec:[],rotation:0};
    ctx.waitUntil(collect(env.DB,controller.scheduledTime,{markets:[...CLOUD_MARKETS,...zec]}).then(written=>{
      console.log("Depth priority", {attempted:CLOUD_MARKETS.length+zec.length,written});
    }));
    if(rotation)ctx.waitUntil(rotate(env.DB,controller.scheduledTime,{limit:rotation}).then(result=>{
      if(result)console.log("Depth rotation",result);
    }));
  },
};
