"use strict";

const fs=require("node:fs/promises");
const {createHash}=require("node:crypto");
const {promisify}=require("node:util");
const gzipBuffer=promisify(require("node:zlib").gzip);
const compressible=/json|text|javascript|svg/;

function matchesTag(header,tag) {
  if(typeof header!=="string"||header.length>4096)return false;
  return header.split(",").some(v=>v.trim()==="*"||v.trim().replace(/^W\//,"")===tag.replace(/^W\//,""));
}

function createStaticAssetCache({stat=fs.stat,readFile=fs.readFile,gzip=gzipBuffer,
  maxItems=96,maxBytes=5*1024*1024}={}) {
  const items=new Map(),pending=new Map();
  let bytes=0,compressing=0;
  const remove=(file,entry)=>{items.delete(file);bytes-=entry.content.length;};
  async function read(file) {
    const m=await stat(file);
    if(!m.isFile())throw Object.assign(Error("Not a file"),{code:"ENOENT"});
    const version=m.size+"|"+m.mtimeMs+"|"+m.ctimeMs+"|"+m.ino;
    const cached=items.get(file);
    if(cached?.version===version){items.delete(file);items.set(file,cached);return cached;}
    if(cached)remove(file,cached);
    const key=file+"\0"+version;
    if(pending.has(key))return pending.get(key);
    const job=(async()=>{
      const content=await readFile(file);
      const etag='W/"'+createHash("sha256").update(content).digest("base64url")+'"';
      const entry={content,etag,version,zipped:null,zipping:null};
      if(content.length<=maxBytes && maxItems>0 && m.size===content.length) {
        const other=items.get(file);if(other)remove(file,other);
        items.set(file,entry);bytes+=content.length;
        while(items.size>maxItems||bytes>maxBytes){const [f,e]=items.entries().next().value;remove(f,e);}
      }
      return entry;
    })().finally(()=>pending.delete(key));
    // Avoid retaining a queue of arbitrary large misses. Existing in-flight
    // reads are shared; misses above the cap are read without queue entries.
    if(pending.size<48)pending.set(key,job);
    return job;
  }
  async function encode(entry,type,acceptsGzip) {
    if(!acceptsGzip || entry.content.length<=1024 || !compressible.test(type))return {content:entry.content};
    if(entry.zipped!==null)return entry.zipped||{content:entry.content};
    if(entry.zipping)return entry.zipping;
    if(compressing>=2)return {content:entry.content};
    compressing++;
    entry.zipping=(async()=>{
      try {
        const content=await gzip(entry.content,{level:3});
        entry.zipped=content.length<entry.content.length?{content,coding:"gzip"}:false;
      } catch {} finally {compressing--;entry.zipping=null;}
      return entry.zipped||{content:entry.content};
    })();
    return entry.zipping;
  }
  return {read,encode};
}
module.exports={createStaticAssetCache,matchesTag};
