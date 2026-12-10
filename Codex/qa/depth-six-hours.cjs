// Count only Worker/D1 observations returned by the public archive reader.
const {coverage,HORIZON}=require("../exchanges/depth-archive");
const {CLOUD_MARKETS,ZEC_MARKETS}=require("../exchanges/depth-sample");
const origin=process.env.QA_BASE_URL||"https://market-pulse-o3i2.onrender.com";
(async()=>{
  for(const [venue,product] of [...ZEC_MARKETS,...CLOUD_MARKETS]){
    const query=new URLSearchParams({venue,product});
    const r=await fetch(new URL("/api/lab/depth-archive?"+query,origin),{cache:"no-store",signal:AbortSignal.timeout(60000)});
    if(!r.ok)throw Error(venue+" HTTP "+r.status);
    const data=await r.json(),cloud=data.sources?.cloudflare;
    if(!cloud||!["ok","warming"].includes(cloud.status)||!Number.isSafeInteger(cloud.lastReadAt)){
      console.log(JSON.stringify({venue,product,status:cloud?.status||"unavailable",count:null,maxGapMs:null}));
      continue;
    }
    const end=cloud.lastReadAt;
    const rows=data.rows.filter(x=>x.source==="cloudflare"&&x.time>=end-HORIZON&&x.time<=end).sort((a,b)=>a.time-b.time);
    const window=coverage(rows,end,HORIZON,60000);
    console.log(JSON.stringify({venue,product,mode:cloud.mode||"minute",endUTC:new Date(end).toISOString(),
      count:rows.length,maxGapMs:window.maxGapMs,latestUTC:window.latestAt?new Date(window.latestAt).toISOString():null}));
  }
})().catch(e=>{console.error(e.message);process.exitCode=1;});
