const ASSETS = new Set(['BTC', 'ETH', 'SOL', 'XRP', 'DOGE']);
const PERIODS = [1, 4, 12, 24];
const API = 'https://marketlight.ai/bt/api/public/liquidations/summary';

function createMarketlightService({ fetchImpl = fetch } = {}) {
  let cached = null;
  let pending = null;
  const amount = value => {
    if ((typeof value !== 'number' && typeof value !== 'string') || value === '') return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  };
  async function getSummaries() {
    if (cached && Date.now() - cached.time < 60000) return cached.data;
    if (!pending) pending = (async () => {
      const results = await Promise.allSettled(PERIODS.map(async hours => {
        const response = await fetchImpl(`${API}?hours=${hours}`, {
          headers:{ accept:'application/json', 'User-Agent':'MarketPulse/1.0' },
          signal:AbortSignal.timeout(10000)
        });
        if (!response.ok) throw new Error('provider_http_error');
        const data = await response.json();
        if (!Array.isArray(data.bySymbol)) throw new Error('provider_invalid_response');
        return data;
      }));
      const periods = {};
      const failedPeriods = [];
      results.forEach((result, index) => {
        const label = `${PERIODS[index]}h`;
        if (result.status === 'rejected') { failedPeriods.push(label); return; }
        const source = result.value;
        const coins = {};
        for (const item of source.bySymbol) {
          if (typeof item.symbol !== 'string' || !item.symbol.endsWith('USDT')) continue;
          const asset = item.symbol.slice(0, -4);
          if (!ASSETS.has(asset)) continue;
          coins[asset] = { total:amount(item.total), long:amount(item.long), short:amount(item.short) };
        }
        periods[label] = { coins, fromMs:amount(source.fromMs), toMs:amount(source.toMs) };
      });
      const data = failedPeriods.length === PERIODS.length
        ? { status:'unavailable' }
        : { status:'ok', periods, failedPeriods, fetchedAt:new Date().toISOString() };
      cached = { time:Date.now(), data };
      return data;
    })().finally(() => { pending = null; });
    return pending;
  }
  return async function liquidations(asset) {
    if (!ASSETS.has(asset)) return { status:'invalid_asset' };
    const data = await getSummaries();
    if (data.status !== 'ok') return { status:data.status };
    const periods = {};
    for (const hours of PERIODS) {
      const key = `${hours}h`, source = data.periods[key];
      periods[key] = source?.coins[asset] || {total:null, long:null, short:null};
    }
    return { status:'ok', asset, symbol:`${asset}USDT`, source:'Marketlight', scope:'binance-bybit-okx',
      fetchedAt:data.fetchedAt, periods, failedPeriods:data.failedPeriods };
  };
}
module.exports = { createMarketlightService };
