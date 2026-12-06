const {test}=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const fs=require("node:fs");
const vm=require("node:vm");
const nav=require("../public/navigation.js");
const mod=fs.readFileSync(path.join(__dirname,"../public/modules/intelligence.js"),"utf8")
  .replace(/^import \{[\s\S]+?\} from "\/workbench\.js";/,"")
  .replace(/\bexport /g,"");
const {qualifiedEvents}=vm.runInNewContext(mod+"\n({qualifiedEvents})");
test("selected market remains on AI Intelligence route and never switches to the default asset",()=>{
  const pair={venue:"gate:perp",product:"BTC_USDT"};
  assert.equal(nav.pairHref("/intelligence",pair),"/intelligence?venue=gate%3Aperp&product=BTC_USDT");
  const sample=(venue,product,type,time=10)=>({venue,product,type,time});
  const data={events:[sample("gate:perp","BTC_USDT","Compression",1),sample("gate:perp","BTC_USDT","volume",3),sample("gate:spot","BTC_USDT","volume",4),sample("gate:perp","ETH_USDT","volume",4),sample("gate:perp","BTC_USDT","old",NaN)]};
  const labels=intent=>Array.from(qualifiedEvents(data,pair.venue,pair.product,intent),r=>r.type);
  assert.deepEqual(labels({summary:true}),["volume","Compression"]);
  assert.deepEqual(labels({compression:true}),["Compression"]);
  assert.deepEqual(labels({volume:true}),["volume"]);
  assert.deepEqual(labels({oiDivergence:true}),[]);
});
