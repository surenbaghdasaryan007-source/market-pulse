const {test}=require("node:test");
const assert=require("node:assert/strict");
const {categoryMatches,page,venue}=require("../exchanges/universe");
test("catalog tags use native listing dates and measured activity, never token-symbol themes",()=>{
  const now=1800000000000, alt={base:"ETH",quote:"USDT",listed:now-1000}, btc={base:"BTC",quote:"USDT"};
  const tick={change:-7,rangePct:9,spreadBps:40,volume:1200000};
  assert.equal(categoryMatches("new",alt,undefined,now),true);
  assert.equal(categoryMatches("new",{...alt,listed:now+1000},tick,now),false);
  assert.equal(categoryMatches("new",btc,tick,now),false);
  assert.equal(categoryMatches("volatile",alt,tick,now),true);
  assert.equal(categoryMatches("volatile",btc,tick,now),false);
  assert.equal(categoryMatches("movers",alt,tick,now),true);
  assert.equal(categoryMatches("wide-spread",alt,tick,now),true);
  assert.equal(categoryMatches("active-volume",{...alt,quote:"EUR"},tick,now),false);
  assert.equal(categoryMatches("active-volume",alt,undefined,now),false);
});
test("catalog filtering preserves unfiltered count, ranks absolute moves and rejects stale measurements",()=>{
  const v=venue("gate:spot"), now=1800000000000;
  v.markets.rows=new Map([["A",{raw:"A",base:"A",quote:"USDT"}],["B",{raw:"B",base:"B",quote:"USDT"}],["C",{raw:"C",base:"C",quote:"EUR"}]]);
  v.quotes.rows=new Map([["A",{change:7,volume:520000}],["B",{change:-13,volume:700000}],["C",{change:24,volume:800000}]]);
  v.quotes.at=now;
  const q=new URLSearchParams({category:"movers",min:500000});
  const d=page("gate:spot",q,now);
  assert.equal(d.count,3);
  assert.deepEqual(d.rows.map(r=>r.raw),["B","A"]);
  assert.equal(page("gate:spot",q,now+120000).total,0);
  assert.equal(page("gate:spot",new URLSearchParams(),now+120000).total,3);
});
