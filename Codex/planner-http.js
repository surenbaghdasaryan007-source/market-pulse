"use strict";
const {createAccess,sameOrigin}=require("./planner-access");
const {venues}=require("./exchanges/adapters");
const {Worker}=require("node:worker_threads");
const path=require("node:path");
function configuredAccounts(){
  try{
    const rows=JSON.parse(process.env.MP_PRODUCT_ACCOUNTS||"{}");
    if(rows&&typeof rows==="object"&&!Array.isArray(rows))return rows;
  }catch{}
  console.error("MP_PRODUCT_ACCOUNTS: invalid account configuration");
  return {};
}
const access=createAccess(process.env.MP_PLANNER_PRO_SECRET,{accounts:configuredAccounts()});
const prefix="/api/lab/trade-planner";
const styles=new Set(["scalping","intraday","swing"]);
const fail=(status,message)=>Object.assign(Error(message),{status});
const busy=()=>fail(429,"Планировщик занят. Повторите через несколько секунд.");
const memo=new Map(),pending=new Map();
let testing=false;
async function runBacktest(input) {
  if(testing)throw busy();
  testing=true;
  try {
    return await new Promise((resolve,reject)=>{
      const worker=new Worker(path.join(__dirname,"planner-backtest-worker.js"),{workerData:input});
      const timer=setTimeout(()=>{worker.terminate();reject(fail(503,"Проверка превысила лимит времени."));},8000);
      worker.once("message",result=>{clearTimeout(timer);result.error?reject(fail(503,result.error)):resolve(result.data);});
      worker.once("error",()=>{clearTimeout(timer);reject(fail(503,"Проверка временно недоступна."));});
      worker.once("exit",code=>{clearTimeout(timer);reject(fail(503,"Проверка завершилась без результата: "+code));});
    });
  } finally {testing=false;}
}
const positive=n=>Number.isFinite(n)&&n>0;
function trackingGate(market,context,analysis) {
  if(!analysis.scenarios?.length)return {eligible:false,reason:null};
  if(![market.tick,market.lot,market.multiplier].every(positive))
    return {eligible:false,reason:"Наблюдение не запускается: биржа не подтвердила шаги цены/объёма и размер контракта."};
  const b=context?.depth??context?.book;
  const reference=analysis.frames?.at(-1)?.close;
  if(!b||!positive(b.asOf)||Date.now()-b.asOf>45000||!positive(reference)||
     !["USD","USDT","USDC"].includes(market.quote)||!(b.levels>=3)||
     !(Number.isFinite(b.spreadBps)&&b.spreadBps>=0&&b.spreadBps<=25)||
     !(Math.min(b.bidBase,b.askBase)*reference>=10000))
    return {eligible:false,reason:"Наблюдение не запускается без свежего стакана, спреда до 25 б.п. и оценочной видимой глубины от 10 000 в стабильной котировке с каждой стороны."};
  return {eligible:true,reason:null};
}
async function bounded(key,ttl,work) {
  const now=Date.now(), saved=memo.get(key);
  if(saved&&now-saved.at<ttl)return saved.result;
  if(pending.has(key))return pending.get(key);
  if(pending.size>=4)throw busy();
  const p=Promise.resolve().then(work).then(result=>{
    memo.delete(key);memo.set(key,{at:Date.now(),result});
    if(memo.size>32)memo.delete(memo.keys().next().value);
    return result;
  }).finally(()=>pending.delete(key));
  pending.set(key,p);
  return p;
}
function numeric(query,key,dflt,min,max) {
  const raw=query.get(key);
  if(raw===null||raw==="")return dflt;
  if(!/^\d{1,12}(?:\.\d{1,8})?$/.test(raw))throw fail(400,"Неверный параметр: "+key);
  const n=Number(raw);
  if(!Number.isFinite(n)||n<min||n>max)throw fail(400,"Параметр вне диапазона: "+key);
  return n;
}
function options(q,needsProduct=true) {
  const venue=q.get("venue")||"binance:spot",style=q.get("style")||"intraday",product=q.get("product");
  if(!Object.hasOwn(venues,venue)||!styles.has(style))
    throw fail(400,"Выберите поддерживаемую биржу, рынок и стиль анализа.");
  if(needsProduct&&(!product||!/^[\p{L}\p{N}_.:/ -]{1,100}$/u.test(product)||product.trim()!==product))
    throw fail(400,"Выберите точную рыночную пару из каталога.");
  return {venue,product,style,minRR:numeric(q,"minRR",2,1,5)};
}
async function route(req,url,readBody) {
  const pathname=url.pathname,q=url.searchParams,entitlement=access.entitlement(req),subject=entitlement?.subject;
  if(pathname.startsWith(prefix+"/products/"))return require("./market-products").route(req,url,readBody,access);
  if(pathname===prefix+"/telegram") {
    if(!subject)throw fail(403,"Подключение Telegram доступно только в PRO.");
    const tg=require("./planner-telegram");
    const withStatus=d=>({...d,active:d.ready===true&&d.linked===true,markets:require("./exchanges/planner-telegram-monitor").markets});
    if(req.method==="GET")return {data:withStatus(await tg.status(subject))};
    if(req.method!=="POST")throw fail(405,"Метод не поддерживается");
    if(!sameOrigin(req)||!/^application\/json(?:;|$)/i.test(req.headers["content-type"]||""))
      throw fail(403,"Изменить подключение можно только со страницы планировщика.");
    let action;
    try {action=JSON.parse(await readBody(req,1024)).action;}catch {throw fail(400,"Неверный запрос Telegram.");}
    if(action==="connect")return {data:withStatus(await tg.connect(subject,entitlement.expiresAt))};
    if(action==="disconnect"){await tg.disconnect(subject);return {data:withStatus(await tg.status(subject))};}
    throw fail(400,"Неизвестное действие Telegram.");
  }
  if(pathname===prefix+"/access") {
    if(req.method==="GET")return {data:{pro:!!subject,enabled:access.enabled}};
    if(req.method!=="POST")throw fail(405,"Метод не поддерживается");
    if(!sameOrigin(req)||!/^application\/json(?:;|$)/i.test(req.headers["content-type"]||""))
      throw fail(403,"Запрос входа должен быть отправлен с этой страницы.");
    if(!access.enabled)throw fail(503,"Выпуск кодов PRO на этом сервере не подключён.");
    let body;
    try{body=JSON.parse(await readBody(req,4096));}catch{throw fail(400,"Не удалось прочитать код доступа.");}
    if (body?.action==="logout") return {data:{pro:false,enabled:true},cookie:access.logout()};
    const cookie=access.exchange(body?.token);
    if(!cookie)throw fail(403,"Код PRO неверен или просрочен.");
    return {data:{pro:!!access.session({headers:{cookie:cookie.split(";")[0]}}),enabled:true},cookie};
  }
  if(req.method!=="GET")throw fail(405,"Метод не поддерживается");
  if(![prefix,prefix+"/track",prefix+"/opportunities",prefix+"/backtest"].includes(pathname))
    throw fail(404,"Раздел планировщика не найден.");
  const advanced=pathname!==prefix||q.get("mode")==="pro";
  if(advanced&&!subject)throw fail(403,"Доступ PRO требуется. Базовый анализ доступен без входа.");
  if(pathname===prefix+"/track") {
    return {data:await bounded("track:"+subject,5000,()=>require("./exchanges/trade-planner-tracker").list(subject))};
  }
  const core=options(q,pathname!==prefix+"/opportunities");
  if(pathname===prefix+"/opportunities") {
    const direction=q.get("direction")||"",strategy=(q.get("strategy")||"").slice(0,80);
    if(direction&&!["long","short"].includes(direction))throw fail(400,"Неизвестное направление.");
    const filter={...core,direction,strategy,minQuality:numeric(q,"minQuality",0,0,100),
      minVolume:numeric(q,"minVolume",0,0,1000000000000)};
    return {data:await bounded("opportunities:"+JSON.stringify(filter),45000,()=>require("./exchanges/trade-planner-opportunities").scan(filter))};
  }
  if(pathname===prefix+"/backtest") {
    const feePct=numeric(q,"feePct",0,0,5),slippagePct=numeric(q,"slippagePct",0,0,5);
    const data=await bounded("backtest:"+JSON.stringify([core,feePct,slippagePct]),60000,async()=>{
      const input=await require("./exchanges/trade-planner-data").load({...core,advanced:false});
      return runBacktest({frames:input.frames,market:input.market,...core,feePct,slippagePct,now:Date.now()});
    });
    return {data};
  }
  const data=await bounded("analysis:"+JSON.stringify([core,advanced]),advanced?12000:15000,async()=>{
    const input=await require("./exchanges/trade-planner-data").load({...core,advanced});
    const analysis=require("./exchanges/trade-planner-engine").analyze({...input,...core,advanced,now:Date.now()});
    return {market:input.market,tier:advanced?"pro":"free",sources:input.sources,
      context:advanced?input.context:undefined,analysis};
  });
  if(!advanced)return {data};
  const tracking=trackingGate(data.market,data.context,data.analysis);
  if(tracking.eligible)
    await require("./exchanges/trade-planner-tracker").record(subject,data.market,data.analysis.scenarios);
  return {data:{...data,tracking}};
}
module.exports={prefix,route,options};
