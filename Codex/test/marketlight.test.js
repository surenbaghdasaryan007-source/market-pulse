const test = require('node:test');
const assert = require('node:assert/strict');
const { createMarketlightService } = require('../marketlight');

test('loads and caches four periods for all selected assets', async () => {
  let calls = 0;
  const get = createMarketlightService({
    fetchImpl:async url => {
      calls++;
      const hours = Number(new URL(url).searchParams.get('hours'));
      return {ok:true, json:async () => ({bySymbol:[
        {symbol:'BTCUSDT', total:hours * 100, long:hours * 75, short:hours * 25},
        {symbol:'ETHUSDT', total:0, long:0, short:0}
      ]})};
    }
  });
  const [btc, eth] = await Promise.all([get('BTC'), get('ETH')]);
  assert.equal(calls,4);
  assert.deepEqual(btc.periods['4h'], {total:400, long:300, short:100});
  assert.deepEqual(eth.periods['1h'], {total:0, long:0, short:0});
  assert.deepEqual((await get('SOL')).periods['1h'], {total:null, long:null, short:null});
  assert.equal((await get('FAKE')).status, 'invalid_asset');
  assert.equal(calls,4);
});

test('partial failures are reported without replacing unavailable data with zero', async () => {
  const get = createMarketlightService({fetchImpl:async url => {
    if (new URL(url).searchParams.get('hours') === '4') return {ok:false};
    return {ok:true, json:async () => ({bySymbol:[{symbol:'BTCUSDT', total:100, long:null, short:30}]})};
  }});
  const result = await get('BTC');
  assert.equal(result.status,'ok');
  assert.deepEqual(result.failedPeriods,['4h']);
  assert.deepEqual(result.periods['4h'], {total:null,long:null,short:null});
  assert.deepEqual(result.periods['1h'], {total:100,long:null,short:30});
});

test('an unavailable provider is reported and requests are rate-limited', async () => {
  let calls = 0;
  const get = createMarketlightService({fetchImpl:async () => {calls++; throw new Error('offline');}});
  assert.equal((await get('BTC')).status,'unavailable');
  assert.equal((await get('ETH')).status,'unavailable');
  assert.equal(calls,4);
});

test('catalog mode uses all provider tickers, reports actual exchange coverage and distinguishes missing from zero', async () => {
  let calls=0;
  const get=createMarketlightService({fetchImpl:async url=>{
    calls++;
    const h=new URL(url).searchParams.get('hours');
    return {ok:true,json:async()=>({bySymbol:h==="1" ? [] : [{
      symbol:'STRKUSDT',long:0,short:'0',total:'0',
      byExchange:{'gate-futures':{long:0,short:0},'okx-swap':{long:0,short:0},'unknown':{long:null,short:null}}
    }]})};
  }});
  const stark=await get("STRK",{catalog:true});
  assert.deepEqual(stark.periods["1h"],{total:null,long:null,short:null});
  assert.equal(stark.periodCoverage["1h"].status,"not_reported");
  assert.deepEqual(stark.periods["4h"],{total:0,long:0,short:0});
  assert.deepEqual(stark.periodCoverage["4h"],{status:"available",exchanges:["gate-futures","okx-swap"]});
  const missing=await get("UNLISTED",{catalog:true});
  assert.ok(Object.values(missing.periods).every(x=>x.total===null));
  assert.equal(missing.scope,null);
  assert.equal(calls,4);
});
