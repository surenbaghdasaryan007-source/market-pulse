const {test}=require("node:test");
const assert=require("node:assert/strict");
const {findPairs}=require("../exchanges/algo-pair-search");
const markets=[{raw:"ZEC-USDT",base:"ZEC",quote:"USDT"},{raw:"ZECX-USDT",base:"ZECX",quote:"USDT"},{raw:"ETH-USDT",base:"ETH",quote:"USDT"}];
test("Algo Radar search suggests the actual quote, never silently switches quotes or names",()=>{
  assert.equal(findPairs(markets,"zecusd").match,"alternate-quote");
  assert.deepEqual(findPairs(markets,"zecusd").rows,[markets[0]]);
  assert.equal(findPairs(markets,"zec/usdt").match,"exact");
  assert.equal(findPairs(markets,"zecusdt").match,"exact");
  assert.equal(findPairs(markets,"zec").match,"base");
  assert.equal(findPairs(markets,"zecxxx").match,"none");
});
