const markets = {
  BTC: { kraken: 'XBTUSD', hyper: 'BTC' },
  ETH: { kraken: 'ETHUSD', hyper: 'ETH' },
  SOL: { kraken: 'SOLUSD', hyper: 'SOL' },
  XRP: { kraken: 'XRPUSD', hyper: 'XRP' },
  DOGE: { kraken: 'XDGUSD', hyper: 'DOGE' }
};
const cache = new Map();
const pending = new Map();
const number = value => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};
async function request(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(9000),
    headers: { 'User-Agent': 'Mozilla/5.0 MarketPulse/1.0', 'Accept': 'application/json', ...options.headers } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}
async function kraken(type, pair) {
  const suffix = type === 'book' ? `Depth?pair=${pair}&count=100` : `Trades?pair=${pair}&count=500`;
  const data = await request(`https://api.kraken.com/0/public/${suffix}`);
  if (data.error?.length) throw new Error('Биржа отклонила запрос');
  const result = Object.entries(data.result || {}).find(([key]) => key !== 'last')?.[1];
  if (!result) throw new Error('Пустой ответ биржи');
  if (type === 'book') {
    const levels = list => (list || []).map(x => ({ price:number(x[0]), size:number(x[1]) })).filter(x => x.price && x.size);
    return { bids:levels(result.bids), asks:levels(result.asks), updatedAt:new Date().toISOString() };
  }
  return result.map(x => ({ price:number(x[0]), size:number(x[1]), timestamp:new Date(Number(x[2]) * 1000).toISOString(),
    side:x[3] === 'b' ? 'buy' : x[3] === 's' ? 'sell' : 'unknown' })).filter(x => x.price && x.size).slice(-500).reverse();
}
async function hyperliquid(type, coin) {
  const data = await request('https://api.hyperliquid.xyz/info', { method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({ type:type === 'book' ? 'l2Book' : 'recentTrades', coin }) });
  if (type === 'book') {
    if (!Array.isArray(data.levels) || data.levels.length < 2) throw new Error('Пустой стакан');
    const levels = list => list.map(x => ({ price:number(x.px), size:number(x.sz), orders:Number.isInteger(x.n) ? x.n : null })).filter(x => x.price && x.size);
    return { bids:levels(data.levels[0]), asks:levels(data.levels[1]), updatedAt:new Date(data.time).toISOString() };
  }
  if (!Array.isArray(data)) throw new Error('Сделки недоступны');
  return data.map(x => ({ price:number(x.px), size:number(x.sz), timestamp:new Date(Number(x.time)).toISOString(),
    side:x.side === 'B' ? 'buy' : x.side === 'A' ? 'sell' : 'unknown' })).filter(x => x.price && x.size)
    .sort((a,b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
}
async function load(asset) {
  const config = markets[asset];
  if (!config) throw new Error('Неподдерживаемый инструмент');
  const tasks = [
    kraken('book', config.kraken), kraken('trades', config.kraken),
    hyperliquid('book', config.hyper), hyperliquid('trades', config.hyper)
  ];
  const results = await Promise.allSettled(tasks);
  const unwrap = index => results[index].status === 'fulfilled' ? results[index].value : null;
  const errors = [];
  ['Kraken: стакан', 'Kraken: сделки', 'Hyperliquid: стакан', 'Hyperliquid: сделки'].forEach((name, index) => {
    if (results[index].status === 'rejected') errors.push(`${name} недоступны`);
  });
  return { asset, fetchedAt:new Date().toISOString(), venues:{
    kraken:{ market:`${asset}/USD · спот`, book:unwrap(0), trades:unwrap(1) },
    hyperliquid:{ market:`${asset}/USDC · бессрочный фьючерс`, book:unwrap(2), trades:unwrap(3) }
  }, errors };
}
async function liquidity(asset) {
  if (!markets[asset]) throw new Error('Неподдерживаемый инструмент');
  if (cache.has(asset) && Date.now() - cache.get(asset).time < 15000) return cache.get(asset).data;
  if (!pending.has(asset)) pending.set(asset, load(asset).then(data => {
    cache.set(asset, {time:Date.now(), data}); return data;
  }).finally(() => pending.delete(asset)));
  return pending.get(asset);
}
module.exports = { liquidity };
