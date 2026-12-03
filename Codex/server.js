const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');

const PORT = Number(process.env.PORT || 3000);
const root = path.join(__dirname, 'public');
const instruments = [
  ['^GSPC','S&P 500','Индексы','SPX'],['^DJI','Dow Jones','Индексы','DJI'],
  ['^IXIC','Nasdaq Composite','Индексы','IXIC'],['^NDX','Nasdaq 100','Индексы','NDX'],
  ['^RUT','Russell 2000','Индексы','RUT'],['^VIX','CBOE Volatility Index','Индексы','VIX'],
  ['EURUSD=X','Euro / US Dollar','Forex','EUR/USD'],['GBPUSD=X','British Pound / US Dollar','Forex','GBP/USD'],
  ['JPY=X','US Dollar / Japanese Yen','Forex','USD/JPY'],['CHF=X','US Dollar / Swiss Franc','Forex','USD/CHF'],
  ['AUDUSD=X','Australian Dollar / US Dollar','Forex','AUD/USD'],['CAD=X','US Dollar / Canadian Dollar','Forex','USD/CAD'],
  ['NZDUSD=X','New Zealand Dollar / US Dollar','Forex','NZD/USD'],['EURGBP=X','Euro / British Pound','Forex','EUR/GBP'],
  ['EURJPY=X','Euro / Japanese Yen','Forex','EUR/JPY'],['GBPJPY=X','British Pound / Japanese Yen','Forex','GBP/JPY']
];
const cryptoNames = {bitcoin:'Bitcoin',ethereum:'Ethereum',tether:'Tether',binancecoin:'BNB',solana:'Solana',ripple:'XRP',usdcoin:'USDC',dogecoin:'Dogecoin',cardano:'Cardano',tron:'TRON','avalanche-2':'Avalanche'};
let cache = null;
let pending = null;

async function json(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(9000), headers: { 'User-Agent': 'Mozilla/5.0 MarketPulse/1.0', 'Accept': 'application/json' } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}
async function getCrypto() {
  const data = await json('https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=50&page=1&sparkline=true&price_change_percentage=24h');
  return data.map(x => ({
    id: x.id, symbol: x.symbol.toUpperCase(), name: cryptoNames[x.id] || x.name, category: 'Криптовалюты',
    price: x.current_price, change: x.price_change_percentage_24h, high: x.high_24h, low: x.low_24h,
    volume: x.total_volume, marketCap: x.market_cap, spark: x.sparkline_in_7d?.price || [],
    updated: x.last_updated, source: 'CoinGecko', period: '24ч'
  }));
}
async function getQuote([ticker, name, category, symbol]) {
  const data = await json(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=5d&interval=1h`);
  const chart = data.chart.result[0], meta = chart.meta;
  const closes = chart.indicators.quote[0].close.filter(Number.isFinite);
  const price = meta.regularMarketPrice;
  const previous = meta.previousClose;
  return { id: ticker, symbol, name, category, price, change: Number.isFinite(meta.regularMarketChangePercent) ? meta.regularMarketChangePercent : previous ? (price / previous - 1) * 100 : null,
    high: meta.regularMarketDayHigh, low: meta.regularMarketDayLow, volume: meta.regularMarketVolume || null,
    marketCap: null, spark: closes, updated: new Date(meta.regularMarketTime * 1000).toISOString(),
    source: 'Yahoo Finance', period: 'к пред. закрытию' };
}
async function loadMarkets() {
  const [crypto, ...quotes] = await Promise.allSettled([getCrypto(), ...instruments.map(getQuote)]);
  const rows = [...(crypto.status === 'fulfilled' ? crypto.value : []), ...quotes.filter(x => x.status === 'fulfilled').map(x => x.value)];
  const errors = [];
  if (crypto.status === 'rejected') errors.push('CoinGecko: ' + crypto.reason.message);
  const failedQuotes = quotes.filter(x => x.status === 'rejected').length;
  if (failedQuotes) errors.push(`Yahoo Finance: недоступно инструментов ${failedQuotes} из ${instruments.length}`);
  return { rows, errors, fetchedAt: new Date().toISOString() };
}
async function markets() {
  if (cache && Date.now() - cache.time < 60000) return cache.data;
  if (!pending) pending = loadMarkets().then(data => { cache = { time: Date.now(), data }; return data; }).finally(() => { pending = null; });
  return pending;
}
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/api/markets') {
      const data = await markets();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify(data));
    }
    const files = { '/': ['index.html','text/html'], '/app.js': ['app.js','text/javascript'], '/styles.css': ['styles.css','text/css'] };
    const file = files[url.pathname];
    if (!file) { res.writeHead(404); return res.end('Not found'); }
    const content = await fs.readFile(path.join(root, file[0]));
    res.writeHead(200, { 'Content-Type': `${file[1]}; charset=utf-8` });
    res.end(content);
  } catch (error) {
    res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: error.message }));
  }
});
if (require.main === module) server.listen(PORT, () => console.log(`Market Pulse: http://localhost:${PORT}`));
module.exports = { server, loadMarkets };
