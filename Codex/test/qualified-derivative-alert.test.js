const {test}=require("node:test");
const assert=require("node:assert/strict");
const {derivativeMetric}=require("../public/alerts-core");
test("qualified alerts use a fresh settlement and only contiguous hourly OI",()=>{
  const h=3600000, now=20*h, rows=[{time:18*h,value:100},{time:19*h,value:125}];
  assert.deepEqual(derivativeMetric("oi",{status:"ok",interval:"1h",rows},now),{value:25,time:19*h});
  assert.equal(derivativeMetric("oi",{status:"ok",interval:"1h",rows},22*h),null);
  assert.equal(derivativeMetric("oi",{status:"ok",interval:"1h",rows:[{time:17*h,value:100},rows[1]]},now),null);
  assert.deepEqual(derivativeMetric("funding",{status:"ok",rows:[{time:19*h,value:-.01}]},now),{value:-.01,time:19*h});
  assert.equal(derivativeMetric("funding",{status:"unsupported",rows:[]},now),null);
  assert.equal(derivativeMetric("funding",{status:"ok",rows},50*h),null);
});
