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
const cryptoFallback = [
  ['BTC-USD','Bitcoin','BTC','bitcoin'], ['ETH-USD','Ethereum','ETH','ethereum'],
  ['BNB-USD','BNB','BNB','binancecoin'], ['SOL-USD','Solana','SOL','solana'],
  ['XRP-USD','XRP','XRP','ripple'], ['DOGE-USD','Dogecoin','DOGE','dogecoin'],
  ['ADA-USD','Cardano','ADA','cardano'], ['TRX-USD','TRON','TRX','tron'],
  ['AVAX-USD','Avalanche','AVAX','avalanche-2'], ['LINK-USD','Chainlink','LINK','chainlink']
];
const cryptoNames = {bitcoin:'Bitcoin',ethereum:'Ethereum',tether:'Tether',binancecoin:'BNB',solana:'Solana',ripple:'XRP',usdcoin:'USDC',dogecoin:'Dogecoin',cardano:'Cardano',tron:'TRON','avalanche-2':'Avalanche'};
let cache = null;
let pending = null;
let newsCache = null;
let newsPending = null;
const iconSources = new Map();
const iconCache = new Map();
const newsFeeds = [
  { name: 'CNBC', category: 'Экономика', url: 'https://www.cnbc.com/id/20910258/device/rss/rss.html' },
  { name: 'BBC', category: 'Геополитика', url: 'https://feeds.bbci.co.uk/news/world/rss.xml' },
  { name: 'WTO', category: 'Мировая торговля', url: 'https://www.wto.org/library/rss/latest_news_e.xml' }
];

function decodeXml(value) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (match, entity) => {
    const named = { amp:'&', lt:'<', gt:'>', quot:'"', apos:"'" };
    if (entity[0] !== '#') return named[entity.toLowerCase()] || match;
    const n = entity[1]?.toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
    return Number.isInteger(n) && n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '';
  });
}
function newsField(item, name) {
  const match = item.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`, 'i'));
  if (!match) return '';
  return decodeXml(match[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}
async function loadNewsFeed(feed) {
  const response = await fetch(feed.url, { signal: AbortSignal.timeout(9000), headers: { 'User-Agent': 'Mozilla/5.0 MarketPulse/1.0', 'Accept': 'application/rss+xml, application/xml, text/xml' } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const xml = await response.text();
  if (xml.length > 2_000_000) throw new Error('Ответ слишком большой');
  const items = xml.match(/<item(?:\s[^>]*)?>[\s\S]*?<\/item>/gi) || [];
  return items.slice(0, 30).map(item => {
    const link = newsField(item, 'link');
    let safeLink;
    try { const url = new URL(link); if (!['https:', 'http:'].includes(url.protocol)) return null; safeLink = url.href; } catch { return null; }
    const date = new Date(newsField(item, 'pubDate'));
    return { title: newsField(item, 'title'), description: newsField(item, 'description').slice(0, 240), url: safeLink, published: Number.isNaN(date.getTime()) ? null : date.toISOString(), source: feed.name, category: feed.category };
  }).filter(x => x?.title);
}
async function news() {
  if (newsCache && Date.now() - newsCache.time < 300000) return newsCache.data;
  if (!newsPending) newsPending = Promise.allSettled(newsFeeds.map(loadNewsFeed)).then(results => {
    const items = results.flatMap(r => r.status === 'fulfilled' ? r.value : []).sort((a,b) => (Date.parse(b.published) || 0) - (Date.parse(a.published) || 0));
    const errors = results.flatMap((r,i) => r.status === 'rejected' ? [newsFeeds[i].name] : []);
    const data = { items, errors, fetchedAt: new Date().toISOString() };
    newsCache = { time: Date.now(), data };
    return data;
  }).finally(() => { newsPending = null; });
  return newsPending;
}

async function json(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(9000), headers: { 'User-Agent': 'Mozilla/5.0 MarketPulse/1.0', 'Accept': 'application/json' } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}
async function getCrypto() {
  const data = await json('https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=50&page=1&sparkline=true&price_change_percentage=24h');
  for (const coin of data) {
    try {
      const url = new URL(coin.image);
      if (url.protocol === 'https:' && ['coin-images.coingecko.com', 'assets.coingecko.com'].includes(url.hostname)) iconSources.set(coin.id, url.href);
    } catch { /* An asset can be listed without an image. */ }
  }
  return data.map(x => ({
    id: x.id, symbol: x.symbol.toUpperCase(), name: cryptoNames[x.id] || x.name, category: 'Криптовалюты', image: x.image,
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
  let cryptoRows = crypto.status === 'fulfilled' ? crypto.value : [];
  if (crypto.status === 'rejected') {
    const fallback = await Promise.allSettled(cryptoFallback.map(async ([ticker, name, symbol, id]) => {
      const quote = await getQuote([ticker, name, 'Криптовалюты', symbol]);
      return { ...quote, id };
    }));
    cryptoRows = fallback.filter(x => x.status === 'fulfilled').map(x => x.value);
  }
  const rows = [...cryptoRows, ...quotes.filter(x => x.status === 'fulfilled').map(x => x.value)];
  const errors = [];
  if (crypto.status === 'rejected') errors.push(`CoinGecko: ${crypto.reason.message}; криптовалюты через Yahoo Finance: ${cryptoRows.length} из ${cryptoFallback.length}`);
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
    if (url.pathname === '/api/news') {
      const data = await news();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify(data));
    }
    const localLogo = /^\/logos\/([a-z0-9-]+)\.png$/.exec(url.pathname);
    if (localLogo) {
      try {
        const content = await fs.readFile(path.join(root, 'logos', `${localLogo[1]}.png`));
        const type = content.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ? 'image/png'
          : content.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')) ? 'image/jpeg'
          : content.subarray(0, 4).toString() === 'RIFF' && content.subarray(8, 12).toString() === 'WEBP' ? 'image/webp'
          : content.subarray(0, 3).toString() === 'GIF' ? 'image/gif' : null;
        if (!type) { res.writeHead(415); return res.end(); }
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
        return res.end(content);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        res.writeHead(404); return res.end();
      }
    }
    if (url.pathname.startsWith('/api/icons/')) {
      const id = decodeURIComponent(url.pathname.slice('/api/icons/'.length));
      if (!iconSources.has(id)) await markets();
      const source = iconSources.get(id);
      if (!source) { res.writeHead(404); return res.end(); }
      let icon = iconCache.get(source);
      if (!icon) {
        const upstream = await fetch(source, { signal: AbortSignal.timeout(9000), redirect: 'error' });
        const type = upstream.headers.get('content-type') || '';
        if (!upstream.ok || !/^image\/(png|jpeg|webp|gif)(;|$)/i.test(type)) { res.writeHead(502); return res.end(); }
        const buffer = Buffer.from(await upstream.arrayBuffer());
        if (buffer.length > 2_000_000) { res.writeHead(502); return res.end(); }
        icon = { type, buffer };
        iconCache.set(source, icon);
      }
      res.writeHead(200, { 'Content-Type': icon.type, 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
      return res.end(icon.buffer);
    }
    if (url.pathname === '/api/markets') {
      const data = await markets();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify(data));
    }
    const files = { '/': ['index.html','text/html'], '/news': ['news.html','text/html'], '/news.js': ['news.js','text/javascript'], '/app.js': ['app.js','text/javascript'], '/styles.css': ['styles.css','text/css'] };
    const file = files[url.pathname];
    if (!file) { res.writeHead(404); return res.end('Not found'); }
    const content = await fs.readFile(path.join(root, file[0]));
    res.writeHead(200, { 'Content-Type': `${file[1]}; charset=utf-8`, 'Cache-Control': 'no-cache' });
    res.end(content);
  } catch (error) {
    res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: error.message }));
  }
});
if (require.main === module) server.listen(PORT, () => console.log(`Market Pulse: http://localhost:${PORT}`));
module.exports = { server, loadMarkets };
