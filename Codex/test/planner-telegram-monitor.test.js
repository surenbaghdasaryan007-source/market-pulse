"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const {createMonitor,markets}=require("../exchanges/planner-telegram-monitor");
const t=1740000000, market={venue:"binance:spot",product:"BTCUSDT",base:"BTC",quote:"USDT"};
const setup={strategy:"Пробой диапазона",direction:"long",timeframe:"5m",
  entryLow:100,entryHigh:101,stop:95,targets:[113,128],rr:900,quality:65,
  status:"awaiting-confirmation",createdAt:t,expiresAt:t+900,outcomesUntil:t+4500,
  rules:{confirmation:{kind:"closeAbove",level:101,requiresTouch:true},invalidation:{kind:"closeBelow",level:95}}};
function rig() {
  const c={at:t+10,enabled:true,ready:true,peers:[{subject:"a",chatId:"101",linkedAt:t-3}],events:[],
    proposals:[],blockBook:false,wrongBook:false,bar:{time:t+300,open:100.9,high:104,low:100.5,close:103},fakeDuplicate:false};
  const claims=new Set();
  const telegram={
    async status(){return {configured:c.enabled,ready:c.ready};},
    async recipients(){return c.peers;},
    async claim(subject,key,when){
      c.events.push(["claim",subject,key,when]);
      if(claims.has(subject+key))return false;
      claims.add(subject+key);return true;
    },
    async send(chat,text){c.events.push(["send",chat,text]);},
  };
  const monitor=createMonitor({telegram,origin:"https://market.example",now:()=>c.at,
    async scanCandidates(q){c.events.push(["scan",q.venue]);
      return {venue:q.venue,asOf:c.at,rows:q.venue===market.venue ?
        [{market,scenario:setup,volume:100_000_000},...c.proposals] : []};},
    async loadCandles(venue,product,timeframe){
      c.events.push(["candles",venue,product,timeframe]);
      return {symbol:product,timeframe,exchange:"binance",market:"spot",
        candles:c.fakeDuplicate?[c.bar,{...c.bar,close:102}]:[c.bar]};
    },
    async getBook(venue,product){
      c.events.push(["book",venue,product]);
      if(c.blockBook)throw Error("unavailable");
      return {key:venue,raw:c.wrongBook?"ETHUSDT":product,base:"BTC",quote:"USDT",at:c.at*1000,time:null,
        bids:[102,101.99,101.98].map(price=>({price,size:30})),asks:[102.01,102.02,102.03].map(price=>({price,size:30}))};
    },
  });
  return {c,monitor};
}
const sends=c=>c.events.filter(e=>e[0]==="send");
test("monitor does not touch any market data if transport or consent is absent",async()=>{
  const {c,monitor}=rig();
  c.ready=false;await monitor.tick();
  c.ready=true;c.peers=[];await monitor.tick();
  assert.equal(c.events.length,0);
  assert.equal(monitor.info().pending,0);
});
test("one bounded rotation shared by subscribers, only send after a newly closed confirmation",async()=>{
  const {c,monitor}=rig();
  c.peers.push({subject:"b",chatId:"102",linkedAt:t-100});
  await Promise.all([monitor.tick(),monitor.tick()]);
  assert.deepEqual(c.events,[["scan","binance:spot"]]);
  assert.equal(monitor.info().pending,1);
  c.at=t+65;await monitor.tick(); // no additional scan inside 60s
  c.at=t+71;await monitor.tick();
  assert.deepEqual(c.events.filter(e=>e[0]==="scan").map(e=>e[1]),markets.map(m=>m.venue));
  c.at=t+598;await monitor.tick();
  assert.equal(sends(c).length,0);
  c.at=t+615;await monitor.tick();
  assert.deepEqual(sends(c).map(r=>r[1]),["101","102"]);
  const text=sends(c)[0][2];
  assert.match(text,/Binance Spot · BTCUSDT · LONG/);
  assert.match(text,/Риск \/ прибыль до первой цели: 1 : 2 /); // recompute rather than trusting displayed 900
  assert.match(text,/source=telegram&entry=101&stop=95&target=113&side=long/);
  assert.match(text,/Маржа не рассчитана/);
  assert.match(text,/не биржевой вход/);
  c.at=t+625;await monitor.tick();
  assert.equal(sends(c).length,2);
  assert.equal(c.events.filter(e=>e[0]==="book").length,1);
  assert.equal(c.events.filter(e=>e[0]==="claim").length,2);
});
test("never publish missed, duplicate, same-candle target or unavailable/other market depth",async()=>{
  for(const mode of ["late","ambiguous","duplicate","idle","book-down","wrong-book"]){
    const {c,monitor}=rig();await monitor.tick();
    c.at=mode==="late"?t+661:t+618;
    if(mode==="ambiguous")c.bar.high=113;
    if(mode==="duplicate")c.fakeDuplicate=true;
    if(mode==="idle")c.bar.close=100.8;
    if(mode==="book-down")c.blockBook=true;
    if(mode==="wrong-book")c.wrongBook=true;
    await monitor.tick();
    assert.equal(sends(c).length,0,mode);
    assert.equal(c.events.filter(e=>e[0]==="claim").length,0,mode);
  }
});
test("send only to same subscribed links present before observation and still active at dispatch",async()=>{
  const {c,monitor}=rig();
  c.peers.push({subject:"b",chatId:"102",linkedAt:t-100},{subject:"c",chatId:"103"});
  await monitor.tick();
  c.peers=[
    {subject:"a",chatId:"101",linkedAt:t-3}, // same link
    {subject:"b",chatId:"102",linkedAt:t+200}, // re-linked
    {subject:"d",chatId:"104",linkedAt:t+500}, // wasn't subscribed at observation
  ];
  c.at=t+620;await monitor.tick();
  assert.deepEqual(sends(c).map(e=>e[1]),["101"]);
});
