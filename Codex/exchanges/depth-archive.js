"use strict";
const HORIZON = 6 * 60 * 60 * 1000, INTERVAL = 10 * 60 * 1000, LOCAL_TICK = 2 * 60 * 1000, BATCH = 3;
const LEGACY = {
  kraken: {BTC:"XXBTZUSD",ETH:"XETHZUSD",SOL:"SOLUSD",XRP:"XXRPZUSD",DOGE:"XDGUSD"},
  hyperliquid:{BTC:"BTC",ETH:"ETH",SOL:"SOL",XRP:"XRP",DOGE:"DOGE"}
};
const MARKETS = [
  ...Object.values(LEGACY.kraken).map(product=>["kraken:spot",product]),
  ...["STRKEUR","ALGOUSD","VVVUSD"].map(product=>["kraken:spot",product]),
  ...Object.values(LEGACY.hyperliquid).map(product=>["hyperliquid:perp",product]),
];
const LOCAL_INTERVAL = Math.ceil(MARKETS.length / BATCH) * LOCAL_TICK;
const MAX_LOCAL_ROWS = Math.ceil(HORIZON / (Math.floor(MARKETS.length / BATCH) * LOCAL_TICK)) + 2;
const FIRST = [["hyperliquid:perp","BTC"],["kraken:spot","STRKEUR"],["kraken:spot","XXBTZUSD"]];
const preferred = new Set(FIRST.map(row=>JSON.stringify(row)));
const rotation = [...FIRST,...MARKETS.filter(row=>!preferred.has(JSON.stringify(row)))];
const id=(venue,product)=>venue.replace(":","-")+"_"+product;
const markets=new Map(MARKETS.map(([venue,product])=>[JSON.stringify([venue,product]),id(venue,product)]));
const {snapshot, CLOUD_MARKETS}=require("./depth-sample");
function trim(rows,now,limit=60) {
  if(!Array.isArray(rows)) return [];
  const entries=new Map();
  for(const x of rows.slice(-Math.max(100,limit))) {
    const s=snapshot(x?.time,x?.bids,x?.asks);
    if(s&&s.time>=now-HORIZON&&s.time<=now+1000)entries.set(s.time,s);
  }
  return [...entries.values()].sort((a,b)=>a.time-b.time).slice(-limit);
}
// Use the same exact public endpoints as the existing durable collection
// workflow. Resolve lazily to keep that script's original import acyclic.
const sampleOfficial = (...args) => require("../scripts/collect-depth-archive").sample(...args);

function createArchiveSampler({sample=sampleOfficial,now=Date.now,concurrency=3,
  intervalMs=LOCAL_TICK,startDelayMs=8000,schedule=setTimeout,cancel=clearTimeout}={}) {
  const held=new Map(), wave=Math.max(1,Math.min(3,Math.floor(concurrency)||1));
  const cadence=Math.max(LOCAL_TICK,Number.isFinite(intervalMs)?intervalMs:LOCAL_TICK);
  let active=false, generation=0, timer=null, busy=null, cursor=0;
  function collect(targets=MARKETS) {
    if(busy)return busy;
    const epoch=generation;
    const task=(async()=>{
      let observed=0;
      for(let i=0;i<targets.length && epoch===generation;i+=wave) {
        await Promise.all(targets.slice(i,i+wave).map(async ([venue,product])=>{
          const key=id(venue,product), at=now(), previous=held.get(key);
          const state={rows:(previous?.rows||[]).filter(r=>r.time>=at-HORIZON),
            lastAttemptAt:at,status:"unavailable"};
          try {
            const r=await sample(venue,product), ended=now();
            if(epoch!==generation)return;
            if((r?.venue!=null && r.venue!==venue)||(r?.product!=null && r.product!==product))throw Error("Wrong instrument");
            const observedBook=snapshot(r?.time,r?.bids,r?.asks);
            if(!observedBook || observedBook.time<ended-30_000 || observedBook.time>ended+1000)throw Error("Stale observation");
            const tail=state.rows.at(-1);
            if(!tail || observedBook.time>tail.time)state.rows.push(observedBook);
            state.rows=state.rows.slice(-MAX_LOCAL_ROWS);
            state.status="ok";
            observed++;
          }catch{}
          if(epoch===generation)held.set(key,state);
        }));
      }
      return observed;
    })().finally(()=>{if(busy===task)busy=null;});
    busy=task;
    return task;
  }
  function arm(delay,epoch) {
    timer=schedule(async()=>{
      if(!active||epoch!==generation)return;
      const start=now();
      const batch=Array.from({length:BATCH},()=>rotation[cursor++%rotation.length]);
      await collect(batch);
      if(active&&epoch===generation)arm(Math.max(1000,cadence-(now()-start)),epoch);
    },delay);
    timer?.unref?.();
  }
  function start() {
    if(active)return;
    active=true;
    cursor=0;
    ++generation;
    arm(Math.max(0,Math.min(30000,startDelayMs)),generation);
  }
  function stop() {
    if(active||busy)++generation;
    active=false;
    cancel(timer);
    timer=null;
  }
  function read(venue,product,at=now()) {
    const key=markets.get(JSON.stringify([venue,product])), state=key&&held.get(key);
    return {rows:(state?.rows||[]).filter(r=>r.time>=at-HORIZON&&r.time<=at+1000),
      active,status:!active?"dormant":state?.status||"warming",lastAttemptAt:state?.lastAttemptAt||null,
      intervalMs:cadence*Math.ceil(rotation.length/BATCH)};
  }
  return {start,stop,collect,read};
}

function coverage(rows,now) {
  const from=now-HORIZON,to=now,oldest=rows[0]?.time??null,latest=rows.at(-1)?.time??null;
  let interior=0;
  for(let i=1;i<rows.length;i++)interior=Math.max(interior,rows[i].time-rows[i-1].time);
  const leading=oldest===null?HORIZON:Math.max(0,oldest-from), trailing=latest===null?HORIZON:Math.max(0,now-latest);
  const bins=new Set(rows.filter(r=>r.time>=from&&r.time<=to).map(r=>
    Math.min(HORIZON/INTERVAL-1,Math.floor((r.time-from)/INTERVAL))));
  return {from,to,oldestAt:oldest,latestAt:latest,latestAgeMs:latest===null?null:trailing,
    observedWindowMs:oldest===null?0:latest-oldest,maxGapMs:Math.max(leading,trailing,interior),
    maxInteriorGapMs:interior,leadingGapMs:leading,trailingGapMs:trailing,
    binsWithObservation:bins.size,totalBins:HORIZON/INTERVAL,binMs:INTERVAL};
}

function createArchive({fetchImpl=fetch,now=Date.now,local,
  cloudUrl=process.env.MP_DEPTH_CLOUD_URL,cloudToken=process.env.MP_DEPTH_CLOUD_TOKEN}={}) {
  let endpoint;
  try {const u=new URL(cloudUrl);if(u.protocol==="https:"&&u.hostname.endsWith(".workers.dev")&&!u.username&&!u.password)endpoint=new URL("/v1/depth",u);}
  catch {}
  const cloudMarkets=new Set(CLOUD_MARKETS.map(([v,p])=>id(v,p)));
  const cloudCache=new Map(),cloudPending=new Map();
  function cloud(key,venue,product) {
    if(!endpoint||!cloudToken||!cloudMarkets.has(key))return null;
    const previous=cloudCache.get(key);
    if(previous&&now()-previous.at<45_000)return previous;
    if(cloudPending.has(key))return cloudPending.get(key);
    const task=(async()=>{
      const url=new URL(endpoint);
      url.search=new URLSearchParams({venue,product});
      let value;
      try {
        const r=await fetchImpl(url.toString(),{signal:AbortSignal.timeout(3500),redirect:"error",
          headers:{authorization:"Bearer "+cloudToken,accept:"application/json"}});
        if(!r.ok)throw Error("archive");
        const body=await r.json();
        if(body.version!==1||body.venue!==venue||body.product!==product||body.intervalMs!==60000||!Array.isArray(body.rows)||body.rows.length>361)
          throw Error("archive");
        const rows=trim(body.rows,now(),361);
        value={status:rows.length?"ok":"warming",rows,lastReadAt:now()};
      } catch {
        const rows=trim(previous?.rows,now(),361);
        value={status:rows.length?"stale":"unavailable",rows,lastReadAt:previous?.lastReadAt??null};
      }
      value.at=now();
      cloudCache.set(key,value);
      return value;
    })().finally(()=>cloudPending.delete(key));
    cloudPending.set(key,task);
    return task;
  }
  const cache=new Map(),pending=new Map();
  async function durable(key,venue,product) {
    const present=cache.get(key);
    if(present&&now()-present.at<60000)return present;
    if(pending.has(key))return pending.get(key);
    const task=(async()=>{
      let value;
      try{
        const url="https://raw.githubusercontent.com/surenbaghdasaryan007-source/market-pulse/depth-archive-data/"+key+".json";
        const r=await fetchImpl(url,{signal:AbortSignal.timeout(5000),headers:{accept:"application/json",
          ...(present?.etag?{"if-none-match":present.etag}:{})}});
        const etag=r.headers?.get?.("etag")||null;
        if(r.status===304&&present)value={...present,status:present.rows.length?"ok":"warming"};
        else if(r.status===404)value={status:"warming",rows:[]};
        else {
          if(!r.ok)throw Error("archive");
          const body=await r.json();
          if(body.venue!==venue||body.product!==product||!Array.isArray(body.rows))throw Error("archive");
          const rows=trim(body.rows,now());
          value={status:rows.length?"ok":"warming",rows,etag};
        }
        value.lastReadAt=now();
      }catch{
        const rows=trim(present?.rows,now());
        value={status:rows.length?"stale":"unavailable",rows,etag:present?.etag,lastReadAt:present?.lastReadAt??null};
      }
      value.at=now();
      cache.set(key,value);
      return value;
    })().finally(()=>pending.delete(key));
    pending.set(key,task);
    return task;
  }
  return async function archive(venue,product) {
    const key=markets.get(JSON.stringify([venue,product]));
    if(!key)return {status:"not_collected",rows:[],intervalMs:INTERVAL,horizonMs:HORIZON};
    const [remote,cf]=await Promise.all([durable(key,venue,product),cloud(key,venue,product)]), at=now();
    const current=local?.read(venue,product,at)??{rows:[],active:false,status:"dormant"};
    const entries=new Map();
    for(const r of current.rows.slice(-MAX_LOCAL_ROWS)) {
      const real=snapshot(r?.time,r?.bids,r?.asks);
      if(real&&real.time>=at-HORIZON&&real.time<=at+1000)entries.set(real.time,{...real,source:"runtime"});
    }
    for(const r of trim(remote.rows,at))entries.set(r.time,{...r,source:"github"});
    for(const r of trim(cf?.rows,at,361))entries.set(r.time,{...r,source:"cloudflare"});
    const rows=[...entries.values()].sort((a,b)=>a.time-b.time);
    const describe=label=>{
      const tagged=rows.filter(r=>r.source===label);
      return {count:tagged.length,latestAt:tagged.at(-1)?.time??null};
    };
    const github={...describe("github"),status:remote.status,lastReadAt:remote.lastReadAt};
    if(github.status==="ok"&&!github.count)github.status="warming";
    const runtime={...describe("runtime"),status:current.status,active:current.active,
      intervalMs:current.intervalMs??LOCAL_INTERVAL,lastAttemptAt:current.lastAttemptAt??null};
    const cloudflare=cf?{...describe("cloudflare"),status:cf.status,lastReadAt:cf.lastReadAt,intervalMs:60000}:null;
    const states=[github.status,cloudflare?.status];
    const status=rows.length ? (states.includes("ok")?"ok":"partial"):states.includes("warming")?"warming":"unavailable";
    return {status,rows,intervalMs:cloudflare?60000:INTERVAL,horizonMs:HORIZON,coverage:coverage(rows,at),
      sources:{github,runtime,...(cloudflare?{cloudflare}:{})}};
  };
}
const sampler=createArchiveSampler();
module.exports={HORIZON,INTERVAL,LOCAL_INTERVAL,MARKETS,LEGACY,id,snapshot,trim,coverage,createArchive,createArchiveSampler,
  archive:createArchive({local:sampler}),startArchiveSampler:sampler.start,stopArchiveSampler:sampler.stop};
