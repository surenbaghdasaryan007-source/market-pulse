const {test}=require("node:test");
const assert=require("node:assert/strict");
const {bybitCatalog}=require("../exchanges/bybit-market");
const packet=(category,list,nextPageCursor)=>({retCode:0,result:{category,list,nextPageCursor}});
test("Bybit linear follows the native cursor and deduplicates symbol identities",async()=>{
  const urls=[];
  const result=await bybitCatalog("linear",raw=>{
    const u=new URL(raw); urls.push(u);
    assert.equal(u.searchParams.get("limit"),"1000");
    return urls.length===1?packet("linear",[{symbol:"A"}],"next+token"):packet("linear",[{symbol:"A"},{symbol:"B"}],"");
  });
  assert.deepEqual(result.map(x=>x.symbol),["A","B"]);
  assert.equal(urls[1].searchParams.get("cursor"),"next+token");
  assert.equal(urls[0].hostname,"api.bytick.com");
});
test("Bybit filters wrong response categories and refuses repeated cursors",async()=>{
  await assert.rejects(bybitCatalog("linear",()=>packet("spot",[],"")),/формат ответа/);
  await assert.rejects(bybitCatalog("linear",()=>packet("linear",[{symbol:"A"}],"repeat")),/курсор/);
  await bybitCatalog("spot",url=>{
    assert.equal(new URL(url).searchParams.get("limit"),null);
    return packet("spot",[{symbol:"A"}],"");
  });
});

test("registered Bybit linear adapter retains its paginated real catalog mapping",async()=>{
  const previous=global.fetch;
  let calls=0;
  global.fetch=async (raw)=>{
    const u=new URL(raw);
    assert.equal(u.hostname,"api.bytick.com");
    calls++;
    return Response.json(packet("linear",[{symbol:calls===1?"BTCUSDT":"ETHUSDT",baseCoin:calls===1?"BTC":"ETH",
      quoteCoin:"USDT",settleCoin:"USDT",status:"Trading",contractType:"LinearPerpetual",
      priceFilter:{tickSize:"0.1"},lotSizeFilter:{qtyStep:"0.001"}}],calls===1?"x":""));
  };
  try {
    const {venues}=require("../exchanges/adapters");
    const out=await venues["bybit:perp"].getMarkets();
    assert.deepEqual(out.map(x=>x.raw),["BTCUSDT","ETHUSDT"]);
    assert.equal(out[0].tick,.1);
  } finally {global.fetch=previous;}
});
