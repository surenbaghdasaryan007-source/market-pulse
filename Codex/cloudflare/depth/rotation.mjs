import native from "../../exchanges/depth-native-sample.js";
import base from "../../exchanges/depth-sample.js";
const {VENUES,validProduct,sampleMarket}=native;
const mins=60_000, group=360*mins;
export const ROTATION_WINDOW=8*group;
const seeded=typeof __ARCHIVE_CATALOG_SEED__==="undefined"?{}:__ARCHIVE_CATALOG_SEED__;
async function seedFor(venue) {
  const encoded=seeded[venue];
  if(!encoded)return null;
  const bytes=Uint8Array.from(atob(encoded),x=>x.charCodeAt(0));
  const plain=new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(plain).json();
}
const dataRoot="https://raw.githubusercontent.com/surenbaghdasaryan007-source/market-pulse/depth-universe-data/";
const pilot=new Set(base.CLOUD_MARKETS.map(([v,p])=>v+"\n"+p));
export const isPilot=(venue,product)=>pilot.has(venue+"\n"+product);
export function batchSize(value) {
  return /^\d+$/.test(value)&&Number(value)>0 ? Math.min(36,Number(value)) : 12;
}
export function select(rowset,venue,last,limit) {
  if(rowset?.version!==1||rowset.venue!==venue||!Array.isArray(rowset.rows)||rowset.rows.length>12000)
    throw Error("Unknown catalog");
  // Catalog is sorted in code point order, not locale order. A listing added
  // behind the current cursor is picked up on the next sweep.
  let lo=0,hi=rowset.rows.length;
  while(lo<hi){const m=(lo+hi)>>1;if(rowset.rows[m]?.[0]<=last)lo=m+1;else hi=m;}
  const chosen=[];
  let pos=lo;
  while(pos<rowset.rows.length&&chosen.length<limit){
    const [raw,multiplier]=rowset.rows[pos++];
    if(!validProduct(raw)||raw<=last||(pos-1>lo&&raw<=rowset.rows[pos-2]?.[0]))throw Error("Catalog order invalid");
    if(!isPilot(venue,raw)&&!base.ZEC_MARKETS.some(([v,p])=>v===venue&&p===raw))chosen.push([raw,multiplier]);
  }
  return {chosen,after:pos>=rowset.rows.length?null:rowset.rows[pos-1][0]};
}
export async function rotate(db,scheduledAt,{limit=12,fetchImpl=fetch,observe=sampleMarket,now=Date.now}={}) {
  const slot=Math.floor(scheduledAt/mins)*mins;
  if(!Number.isSafeInteger(slot)||scheduledAt>now()+1000||slot<now()-2*mins)return null;
  const {results}=await db.prepare("SELECT name,venue_index,product,slot,round,done FROM universe_cursor").all();
  const cursors=new Map(results.map(r=>[r.name,r])),global=cursors.get("depth");
  if(global?.slot>=slot)return null;
  const start=Number.isInteger(global?.venue_index)&&VENUES[global.venue_index]?global.venue_index:0;
  let round=global?.round??0,i=-1;
  for(let offset=0;offset<VENUES.length;offset++){
    const candidate=(start+offset)%VENUES.length,last=cursors.get(VENUES[candidate]);
    if(last?.round!==round||!last?.done){i=candidate;break;}
  }
  if(i<0){i=start;round++;}
  const venue=VENUES[i],state=cursors.get(venue),last=state?.round===round&&validProduct(state.product)?state.product:"";
  let page={chosen:[],after:null};
  let manifestStatus="ok";
  try {
    const r=await fetchImpl(dataRoot+venue.replace(":","-")+".json",{signal:AbortSignal.timeout(5000),redirect:"error"});
    if(!r.ok)throw Error("Catalog HTTP "+r.status);
    page=select(await r.json(),venue,last,batchSize(String(limit)));
  }catch(e){
    console.warn("Depth catalog read",venue,String(e?.message??e).slice(0,120));
    manifestStatus="unavailable";
    try{
      const fallback=await seedFor(venue);
      if(fallback){page=select(fallback,venue,last,batchSize(String(limit)));manifestStatus="seed";}
    }catch{}
  }
  const commands=[],counts={venue,attempted:page.chosen.length,written:0,failed:0,manifestStatus};
  for(let j=0;j<page.chosen.length;j+=6){
    await Promise.all(page.chosen.slice(j,j+6).map(async ([product,multiplier])=>{
      try {
        const row=await observe(venue,product,multiplier,{fetchImpl,now});
        if(row.time<slot-30_000||row.time>now()+1000||row.time>=slot+mins)throw Error("Snapshot outside slot");
        commands.push(db.prepare("INSERT INTO universe_depth(venue,product,bucket,slot,observed,payload) VALUES(?,?,?,?,?,?) ON CONFLICT(venue,product,bucket) DO UPDATE SET slot=excluded.slot,observed=excluded.observed,payload=excluded.payload WHERE excluded.slot>universe_depth.slot")
          .bind(venue,product,Math.floor(slot/group)%8,slot,row.time,JSON.stringify(row)));
        counts.written++;
      }catch(e){counts.failed++;if(!counts.error)counts.error=String(e?.message??e).slice(0,100);}
    }));
  }
  const update="INSERT INTO universe_cursor(name,venue_index,product,slot,round,done) VALUES(?,?,?,?,?,?) ON CONFLICT(name) DO UPDATE SET venue_index=excluded.venue_index,product=excluded.product,slot=excluded.slot,round=excluded.round,done=excluded.done WHERE excluded.slot>universe_cursor.slot";
  commands.push(db.prepare(update).bind("depth",(i+1)%VENUES.length,"",slot,round,0),
    db.prepare(update).bind(venue,i,page.after??"",slot,round,Number(page.after===null)));
  await db.batch(commands);
  return counts;
}
export async function readRotation(db,venue,product,at) {
  const {results}=await db.prepare("SELECT payload FROM universe_depth WHERE venue=? AND product=? AND slot>=? AND slot<=? ORDER BY observed")
    .bind(venue,product,at-ROTATION_WINDOW-mins,at).all();
  return results.map(x=>JSON.parse(x.payload)).filter(r=>r.time>=at-ROTATION_WINDOW&&r.time<=at+1000);
}
export {VENUES,validProduct};
