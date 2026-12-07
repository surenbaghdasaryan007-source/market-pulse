"use strict";

const {randomBytes,createHash,timingSafeEqual}=require("node:crypto");
const fs=require("node:fs");
const path=require("node:path");
const LINK_TTL=300, CLAIM_TTL=72*60*60, LINK_CAP=80, PENDING_CAP=1000, CLAIM_CAP=60000;
const WEBHOOK="/api/planner-telegram/webhook";
const apiError=(message,status)=>Object.assign(Error(message),{status});
const hash=v=>createHash("sha256").update(v).digest("hex");
const seconds=()=>Math.floor(Date.now()/1000);
const subjectOK=s=>typeof s==="string" && s.length>0 && s.length<=256 && !/[\x00-\x1f\x7f]/.test(s);
const canonicalChatId=v=>{
  if (typeof v!=="number" && (typeof v!=="string" || !/^[1-9][0-9]{0,15}$/.test(v))) return null;
  const n=Number(v);
  return Number.isSafeInteger(n) && n>0 ? String(n):null;
};
function origin(value) {
  if(typeof value!=="string" || !value)return null;
  try {
    const u=new URL(value);
    return u.protocol==="https:" && !u.username && !u.password && u.pathname==="/" && !u.search && !u.hash?u.origin:null;
  } catch {return null;}
}

function memoryStore(){
  const links=new Map(), chatLinks=new Map(), pending=new Map(), digests=new Map(), claims=new Map();
  function deletePending(subject) {
    const old=pending.get(subject);
    if(old)digests.delete(old.digest);
    pending.delete(subject);
  }
  function deleteLink(subject) {
    const old=links.get(subject);
    if(old)chatLinks.delete(old.chatId);
    links.delete(subject);
  }
  return {
    tx:fn=>fn(),
    getLink:s=>links.get(s), getChat:id=>links.get(chatLinks.get(id)),
    getPending:s=>pending.get(s), getDigest:d=>pending.get(digests.get(d)),
    countLinks:()=>links.size,countPending:()=>pending.size,listLinks:()=>[...links.values()],
    deleteLink,deletePending,
    putLink(r){deleteLink(r.subject);links.set(r.subject,r);chatLinks.set(r.chatId,r.subject);},
    putPending(r){deletePending(r.subject);pending.set(r.subject,r);digests.set(r.digest,r.subject);},
    purge(now){
      for(const row of links.values())if(row.expiresAt<=now)deleteLink(row.subject);
      for(const row of pending.values())if(row.expiresAt<=now)deletePending(row.subject);
      for(const [key,at] of claims)if(at<=now-CLAIM_TTL)claims.delete(key);
    },
    claim(subject,signal,now){
      const key=JSON.stringify([subject,signal]);
      if(claims.size>=CLAIM_CAP || claims.has(key))return false;
      claims.set(key,now);return true;
    },
  };
}
function sqliteStore(file,botBinding) {
  if(!path.isAbsolute(file))throw Error("Invalid database location");
  try { fs.closeSync(fs.openSync(file,"wx",0o600)); }
  catch(e) {if(e.code!=="EEXIST")throw e;}
  const stat=fs.lstatSync(file);
  if(!stat.isFile() || stat.isSymbolicLink())throw Error("Invalid database type");
  fs.chmodSync(file,0o600);
  const {DatabaseSync}=require("node:sqlite");
  const db=new DatabaseSync(file);
  function tx(fn) {
    db.exec("BEGIN IMMEDIATE");
    try {const reply=fn();db.exec("COMMIT");return reply;}
    catch(e){try{db.exec("ROLLBACK");}catch{}throw e;}
  }
  try {
    db.exec("PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;");
    tx(()=>{
      db.exec("CREATE TABLE IF NOT EXISTS planner_tg_identity(name TEXT PRIMARY KEY, value TEXT NOT NULL)");
      const prior=db.prepare("SELECT value FROM planner_tg_identity WHERE name='bot'").get()?.value;
      if(prior && prior!==botBinding)throw Error("Different bot identity");
      db.prepare("INSERT OR IGNORE INTO planner_tg_identity(name,value) VALUES('bot',?)").run(botBinding);
      db.exec(`
        CREATE TABLE IF NOT EXISTS planner_tg_links (
          subject TEXT PRIMARY KEY, chatId TEXT NOT NULL UNIQUE, expiresAt INTEGER NOT NULL, linkedAt INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS planner_tg_pending (
          subject TEXT PRIMARY KEY, digest TEXT NOT NULL UNIQUE, expiresAt INTEGER NOT NULL, grantExpiresAt INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS planner_tg_claims (
          subject TEXT NOT NULL, signal TEXT NOT NULL, createdAt INTEGER NOT NULL, PRIMARY KEY(subject,signal)
        );
        CREATE INDEX IF NOT EXISTS planner_tg_link_expiry ON planner_tg_links(expiresAt);
        CREATE INDEX IF NOT EXISTS planner_tg_pending_expiry ON planner_tg_pending(expiresAt);
        CREATE INDEX IF NOT EXISTS planner_tg_claim_expiry ON planner_tg_claims(createdAt);
      `);
      if(!db.prepare("PRAGMA table_info(planner_tg_links)").all().some(c=>c.name==="linkedAt")) {
        db.exec("ALTER TABLE planner_tg_links ADD COLUMN linkedAt INTEGER NOT NULL DEFAULT 0;");
        db.exec("DELETE FROM planner_tg_links WHERE linkedAt<=0;");
      }
    });
    const p=sql=>db.prepare(sql);
    const link=p("SELECT * FROM planner_tg_links WHERE subject=?"), chat=p("SELECT * FROM planner_tg_links WHERE chatId=?");
    const next=p("SELECT * FROM planner_tg_pending WHERE subject=?"), digest=p("SELECT * FROM planner_tg_pending WHERE digest=?");
    const all=p("SELECT * FROM planner_tg_links"), lc=p("SELECT COUNT(*) n FROM planner_tg_links"), pc=p("SELECT COUNT(*) n FROM planner_tg_pending");
    const dc=p("DELETE FROM planner_tg_links WHERE subject=?"), dp=p("DELETE FROM planner_tg_pending WHERE subject=?");
    const el=p("DELETE FROM planner_tg_links WHERE expiresAt<=?"), ep=p("DELETE FROM planner_tg_pending WHERE expiresAt<=?");
    const ec=p("DELETE FROM planner_tg_claims WHERE createdAt<=?");
    const claim=p("INSERT OR IGNORE INTO planner_tg_claims(subject,signal,createdAt) SELECT ?,?,? WHERE (SELECT COUNT(*) FROM planner_tg_claims) < ?");
    const pl=p("INSERT INTO planner_tg_links(subject,chatId,expiresAt,linkedAt) VALUES(?,?,?,?) ON CONFLICT(subject) DO UPDATE SET expiresAt=excluded.expiresAt,chatId=excluded.chatId,linkedAt=excluded.linkedAt");
    const pp=p("INSERT INTO planner_tg_pending(subject,digest,expiresAt,grantExpiresAt) VALUES(?,?,?,?) ON CONFLICT(subject) DO UPDATE SET digest=excluded.digest,expiresAt=excluded.expiresAt,grantExpiresAt=excluded.grantExpiresAt");
    return {tx,getLink:s=>link.get(s),getChat:id=>chat.get(id),getPending:s=>next.get(s),getDigest:d=>digest.get(d),
      countLinks:()=>lc.get().n,countPending:()=>pc.get().n,listLinks:()=>all.all(),
      deleteLink:s=>dc.run(s),deletePending:s=>dp.run(s),
      putLink:r=>pl.run(r.subject,r.chatId,r.expiresAt,r.linkedAt),putPending:r=>pp.run(r.subject,r.digest,r.expiresAt,r.grantExpiresAt),
      purge(t){el.run(t);ep.run(t);ec.run(t-CLAIM_TTL);},
      claim:(s,k,t)=>claim.run(s,k,t,CLAIM_CAP).changes===1,close:()=>db.close()};
  } catch(e) {db.close();throw e;}
}

function createPlannerTelegram({env=process.env,now=seconds,telegram,random=randomBytes}={}) {
  const trim=k=>typeof env[k]==="string"?env[k].trim():"";
  const token=trim("MP_PLANNER_TELEGRAM_TOKEN").replace(/^(["'`])([^"'`]+)\1$/,"$2").trim().replace(/^bot(?=[1-9][0-9]+:)/,""),
    bot=trim("MP_PLANNER_TELEGRAM_BOT").replace(/^@/,"");
  const secret=trim("MP_PLANNER_TELEGRAM_WEBHOOK_SECRET"),dbPath=trim("MP_PLANNER_TELEGRAM_DB");
  const rawOrigin=trim("MP_PLANNER_TELEGRAM_PUBLIC_URL"),allowedOrigin=origin(rawOrigin);
  const manual=env.MP_PLANNER_TELEGRAM_MANUAL_WEBHOOK==="1";
  const configIssue=!token?"Токен бота не задан в Render":
    !/^[1-9][0-9]{3,18}:[A-Za-z0-9_-]{20,150}$/.test(token)?"MP_PLANNER_TELEGRAM_TOKEN: нужен полный токен из BotFather, включая номер бота и двоеточие":
    !/^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(bot)?"MP_PLANNER_TELEGRAM_BOT: нужно имя бота":
    !/^[A-Za-z0-9_-]{16,256}$/.test(secret)?"Секрет вебхука не задан или имеет неверный формат":null;
  const configured=configIssue===null;
  const secretHash=configured?Buffer.from(hash(secret),"hex"):null;
  let store,storageError=false,lastPurge=-Infinity, ready=false, setup;
  if(configured) {
    try {store=dbPath ? sqliteStore(dbPath,hash(bot.toLowerCase()+":"+token.split(":")[0])) : memoryStore();}
    catch {storageError=true;}
  }
  let setupError=rawOrigin&&!allowedOrigin?"Нужен явный HTTPS-адрес сайта без пути":
    !rawOrigin&&!manual?"Регистрация Telegram webhook не подтверждена":"Ожидаем проверку Telegram webhook";
  function secured(fn) {
    try {return fn();}
    catch(e){
      if(e?.status)throw e;
      throw apiError("Хранилище Telegram временно недоступно",503);
    }
  }
  function prune(at) {
    if(at-lastPurge>=1){store.purge(at);lastPurge=at;}
  }
  function requireReady() {
    if(!(configured && ready && store))throw apiError("Доставка в Telegram не настроена",503);
  }
  function status(subject) {
    const base={configured,ready:configured && ready && !!store,connected:false,linked:false,pending:false,
      storage:!configured?null:dbPath?"sqlite":"memory"};
    if(!configured)return {...base,reason:configIssue};
    if(storageError)return {...base,reason:"Хранилище Telegram недоступно"};
    if(!ready || !subjectOK(subject))return {...base,...(!ready?{reason:setupError}:{})};
    return secured(()=>{
      const at=now(), l=store.getLink(subject), p=store.getPending(subject);
      const active=!!l && l.expiresAt>at, waiting=!!p && p.expiresAt>at;
      return {...base,connected:active,linked:active,pending:waiting,
        ...(active?{expiresAt:l.expiresAt}:{}),...(waiting?{linkExpiresAt:p.expiresAt}:{})};
    });
  }
  function connect(subject,grantExpiresAt) {
    requireReady();
    if(!subjectOK(subject))throw apiError("Не удалось подтвердить доступ",403);
    const at=now();
    if(!Number.isSafeInteger(grantExpiresAt) || grantExpiresAt<=at)throw apiError("Доступ PRO истёк",403);
    return secured(()=>store.tx(()=>{
      prune(at);
      const l=store.getLink(subject);
      if(l && l.expiresAt>at){
        if(l.expiresAt!==grantExpiresAt)store.putLink({...l,expiresAt:grantExpiresAt});
        return status(subject);
      }
      if(store.countLinks()>=LINK_CAP || (!store.getPending(subject) && store.countPending()>=PENDING_CAP))
        throw apiError("Лимит подключений Telegram. Повторите позже",429);
      const raw=random(24).toString("base64url"), expiresAt=Math.min(grantExpiresAt,at+LINK_TTL);
      store.putPending({subject,digest:hash(raw),expiresAt,grantExpiresAt});
      return {...status(subject),url:"https://t.me/"+bot+"?start="+encodeURIComponent(raw)};
    }));
  }
  function disconnect(subject) {
    if(!subjectOK(subject))throw apiError("Не удалось подтвердить доступ",403);
    if(store)secured(()=>store.tx(()=>{store.deleteLink(subject);store.deletePending(subject);}));
    return status(subject);
  }
  function authorized(headers) {
    const value=typeof headers?.get==="function"?headers.get("x-telegram-bot-api-secret-token"):headers?.["x-telegram-bot-api-secret-token"];
    if(!secretHash || typeof value!=="string" || value.length<1 || value.length>256)return false;
    return timingSafeEqual(Buffer.from(hash(value),"hex"),secretHash);
  }
  function webhook(headers,body) {
    if(!authorized(headers))throw apiError("Telegram webhook не авторизован",403);
    requireReady();
    const m=body?.message,chatId=canonicalChatId(m?.chat?.id),sender=canonicalChatId(m?.from?.id),ack={ok:true};
    if(m?.chat?.type!=="private" || !chatId || sender!==chatId || m?.from?.is_bot===true ||
       typeof m?.text!=="string" || m.text.length>120)return ack;
    const mcmd=/^\/(start|stop)(?:@([A-Za-z][A-Za-z0-9_]{4,31}))?(?: ([A-Za-z0-9_-]{32}))?$/.exec(m.text.trim());
    if(!mcmd || (mcmd[2] && mcmd[2].toLowerCase()!==bot.toLowerCase()))return ack;
    const at=now();
    return secured(()=>store.tx(()=>{
      prune(at);
      if(mcmd[1]==="stop"){
        if(mcmd[3])return ack;
        const l=store.getChat(chatId);
        if(l){store.deleteLink(l.subject);store.deletePending(l.subject);}
        return ack;
      }
      if(!mcmd[3])return ack;
      const p=store.getDigest(hash(mcmd[3]));
      if(!p || p.expiresAt<=at || p.grantExpiresAt<=at || store.countLinks()>=LINK_CAP)return ack;
      store.deletePending(p.subject); // one-use, even if that chat is already occupied
      if(store.getChat(chatId) || store.getLink(p.subject))return ack;
      store.putLink({subject:p.subject,chatId,expiresAt:p.grantExpiresAt,linkedAt:at});
      return ack;
    }));
  }
  function recipients(){
    if(!ready || !store)return [];
    return secured(()=>{
      const at=now();
      return store.listLinks().filter(r=>r.expiresAt>at).map(({subject,chatId,linkedAt})=>({subject,chatId,linkedAt}));
    });
  }
  function claim(subject,signalKey,at=now(),expected){
    if(!ready || !store || !subjectOK(subject) || typeof signalKey!=="string" || !signalKey || signalKey.length>512 ||
       !Number.isSafeInteger(at) || Math.abs(at-now())>90)return false;
    if(expected!==undefined && (!canonicalChatId(expected?.chatId) || !Number.isSafeInteger(expected?.linkedAt)))return false;
    return secured(()=>store.tx(()=>{
      const current=now();
      prune(current);
      const l=store.getLink(subject);
      return !!l && l.expiresAt>current &&
        (expected===undefined || (l.chatId===canonicalChatId(expected.chatId) && l.linkedAt===expected.linkedAt)) &&
        store.claim(subject,hash(signalKey),current);
    }));
  }
  async function call(method,body) {
    try {
      if(telegram)return await telegram(method,body);
      const r=await fetch("https://api.telegram.org/bot"+token+"/"+method,{
        method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body||{}),
        signal:AbortSignal.timeout(7000),redirect:"error"});
      if(method==="getMe" && (r.status===401 || r.status===404))
        throw Object.assign(new Error("Bot token rejected"),{botTokenRejected:true});
      const data=await r.json();
      if(!r.ok || data?.ok!==true)throw Error();
      return data.result;
    } catch(e) {
      if(e?.botTokenRejected)throw e;
      throw apiError("Telegram: запрос не подтверждён",502);
    }
  }
  async function send(chatId,text,expected) {
    requireReady();
    const id=canonicalChatId(chatId);
    if(!id || !secured(()=>{
      const l=store.getChat(id);
      return !!l && l.expiresAt>now() && (expected===undefined ||
        (l.subject===expected?.subject && l.linkedAt===expected?.linkedAt));
    }))
      throw apiError("Доставка не разрешена",403);
    if(typeof text!=="string" || !text.trim() || text.length>3500)
      throw apiError("Некорректный размер сообщения",400);
    const sent=await call("sendMessage",{chat_id:id,text});
    if(!Number.isSafeInteger(sent?.message_id))throw apiError("Telegram: доставка не подтверждена",502);
    return {sent:true};
  }
  async function ensureWebhook(publicOrigin) {
    if(!configured || !store || (rawOrigin&&!allowedOrigin) || (!allowedOrigin&&!manual))return false;
    const callerOrigin=origin(publicOrigin);
    if(publicOrigin && (!callerOrigin || (allowedOrigin && callerOrigin!==allowedOrigin)))return false;
    if(!allowedOrigin && !callerOrigin) {
      setupError="Для ручной регистрации нужен подтверждённый HTTPS-адрес сайта";
      return false;
    }
    if(ready)return true;
    if(setup)return setup;
    setup=(async()=>{
      try {
        const me=await call("getMe");
        if(me?.is_bot!==true || me?.username?.toLowerCase()!==bot.toLowerCase() ||
           String(me?.id)!==token.split(":")[0]){setupError="Telegram подтвердил другого бота";return false;}
        const current=await call("getWebhookInfo");
        if(typeof current?.url!=="string")throw Error();
        if(allowedOrigin) {
          const url=allowedOrigin+WEBHOOK;
          if(current.url && current.url!==url){setupError="У бота уже установлен другой webhook";return false;}
          const ok=await call("setWebhook",{url,secret_token:secret,allowed_updates:["message"],drop_pending_updates:false});
          if(ok!==true)throw Error();
        } else {
          // Manual means registration is already done by the operator. Never
          // change an external registration in manual mode.
          let u;
          try {u=new URL(current.url);} catch {}
          if(!u || origin(u.origin)!==u.origin || u.username || u.password || u.search || u.hash ||
             u.pathname!==WEBHOOK || (callerOrigin && u.origin!==callerOrigin)){
            setupError="Ручной webhook ещё не подтверждён";return false;
          }
        }
        ready=true;setupError=null;return true;
      } catch(e) {
        setupError=e?.botTokenRejected?"Telegram отклонил токен. Нужен действующий токен этого бота из BotFather":
          "Telegram не подтвердил webhook";
        return false;
      }
    })().finally(()=>{setup=null;});
    return setup;
  }
  return {status,connect,disconnect,authorized,webhook,recipients,send,claim,ensureWebhook,close:()=>store?.close?.()};
}
const defaultClient=createPlannerTelegram();
module.exports={...defaultClient,createPlannerTelegram,WEBHOOK};
