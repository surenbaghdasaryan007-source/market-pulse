"use strict";
const {createHmac}=require("node:crypto");
const {selection,history,digest,eventChart,minute,scan,decode,pageUrl,names,bases}=require("./market-history");
const {sameOrigin}=require("./planner-access");
const sample=require("./data/zec-spike.json");
const material="zec-20261209";
const products=[
  {id:"my-markets",name:"Мои рынки",kind:"subscription",description:"Сохранённая связка и всплески по выбранным парам за последние сутки.",href:"/my-markets"},
  {id:material,name:"Разбор всплеска ZEC",kind:"material",description:"Два минутных графика и реакция BingX через 1, 5 и 15 минут.",href:"/spike-review"}
];
const failure=(status,message)=>Object.assign(Error(message),{status});
const defaults={source:"binance:spot",target:"bingx:spot",bases:["ZEC"],threshold:3};
const prefix="/api/lab/trade-planner/products/";
function report(full){
  const {base,time,source,target,rows}=sample,start=time-20*minute,end=time+16*minute;
  const [a,b]=[source,target].map(v=>decode(rows[v],start,end));
  const event=scan(a,b,time,end,3).events.find(e=>e.time===time);
  const preview={id:material,base,time,source,target,volume:event.volume,ratio:event.ratio,change:event.change};
  return full?{...preview,reaction:event.reaction,peerChange:event.peerChange,series:[source,target].map(v=>({
    name:names[v],url:pageUrl(v,base,start,end,36),points:rows[v].map(([t,,close])=>[t,Number(close)])
  })),book:"В записи этого события нет снимков стаканов. Исторические издержки не рассчитаны."}:preview;
}
function profileKey(subject){
  return "mp_markets_"+createHmac("sha256",process.env.MP_PLANNER_PRO_SECRET).update("markets-profile:"+subject).digest("hex").slice(0,32);
}
// Without a configured private store the cookie carries preferences only.
// A separate server-verified session is required on every protected request.
async function profile(req,subject,value){
  const key=profileKey(subject),url=process.env.MP_MARKETS_KV_URL,token=process.env.MP_MARKETS_KV_TOKEN;
  if(url||token){
    if(!url?.startsWith("https://")||!token)throw failure(503,"Хранилище учётной записи не настроено.");
    const d=await fetch(url,{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},
      body:JSON.stringify(value?["SET",key,JSON.stringify(value)]:["GET",key]),signal:AbortSignal.timeout(5000)});
    if(!d.ok)throw failure(503,"Хранилище учётной записи не ответило.");
    const r=await d.json();
    if(r.error||!("result" in r)||(value&&r.result!=="OK"))throw failure(503,"Хранилище не подтвердило операцию.");
    return {data:{profile:value||(r.result?selection(JSON.parse(r.result)):null),storage:"account"}};
  }
  const entry=req.headers.cookie?.split(";").map(x=>x.trim()).find(x=>x.startsWith(key+"="));
  let previous=null;
  if(entry)try{previous=selection(JSON.parse(Buffer.from(entry.slice(key.length+1),"base64url")));}catch{}
  return {data:{profile:value||previous,storage:"device"},...(value?{cookie:key+"="+Buffer.from(JSON.stringify(value)).toString("base64url")+"; Path="+prefix+"; Max-Age=31536000; Secure; HttpOnly; SameSite=Strict"}:{})};
}
async function route(req,url,readBody,access){
  const action=url.pathname.slice(prefix.length),get=req.method==="GET";
  if(action==="catalog"&&get)return {data:{products,price:null,billing:"invite",bases,names,defaults}};
  if(action==="preview"&&get)return {data:report(false)};
  if(action==="report"&&get){
    if(!access.owns(req,material))throw failure(403,"Полный разбор открывается по приглашению к этому материалу.");
    return {data:report(true)};
  }
  if(action==="quick"&&get){
    const q=url.searchParams,s=selection({source:q.get("source"),target:q.get("target"),bases:[q.get("base")],threshold:3});
    return {data:await history(s,s.bases[0],60)};
  }
  if(action==="event-chart"&&get){
    const q=url.searchParams;
    return {data:await eventChart(q.get("venue"),q.get("product"),Number(q.get("time")))};
  }
  if(!["profile","history","digest"].includes(action))throw failure(404,"Раздел не найден.");
  const subject=access.session(req);
  if(!subject)throw failure(403,"Для «Моих рынков» войди по приглашению Pro.");
  if(action==="profile"&&req.method==="POST"){
    if(!sameOrigin(req)||!/^application\/json(?:;|$)/i.test(req.headers["content-type"]||""))throw failure(403,"Сохранение доступно со страницы сайта.");
    let payload;try{payload=JSON.parse(await readBody(req,1024));}catch{throw failure(400,"Проверь настройки.");}
    return profile(req,subject,selection(payload));
  }
  if(!get)throw failure(405,"Метод не поддерживается.");
  const saved=await profile(req,subject);
  if(action==="profile")return {data:{...saved.data,visitScope:profileKey(subject),asOf:Math.floor(Date.now()/minute)*minute}};
  const s=saved.data.profile;
  if(action==="digest"){
    if(!s)throw failure(409,"Сначала сохрани связку.");
    return {data:await digest(s,Number(url.searchParams.get("since")),Date.now(),undefined,url.searchParams.has("before")?Number(url.searchParams.get("before")):null)};
  }
  return {data:{markets:s?await Promise.all(s.bases.map(base=>history(s,base,1440))):[]}};
}
module.exports={route,report,products,material};
