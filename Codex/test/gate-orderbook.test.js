"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {createGateBook,symbolFromTopic}=require("../exchanges/gate-orderbook");
const {connect}=require("../exchanges/streams");
const snapshot={s:"ob.BTC_USDT.50",t:1700000000000,u:100,full:true,b:[["100","2.125"],["99","3"]],a:[["101","2"]]};
test("Gate rebuilds only from a full snapshot; seq overlap, deletes and one-sided deltas work",()=>{
 const book=createGateBook({publishMs:0});
 assert.equal(book.apply({U:100,u:101,t:snapshot.t}).status,"waiting");
 assert.equal(symbolFromTopic(snapshot.s),"BTC_USDT");
 assert.equal(symbolFromTopic("ob.BTC_USDT.400"),undefined);
 assert.deepEqual(book.apply(snapshot).bids,[[100,2.125],[99,3]]);
 const d=book.apply({U:100,u:102,t:snapshot.t+1,b:[["100","0"],["99","3.5"]]});
 assert.deepEqual(d.bids,[[99,3.5]]);
 assert.deepEqual(d.asks,[[101,2]]);
 assert.equal(book.apply({U:100,u:102,t:snapshot.t+1}).status,"duplicate");
 assert.equal(book.apply({U:104,u:105,t:snapshot.t+2}).status,"resync");
 assert.equal(book.apply({U:106,u:107,t:snapshot.t+3}).status,"waiting");
 assert.equal(book.apply({...snapshot,u:108}).status,"book");
 assert.equal(book.apply({U:109,u:109,t:snapshot.t+4,a:[["98","1"]]}).status,"resync");
});
test("Gate always processes deltas, even when downstream emissions are throttled",()=>{
 const b=createGateBook({publishMs:160});
 assert.equal(b.apply(snapshot).status,"book");
 assert.equal(b.apply({U:101,u:101,t:snapshot.t+20,b:[["100","4.5"]]}).status,"queued");
 const d=b.apply({U:102,u:102,t:snapshot.t+180,t_us:1700000000180472,a:[["101","3.25"]]});
 assert.deepEqual(d.bids,[[100,4.5],[99,3]]);
 assert.equal(d.asks[0][1],3.25);
 assert.equal(d.time,1700000000180.472);
});
test("Gate futures multiplexes decimal trades and L2, normalizes contracts and reconnects on a gap",()=>{
 let socket;
 class FakeSocket {
  constructor(url,options){socket=this;this.options=options;this.readyState=1;this.sent=[];}
  send(v){this.sent.push(JSON.parse(v));}
  close(){this.readyState=3;this.onclose?.();}
 }
 const trades=[],books=[],issues=[],gaps=[];
 const callbacks={trade:(m,t)=>trades.push(t),book:(m,b)=>books.push(b),gap:()=>gaps.push(1),issue:e=>issues.push(e)};
 const stop=connect("gate:perp",[{raw:"BTC_USDT",multiplier:0.01}],callbacks,FakeSocket);
 try{
  socket.onopen();
  assert.equal(socket.options.headers["X-Gate-Size-Decimal"],"1");
  assert.deepEqual(socket.sent.map(s=>[s.channel,s.payload]),[["futures.trades",["BTC_USDT"]],["futures.obu",["ob.BTC_USDT.50"]]]);
  const emit=(channel,result)=>socket.onmessage({data:JSON.stringify({channel,event:"update",result})});
  emit("futures.obu",{...snapshot,s:"ob.ETH_USDT.50"});
  emit("futures.obu",snapshot);
  emit("futures.trades",[{contract:"BTC_USDT",id:"143",price:"101",size:"-2.5",create_time_us:1700000000000500}]);
  assert.equal(books.length,1);
  assert.deepEqual(books[0].bids[0],{price:100,size:0.02125});
  assert.equal(trades[0].size,0.025);
  assert.equal(trades[0].side,"sell");
  assert.equal(trades[0].time,1700000000000.5);
  emit("futures.obu",{...snapshot,full:false,U:103,u:105});
  assert.match(issues[0],/пропуск/);
  assert.equal(gaps.length,1);
  emit("futures.obu",snapshot);
  assert.equal(books.length,1);
 }finally{stop();}
});
