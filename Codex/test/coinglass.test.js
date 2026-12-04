const test = require('node:test');
const assert = require('node:assert/strict');
const { createCoinglassService } = require('../coinglass');

test('without an API key CoinGlass is not called', async () => {
  const get = createCoinglassService({getKey:() => '', fetchImpl:() => { throw new Error('unexpected call'); }});
  assert.deepEqual(await get('BTC'), {status:'not_configured'});
});

test('parses CoinGlass aggregate periods without inventing missing values', async () => {
  let calls = 0;
  const secret = 'example-secret-not-a-real-key';
  const get = createCoinglassService({
    getKey:() => secret,
    fetchImpl:async (url, options) => {
      calls++;
      assert.equal(options.headers['CG-API-KEY'], secret);
      return {ok:true, json:async () => ({code:'0', data:[
        {symbol:'BTC', liquidation_usd_1h:123, long_liquidation_usd_1h:100, short_liquidation_usd_1h:23,
          liquidation_usd_4h:0, long_liquidation_usd_4h:null, short_liquidation_usd_4h:''},
        {symbol:'ETH', liquidation_usd_1h:42}
      ]})};
    }
  });
  const [btc, eth] = await Promise.all([get('BTC'), get('ETH')]);
  assert.equal(calls, 1);
  assert.deepEqual(btc.periods['1h'], {total:123, long:100, short:23});
  assert.deepEqual(btc.periods['4h'], {total:0, long:null, short:null});
  assert.deepEqual(btc.periods['12h'], {total:null, long:null, short:null});
  assert.equal(eth.periods['1h'].total, 42);
  assert.equal((await get('SOL')).status, 'not_found');
  assert.equal((await get('invalid')).status, 'invalid_asset');
  assert.equal(JSON.stringify(btc).includes(secret), false);
});

test('provider errors are cached and do not expose details', async () => {
  let calls = 0;
  const get = createCoinglassService({getKey:()=>'secret', fetchImpl:async () => {calls++; throw new Error('private details');}});
  assert.deepEqual(await get('BTC'), {status:'unavailable'});
  assert.deepEqual(await get('ETH'), {status:'unavailable'});
  assert.equal(calls, 1);
});
