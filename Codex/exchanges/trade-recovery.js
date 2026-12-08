"use strict";
const { DatabaseSync } = require("node:sqlite");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { venues } = require("./adapters");
const { validProduct } = require("./depth-native-sample");
const { refreshMarkets } = require("./universe");
const { page } = require("./trade-history-page");
const { LEGACY } = require("./depth-archive");

const DAY = 86400000;
const BOOT = Math.trunc(Date.now()-process.uptime()*1000);
const checkpointURL = "https://raw.githubusercontent.com/surenbaghdasaryan007-source/market-pulse/depth-universe-data/trade-heartbeats.json";
// Last verified public server response immediately before the first rollout.
const firstObservation = 1796692023757;
const bad = (message,status=400) => Object.assign(Error(message),{status});

function recovery({db, boot=BOOT, now=Date.now, resolve=refreshMarkets, fetchPage=page, backup=readBackup}){
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS heartbeat(id INTEGER PRIMARY KEY CHECK(id=1), stamp INTEGER);
    CREATE TABLE IF NOT EXISTS jobs(id INTEGER PRIMARY KEY,venue TEXT,product TEXT,start INTEGER,stop INTEGER,
      cursor TEXT,state TEXT,note TEXT DEFAULT '',quote TEXT DEFAULT '',accessed INTEGER, UNIQUE(venue,product,stop));
    CREATE TABLE IF NOT EXISTS prints(job INTEGER,id TEXT,time REAL,price REAL,size REAL,side TEXT,total REAL,agg INTEGER,
      PRIMARY KEY(job,id)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS prints_time ON prints(job,time DESC,id DESC);
    CREATE INDEX IF NOT EXISTS prints_value ON prints(job,total);
  `);
  const query=s=>db.prepare(s);
  const old=query("SELECT stamp FROM heartbeat WHERE id=1").get()?.stamp;
  let start,stop=boot,last=now(),closed=false,timer,active=0,stopStart;
  let anchorSource="последняя подтверждённая работа сервера";
  const setBeat=query("INSERT OR REPLACE INTO heartbeat VALUES(1,?)");
  const ready=(async()=>{
    const remote=old>0 && old<=boot ? null : await backup(boot).catch(()=>null);
    const anchor=[old,remote,firstObservation].filter(v=>Number.isSafeInteger(v)&&v>0&&v<=boot);
    start=anchor.length?Math.max(...anchor):boot-15*60000;
    if(!anchor.length)anchorSource="ориентировочный интервал";
    if(stop!==boot)start=stopStart;
  })();
  function beat(){
    const t=now();
    const resumed=t-last>90000;
    if(resumed){stopStart=start=last;stop=t;anchorSource="последняя отметка перед паузой процесса";}
    setBeat.run(t);last=t;
    if(resumed && timer)warmMarkets();
  }
  beat();

  db.exec("DELETE FROM prints WHERE job IN (SELECT id FROM jobs WHERE accessed < "+(now()-7*DAY)+"); DELETE FROM jobs WHERE accessed < "+(now()-7*DAY));
  db.exec("UPDATE jobs SET state='queued' WHERE state='working'");
  const insert=query("INSERT OR IGNORE INTO prints VALUES(?,?,?,?,?,?,?,?)");
  const jobs=new Set(),pending=new Set(),retries=new Map();
  const failJob=query("UPDATE jobs SET state=?,note=? WHERE id=?");
  async function step(id){
    if(closed || jobs.has(id))return;
    jobs.add(id);
    const job=query("SELECT * FROM jobs WHERE id=?").get(id);
    try{
      if(!job || ["finished","partial"].includes(job.state))return;
      query("UPDATE jobs SET state='working' WHERE id=?").run(id);
      const meta=(await resolve(job.venue)).markets;
      const m=meta.rows.get(job.product);
      if(!m || !(m.multiplier>0))throw Error(meta.error || "Точный рынок или размер контракта не подтверждён");
      const result=await fetchPage(job.venue,m,job.start,job.stop,JSON.parse(job.cursor));
      if(closed)return;
      db.exec("BEGIN");
      try{
        for(const [i,t] of result.rows.entries()){
          const idKey=t.id??(result.sample?"sample-"+i:null);
          if(idKey===null)throw Error("Нет идентификатора для объединения страниц");
          insert.run(id,String(idKey),t.time,t.price,t.size,t.side,t.notional,Number(t.aggregated));
        }
        const state=result.next?"queued":result.partial?"partial":"finished";
        query("UPDATE jobs SET cursor=?,state=?,note=?,quote=? WHERE id=?").run(
          JSON.stringify(result.next||{}),state,result.partial,m.quote||"",id);
        db.exec("COMMIT");
        retries.delete(id);
        if(result.next)pending.add(id);
      }catch(e){db.exec("ROLLBACK");throw e;}
    }catch(e){
      if(!closed){
        failJob.run("error",String(e.message).slice(0,200),id);
        const attempt=(retries.get(id)?.attempt||0)+1;
        retries.set(id,{attempt,due:attempt<=3?now()+Math.min(120000,15000*2**attempt):Infinity});
      }
    }finally{jobs.delete(id);}
  }
  // Round-robin pages, also across two tabs looking at the same market.
  function tick(){
    if(closed || active>=2)return;
    for(const [id,r] of retries)if(r.due<=now()){pending.add(id);r.due=Infinity;}
    if(!pending.size)return;
    const id=pending.values().next().value;pending.delete(id);
    active++;step(id).catch(e=>console.warn("Trade recovery page:",e.message)).finally(()=>active--);
  }
  async function ensure(venue,product){
    await ready;
    if(now()-last>90000)beat();
    if(!Object.hasOwn(venues,venue)||!validProduct(product))throw bad("Неизвестный рынок");
    let job=query("SELECT * FROM jobs WHERE venue=? AND product=? AND stop=?").get(venue,product,stop);
    if(!job){
      const m=(await resolve(venue)).markets;
      if(!m.rows.has(product))throw bad(m.error||"Инструмент отсутствует",m.error?503:404);
      if(query("SELECT count(*) n FROM jobs WHERE stop=? AND state='queued'").get(stop).n>=96)throw bad("Лимит одновременно восстанавливаемых рынков",429);
      query("INSERT OR IGNORE INTO jobs(venue,product,start,stop,cursor,state,accessed) VALUES(?,?,?,?,'{}','queued',?)")
        .run(venue,product,start,stop,now());
      job=query("SELECT * FROM jobs WHERE venue=? AND product=? AND stop=?").get(venue,product,stop);
    }
    if(job.state==="queued"&&!jobs.has(job.id))pending.add(job.id);
    return job;
  }
  function warmMarkets(){
    const warm=query("SELECT venue,product,MAX(accessed) AS used FROM jobs GROUP BY venue,product ORDER BY used DESC LIMIT 32").all();
    for(const [asset,product] of Object.entries(LEGACY.kraken)){
      warm.push({venue:"hyperliquid:perp",product:asset},{venue:"bybit:spot",product:asset+"USDT"},
        {venue:"kraken:spot",product},{venue:"binance:spot",product:asset+"USDT"});
    }
    for(const m of warm)ensure(m.venue,m.product).catch(()=>{});
  }
  function startWorkers(){
    for(const row of query("SELECT id FROM jobs WHERE state='queued'").all())pending.add(row.id);
    warmMarkets();
    timer=setInterval(()=>{if(now()-last>=15000)beat();tick();},850);
    timer.unref();
  }
  async function view(q){
    const venue=q.get("venue"),product=q.get("product");
    let job=await ensure(venue,product);
    const windows=query("SELECT stop FROM jobs WHERE venue=? AND product=? ORDER BY stop DESC LIMIT 24").all(venue,product).map(x=>x.stop);
    if(q.has("end")){
      const selected=query("SELECT * FROM jobs WHERE venue=? AND product=? AND stop=?").get(venue,product,Number(q.get("end")));
      if(!selected)throw bad("Интервал недоступен",404);
      job=selected;
    }
    const min=Number(q.get("min")||0),offset=Number(q.get("offset")||0);
    if(!Number.isFinite(min)||min<0||!Number.isSafeInteger(offset)||offset<0)throw bad("Неверная страница");
    if(job.state==="error" && (now()-job.accessed>30000 || q.get("retry")==="1"&&now()-job.accessed>5000)){
      query("UPDATE jobs SET state='queued',accessed=? WHERE id=?").run(now(),job.id);
      pending.add(job.id);
    }
    const count=query("SELECT count(*) n FROM prints WHERE job=? AND total>=?").get(job.id,min).n;
    const rows=query("SELECT id,time,price,size,side,total,agg FROM prints WHERE job=? AND total>=? ORDER BY time DESC,id DESC LIMIT 50 OFFSET ?")
      .all(job.id,min,offset);
    return {venue:job.venue,product:job.product,start:job.start,end:job.stop,anchorSource,state:job.state,
      windows,note:job.note,quote:job.quote,count,offset,rows};
  }
  return {startWorkers,view,step,ensure,beat,checkpoint:()=>({boot,seen:last}),
    close(){closed=true;clearInterval(timer);setBeat.run(now());}};
}
async function readBackup(before){
  const res=await fetch(checkpointURL,{signal:AbortSignal.timeout(9000)});
  if(!res.ok)return null;
  const list=await res.json();
  return Math.max(0,...list.map(x=>x.seen).filter(t=>Number.isSafeInteger(t)&&t<before));
}
let service;
function instance(){
  if(!service){
    const db=new DatabaseSync(process.env.MP_TRADE_RECOVERY_DB||join(tmpdir(),"market-pulse-trade-recovery.sqlite"));
    // Bound the spool even for very busy pairs; SQLite errors are shown as incomplete.
    db.exec("PRAGMA max_page_count=65536");
    service=recovery({db});service.startWorkers();
  }
  return service;
}
module.exports={instance,recovery};
