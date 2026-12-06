const ASSETS = new Set(['BTC', 'ETH', 'SOL', 'XRP', 'DOGE']);
const PERIODS = [1, 4, 12, 24];
const API = 'https://marketlight.ai/bt/api/public/liquidations/summary';

function createMarketlightService({ fetchImpl = fetch } = {}) {
  let cached = null;
  let pending = null;
  const amount = value => {
    if ((typeof value !== 'number' && typeof value !== 'string') || (typeof value === 'string' && !value.trim())) return null;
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
        const coins = new Map();
        for (const item of source.bySymbol) {
          if (typeof item.symbol !== 'string' || !item.symbol.endsWith('USDT')) continue;
          const asset = item.symbol.slice(0, -4);
          if (!/^[A-Z0-9]{1,30}$/.test(asset)) continue;
          const exchanges = Object.entries(item.byExchange || {})
            .filter(([name,v]) => /^[a-z0-9-]{1,35}$/.test(name) &&
              (amount(v?.long) !== null || amount(v?.short) !== null))
            .map(([name])=>name).sort();
          coins.set(asset,{total:amount(item.total),long:amount(item.long),short:amount(item.short),exchanges});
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
  return async function liquidations(asset,{catalog=false}={}) {
    if (!(catalog ? /^[A-Z0-9]{1,30}$/.test(asset) : ASSETS.has(asset))) return { status:'invalid_asset' };
    const data = await getSummaries();
    if (data.status !== 'ok') return { status:data.status };
    const periods = {}, periodCoverage = {};
    for (const hours of PERIODS) {
      const key = `${hours}h`, source = data.periods[key], item=source?.coins.get(asset);
      const {total=null,long=null,short=null,exchanges=[]}=item || {};
      periods[key] = {total,long,short};
      periodCoverage[key] = {status:!source ? "unavailable" : item && [total,long,short].some(x=>x!==null) ? "available" : "not_reported",exchanges};
    }
    const exchanges=[...new Set(Object.values(periodCoverage).flatMap(x=>x.exchanges))].sort();
    return {status:"ok",asset,symbol:`${asset}USDT`,source:"Marketlight",
      scope:exchanges.join(" · ") || null,periodCoverage,
      fetchedAt:data.fetchedAt,periods,failedPeriods:data.failedPeriods};

  };
}
module.exports = { createMarketlightService };
