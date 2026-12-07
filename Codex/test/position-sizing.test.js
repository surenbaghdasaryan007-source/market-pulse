const test=require("node:test");
const assert=require("node:assert/strict");
const {size}=require("../public/position-sizing-core");
const input=(extra={})=>({balance:1000,riskPct:1,entry:100,stop:95,target:110,
  market:"spot",side:"long",...extra});
test("spot budget limits amount; no assumed lot, fees or liquidation",()=>{
  const r=size(input());
  assert.equal(r.ok,true);
  assert.equal(r.quantity,2);
  assert.equal(r.notional,200);
  assert.equal(r.margin,200);
  assert.equal(r.loss,10);
  assert.equal(r.profit,20);
  assert.equal(r.rr,2);
  assert.equal(r.baseStep,null);
  assert.ok(!Object.hasOwn(r,"liquidation"));
  assert.ok(!Object.hasOwn(r,"fees"));
  const f=size(input({riskPct:30,stop:99,target:null,leverage:50}));
  assert.equal(f.bound,"funds");
  assert.equal(f.quantity,10);
  assert.equal(f.margin,1000);
  assert.equal(f.profit,null);
});
test("linear futures leverage affects only margin and maximum spend",()=>{
  const a=size(input({market:"perp",leverage:2,side:"short",stop:105,target:90}));
  const b=size(input({market:"perp",leverage:10,side:"short",stop:105,target:90}));
  assert.equal(a.quantity,b.quantity);
  assert.equal(a.loss,b.loss);
  assert.equal(a.profit,b.profit);
  assert.equal(a.margin,100);
  assert.equal(b.margin,20);
});
test("converts contract lot to base before floor and results never overbudget",()=>{
  const x=size(input({market:"perp",leverage:10,entry:20000,stop:19800,target:20400,
    riskPct:1.13,lot:1,multiplier:.01}));
  assert.equal(x.ok,true);
  assert.equal(x.baseStep,.01);
  assert.equal(x.quantity,.05);
  assert.equal(x.orderQuantity,5);
  assert.equal(x.notional,1000);
  assert.equal(x.margin,100);
  assert.equal(x.loss,10);
  const y=size(input({balance:100,lot:1,multiplier:1}));
  assert.equal(y.ok,false);
  const z=size(input({lot:.01,multiplier:null}));
  assert.equal(z.baseStep,null);
  assert.equal(z.quantity,2);
});
test("validates direction, missing price, leverage and percentages",()=>{
  for(const bad of [{stop:101},{target:99},{side:"short"},{balance:null},
    {riskPct:101},{stop:100},{riskPct:0},{leverage:0,market:"perp"}]) {
    assert.equal(size(input(bad)).ok,false,JSON.stringify(bad));
  }
});
