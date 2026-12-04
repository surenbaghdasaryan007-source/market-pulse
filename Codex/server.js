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
const krakenCoins = [
  ['XBT','BTC','Bitcoin','bitcoin'],['ETH','ETH','Ethereum','ethereum'],['SOL','SOL','Solana','solana'],
  ['XRP','XRP','XRP','ripple'],['XDG','DOGE','Dogecoin','dogecoin'],['ADA','ADA','Cardano','cardano'],
  ['TRX','TRX','TRON','tron'],['AVAX','AVAX','Avalanche','avalanche-2'],['LINK','LINK','Chainlink','chainlink'],
  ['DOT','DOT','Polkadot','polkadot'],['LTC','LTC','Litecoin','litecoin'],['BCH','BCH','Bitcoin Cash','bitcoin-cash'],
  ['UNI','UNI','Uniswap','uniswap'],['ATOM','ATOM','Cosmos','cosmos'],['NEAR','NEAR','NEAR','near'],
  ['XLM','XLM','Stellar','stellar'],['AAVE','AAVE','Aave','aave'],['SUI','SUI','Sui','sui'],
  ['SHIB','SHIB','Shiba Inu','shiba-inu'],['PEPE','PEPE','Pepe','pepe'],['ETC','ETC','Ethereum Classic','ethereum-classic'],
  ['FIL','FIL','Filecoin','filecoin'],['APT','APT','Aptos','aptos'],['ARB','ARB','Arbitrum','arbitrum'],
  ['OP','OP','Optimism','optimism'],['HBAR','HBAR','Hedera','hedera-hashgraph'],
  ['TON','TON','Toncoin','the-open-network'],['USDT','USDT','Tether','tether'],['USDC','USDC','USDC','usd-coin'],
  ['BNB','BNB','BNB','binancecoin']
];
let cache = null;
let pending = null;
let newsCache = null;
let newsPending = null;
let calendarCache = null;
let calendarPending = null;
const translationCache = new Map();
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
async function translateTexts(texts) {
  const originals = texts.map(value => String(value || '').replace(/\s+/g, ' ').trim());
  const missing = [...new Set(originals.filter(text => text && !translationCache.has(text)))];
  const batches = [];
  let batch = [], size = 0;
  for (const text of missing) {
    if (batch.length && (size + text.length > 1400 || batch.length >= 12)) { batches.push(batch); batch = []; size = 0; }
    batch.push(text); size += text.length + 1;
  }
  let next = 0;
  async function worker() {
    while (next < batches.length) {
      const parts = batches[next++];
      try {
        const query = new URLSearchParams({ client:'gtx', sl:'en', tl:'ru', dt:'t', q:parts.join('\n') });
        const response = await fetch(`https://translate.googleapis.com/translate_a/single?${query}`, { signal:AbortSignal.timeout(10000) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        const translated = (data[0] || []).map(segment => segment[0] || '').join('').split('\n').map(text => text.trim());
        if (translated.length !== parts.length || translated.some(text => !text)) throw new Error('Translation alignment mismatch');
        for (let i = 0; i < parts.length; i++) translationCache.set(parts[i], translated[i]);
      } catch { /* Keep the original if translation or alignment fails. */ }
    }
  }
  await Promise.all(Array.from({length:Math.min(3, batches.length)}, worker));
  // Some translations merge line breaks. Retry those texts individually rather
  // than risk assigning a translation to the wrong headline.
  const retry = missing.filter(text => !translationCache.has(text));
  let retryIndex = 0;
  async function retryWorker() {
    while (retryIndex < retry.length) {
      const text = retry[retryIndex++];
      try {
        const query = new URLSearchParams({ client:'gtx', sl:'en', tl:'ru', dt:'t', q:text });
        const response = await fetch(`https://translate.googleapis.com/translate_a/single?${query}`, { signal:AbortSignal.timeout(10000) });
        if (!response.ok) continue;
        const data = await response.json();
        const result = (data[0] || []).map(segment => segment[0] || '').join('').trim();
        if (result) translationCache.set(text, result);
      } catch { /* Leave this text in the original language. */ }
    }
  }
  await Promise.all(Array.from({length:Math.min(3, retry.length)}, retryWorker));
  const results = originals.map(text => text ? (translationCache.get(text) || text) : '');
  const failed = originals.some(text => text && !translationCache.has(text));
  while (translationCache.size > 2000) translationCache.delete(translationCache.keys().next().value);
  return { results, failed };
}
async function news() {
  if (newsCache && Date.now() - newsCache.time < 300000) return newsCache.data;
  if (!newsPending) newsPending = Promise.allSettled(newsFeeds.map(loadNewsFeed)).then(async results => {
    const items = results.flatMap(r => r.status === 'fulfilled' ? r.value : []).sort((a,b) => (Date.parse(b.published) || 0) - (Date.parse(a.published) || 0));
    const errors = results.flatMap((r,i) => r.status === 'rejected' ? [newsFeeds[i].name] : []);
    const translated = await translateTexts(items.flatMap(item => [item.title, item.description]));
    items.forEach((item, index) => {
      item.originalTitle = item.title;
      item.title = translated.results[index * 2];
      item.description = translated.results[index * 2 + 1];
    });
    const data = { items, errors, translationFailed:translated.failed, fetchedAt: new Date().toISOString() };
    newsCache = { time: Date.now(), data };
    return data;
  }).finally(() => { newsPending = null; });
  return newsPending;
}
async function calendar() {
  if (calendarCache && Date.now() - calendarCache.time < 900000) return calendarCache.data;
  if (!calendarPending) calendarPending = (async () => {
    const text = (value, limit = 200) => typeof value === 'string' || typeof value === 'number' ? String(value).slice(0, limit) : '';
    let data;
    try {
      const response = await fetch('https://nfs.faireconomy.media/ff_calendar_thisweek.json', {
        signal: AbortSignal.timeout(10000), headers: { 'User-Agent':'Mozilla/5.0 MarketPulse/1.0', 'Accept':'application/json' }
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const raw = await response.json();
      if (!Array.isArray(raw)) throw new Error('Некорректный ответ календаря');
      const items = raw.slice(0, 1500).flatMap(event => {
        const date = new Date(event.date);
        if (!event.title || Number.isNaN(date.getTime())) return [];
        return [{title:text(event.title), currency:text(event.country, 12), date:date.toISOString(),
          impact:['High','Medium','Low','Holiday'].includes(event.impact) ? event.impact : 'Unknown',
          actual:text(event.actual, 50), forecast:text(event.forecast, 50), previous:text(event.previous, 50)}];
      }).sort((a,b) => Date.parse(a.date) - Date.parse(b.date));
      if (!items.length) throw new Error('Календарь пуст');
      data = { items, source:'Fair Economy', scope:'События текущей недели', fetchedAt:new Date().toISOString() };
    } catch {
      const response = await fetch('https://xoomar.com/api/markets/calendar', {
        signal: AbortSignal.timeout(10000), headers: { 'User-Agent':'Mozilla/5.0 MarketPulse/1.0', 'Accept':'application/json' }
      });
      if (!response.ok) throw new Error(`Резервный календарь: HTTP ${response.status}`);
      const raw = await response.json();
      if (!Array.isArray(raw.data)) throw new Error('Некорректный резервный календарь');
      const impacts = { high:'High', med:'Medium', medium:'Medium', low:'Low' };
      const items = raw.data.slice(0, 1500).flatMap(event => {
        const date = new Date(event.scheduledAt);
        if (!event.eventName || Number.isNaN(date.getTime())) return [];
        return [{title:text(event.eventName), currency:'USD', date:date.toISOString(), unit:text(event.unit, 80),
          impact:impacts[String(event.importance || '').toLowerCase()] || 'Unknown',
          actual:text(event.actual, 50), forecast:text(event.forecast, 50), previous:text(event.previous, 50)}];
      }).sort((a,b) => Date.parse(a.date) - Date.parse(b.date));
      if (!items.length) throw new Error('Резервный календарь пуст');
      data = { items, source:'XOOMAR', scope:'Резервная лента: только события США', fetchedAt:new Date().toISOString(),
        attribution:text(raw.meta?.sourceAttribution, 1000) };
    }
    const translated = await translateTexts(data.items.flatMap(item => [item.title, item.unit || '']));
    data.items.forEach((item, index) => {
      item.originalTitle = item.title;
      item.title = translated.results[index * 2];
      if (item.unit) item.unit = translated.results[index * 2 + 1];
    });
    data.translationFailed = translated.failed;
    calendarCache = { time:Date.now(), data };
    return data;
  })().catch(error => {
    if (!calendarCache) throw error;
    // Keep the last successful calendar available briefly if the provider is rate-limiting.
    calendarCache = { time:Date.now() - 600000, data:{ ...calendarCache.data, stale:true } };
    return calendarCache.data;
  }).finally(() => { calendarPending = null; });
  return calendarPending;
}

async function json(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(9000), headers: { 'User-Agent': 'Mozilla/5.0 MarketPulse/1.0', 'Accept': 'application/json' } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}
async function getCrypto() {
  const pairs = await json('https://api.kraken.com/0/public/AssetPairs');
  if (pairs.error?.length || !pairs.result) throw new Error(pairs.error?.join(', ') || 'нет списка пар');
  const byAlt = new Map(Object.entries(pairs.result).map(([key, value]) => [value.altname, key]));
  const selected = krakenCoins.map(coin => ({ coin, key: byAlt.get(`${coin[0]}USD`) })).filter(x => x.key);
  if (!selected.length) throw new Error('пары USD недоступны');
  const tickers = await json(`https://api.kraken.com/0/public/Ticker?pair=${encodeURIComponent(selected.map(x => x.key).join(','))}`);
  if (tickers.error?.length || !tickers.result) throw new Error(tickers.error?.join(', ') || 'нет котировок');
  const sparks = new Map();
  await Promise.all(selected.filter(x => ['bitcoin', 'ethereum'].includes(x.coin[3])).map(async ({key, coin}) => {
    try {
      const ohlc = await json(`https://api.kraken.com/0/public/OHLC?pair=${encodeURIComponent(key)}&interval=240`);
      const series = Object.entries(ohlc.result || {}).find(([k]) => k !== 'last')?.[1];
      if (Array.isArray(series)) sparks.set(coin[3], series.slice(-42).map(point => Number(point[4])).filter(Number.isFinite));
    } catch { /* A missing mini-chart must not hide a quote. */ }
  }));
  const updated = new Date().toISOString();
  const numeric = x => x == null || x === '' || !Number.isFinite(Number(x)) ? null : Number(x);
  const rows = selected.flatMap(({coin: [, symbol, name, id], key}) => {
    const ticker = tickers.result[key];
    if (!ticker) return [];
    const price = numeric(ticker.c?.[0]), open = numeric(ticker.o);
    if (price === null) return [];
    const volume = numeric(ticker.v?.[1]), vwap = numeric(ticker.p?.[1]);
    return [{id, symbol, name, category:'Криптовалюты', price, change:open ? (price / open - 1) * 100 : null,
      high:numeric(ticker.h?.[1]), low:numeric(ticker.l?.[1]),
      volume:volume !== null && vwap !== null ? volume * vwap : null,
      marketCap:null, spark:sparks.get(id) || [], updated, source:'Kraken', period:'от открытия Kraken'}];
  });
  if (!rows.length) throw new Error('пустой ответ Kraken');
  return rows;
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
  if (crypto.status === 'rejected') errors.push(`Kraken: ${crypto.reason.message}; резервные котировки Yahoo Finance: ${cryptoRows.length} из ${cryptoFallback.length}`);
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
    if (url.pathname === '/api/translation-check') {
      const endpoints = [
        'https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=ru&dt=t&q=World%20economy%20news',
        'https://translate.google.com/translate_a/single?client=gtx&sl=en&tl=ru&dt=t&q=World%20economy%20news',
        'https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=en&tl=ru&q=World%20economy%20news',
        'https://api.mymemory.translated.net/get?q=World%20economy%20news&langpair=en%7Cru'
      ];
      const checks = await Promise.all(endpoints.map(async endpoint => {
        try { const r = await fetch(endpoint, {signal:AbortSignal.timeout(9000)}); return { host:new URL(endpoint).host, status:r.status, body:(await r.text()).slice(0, 150) }; }
        catch (e) { return { host:new URL(endpoint).host, error:e.message }; }
      }));
      res.writeHead(200, {'Content-Type':'application/json; charset=utf-8'}); return res.end(JSON.stringify(checks));
    }
    if (url.pathname === '/api/news') {
      const data = await news();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify(data));
    }
    if (url.pathname === '/api/calendar') {
      try {
        const data = await calendar();
        res.writeHead(200, { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store' });
        return res.end(JSON.stringify(data));
      } catch {
        res.writeHead(503, { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store' });
        return res.end(JSON.stringify({ error:'Календарь временно недоступен. Попробуйте позже.' }));
      }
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
