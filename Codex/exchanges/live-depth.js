"use strict";
const { connect } = require("./streams");
const universe = require("./universe");

// This list excludes feeds which offer only L1 or no depth in the adapter.
const L2 = new Set(["kraken:spot","hyperliquid:perp","gate:perp","gate:spot","binance:spot","bingx:spot","bingx:perp",
  "okx:spot","okx:perp","bitget:spot","bitget:perp"]);
const DISPLAY_MS = 500;
const STALE_MS = 20000;
const valid = row => Number.isFinite(row?.price) && row.price>0 && Number.isFinite(row.size) && row.size>0;
function cleanBook(book) {
  if (!Array.isArray(book?.bids) || !Array.isArray(book.asks) || !(book.time>0) || !Number.isFinite(book.time)) return null;
  const side=(rows,dir)=>rows.filter(valid).slice(0,25).sort((a,b)=>dir*(a.price-b.price));
  const bids=side(book.bids,-1),asks=side(book.asks,1);
  if(!bids.length||!asks.length||bids[0].price>=asks[0].price)return null;
  return {bids,asks,time:book.time,sampled:!!book.sampled};
}

function createLiveDepth({
  open=connect, market=async (venue,product)=>(await universe.refreshMarkets(venue)).markets.rows.get(product),
  now=Date.now, maxGroups=12,maxClients=48
}={}) {
  const groups=new Map();
  let clients=0;
  function checkRoom(id) {
    if(clients>=maxClients || (!groups.has(id) && groups.size>=maxGroups))
      throw Object.assign(Error("Лимит живых стаканов: используется резервный снимок"),{status:429});
  }
  function makeGroup(venue,m) {
    let current, queue=new Map(), tape=[], issue=null, receivedAt=0, version=0;
    const listeners=new Set();
    const timer=setInterval(tick,DISPLAY_MS);
    timer.unref?.();
    let end;
    try {
      end=open(venue,[m],{
        book(_,raw) {
          const next=cleanBook(raw);
          if(!next || (current && next.time<=current.time))return;
          current=next;receivedAt=now();issue=null;version++;
        },
        trade(_,trade) {
          if(!valid(trade)||!Number.isFinite(trade.time)||trade.time<=0||!["buy","sell"].includes(trade.side))return;
          queue.set(trade.id,trade);
          if(queue.size>128)queue.delete(queue.keys().next().value);
        },
        gap() {current=null;receivedAt=0;queue.clear();tape=[];version++;},
        issue(message){issue=message;version++;}
      });
    } catch(e) {clearInterval(timer);throw e;}
    let lastVersion=-1,lastOnline=false;
    function tick() {
      if(queue.size) {
        const all=new Map(tape.map(trade=>[trade.id,trade]));
        for(const [id,trade] of queue)all.set(id,trade);
        queue.clear();
        tape=[...all.values()].sort((a,b)=>b.time-a.time).slice(0,28);
        version++;
      }
      const online=!!current && now()-receivedAt<STALE_MS;
      if(version===lastVersion && online===lastOnline)return;
      lastVersion=version;lastOnline=online;
      const payload={base:m.base,quote:m.quote,status:online?"live":"waiting",book:online?current:null,
        receivedAt:online?receivedAt:null,serverAt:now(),issue:online?null:issue,tape};
      const encoded="data: "+JSON.stringify(payload)+"\n\n";
      for (const listener of listeners)listener(encoded);
    }
    return {listeners, newClient(){lastVersion=-1;}, close(){clearInterval(timer);end();}};
  }
  async function sse(req,res,url) {
    const venue=url.searchParams.get("venue"),product=url.searchParams.get("product");
    if(!L2.has(venue))throw Object.assign(Error("Нет публичного потока L2 для этой биржи"),{status:501});
    if(!/^[\w./:@\-]{1,100}$/.test(product||""))throw Object.assign(Error("Неверная торговая пара"),{status:400});
    const id=JSON.stringify([venue,product]);
    checkRoom(id);
    let group=groups.get(id);
    if(!group) {
      const instrument=await market(venue,product);
      if(res.destroyed || res.writableEnded)return;
      if(!instrument)throw Object.assign(Error("Торговая пара не найдена"),{status:404});
      checkRoom(id);
      group=groups.get(id);
      if(!group){group=makeGroup(venue,instrument);groups.set(id,group);}
    }
    res.writeHead(200,{"Content-Type":"text/event-stream; charset=utf-8","Cache-Control":"no-cache, no-transform",
      Connection:"keep-alive","X-Accel-Buffering":"no"});
    res.write("retry: 4000\n\n");
    clients++;
    const write=chunk=>{if(!res.destroyed&&!res.writableNeedDrain)res.write(chunk);};
    group.listeners.add(write);
    group.newClient();
    res.on("drain",group.newClient);
    const ping=setInterval(()=>write(": keepalive\n\n"),15000);
    ping.unref?.();
    res.once("close",()=>{
      clearInterval(ping);clients--;
      group.listeners.delete(write);
      if(!group.listeners.size){groups.delete(id);group.close();}
    });
  }
  return {sse,health:()=>({activeBooks:groups.size,clients,maxGroups,maxClients,displayMs:DISPLAY_MS})};
}
module.exports={...createLiveDepth(),createLiveDepth,L2,cleanBook,DISPLAY_MS};
