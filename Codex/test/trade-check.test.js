const test=require("node:test");
const assert=require("node:assert/strict");
const {estimate,inspectBook,MAX_AGE_MS}=require("../public/trade-check-core");
const now=1700000005000;
const pair={venue:"bingx:perp",product:"BTC-USDT"};
const level=(price,size)=>({price,size});
const book=(changes={})=>({
  key:pair.venue,raw:pair.product,base:"BTC",quote:"USDT",at:now-50,time:now-500,
  bids:[level(99,1),level(97,1)],asks:[level(101,1),level(103,1)],...changes
});
const args=(changes={})=>({pair,side:"long",notional:204,now,...changes});
const approximate=(a,b)=>assert.ok(Math.abs(a-b)<1e-10,`${a} != ${b}`);

test("long walks both sides for the same quantity and includes both fees",()=>{
  const x=estimate(book(),args({feePct:.1}));
  assert.equal(x.ok,true);
  assert.equal(x.source,"exchange");
  assert.equal(x.stamp,now-500);
  assert.equal(x.open.base,x.close.base);
  assert.equal(x.open.base,2);
  assert.equal(x.open.average,102);
  assert.equal(x.close.average,98);
  assert.equal(x.open.levels,2);
  assert.equal(x.close.levels,2);
  assert.equal(x.spreadPct,2);
  approximate(x.entrySlipPct,100/101);
  approximate(x.exitSlipPct,100/99);
  approximate(x.fees,.4);
  approximate(x.grossCost,8);
  approximate(x.netCost,8.4);
  approximate(x.breakeven,102*1.001/.999);
});

test("short reverses sides, while margin-free spot short is not supported",()=>{
  const x=estimate(book(),args({side:"short",notional:196,feePct:.1}));
  assert.equal(x.ok,true);
  assert.equal(x.open.average,98);
  assert.equal(x.close.average,102);
  approximate(x.netCost,8.4);
  approximate(x.breakeven,98*.999/1.001);
  const spot={venue:"kraken:spot",product:"XXBTZUSD"};
  const spotBook=book({key:spot.venue,raw:spot.product,quote:"USD"});
  assert.equal(estimate(spotBook,args({pair:spot})).ok,true);
  assert.equal(estimate(spotBook,args({pair:spot,side:"short"})).code,"SIDE");
});

test("commission omitted is unknown; zero is an explicit assumption",()=>{
  const unknown=estimate(book(),args());
  const zero=estimate(book(),args({feePct:0}));
  assert.equal(unknown.ok,true);
  assert.equal(unknown.netCost,null);
  assert.equal(unknown.breakeven,null);
  assert.equal(zero.netCost,zero.grossCost);
  assert.equal(zero.breakeven,zero.open.average);
});

test("rejects old, future, mismatched, crossed, empty or malformed snapshots",()=>{
  for(const b of [
    book({at:now-MAX_AGE_MS-1}),book({at:now+5000}),book({time:now-MAX_AGE_MS-1}),
    book({time:now+5000}),book({raw:"ETH-USDT"}),book({partial:true}),
    book({asks:[level(98,1)]}),book({bids:[]}),
    book({bids:[level(99,1),level(99,2)]}),book({bids:[level(97,1),level(99,2)]}),
    book({bids:[level(99,Infinity)]})
  ])assert.equal(estimate(b,args()).ok,false);
  assert.equal(inspectBook(book({time:null}),pair,now).source,"receipt");
  assert.equal(inspectBook(book({time:(now-5000)/1000}),pair,now).stamp,now-5000);
});

test("never reports a full estimate when only one or neither side fills",()=>{
  assert.equal(estimate(book(),args({notional:204.01})).code,"OPEN_DEPTH");
  assert.equal(estimate(book({bids:[level(99,1.99)]}),args()).code,"CLOSE_DEPTH");
  assert.equal(estimate(book(),args({notional:0})).code,"INPUT");
  assert.equal(estimate(book(),args({feePct:100})).code,"INPUT");
  const x=estimate(book(),args({notional:202}));
  assert.equal(x.ok,true);
  approximate(x.open.quote,202);
  approximate(x.open.base,1+101/103);
});
