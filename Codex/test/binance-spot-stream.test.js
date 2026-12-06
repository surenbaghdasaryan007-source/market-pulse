"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { binanceSpotDepth, connect } = require("../exchanges/streams");

const snapshot = {stream:"btcusdt@depth20@100ms",data:{lastUpdateId:123,bids:[["100","0.5"],["99","1"]],asks:[["101","2"]]}};
test("Binance Spot partial depth must identify its market and contain a valid uncrossed top-N sample",()=>{
  assert.equal(binanceSpotDepth(snapshot,1700000000000).symbol,"BTCUSDT");
  assert.equal(binanceSpotDepth(snapshot,1700000000000).receiptTime,1700000000000);
  assert.equal(binanceSpotDepth(snapshot.data),null);
  assert.equal(binanceSpotDepth({...snapshot,stream:"btcusdt@depth@100ms"}),null);
  assert.equal(binanceSpotDepth({...snapshot,data:{...snapshot.data,asks:[["98","1"]]}}),null);
  assert.equal(binanceSpotDepth({...snapshot,data:{...snapshot.data,bids:[["98","1"],["99","1"]]}}),null);
  assert.equal(binanceSpotDepth({...snapshot,data:{...snapshot.data,lastUpdateId:-1}}),null);
});

test("Binance Spot shares combined trades and sampled book transport, suppresses duplicate and backwards sequence",()=>{
  let socket;
  class FakeSocket {
    constructor(url){socket=this;this.url=url;this.readyState=1;this.sent=[];}
    send(frame){this.sent.push(JSON.parse(frame));}
    close(){this.readyState=3;this.onclose?.();}
  }
  const market={raw:"BTCUSDT",multiplier:1};
  const books=[],trades=[];
  const stop=connect("binance:spot",[market],{
    book:(m,b)=>books.push([m,b]), trade:(m,t)=>trades.push([m,t]),
    issue:e=>assert.fail(e),gap:()=>assert.fail("unexpected close"),
  },FakeSocket);
  try {
    socket.onopen();
    assert.match(socket.url,/\/stream$/);
    assert.deepEqual(socket.sent[0].params,["btcusdt@trade","btcusdt@depth20@100ms","btcusdt@depth@100ms"]);
    const emit=d=>socket.onmessage({data:JSON.stringify(d)});
    emit({result:null,id:1});
    emit({...snapshot,stream:"ethusdt@depth20@100ms"});
    emit(snapshot); emit(snapshot);
    emit({...snapshot,data:{...snapshot.data,lastUpdateId:120}});
    assert.equal(books.length,1);
    assert.equal(books[0][0],market);
    assert.equal(books[0][1].sampled,true);
    assert.deepEqual(books[0][1].bids[0],{price:100,size:0.5});
    emit({stream:"btcusdt@trade",data:{e:"trade",s:"BTCUSDT",t:52,p:"101",q:"0.05",m:false,T:1700000000000}});
    assert.equal(trades[0][1].side,"buy");
    assert.equal(trades[0][1].time,1700000000000);
  } finally { stop(); }
});
