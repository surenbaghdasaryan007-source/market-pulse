"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const {createDetector}=require("../exchanges/detector");

function observe(mode) {
  const events=[];
  const d=createDetector({exchange:"fixture",type:"spot",raw:"BTCUSD"},e=>events.push(e));
  let id=0;
  function trade(time,side,size,aggregated=false) {d.trade({time,side,size,id:++id,price:100,aggregated});}
  function book(time, sampled=false) {
    d.book({time,sampled,bids:[{price:99,size:300}],asks:[{price:100,size:300}]});
  }
  for(let b=1;b<=11;b++){
    trade(b*5000+10,"buy",10);
    trade(b*5000+20,"sell",10);
  }
  const start=60000;
  if(mode==="sustained" || mode==="aggregate")book(start);
  for(let i=0;i<10;i++){
    const time=start+100+i*450;
    if(i===2||i===4||i===7||i===9){
      if(mode==="sustained"||mode==="aggregate"||i===9) book(time-5,mode==="sampled");
    }
    trade(time,"buy",30,mode==="aggregate");
  }
  trade(start+5010,"buy",10);
  return events;
}
test("absorption requires sustained sequenced L2 and individual fills at the defended level",()=>{
  const events=observe("sustained");
  assert.equal(events.filter(e=>e.type==="Absorption").length,1);
  assert.equal(events.find(e=>e.type==="Absorption").side,"sell");
  for(const mode of ["single","sampled","aggregate"]){
    const comparison=observe(mode);
    assert.equal(comparison.some(e=>e.type==="Aggressive Buying"),true,mode);
    assert.equal(comparison.some(e=>e.type==="Absorption"),false,mode);
  }
});
