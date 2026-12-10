"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {practice}=require("../practice-cases");
const get=params=>practice(new URLSearchParams(params));

test("anonymous practice rotates through archived markets without repetition or future bars",()=>{
  const archive=require("../data/practice-hourly.json"),seen=[];
  const total=archive.reduce((n,m)=>n+Math.floor(m.rows.length/96),0);
  assert.ok(total>1);
  for(let i=0;i<total;i++){
    const sample=get({seen:seen.join(",")});
    assert.ok(!seen.includes(sample.id));seen.push(sample.id);
    assert.deepEqual(Object.keys(sample).sort(),["bars","continuation","id","total"]);
    assert.equal(sample.bars.length,72);assert.ok(Math.abs(sample.bars[0].open-100)<1e-9);
    const next=get({id:sample.id,offset:0});
    const rest=get({id:sample.id,offset:0,rest:"1"});
    assert.deepEqual(next.bars,[rest.bars[0]]);
    assert.deepEqual(get({id:sample.id,offset:1,rest:"1"}).bars,rest.bars.slice(1));
    const bars=[...sample.bars,...rest.bars];
    assert.equal(bars.length,96);
    bars.forEach((b,n)=>{assert.equal(b.time,(n+1)*3600);assert.ok(b.high>=Math.max(b.open,b.close)&&b.low<=Math.min(b.open,b.close)&&b.low>0&&b.volume>=0);});
    assert.ok(archive.some(({rows})=>rows.some((r,j)=>j%96===0&&Math.abs(100*r[3]/r[0]-bars[0].close)<1e-9&&Math.abs(100*rows[j+95][3]/r[0]-bars[95].close)<1e-9)));
  }
  assert.notEqual(get({seen:seen.join(",")}).id,seen.at(-1));
  for(const offset of [-1,24,0.5,"abc"])assert.throws(()=>get({id:seen[0],offset}),{status:400});
  assert.throws(()=>get({id:"unknown",offset:0}),{status:400});
});
