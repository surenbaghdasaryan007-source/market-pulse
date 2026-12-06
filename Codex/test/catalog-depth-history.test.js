const test=require("node:test");
const assert=require("node:assert/strict");
const {createDepthHistory}=require("../exchanges/depth-history");
test("depth observations stay isolated by venue/product, bounded, and come only from actual snapshots",async()=>{
 let time=50000, calls=0;
 const service=createDepthHistory({now:()=>time,maxKeys:2,maxSamples:2,step:10000,ttl:60000,load:async(key,raw)=>{
   calls++;return {key,raw,at:time,bids:[{price:90,size:2}],asks:[{price:100,size:5}]};
 }});
 const arg=["kraken:spot","STRKEUR"];
 const [a,b]=await Promise.all([service.observe(...arg),service.observe(...arg)]);
 assert.equal(a,b);
 assert.equal(calls,1);
 assert.equal(a.history[0].mid,95);
 time+=9000;
 assert.equal((await service.observe(...arg)).history.length,1);
 time+=1000;
 assert.equal((await service.observe(...arg)).history.length,2);
 time+=10000;
 assert.deepEqual((await service.observe(...arg)).history.map(x=>x.time),[60000,70000]);
 assert.equal((await service.observe("gate:spot","STRK_USDT")).history.length,1);
 assert.equal((await service.observe("kraken:spot","STRKUSD")).history.length,1);
 assert.equal((await service.observe(...arg)).history.length,1);
 time+=60000;
 assert.deepEqual((await service.observe(...arg)).history.map(x=>x.time),[130000]);
});
test("crossed order books cannot seed the heatmap",async()=>{
 const service=createDepthHistory({load:async()=>({at:10000,bids:[{price:101,size:1}],asks:[{price:100,size:1}]})});
 await assert.rejects(service.observe("kraken:spot","STRKEUR"),/Некорректный снимок/);
});

test("history sync sends only new observations and falls back to a full snapshot on a missing cursor",()=>{
 const {historySince}=require("../exchanges/depth-history");
 const data={at:200,history:[{time:100},{time:150},{time:200}]};
 assert.equal(historySince(data,null),data);
 assert.equal(historySince(data,"50"),data);
 assert.equal(historySince(data,"bad"),data);
 assert.deepEqual(historySince(data,"150"),{...data,history:[{time:200}],historyAfter:150,historyFrom:100});
 assert.deepEqual(historySince(data,"200"),{...data,history:[],historyAfter:200,historyFrom:100});
});
