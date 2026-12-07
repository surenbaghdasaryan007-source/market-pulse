"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {gzipSync,gunzipSync}=require("node:zlib");
const {createStaticAssetCache,matchesTag}=require("../static-asset-cache");

test("same version deduplicates a simultaneous file read and compression",async()=>{
 let reads=0,zips=0;
 const value=Buffer.from("some javascript repeat;".repeat(1000));
 const c=createStaticAssetCache({stat:async()=>({size:value.length,mtimeMs:1,ctimeMs:1,ino:7,isFile:()=>true}),
   readFile:async()=>{reads++;return value;},gzip:async b=>{zips++;return gzipSync(b);}});
 const [a,b]=await Promise.all([c.read("app.js"),c.read("app.js")]);
 assert.equal(a,b);
 assert.equal(reads,1);
 const [x,y]=await Promise.all([c.encode(a,"text/javascript",true),c.encode(b,"text/javascript",true)]);
 assert.equal(x,y);
 assert.equal(zips,1);
 assert.equal(x.coding,"gzip");
 assert.equal(y.content.length<value.length,true);
 assert.deepEqual(gunzipSync(x.content),value);
 assert.equal((await c.encode(a,"text/javascript",false)).content,value);
 assert.equal((await c.read("app.js")).etag,a.etag);
 assert.equal(reads,1);
});

test("modified assets get new tags; byte and item caps evict old entries",async()=>{
 let reads=0,version=0;
 const c=createStaticAssetCache({maxItems:2,maxBytes:3,
  stat:async(file)=>({size:file.length,mtimeMs:version,ctimeMs:version,ino:7,isFile:()=>true}),
  readFile:async(file)=>{reads++;return Buffer.from(version?file.toUpperCase():file);}});
 const first=await c.read("ab");
 await c.read("cd"); // 2 + 2 exceeds the byte budget.
 const second=await c.read("ab");
 assert.equal(reads,3);
 assert.equal(first.etag,second.etag);
 ++version;
 const third=await c.read("ab");
 assert.notEqual(first.etag,third.etag);
 await c.read("large");
 await c.read("large");
 assert.equal(reads,6);
});

test("conditional static requests use weak entity-tag comparison",()=>{
 const tag='W/"same"';
 assert.equal(matchesTag('"different", "same"',tag),true);
 assert.equal(matchesTag(' * ',tag),true);
 assert.equal(matchesTag('W/"different"',tag),false);
 assert.equal(matchesTag(undefined,tag),false);
});
