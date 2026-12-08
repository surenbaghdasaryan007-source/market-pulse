const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../public/app.js'),'utf8');
test('market timer stops when hidden or offline and resumes without duplicate timers',()=>{
 const active=new Set();let id=0,ticks=0,visible=true,online=true;
 const ctx={clearInterval:n=>active.delete(n),setInterval:(fn,ms)=>{assert.equal(ms,5000);active.add(++id);return id;},canFetch:()=>visible&&online,marketTick:()=>ticks++};
 vm.createContext(ctx);vm.runInContext(source.slice(source.indexOf('let marketTimer = null;'),source.indexOf("document.addEventListener('visibilitychange', syncMarketTimer)")),ctx);
 const sync=()=>vm.runInContext('syncMarketTimer()',ctx);
 sync();sync();assert.equal(active.size,1);assert.equal(ticks,2);
 visible=false;sync();assert.equal(active.size,0);assert.equal(ticks,2);
 visible=true;sync();assert.equal(active.size,1);assert.equal(ticks,3);
 online=false;sync();assert.equal(active.size,0);online=true;sync();assert.equal(active.size,1);assert.equal(ticks,4);
});
