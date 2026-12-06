const {test}=require("node:test");
const assert=require("node:assert/strict");
const {server}=require("../server");
test("anonymous venue cannot be used for Hyperliquid address discovery",async(t)=>{
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const base="http://127.0.0.1:"+server.address().port;
 const r=await fetch(base+"/api/lab/whale-candidates?venue=gate%3Aperp&product=BTC_USDT");
 assert.equal(r.status,400);
 assert.match((await r.json()).error,/только для Hyperliquid/);
});
