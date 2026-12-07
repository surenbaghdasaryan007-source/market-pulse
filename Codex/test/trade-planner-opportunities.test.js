"use strict";
const {test}=require("node:test"), assert=require("node:assert/strict");
const {createScanner,shortlist}=require("../exchanges/trade-planner-opportunities");
const now=1_800_000_000_000;
const state={markets:{rows:new Map([
  ["A",{raw:"A",base:"A",quote:"USDT"}],["B",{raw:"B",base:"B",quote:"USDT"}],
  ["C",{raw:"C",base:"C",quote:"USD"}],["D",{raw:"D",base:"D",quote:"USDC"}],
  ["E",{raw:"E",base:"E",quote:"JPY"}],["F",{raw:"F",base:"F",quote:"USDT"}],
])},quotes:{at:now,rows:new Map([
  ["A",{volume:1000,rangePct:2}],["B",{volume:900,rangePct:3}],
  ["C",{volume:800,rangePct:8}],["D",{volume:700,rangePct:16}],
  ["E",{volume:100000,rangePct:100}],["F",{volume:null,rangePct:20}],
])}};
test("scanner shortlist is liquidity bounded, accounts for activity, and does not compare unlike quote units",()=>{
  assert.deepEqual(shortlist(state,now,3).selected.map(r=>r.market.raw),["A","D","C"]);
  assert.equal(shortlist(state,now,3).eligible,4);
  assert.equal(shortlist(state,now+120001,3).unavailable,true);
  assert.equal(shortlist({...state,quotes:{...state.quotes,error:"unavailable"}},now,3).unavailable,true);
});
test("scanner runs a shared bounded shortlist and filters without extra subscriptions or source requests",async()=>{
 let n=0, active=0, high=0;
 const scanner=createScanner({now:()=>now,getUniverse:async()=>state,limit:3,
  getInput:async({venue,product,advanced})=>{
    n++;active++;high=Math.max(high,active);assert.equal(advanced,false);
    await Promise.resolve();active--;
    if(product==="D")throw Error("No quote");
    return {market:{venue,product,type:"perp"}};
  },
  evaluate:({market})=>({status:"setup",scenarios:[{direction:market.product==="A"?"long":"short",
    quality:85,rr:3,expiresAt:now/1000+60,strategy:"Breakout"}]})
 });
 const [a,b]=await Promise.all([
   scanner.scan({venue:"gate:perp",direction:"long"}),
   scanner.scan({venue:"gate:perp",direction:"short",minQuality:80,strategy:"break"}),
 ]);
 assert.equal(n,3);assert.equal(high<=2,true);
 assert.equal(a.checked,3);assert.equal(a.available,2);assert.equal(a.failures,1);
 assert.equal(a.rows[0].market.product,"A");
 assert.equal(b.rows[0].market.product,"C");
 assert.equal((await scanner.scan({venue:"gate:perp",minVolume:9999})).rows.length,0);
 assert.equal(n,3);
 await assert.rejects(scanner.scan({venue:"invalid:perp"}),{status:400});
});
