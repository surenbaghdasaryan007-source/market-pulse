const http = require('node:http');
const zlib = require('node:zlib');
const gzip = require('node:util').promisify(zlib.gzip);
const {createMarketCache} = require('./market-snapshot-cache');
const {createStaticAssetCache,matchesTag}=require('./static-asset-cache');
const staticAssets=createStaticAssetCache();
const fs = require('node:fs/promises');
const path = require('node:path');
const { liquidity } = require('./liquidity');
const { createMarketlightService } = require('./marketlight');
const { parseHyperliquid } = require('./public/derivatives-core');
const { history } = require('./chart-data');
const hub = require('./data-hub');
const marketlight = createMarketlightService();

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
// Kraken USD spot, 336 aligned hourly log returns ending 2026-12-05 12:00 UTC.
const activeAlts = [
  {symbol:'ZEC', name:'Zcash', id:'zcash', correlation:0.549, volatilityRatio:1.90},
  {symbol:'ALGO', name:'Algorand', id:'algorand', correlation:0.268, volatilityRatio:1.87},
  {symbol:'XMR', name:'Monero', id:'monero', correlation:0.431, volatilityRatio:1.55},
  {symbol:'STRK', name:'Starknet', id:'starknet', correlation:0.208, volatilityRatio:2.27},
  {symbol:'VVV', name:'Venice Token', id:'venice-token', correlation:0.471, volatilityRatio:1.80}
];
const altSelection = new Map(activeAlts.map(({id, correlation, volatilityRatio}) =>
  [id, {asOf:'2026-12-05T12:00:00Z', correlation, volatilityRatio}]));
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
  ['BNB','BNB','BNB','binancecoin'],
  ...activeAlts.map(({symbol, name, id}) => [symbol, symbol, name, id])
];
let krakenPairsCache = null;
let krakenSparksCache = null;
let sparksPending = null;
let derivativesCache = null;
let derivativesPending = null;
let newsCache = null;
let newsPending = null;
let calendarCache = null;
let calendarPending = null;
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
async function derivatives() {
  if (derivativesCache && Date.now() - derivativesCache.time < 60000) return derivativesCache.data;
  if (!derivativesPending) derivativesPending = (async () => {
    try {
      const response = await fetch('https://api.hyperliquid.xyz/info', {
        method:'POST', headers:{'Content-Type':'application/json', 'Accept':'application/json'},
        body:JSON.stringify({type:'metaAndAssetCtxs'}), signal:AbortSignal.timeout(9000)
      });
      if (!response.ok) throw new Error('Источник недоступен');
      const rows = parseHyperliquid(await response.json());
      if (!rows.length) throw new Error('Пустой ответ источника');
      const data = {rows, fetchedAt:new Date().toISOString(), source:'Hyperliquid', stale:false};
      derivativesCache = {time:Date.now(), data};
      return data;
    } catch (error) {
      if (derivativesCache) return {...derivativesCache.data, stale:true};
      throw error;
    }
  })().finally(() => { derivativesPending = null; });
  return derivativesPending;
}
// Keep the background OHLC requests paced; quotes do not wait for the full set.
async function loadSparks(list, complete = true) {
  let next = 0;
  async function worker() {
    while (next < list.length) {
      const {key, coin} = list[next++];
      try {
        const ohlc = await json(`https://api.kraken.com/0/public/OHLC?pair=${encodeURIComponent(key)}&interval=240`);
        const series = Object.entries(ohlc.result || {}).find(([k]) => k !== 'last')?.[1];
        if (Array.isArray(series)) krakenSparksCache.sparks.set(coin[3], series.slice(-42).map(point => Number(point[4])).filter(Number.isFinite));
      } catch { /* A missing mini-chart must not hide a quote. */ }
      if (next < list.length) await new Promise(resolve => setTimeout(resolve, complete ? 1200 : 450).unref());
    }
  }
  await Promise.all(complete ? [worker()] : [worker(), worker()]);
  if (complete) krakenSparksCache.time = Date.now();
}
async function getCrypto() {
  if (!krakenPairsCache || Date.now() - krakenPairsCache.time >= 6 * 60 * 60 * 1000) {
    try {
      const pairs = await json('https://api.kraken.com/0/public/AssetPairs');
      if (pairs.error?.length || !pairs.result) throw new Error(pairs.error?.join(', ') || 'нет списка пар');
      krakenPairsCache = { time:Date.now(), byAlt:new Map(Object.entries(pairs.result).map(([key, value]) => [value.altname, key])) };
    } catch (error) { if (!krakenPairsCache) throw error; }
  }
  const byAlt = krakenPairsCache.byAlt;
  const selected = krakenCoins.map(coin => ({ coin, key: byAlt.get(`${coin[0]}USD`) })).filter(x => x.key);
  if (!selected.length) throw new Error('пары USD недоступны');
  const tickers = await json(`https://api.kraken.com/0/public/Ticker?pair=${encodeURIComponent(selected.map(x => x.key).join(','))}`);
  if (tickers.error?.length || !tickers.result) throw new Error(tickers.error?.join(', ') || 'нет котировок');
  if (!krakenSparksCache) krakenSparksCache = {time:0,sparks:new Map()};
  if (Date.now() - krakenSparksCache.time >= 10 * 60 * 1000 && !sparksPending) {
    const isHeadline = x => ['bitcoin','ethereum'].includes(x.coin[3]);
    sparksPending = (async()=>{
      await loadSparks(selected.filter(isHeadline),false);
      await loadSparks(selected.filter(x=>!isHeadline(x)),true);
    })().catch(()=>{}).finally(()=>{sparksPending=null;});
  }
  const sparks = krakenSparksCache.sparks;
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
      altSelection:altSelection.get(id), marketCap:null, spark:sparks.get(id) || [], updated, source:'Kraken', period:'от открытия Kraken'}];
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
const marketSnapshot = createMarketCache({load:loadMarkets});
async function markets() {
  const d = await marketSnapshot();
  if(!krakenSparksCache?.sparks.size)return d;
  const sparks=krakenSparksCache.sparks;
  return {...d,rows:d.rows.map(r=>r.source==='Kraken'&&sparks.has(r.id)?{...r,spark:sparks.get(r.id)}:r)};
}
function marketSparks() {
  return {series:Object.fromEntries(krakenSparksCache?.sparks||[]),pending:!!sparksPending};
}
// Translation runs on the server: no browser CORS or ad-block issues, and repeated headlines come from cache.
const translations = new Map();
let translateQueue = Promise.resolve();
let translateCooldownUntil = 0;
let translationJobs = 0;
async function googleTranslate(parts) {
  if (Date.now() < translateCooldownUntil) { const e = new Error('cooldown'); e.cooldown = true; throw e; }
  const response = await fetch('https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=ru&dt=t', {
    method:'POST', signal:AbortSignal.timeout(12000),
    headers:{ 'User-Agent':'Mozilla/5.0 MarketPulse/1.0', 'Content-Type':'application/x-www-form-urlencoded;charset=UTF-8' },
    body:new URLSearchParams({ q:parts.join('\n') })
  });
  if (response.status === 429) { translateCooldownUntil = Date.now() + 90000; const e = new Error('rate_limited'); e.cooldown = true; throw e; }
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.json();
  const out = (data[0] || []).map(segment => segment[0] || '').join('').split('\n').map(text => text.trim());
  if (out.length !== parts.length || out.some(text => !text)) throw new Error('alignment');
  return out;
}
// One request at a time keeps the free endpoint from rate-limiting the server.
function translateBatch(parts) {
  if (translationJobs >= 32) {
    const error = new Error('translation_busy'); error.cooldown = true;
    return Promise.reject(error);
  }
  translationJobs++;
  const run = async () => {
    const missing = [...new Set(parts.filter(text => !translations.has(text)))];
    if (missing.length) {
      const out = await googleTranslate(missing);
      missing.forEach((text, i) => translations.set(text, out[i]));
      while (translations.size > 5000) translations.delete(translations.keys().next().value);
    }
    return parts.map(text => translations.get(text));
  };
  const job = translateQueue.then(run, run).finally(() => { translationJobs--; });
  translateQueue = job.catch(() => {});
  return job;
}
function readBody(req, limit = 65536) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', chunk => { size += chunk.length; if (size > limit) { reject(new Error('too_large')); req.destroy(); } else chunks.push(chunk); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
const types = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8',
  '.webmanifest':'application/manifest+json', '.svg':'image/svg+xml', '.png':'image/png', '.webp':'image/webp', '.ico':'image/x-icon', '.json':'application/json; charset=utf-8', '.woff2':'font/woff2', '.txt':'text/plain; charset=utf-8' };
const routes = { '/':'index.html', '/news':'news.html', '/liquidity':'liquidity.html' };
routes['/charts'] = 'charts.html';
for(const route of ['algo-radar','volume-bridge','pro','trade-check','trade-planner','unlocks','netflow','data-health','workspace','watchlists','risk','replay','backtest','paper','correlation','strength','sessions','funding','open-interest','volatility','multi-timeframe'])routes['/'+route]='workbench.html';
routes['/chart-license.txt'] = 'third-party.txt';
for (const name of ['radar','structure','liquidations','whales','multichart','arbitrage','orderflow','alerts','journal','intelligence','settings']) routes['/' + name] = 'workbench.html';
const baseHeaders = { 'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'strict-origin-when-cross-origin', 'X-Frame-Options':'SAMEORIGIN' };
let activeCompression=0;
function acceptsGzip(value){
  return String(value||'').split(',').some(item=>{
    const [name,...params]=item.trim().toLowerCase().split(';').map(s=>s.trim());
    const q=params.find(x=>x.startsWith('q='));
    return name==='gzip'&&(!q||Number(q.slice(2))>0);
  });
}
async function send(req, res, status, body, headers = {}) {
  const type = headers['Content-Type'] || '';
  let payload = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
  const out = { ...baseHeaders, ...headers, 'Vary':'Accept-Encoding' };
  if (payload.length > 1024 && /json|text|javascript|svg/.test(type) &&
      acceptsGzip(req.headers['accept-encoding']) && activeCompression<4) {
    activeCompression++;
    try {payload=await gzip(payload,{level:3});out['Content-Encoding']='gzip';}
    catch { /* The uncompressed body is still valid. */ }
    finally {activeCompression--;}
  }
  if(res.destroyed)return;
  out['Content-Length'] = payload.length;
  res.writeHead(status, out);
  res.end(req.method === 'HEAD' ? undefined : payload);
}
const sendJSON = (req, res, status, data) => send(req, res, status, JSON.stringify(data), { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store' });
async function serveStatic(req, res, pathname) {
  let relative = routes[pathname];
  if (!relative) {
    let decoded;
    try { decoded = decodeURIComponent(pathname); } catch { return false; }
    if (decoded.includes('\0')) return false;
    relative = path.normalize(decoded).replace(/^([/\\])+/, '');
  }
  const file = path.join(root, relative);
  if (!file.startsWith(root + path.sep)) return false;
  const type = types[path.extname(file).toLowerCase()];
  if (!type) return false;
  try {
    const entry=await staticAssets.read(file);
    const immutable=/^(vendor|logos|fonts)[\\/]/.test(relative);
    const headers={...baseHeaders,'Cache-Control':immutable?'public, max-age=86400':'no-cache',
      'ETag':entry.etag,'Vary':'Accept-Encoding'};
    if(matchesTag(req.headers['if-none-match'],entry.etag)){
      res.writeHead(304,headers);res.end();return true;
    }
    const {content,coding}=await staticAssets.encode(entry,type,acceptsGzip(req.headers['accept-encoding']));
    if(res.destroyed)return true;
    headers['Content-Type']=type;
    headers['Content-Length']=content.length;
    if(coding)headers['Content-Encoding']=coding;
    res.writeHead(200,headers);
    res.end(req.method==='HEAD'?undefined:content);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'EISDIR') return false;
    throw error;
  }
}
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    if (p === '/trade-scenarios' && ['GET','HEAD'].includes(req.method)) {
      const q=url.searchParams, venue=q.get('venue'), product=q.get('product');
      const target=new URLSearchParams({venue:venue&&product?venue:'bingx:spot',
        product:venue&&product?product:'BTC-USDT',
        style:q.get('timeframe')==='1H'?'swing':'intraday',auto:'1'});
      res.writeHead(302, {...baseHeaders, Location:'/trade-planner?'+target, 'Cache-Control':'no-store'});
      return res.end();
    }
    if (p === '/api/planner-telegram/webhook') {
      if (req.method!=='POST') return sendJSON(req,res,405,{ok:false});
      try {
        const tg=require('./planner-telegram');
        if(!tg.authorized(req.headers))return sendJSON(req,res,403,{ok:false});
        if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))
          return sendJSON(req,res,415,{ok:false});
        let update;
        try {update=JSON.parse(await readBody(req,16384));}catch {return sendJSON(req,res,400,{ok:false});}
        await tg.webhook(req.headers,update);
        return sendJSON(req,res,200,{ok:true});
      } catch {return sendJSON(req,res,503,{ok:false});}
    }
    if (p === '/api/lab/trade-planner' || p.startsWith('/api/lab/trade-planner/')) {
      try {
        const {data,cookie}=await require('./planner-http').route(req,url,readBody);
        if(cookie)return send(req,res,200,JSON.stringify(data),{
          'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Set-Cookie':cookie,
        });
        return sendJSON(req,res,200,data);
      } catch(error) {
        return sendJSON(req,res,error.status||503,{error:error.status?error.message:'Не удалось получить данные для планировщика.',status:'unavailable'});
      }
    }
    if (p.startsWith('/api/lab/')) {
      if ((p === '/api/lab/telegram' && req.method !== 'POST') || (p !== '/api/lab/telegram' && req.method !== 'GET'))
        return sendJSON(req, res, 405, {error:'Метод не поддерживается'});
      try {
        if (p === '/api/lab/live-depth') return await require('./exchanges/live-depth').sse(req,res,url);
        if (p === '/api/lab/stream') return hub.sse(req, res, url);
        if (p === '/api/lab/stream-batch') return hub.sseBatch(req,res,url);
        let data;
        if (p === '/api/lab/universe') {
          const u=require('./exchanges/universe'),key=url.searchParams.get('venue')||'kraken:spot';
          await u.refresh(key); data=u.page(key,url.searchParams);
        } else if (p === '/api/lab/algo') data=await require('./exchanges/radar').snapshot(url.searchParams.get('venue')||'kraken:spot',url.searchParams.get('product'));
        else if (p === '/api/lab/volume-bridge' || p === '/api/lab/volume-outcome') {
          const args=url.searchParams;
          const chosen=args.has('source')||args.has('target');
          const bridge=chosen?require('./exchanges/multi-volume-bridge'):require('./exchanges/volume-bridge');
          data=await (p.endsWith('volume-bridge') ? bridge.view(args) : bridge.outcome(args));
        }
        else if (p === '/api/lab/algo-search') data=await require('./exchanges/algo-pair-search').searchPairs(url.searchParams.get('venue'),url.searchParams.get('q'));
        else if (p === '/api/lab/rankings') data=await require('./exchanges/rankings').rankings(url.searchParams.get('venue')||'kraken:spot',url.searchParams);
        else if (p === '/api/lab/derivative-history') data=await require('./exchanges/derivative-history').derivativeHistory(url.searchParams.get('venue'),url.searchParams.get('product'),url.searchParams.get('kind'));
        else if (p === '/api/lab/instrument') data=await require('./exchanges/instrument').instrument(url.searchParams.get('venue'),url.searchParams.get('product'));
        else if (p === '/api/lab/catalog-liquidations') {
          const venue=url.searchParams.get('venue'),product=url.searchParams.get('product');
          const v=await require('./exchanges/universe').refresh(venue),m=v.markets.rows.get(product);
          if(!m) throw Object.assign(Error(v.markets.error || 'Пара не найдена на выбранном рынке'),{status:v.markets.error?503:404});
          const asset=m.base.toUpperCase(), selected={venue,product,base:m.base,quote:m.quote};
          data=/^[A-Z0-9]{1,30}$/.test(asset)
            ? {...await marketlight(asset,{catalog:true}),selected}
            : {status:'unsupported_symbol',selected};
        }
        else if (p === '/api/lab/depth-archive') {
          const api=require('./exchanges/depth-archive'),exchange=url.searchParams.get('exchange'),asset=url.searchParams.get('asset');
          const legacy=Object.hasOwn(api.LEGACY,exchange)&&Object.hasOwn(api.LEGACY[exchange],asset) ? api.LEGACY[exchange][asset] : null;
          data=await api.archive(legacy?exchange+(exchange==='kraken'?':spot':':perp'):url.searchParams.get('venue'),legacy||url.searchParams.get('product'));
        }
        else if (p === '/api/lab/depth-history') {
          const depth=require('./exchanges/depth-history');
          data=depth.historySince(await depth.observe(url.searchParams.get('venue'),url.searchParams.get('product')),url.searchParams.get('since'));
        }
        else if (p === '/api/lab/depth') data=await require('./exchanges/depth').book(url.searchParams.get('venue'),url.searchParams.get('product'));
        else if (p === '/api/lab/tape') data=await require('./exchanges/tape').tape(url.searchParams.get('venue'),url.searchParams.get('product'));
        else if (p === '/api/lab/candles') data=await require('./exchanges/candles').candles(url.searchParams.get('venue'),url.searchParams.get('product'),url.searchParams.get('timeframe')||'1m');
        else if (p === '/api/lab/unlocks') data = await require('./unlocks-service').unlocks(Number(url.searchParams.get('year')||new Date().getUTCFullYear()));
        else if (p === '/api/lab/netflow') data = await require('./netflow-service').netflow(url.searchParams.get('address')||undefined);
        else if (p === '/api/lab/capabilities') data=require('./exchanges/source-capabilities').capabilities();
        else if (p === '/api/lab/health') data = {...hub.health(),algo:require('./exchanges/radar').health(),liveDepth:require('./exchanges/live-depth').health()};
        else if (p === '/api/lab/telegram-status') data = {configured:require('./telegram').configured()};
        else if (p === '/api/lab/telegram') data = await require('./telegram').deliver(req);
        else if (p === '/api/lab/arbitrage') {
          const arb=require('./arbitrage-data'),venue=url.searchParams.get('venue'),product=url.searchParams.get('product');
          if(venue || product){
            if(!venue || !product)throw Object.assign(Error('Укажите биржу и пару'),{status:400});
            data=await arb.exactComparisons(venue,product);
          } else data=await arb.comparisons(url.searchParams.get('asset') || 'BTC');
        }
        else if (p === '/api/lab/whale-candidates') {
          const venue=url.searchParams.get('venue');
          const asset = venue ? url.searchParams.get('product') : url.searchParams.get('asset') || 'BTC';
          if (venue) {
            if(venue!=='hyperliquid:perp' || !asset)throw Object.assign(Error('Публичные адреса доступны только для Hyperliquid'),{status:400});
            const v=await require('./exchanges/universe').refreshMarkets(venue);
            if(!v.markets.rows.has(asset))throw Object.assign(Error('Пара Hyperliquid не найдена'),{status:v.markets.error?503:404});
          } else if (!hub.ASSETS.includes(asset)) throw Object.assign(new Error('Неверный актив'), {status:400});
          data = await hub.cached('whale-candidates:' + asset, 30000, async () => {
            const trades = await hub.request('https://api.hyperliquid.xyz/info', {type:'recentTrades', coin:asset});
            if(!Array.isArray(trades))throw Error('Не получен список исполнений Hyperliquid');
            return {source:'Hyperliquid recentTrades', time:Date.now(), addresses:[...new Set(
              trades.filter(t=>t?.coin===asset).flatMap(t=>Array.isArray(t.users)?t.users:[])
                .filter(a=>typeof a==='string' && /^0x[a-fA-F0-9]{40}$/.test(a)).map(a=>a.toLowerCase())
            )].slice(0,12)};
          });
        } else if (p === '/api/lab/radar') {
          const params=Object.fromEntries(url.searchParams), service=require('./radar-service');
          if (params.venue || params.product) {
            if (!params.venue || !params.product) throw Object.assign(Error('Укажите биржу и пару'), {status:400});
            data = await service.instrumentRadar(params.venue,params.product,params.timeframe||'1H',params);
          } else data=await service.radar(params.exchange||'kraken',params.timeframe||'1H',params);
        }
        else if (p === '/api/lab/derivatives') data = await hub.derivativeSnapshot();
        else if (p === '/api/lab/wallet') data = await hub.wallet(url.searchParams.get('address') || '');
        else if (p === '/api/lab/history') data = hub.stream(url.searchParams.get('exchange') || 'kraken', url.searchParams.get('asset') || 'BTC', url.searchParams.get('kind') || 'book').envelope();
        else return sendJSON(req, res, 404, {error:'Раздел не найден'});
        return sendJSON(req, res, 200, data);
      } catch (error) { return sendJSON(req, res, error.status || 503, {error:error.message, status:'OFFLINE', updatedAt:new Date().toISOString()}); }
    }
    if(p==='/api/chart/range'&&req.method==='GET'){
      try{return sendJSON(req,res,200,await require('./historical-data').historicalRange(url.searchParams.get('exchange')||'binance',(url.searchParams.get('symbol')||'BTCUSDT').toUpperCase(),url.searchParams.get('timeframe')||'1H',{start:Number(url.searchParams.get('start')),end:Number(url.searchParams.get('end')),limit:Number(url.searchParams.get('limit')||3000)}))}catch(e){return sendJSON(req,res,e.status||503,{error:e.message,status:'OFFLINE'})}
    }
    if (p === '/api/chart' && req.method === 'GET') {
      try {
        return sendJSON(req, res, 200, await history((url.searchParams.get('exchange') || 'kraken').toLowerCase(), (url.searchParams.get('symbol') || 'BTCUSD').toUpperCase(), url.searchParams.get('timeframe') || '1H'));
      } catch (error) {
        return sendJSON(req, res, error.status || 503, {error:error.status ? error.message : 'Биржа временно недоступна или не предоставляет эту пару. Выберите другую биржу либо повторите запрос.'});
      }
    }
    if (p === '/api/translate' && req.method === 'POST') {
      let texts;
      try { texts = JSON.parse(await readBody(req)).texts; } catch { return sendJSON(req, res, 400, {error:'bad_request'}); }
      if (!Array.isArray(texts) || texts.length > 60 || texts.some(t => typeof t !== 'string' || t.length > 1500 || t.includes('\n')) || texts.join('').length > 9000) return sendJSON(req, res, 400, {error:'bad_request'});
      try { return sendJSON(req, res, 200, {texts:await translateBatch(texts)}); }
      catch (error) { return sendJSON(req, res, error.cooldown ? 503 : 502, {error:'translation_unavailable', cooldown:Boolean(error.cooldown)}); }
    }
    if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405, { Allow:'GET, HEAD, POST' }); return res.end(); }
    if (p === '/chart-vendor.js') {
      const content = await fs.readFile(path.join(__dirname, 'node_modules', 'lightweight-charts', 'dist', 'lightweight-charts.standalone.production.js'));
      return send(req, res, 200, content, {'Content-Type':'text/javascript; charset=utf-8', 'Cache-Control':'public, max-age=86400'});
    }
    if (p === '/api/derivatives') {
      try { return sendJSON(req, res, 200, await derivatives()); }
      catch { return sendJSON(req, res, 503, {error:'Данные Hyperliquid временно недоступны'}); }
    }
    if (p === '/api/liquidations') {
      const asset = (url.searchParams.get('asset') || 'BTC').toUpperCase().slice(0, 12);
      try {
        const data = await marketlight(asset);
        return sendJSON(req, res, data.status === 'invalid_asset' ? 400 : 200, data);
      } catch { return sendJSON(req, res, 200, {status:'unavailable'}); }
    }
    if (p === '/api/liquidity') {
      const asset = (url.searchParams.get('asset') || 'BTC').toUpperCase().slice(0, 12);
      try { return sendJSON(req, res, 200, await liquidity(asset)); }
      catch { return sendJSON(req, res, 400, {error:'Неподдерживаемый инструмент'}); }
    }
    if (p === '/api/news') {
      try { return sendJSON(req, res, 200, await news()); }
      catch { return sendJSON(req, res, 503, {error:'Новости временно недоступны'}); }
    }
    if (p === '/api/calendar') {
      try { return sendJSON(req, res, 200, await calendar()); }
      catch { return sendJSON(req, res, 503, { error:'Календарь временно недоступен. Попробуйте позже.' }); }
    }
    if (p === '/api/market-sparks') return sendJSON(req,res,200,marketSparks());
    if (p === '/api/markets') {
      try { return sendJSON(req, res, 200, await markets()); }
      catch { return sendJSON(req, res, 503, {error:'Котировки временно недоступны'}); }
    }
    if (p === '/healthz') return sendJSON(req, res, 200, {ok:true});
    if (await serveStatic(req, res, p)) return;
    send(req, res, 404, 'Not found', {'Content-Type':'text/plain; charset=utf-8'});
  } catch (error) {
    console.error(error);
    if (!res.headersSent) sendJSON(req, res, 500, { error:'Внутренняя ошибка сервера' });
    else res.end();
  }
});
if (require.main === module) {
  server.on('error', error => {
    if (error.code === 'EADDRINUSE') console.error(`Порт ${PORT} уже занят — скорее всего, скринер уже запущен. Откройте http://localhost:${PORT} или запустите с другим портом: PORT=3001 npm start`);
    else console.error(error);
    process.exit(1);
  });
  server.listen(PORT, () => {
    console.log(`Market Pulse: http://localhost:${PORT}`);
    try {
      const {startArchiveSampler,stopArchiveSampler}=require('./exchanges/depth-archive');
      startArchiveSampler();
      server.once('close',stopArchiveSampler);
    } catch {console.error('Liquidity archive sampler unavailable.');}
    if(!process.env.MP_PLANNER_PRO_SECRET || !process.env.MP_PLANNER_TELEGRAM_TOKEN)return;
    try {
      const telegram=require('./planner-telegram');
      const {createMonitor}=require('./exchanges/planner-telegram-monitor');
      const origin=process.env.MP_PLANNER_TELEGRAM_PUBLIC_URL||'https://market-pulse-o3i2.onrender.com';
      const monitor=createMonitor({telegram,origin});
      let timer, closed=false;
      async function register(attempt=0) {
        let ready=false;
        try { ready=await telegram.ensureWebhook(origin); } catch {}
        if(closed||ready)return;
        if(attempt<3) {
          timer=setTimeout(()=>register(attempt+1),30_000*2**attempt);
          timer.unref?.();
        } else console.error('Planner Telegram: webhook registration unavailable.');
      }
      if(telegram.status().configured) {
        register();
        monitor.start();
        server.once('close',()=>{closed=true;clearTimeout(timer);monitor.stop();});
      }
    } catch { console.error('Planner Telegram: monitoring unavailable.'); }
  });
}
module.exports = { server, loadMarkets };
