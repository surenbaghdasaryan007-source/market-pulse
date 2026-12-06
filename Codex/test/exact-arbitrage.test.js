const {test}=require("node:test");
const assert=require("node:assert/strict");
const {createExactComparisons}=require("../arbitrage-data");
const nav=require("../public/navigation");
const bench=(exchange,market,asset,quote)=>({exchange,market,asset,quote,funding:.0001,fundingHours:8});
function deps(base,quote,rows=[]) {
  return {depth:async(key,raw)=>({key,raw,base,quote,at:Date.now(),bids:[{price:100,size:2}],asks:[{price:101,size:2}]}),
    benchmark:async()=>({rows,coverage:rows.map(({exchange,market})=>({exchange,market,status:"REST"}))})};
}
test("exact Arbitrage links keep native market on the same page",()=>{
  assert.match(nav.pairHref("/arbitrage",{venue:"gate:perp",product:"BTC_USDT"}),/^\/arbitrage\?venue=gate%3Aperp&product=BTC_USDT$/);
});
test("qualified identity compares only identical quote and keeps native depth",async()=>{
  const get=createExactComparisons(deps("BTC","USDT",[
    bench("gate","perpetual","BTC","USDT"),bench("bybit","spot","BTC","USDT"),
    bench("hyperliquid","perpetual","BTC","USDC"),bench("binance","spot","ETH","USDT"),
  ]));
  const d=await get("gate:perp","BTC_USDT");
  assert.deepEqual(d.rows.map(x=>x.exchange),["gate","bybit"]);
  assert.equal(d.selected.bids[0].price,100);
  assert.equal(d.selected.isSelected,true);
  assert.equal(d.limit,null);
});
test("unknown identities and lookalikes return the requested depth without benchmark lookup",async()=>{
  for(const [base,product] of [["STRK","STRK_USDT"],["BTC","BTC_ALT_USDT"]]) {
    const get=createExactComparisons({...deps(base,"USDT"),benchmark:async()=>assert.fail("benchmark must not be read")});
    const d=await get("gate:spot",product);
    assert.equal(d.selected.raw,product);
    assert.equal(d.rows.length,1);
    assert.match(d.limit,/проверенного/);
  }
});
