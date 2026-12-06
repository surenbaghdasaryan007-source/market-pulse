const {test}=require("node:test");
const assert=require("node:assert/strict");
const {EventEmitter,once}=require("node:events");
const {createLiveDepth,cleanBook,DISPLAY_MS}=require("../exchanges/live-depth");
const url=(p="BTC_USDT",v="gate:perp")=>new URL("http://local/?venue="+v+"&product="+p);
const clean=(book,time)=>({
  bids:[{price:100,size:book}],asks:[{price:101,size:book}],time
});
class Client extends EventEmitter {
  writeHead(code,headers){assert.equal(code,200);assert.match(headers["Content-Type"],/event-stream/);}
  write(s){if(s.startsWith("data: "))this.emit("data",JSON.parse(s.slice(6)));}
}
test("L2 transport rejects crossed or malformed books",()=>{
  assert.equal(cleanBook({bids:[],asks:[],time:2}),null);
  assert.equal(cleanBook({...clean(2,3),asks:[{price:99,size:1}]}),null);
  assert.equal(cleanBook(clean(2,NaN)),null);
  assert.equal(cleanBook(clean(1,3)).bids[0].size,1);
});
test("live depth shares a socket, publishes newest state at 500ms and clears it after gaps",async()=>{
  let cb,closed=0,opened=0;
  const port=createLiveDepth({market:async()=>({base:"BTC",quote:"USDT"}),maxGroups:1,maxClients:2,
    open(_,__,callbacks){opened++;cb=callbacks;return()=>closed++;}});
  const keep=setInterval(()=>{},5000);
  const a=new Client(),b=new Client();
  try {
    await Promise.all([port.sse({},a,url()),port.sse({},b,url())]);
    assert.equal(opened,1);
    await assert.rejects(port.sse({},new Client(),url("ETH_USDT")),e=>e.status===429);
    await assert.rejects(port.sse({},new Client(),url("BTCUSDT","binance:perp")),e=>e.status===501);
    const start=Date.now(), messages=Promise.all([once(a,"data"),once(b,"data")]);
    cb.book({},clean(2,1000));cb.book({},clean(3,1001));cb.book({},clean(9,1000));
    cb.trade({}, {id:"1",price:100,size:2,side:"buy",time:1001});
    const [[one],[two]]=await messages;
    assert.equal(one.status,"live");
    assert.deepEqual(one,two);
    assert.equal(one.book.bids[0].size,3);
    assert.equal(one.tape.length,1);
    assert.ok(Date.now()-start>=DISPLAY_MS-80);
    const gap=once(a,"data");cb.gap();
    assert.equal((await gap)[0].book,null);
    a.emit("close");assert.equal(closed,0);
    b.emit("close");assert.equal(closed,1);
  } finally{clearInterval(keep);}
});
