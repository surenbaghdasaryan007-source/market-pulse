const ASSETS = new Set(['BTC', 'ETH', 'SOL', 'XRP', 'DOGE']);
const PERIODS = ['1h', '4h', '12h', '24h'];

function createCoinglassService({ fetchImpl = fetch, getKey = () => process.env.COINGLASS_API_KEY } = {}) {
  let cached = null;
  let pending = null;

  const validAmount = value => {
    if ((typeof value !== 'string' && typeof value !== 'number') || value === '') return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  };
  async function getList() {
    const key = getKey();
    if (!key) return { status:'not_configured' };
    if (cached && Date.now() - cached.time < 60000) return cached.data;
    if (!pending) pending = (async () => {
      let result;
      try {
        const response = await fetchImpl('https://open-api-v4.coinglass.com/api/futures/liquidation/coin-list', {
          headers:{ 'accept':'application/json', 'CG-API-KEY':key }, signal:AbortSignal.timeout(10000)
        });
        if (!response.ok) throw new Error('provider_http_error');
        const payload = await response.json();
        if (String(payload.code) !== '0' || !Array.isArray(payload.data)) throw new Error('provider_error');
        const coins = {};
        for (const item of payload.data) {
          if (!ASSETS.has(item.symbol)) continue;
          const periods = {};
          for (const period of PERIODS) {
            periods[period] = {
              total:validAmount(item[`liquidation_usd_${period}`]),
              long:validAmount(item[`long_liquidation_usd_${period}`]),
              short:validAmount(item[`short_liquidation_usd_${period}`])
            };
          }
          coins[item.symbol] = periods;
        }
        result = { status:'ok', coins, fetchedAt:new Date().toISOString() };
      } catch {
        // Never expose provider messages or credentials in the public response.
        result = { status:'unavailable' };
      }
      // A shared cache and failure backoff protect the user's API quota.
      cached = {time:Date.now(), data:result};
      return result;
    })().finally(() => { pending = null; });
    return pending;
  }
  return async function liquidations(asset) {
    if (!ASSETS.has(asset)) return { status:'invalid_asset' };
    const list = await getList();
    if (list.status !== 'ok') return { status:list.status };
    if (!list.coins[asset]) return { status:'not_found', fetchedAt:list.fetchedAt };
    return { status:'ok', asset, scope:'all_exchanges', source:'CoinGlass', fetchedAt:list.fetchedAt, periods:list.coins[asset] };
  };
}

module.exports = { createCoinglassService };
