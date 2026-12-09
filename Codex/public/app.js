// A host-provided wake page can precede this document and reset timeOrigin.
if(new URLSearchParams(location.search).get("measure")==="1"){
  try{sessionStorage.setItem("mp-route-start",String(performance.timeOrigin));}catch{}
}
const $ = s => document.querySelector(s);
const MP = window.MP || {};
function loadFavorites() {
  try { const saved = JSON.parse(localStorage.getItem('mp-favorites') || '[]'); return new Set(Array.isArray(saved) ? saved.filter(x => typeof x === 'string') : []); }
  catch { return new Set(); }
}
const ALT_CATEGORY = 'Активные альткоины';
const CATEGORIES = ['Все', 'Криптовалюты', 'Избранное', ALT_CATEGORY];
const state = { rows: [], filtered: [], category: 'Все', favorites: loadFavorites(), loading: true, cryptoExpanded: false, krakenOnly: false, preset: 'all', flash: new Map(), firstPaint: true };
const chartState = { exchange: 'BINANCE', pair: 'BTCUSDT' };
const STABLE = new Set(['USDT', 'USDC', 'DAI', 'USDE', 'PYUSD', 'FDUSD']);

/* ---------- Formatting ---------- */
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const nf = new Map();
const number = (value, digits = 2) => {
  if (!Number.isFinite(value)) return '—';
  if (!nf.has(digits)) nf.set(digits, new Intl.NumberFormat('en-US', {minimumFractionDigits: digits, maximumFractionDigits: digits}));
  return nf.get(digits).format(value);
};
// Enough decimals to show meaningful digits for anything from BTC to PEPE.
const priceDigits = value => {
  const abs = Math.abs(value);
  if (abs >= 1000) return 2;
  if (abs >= 1) return abs >= 100 ? 2 : 4;
  if (abs === 0) return 2;
  return Math.min(10, Math.max(4, Math.ceil(-Math.log10(abs)) + 3));
};
const price = value => Number.isFinite(value) ? number(value, priceDigits(value)) : '—';
const compactFmt = new Intl.NumberFormat('en-US', {notation:'compact', maximumFractionDigits:2});
const compact = value => Number.isFinite(value) && value > 0 ? compactFmt.format(value) : '—';
const change = value => Number.isFinite(value) ? `${value > 0 ? '+' : value < 0 ? '−' : ''}${number(Math.abs(value))}%` : '—';
const cls = value => !Number.isFinite(value) || value === 0 ? 'flat' : value > 0 ? 'positive' : 'negative';
const timeFmt = new Intl.DateTimeFormat('ru-RU', {hour:'2-digit', minute:'2-digit'});
const shortDateTime = new Intl.DateTimeFormat('ru-RU', {day:'numeric', month:'short', hour:'2-digit', minute:'2-digit'});

function spark(values, value, height = 30) {
  const nums = (values || []).filter(Number.isFinite);
  if (nums.length < 2) return '<span class="no-chart" aria-hidden="true"></span>';
  const step = Math.max(1, Math.floor(nums.length / 48));
  const sampled = nums.filter((_, i) => i % step === 0);
  if (sampled[sampled.length - 1] !== nums[nums.length - 1]) sampled.push(nums[nums.length - 1]);
  const min = Math.min(...sampled), max = Math.max(...sampled), range = max - min || 1;
  const pad = 3, h = height - pad * 2;
  const pts = sampled.map((n, i) => [(i / (sampled.length - 1) * 100), (pad + h - (n - min) / range * h)]);
  const line = pts.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ');
  const area = `0,${height} ${line} 100,${height}`;
  return `<svg viewBox="0 0 100 ${height}" preserveAspectRatio="none" class="spark ${cls(value)}" role="img" aria-label="Мини-график цены"><polygon points="${area}"/><polyline points="${line}" vector-effect="non-scaling-stroke"/></svg>`;
}
const colors = ['#f7931a','#7584dd','#29a580','#9271e9','#328bc8','#d5a744'];
function icon(row) {
  const hash = [...row.symbol].reduce((sum, char) => sum + char.charCodeAt(0), 0);
  const label = row.category === 'Индексы' ? 'US' : row.category === 'Forex' ? row.symbol.slice(0,2) : row.symbol.slice(0,1);
  const fallback = `<span class="icon-fallback" aria-hidden="true">${escapeHTML(label)}</span>`;
  if (row.category === 'Криптовалюты' && /^[a-z0-9-]+$/.test(row.id)) {
    return `<span class="asset-icon logo-icon" style="--asset:${colors[hash % colors.length]}">${fallback}<img src="/logos/${encodeURIComponent(row.id)}.png" alt="" width="28" height="28" loading="lazy" decoding="async"></span>`;
  }
  const flags = {USD:'us',EUR:'eu',GBP:'gb',JPY:'jp',CHF:'ch',AUD:'au',CAD:'ca',NZD:'nz'};
  if (row.category === 'Forex') {
    const [a, b] = row.symbol.split('/');
    if (flags[a] && flags[b]) return `<span class="pair-icon">${fallback}<img src="https://flagcdn.com/${flags[a]}.svg" alt="" width="20" height="20" loading="lazy"><img src="https://flagcdn.com/${flags[b]}.svg" alt="" width="20" height="20" loading="lazy"></span>`;
  }
  if (row.category === 'Индексы') return `<span class="asset-icon flag-icon">${fallback}<img src="https://flagcdn.com/us.svg" alt="" width="28" height="28" loading="lazy"></span>`;
  return `<span class="asset-icon" style="--asset:${colors[hash % colors.length]}">${fallback}</span>`;
}
// A broken logo hides itself and leaves the lettered fallback visible.
document.addEventListener('error', e => {
  if (e.target instanceof HTMLImageElement && e.target.closest('.asset-icon, .pair-icon')) e.target.remove();
}, true);
const chartPairFor = row => row.altSelection ? row.symbol + 'USD' : row.category === 'Криптовалюты' && !STABLE.has(row.symbol) ? `${row.symbol}USDT` : row.symbol === 'USDC' ? 'USDCUSDT' : null;
const categoryLabel = {'Криптовалюты':'Крипта', 'Индексы':'Индекс', 'Forex':'Forex'};

function openMarketPair(pair) {
  if (pair.endsWith('USD')) {
    location.assign('/charts?' + new URLSearchParams({exchange:'kraken', symbol:pair}));
    return;
  }
  openChart(pair);
  scrollToChart();
}

/* ---------- Summary + stats ---------- */
const summaryCards = [
  {id:'bitcoin', label:'Bitcoin', sub:'BTC / USD'},
  {id:'ethereum', label:'Ethereum', sub:'ETH / USD'},
  {id:'solana', label:'Solana', sub:'SOL / USD'},
  {id:'ripple', label:'XRP', sub:'XRP / USD'}
];
function summary() {
  const host = $('#summary');
  if (!host.children.length) {
    host.innerHTML = summaryCards.map(c => `<article class="ticker" data-summary="${escapeHTML(c.id)}" tabindex="0" role="button" aria-label="${escapeHTML(c.label)}: открыть">
      <div class="ticker-head"><span class="ticker-icon"></span><div><strong>${escapeHTML(c.label)}</strong><small>${escapeHTML(c.sub)}</small></div></div>
      <div class="ticker-price" data-price>—</div>
      <div class="ticker-change"><span class="delta" data-change>—</span><small data-period></small></div>
      <div class="ticker-spark" data-spark></div></article>`).join('');
    MP.reveal?.(host.children, {stagger:.07, delay:.1});
  }
  summaryCards.forEach(c => {
    const card = host.querySelector(`[data-summary="${CSS.escape(c.id)}"]`);
    const row = state.rows.find(x => x.id === c.id);
    if (!card) return;
    if (row && !card.querySelector('.ticker-icon').innerHTML) card.querySelector('.ticker-icon').innerHTML = icon(row);
    const priceEl = card.querySelector('[data-price]');
    if (row && Number.isFinite(row.price)) MP.countTo ? MP.countTo(priceEl, row.price, price) : priceEl.textContent = price(row.price);
    const ch = card.querySelector('[data-change]');
    ch.textContent = row ? change(row.change) : 'Нет данных';
    ch.className = `delta ${row ? cls(row.change) : ''}`;
    card.querySelector('[data-period]').textContent = row ? `${row.period} · ${row.source}` : '';
    card.querySelector('[data-spark]').innerHTML = row ? spark(row.spark, row.change, 44) : '';
    card.classList.toggle('is-empty', !row);
  });
}
function renderTradingWidgets() {
  const rows = state.rows.filter(r => r.category === 'Криптовалюты' && r.source === 'Kraken' && !STABLE.has(r.symbol));
  const changes = rows.filter(r => Number.isFinite(r.change));
  const rising = changes.filter(r => r.change > 0), falling = changes.filter(r => r.change < 0);
  const leader = rising.reduce((best, row) => !best || row.change > best.change ? row : best, null);
  const laggard = falling.reduce((best, row) => !best || row.change < best.change ? row : best, null);
  const volume = rows.filter(r => Number.isFinite(r.volume) && r.volume > 0).reduce((best, row) => !best || row.volume > best.volume ? row : best, null);
  const ratio = rising.length + falling.length ? rising.length / (rising.length + falling.length) * 100 : 50;
  const move = (row, empty) => row ? `<strong class="stat-value">${escapeHTML(row.symbol)} <span class="${cls(row.change)}">${change(row.change)}</span></strong>` : `<strong class="stat-value muted">${empty}</strong>`;
  $('#tradingWidgets').innerHTML = `
    <article class="stat"><span class="stat-label">Крипта: рост / падение</span><strong class="stat-value"><span class="positive">${changes.length ? rising.length : '—'}</span><span class="muted"> / </span><span class="negative">${changes.length ? falling.length : '—'}</span></strong><div class="meter" role="presentation"><i style="width:${ratio.toFixed(1)}%"></i></div></article>
    <article class="stat"><span class="stat-label">Лидер роста</span>${move(leader, changes.length ? 'Нет роста' : '—')}<small>Kraken · от открытия</small></article>
    <article class="stat"><span class="stat-label">Лидер падения</span>${move(laggard, changes.length ? 'Нет снижения' : '—')}<small>Kraken · от открытия</small></article>
    <article class="stat"><span class="stat-label">Наибольший объём</span><strong class="stat-value">${volume ? `${escapeHTML(volume.symbol)} <span class="muted">$${compact(volume.volume)}</span>` : '—'}</strong><small>≈ USD за 24 часа</small></article>`;
}
function renderMarketMap() {
  const rows = state.rows.filter(row => row.category === 'Криптовалюты' && row.source === 'Kraken' && Number.isFinite(row.change) && !STABLE.has(row.symbol));
  rows.sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0));
  const maxVol = Math.max(1, ...rows.map(r => r.volume || 0));
  $('#marketMap').innerHTML = rows.length ? rows.map((row, i) => {
    const tone = row.change > 0 ? 'up' : row.change < 0 ? 'down' : 'flat';
    const intensity = Math.min(Math.abs(row.change) / 8, 1);
    const size = i < 2 ? 'xl' : (row.volume || 0) / maxVol > .04 ? 'lg' : '';
    return `<button type="button" class="map-tile ${tone} ${size} ${intensity > .35 ? 'strong' : ''}" style="--i:${(0.18 + intensity * 0.62).toFixed(2)}" data-map-symbol="${escapeHTML(row.symbol)}" aria-label="${escapeHTML(row.name)}: ${change(row.change)}, открыть график"><strong>${escapeHTML(row.symbol)}</strong><span>${change(row.change)}</span></button>`;
  }).join('') : `<span class="market-map-empty">${state.loading ? 'Загружаем данные Kraken…' : 'Данные Kraken недоступны. Карта не подменяет их котировками других источников.'}</span>`;
}

/* ---------- Screener ---------- */
const sortKeys = {
  changeDesc:['change', -1], changeAsc:['change', 1], priceDesc:['price', -1], priceAsc:['price', 1],
  volume:['volume', -1], volumeAsc:['volume', 1], name:['name', 1], nameDesc:['name', -1]
};
function applySort(rows, sort) {
  const spec = sortKeys[sort];
  if (!spec) return rows;
  const [key, dir] = spec;
  if (key === 'name') return rows.sort((a, b) => dir * a.name.localeCompare(b.name, 'ru'));
  return rows.sort((a, b) => {
    const x = a[key], y = b[key];
    if (!Number.isFinite(x)) return Number.isFinite(y) ? 1 : 0;
    if (!Number.isFinite(y)) return -1;
    return dir * (x - y);
  });
}
function render(marketChanged = false) {
  const q = $('#search').value.trim().toLowerCase(), direction = $('#direction').value, sort = $('#sort').value, minimum = Number($('#minChange').value);
  const selectedAlts = state.category === ALT_CATEGORY;
  $('#altMethod').hidden = !selectedAlts;
  let rows = state.rows.filter(r => (state.category === 'Все' || (selectedAlts && r.altSelection) || (state.category === 'Избранное' ? state.favorites.has(r.id) : r.category === state.category)) &&
    (!state.krakenOnly || r.source === 'Kraken') && `${r.symbol} ${r.name}`.toLowerCase().includes(q) &&
    (!minimum || (Number.isFinite(r.change) && Math.abs(r.change) >= minimum)) &&
    (direction === 'all' || (Number.isFinite(r.change) && (direction === 'up' ? r.change > 0 : r.change < 0))));
  rows = applySort(rows, sort);
  const matchedCount = rows.length;
  const collapse = !q && state.category !== 'Избранное';
  const cryptoCount = rows.filter(r => r.category === 'Криптовалюты').length;
  let cryptoSeen = 0;
  const visible = rows.filter(r => !collapse || r.category !== 'Криптовалюты' || ++cryptoSeen <= 8 || state.cryptoExpanded);
  const lastCryptoIndex = visible.reduce((last, row, index) => row.category === 'Криптовалюты' ? index : last, -1);
  state.filtered = visible;
  $('#clearSearch').hidden = !q;
  $('#export').disabled = !visible.length;
  $('#rows').innerHTML = visible.map((r, index) => {
    const fav = state.favorites.has(r.id);
    const pair = chartPairFor(r);
    const flash = state.flash.get(r.id);
    const detail = selectedAlts && r.altSelection
      ? `Корр. ${number(r.altSelection.correlation)} · σ ${number(r.altSelection.volatilityRatio)}× BTC`
      : r.name;
    return `<tr class="${pair ? 'clickable-row' : ''}" ${pair ? `data-chart-pair="${escapeHTML(pair)}"` : ''}>
    <td class="star-col"><button type="button" class="favorite ${fav ? 'selected' : ''}" data-id="${escapeHTML(r.id)}" aria-pressed="${fav}" aria-label="${fav ? 'Убрать из избранного' : 'Добавить в избранное'}: ${escapeHTML(r.symbol)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.8z"/></svg></button></td>
    <td><div class="asset">${icon(r)}<div class="asset-name">${pair ? `<button type="button" class="asset-open" data-open-pair="${escapeHTML(pair)}" aria-label="Открыть график ${escapeHTML(r.symbol)}">${escapeHTML(r.symbol)}</button>` : `<strong>${escapeHTML(r.symbol)}</strong>`}<small title="${escapeHTML(detail)}">${escapeHTML(detail)}</small></div><span class="tag">${escapeHTML(categoryLabel[r.category] || r.category)}</span></div></td>
    <td class="num"><span class="price-cell ${flash ? `flash-${flash}` : ''}">${price(r.price)}</span><small>${escapeHTML(r.source)}</small></td>
    <td class="num"><span class="delta ${cls(r.change)}">${change(r.change)}</span><small>${escapeHTML(r.period)}</small></td>
    <td class="num secondary hide-md">${price(r.low)}</td><td class="num secondary hide-md">${price(r.high)}</td><td class="num secondary hide-sm">${compact(r.volume)}</td><td class="spark-col hide-sm">${spark(r.spark, r.change)}</td></tr>${collapse && cryptoCount > 8 && index === lastCryptoIndex ? `<tr class="more-row"><td colspan="8"><button type="button" class="btn ghost" id="cryptoMore" aria-expanded="${state.cryptoExpanded}">${state.cryptoExpanded ? 'Свернуть криптовалюты' : `Ещё криптовалюты · ${cryptoCount - 8}`}</button></td></tr>` : ''}`;
  }).join('');
  $('#empty').hidden = visible.length > 0;
  $('#empty').textContent = state.loading ? 'Загружаем рыночные данные…' : state.rows.length === 0 ? 'Не удалось загрузить данные. Проверьте подключение и нажмите «Обновить».' : state.category === 'Избранное' && !state.favorites.size ? 'Отмечайте инструменты звёздочкой — они появятся здесь.' : 'Ничего не найдено. Измените фильтры или нажмите «Сбросить».';
  $('#shown').textContent = state.loading ? 'Загрузка инструментов…' : `Показано ${visible.length} из ${matchedCount}`;
  $('#totalCount').textContent = state.rows.length;
  $('#favCount').textContent = state.favorites.size;
  const up = state.rows.filter(r => Number.isFinite(r.change) && r.change > 0).length;
  const down = state.rows.filter(r => Number.isFinite(r.change) && r.change < 0).length;
  $('#risers').textContent = state.rows.length ? up : '—'; $('#fallers').textContent = state.rows.length ? down : '—';
  $('#breadthFill').style.width = `${up + down ? up / (up + down) * 100 : 50}%`;
  document.querySelectorAll('.tab').forEach(el => { const on = el.dataset.category === state.category; el.classList.toggle('active', on); el.setAttribute('aria-selected', String(on)); });
  document.querySelectorAll('[data-side]').forEach(el => el.classList.toggle('selected', el.dataset.side === state.category));
  document.querySelectorAll('[data-preset]').forEach(el => { const on = selectedAlts ? el.dataset.preset === 'alts' : el.dataset.preset === state.preset; el.classList.toggle('active', on); el.setAttribute('aria-pressed', String(on)); });
  const spec = sortKeys[sort];
  document.querySelectorAll('.sort-heading').forEach(btn => {
    const th = btn.closest('th');
    const on = spec && spec[0] === btn.dataset.sort;
    th.setAttribute('aria-sort', on ? (spec[1] > 0 ? 'ascending' : 'descending') : 'none');
    btn.dataset.dir = on ? (spec[1] > 0 ? 'asc' : 'desc') : '';
  });
  if (marketChanged) { summary(); renderTradingWidgets(); renderMarketMap(); }
  syncURL();
}
function syncURL() {
  const params = new URLSearchParams();
  if (state.category === ALT_CATEGORY) params.set('preset', 'alts');
  else if (state.category !== 'Все') params.set('market', state.category);
  const q = $('#search').value.trim(); if (q) params.set('q', q);
  if ($('#sort').value !== 'default') params.set('sort', $('#sort').value);
  if ($('#direction').value !== 'all') params.set('dir', $('#direction').value);
  if ($('#minChange').value !== '0') params.set('min', $('#minChange').value);
  const next = `${location.pathname}${params.size ? `?${params}` : ''}${location.hash}`;
  if (next !== `${location.pathname}${location.search}${location.hash}`) history.replaceState(null, '', next);
}
function readURL() {
  const params = new URLSearchParams(location.search);
  if (params.get('preset') === 'alts') { state.category = ALT_CATEGORY; $('#sort').value = 'volume'; }
  const market = params.get('market'); if (CATEGORIES.includes(market)) state.category = market;
  const setIf = (id, value) => { const el = $(id); if (value && [...el.options].some(o => o.value === value)) el.value = value; };
  if (params.get('q')) $('#search').value = params.get('q').slice(0, 40);
  setIf('#sort', params.get('sort')); setIf('#direction', params.get('dir')); setIf('#minChange', params.get('min'));
  if (params.size) state.preset = '';
}
function setCategory(category) { if (state.category !== category) state.cryptoExpanded = false; state.category = category; state.krakenOnly = false; state.preset = category === 'Все' && state.preset !== 'alts' ? state.preset : ''; render(); }
const scrollToScreener = () => $('#screenerSection').scrollIntoView({behavior: MP.reducedMotion?.() ? 'auto' : 'smooth', block:'start'});
const scrollToChart = () => $('#chartSection').scrollIntoView({behavior: MP.reducedMotion?.() ? 'auto' : 'smooth', block:'start'});

let marketRefreshInFlight = false, lastMarketAttempt = 0, lastBriefRefresh = 0;
let snapshotTime=null, sparkTimer=null, recheckTimer=null, recheckCount=0;
function updateMiniCharts(attempt=0) {
  clearTimeout(sparkTimer);
  if(attempt>=5||document.hidden||!state.rows.some(r=>r.source==='Kraken'&&!r.spark?.length))return;
  sparkTimer=setTimeout(async()=>{
    if(document.hidden)return;
    try{
      const r=await fetch('/api/market-sparks',{signal:AbortSignal.timeout(5000)});
      if(!r.ok)return;
      const data=await r.json(),series=data.series||{};
      let changed=false;
      for(const row of state.rows){
        const points=series[row.id];
        if(row.source!=='Kraken'||!Array.isArray(points)||points.length<2||row.spark?.length)continue;
        row.spark=points;changed=true;
        const card=$(`[data-summary="${CSS.escape(row.id)}"] [data-spark]`);
        if(card)card.innerHTML=spark(points,row.change,44);
      }
      if(changed&&$('#marketCatalogMain').hidden)render();
      if(data.pending)updateMiniCharts(attempt+1);
    }catch{}
  },attempt<2?1200:3500);
}
async function refresh() {
  if (marketRefreshInFlight) return;
  marketRefreshInFlight = true;
  clearTimeout(recheckTimer);
  lastMarketAttempt = Date.now();
  $('#refresh').classList.add('spinning');
  $('#refresh').setAttribute('aria-busy', 'true');
  let paint=state.loading, retry=false;
  try {
    const response = await fetch('/api/markets', { cache:'no-store', signal:AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error('Ошибка сервера');
    const data = await response.json();
    if (!Array.isArray(data.rows) || !Array.isArray(data.errors) || !data.rows.length) throw new Error('Нет котировок');
    paint ||= snapshotTime!==data.fetchedAt;
    snapshotTime=data.fetchedAt;
    retry=data.refreshing===true;
    if(!retry || paint)recheckCount=0;
    const previous = new Map(state.rows.map(r => [r.id, r.price]));
    state.flash = new Map();
    for (const r of data.rows) {
      const before = previous.get(r.id);
      if (Number.isFinite(before) && Number.isFinite(r.price) && before !== r.price) state.flash.set(r.id, r.price > before ? 'up' : 'down');
    }
    state.rows = data.rows.filter(r => r.category === 'Криптовалюты');
    state.loading = false;
    $('#statusText').textContent = data.stale ? 'Последние котировки' : data.errors.length ? 'Частичные данные' : 'В сети';
    $('.status').classList.toggle('warning', !!data.stale || data.errors.length > 0);
    $('.status').classList.remove('offline');
    const fetched = new Date(data.fetchedAt);
    $('#updateTime').textContent = Number.isNaN(fetched.getTime()) ? 'Данные обновлены.' : `Обновлено в ${timeFmt.format(fetched)}.`;
    $('#notice').hidden = !data.errors.length;
    $('#notice').textContent = data.errors.length ? `Часть данных недоступна: ${data.errors.join('; ')}. Остальное показано полностью.` : '';
  } catch {
    state.loading = false;
    $('#statusText').textContent = 'Нет соединения';
    $('.status').classList.add('offline');
    $('#notice').hidden = false;
    $('#notice').textContent = state.rows.length ? 'Не удалось обновить котировки. Показаны последние полученные данные — нажмите «Обновить», чтобы повторить.' : 'Сервер не отвечает. Убедитесь, что скринер запущен (npm start), и нажмите «Обновить».';
  } finally {
    lastMarketAttempt = Date.now(); marketRefreshInFlight = false;
    $('#refresh').classList.remove('spinning'); $('#refresh').removeAttribute('aria-busy');
    if(paint)render(true);
    if(retry&&recheckCount<4){
      recheckCount++;
      recheckTimer=setTimeout(()=>{if(!document.hidden&&!marketRefreshInFlight)refresh();},1800);
    }
    updateMiniCharts();
    setTimeout(() => state.flash.clear(), 1600);
  }
}

/* ---------- Events ---------- */
document.querySelectorAll('.tab').forEach(el => el.addEventListener('click', () => setCategory(el.dataset.category)));
$('.tabs').addEventListener('keydown', e => {
  if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
  const tabs = [...document.querySelectorAll('.tab')];
  const i = tabs.indexOf(document.activeElement);
  if (i < 0) return;
  const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
  next.focus(); next.click();
});
document.querySelectorAll('[data-side]').forEach(el => el.addEventListener('click', () => { setCategory(el.dataset.side); scrollToScreener(); }));
$('#sideFavorites').addEventListener('click', () => { setCategory('Избранное'); scrollToScreener(); });
$('#rows').addEventListener('click', e => {
  if (e.target.closest('#cryptoMore')) { state.cryptoExpanded = !state.cryptoExpanded; render(); return; }
  const button = e.target.closest('[data-id]');
  if (button) {
    const id = button.dataset.id;
    state.favorites.has(id) ? state.favorites.delete(id) : state.favorites.add(id);
    try { localStorage.setItem('mp-favorites', JSON.stringify([...state.favorites])); } catch { /* Storage may be disabled. */ }
    render();
    const again = document.querySelector(`.favorite[data-id="${CSS.escape(id)}"]`);
    again?.focus();
    if (again && window.gsap && !MP.reducedMotion?.()) gsap.fromTo(again, {scale:.6}, {scale:1, duration:.5, ease:'elastic.out(1,.5)'});
    return;
  }
  const row = e.target.closest('[data-open-pair], [data-chart-pair]');
  if (row) openMarketPair(row.dataset.openPair || row.dataset.chartPair);
});
$('#summary').addEventListener('click', e => openSummary(e.target.closest('[data-summary]')));
$('#summary').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openSummary(e.target.closest('[data-summary]')); } });
function openSummary(card) {
  if (!card) return;
  const row = state.rows.find(r => r.id === card.dataset.summary);
  if (!row) return;
  const pair = chartPairFor(row);
  if (pair) { openMarketPair(pair); return; }
  $('#search').value = row.symbol; setCategory('Все'); scrollToScreener();
}

/* ---------- TradingView ---------- */
let chartInitialized = false;
function tvSymbol(exchange, pair) {
  if (exchange === 'HYPERLIQUID') return `HYPERLIQUID:${pair.replace(/(USDT|USDC|USD)$/, '')}USDC.P`;
  return `${exchange}:${pair}`;
}
function openChart(pair = chartState.pair) {
  const clean = String(pair).toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!clean) { $('#chartSymbol').focus(); return; }
  chartInitialized = true;
  chartState.pair = clean;
  $('#chartSymbol').value = clean;
  document.querySelectorAll('.exchange').forEach(el => { const on = el.dataset.exchange === chartState.exchange; el.classList.toggle('active', on); el.setAttribute('aria-checked', String(on)); });
  document.querySelectorAll('[data-pair]').forEach(el => el.classList.toggle('active', el.dataset.pair === clean));
  const dark = (MP.theme?.() || 'dark') === 'dark';
  const widget = $('#chartWidget');
  widget.replaceChildren();
  const container = document.createElement('div');
  container.className = 'tradingview-widget-container';
  container.style.cssText = 'height:100%;width:100%';
  const content = document.createElement('div');
  content.className = 'tradingview-widget-container__widget';
  content.style.cssText = 'height:100%;width:100%';
  const script = document.createElement('script');
  script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
  script.async = true;
  script.textContent = JSON.stringify({ autosize:true, symbol:tvSymbol(chartState.exchange, clean), interval:'60', timezone:'Etc/UTC', theme:dark ? 'dark' : 'light', style:'1', locale:'ru',
    backgroundColor:dark ? '#141416' : '#ffffff', gridColor:dark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)', allow_symbol_change:true, hide_side_toolbar:false, withdateranges:true, support_host:'https://www.tradingview.com' });
  container.append(content, script); widget.append(container);
}
window.addEventListener('mp:themechange', () => { if (chartInitialized) openChart(); });
document.querySelectorAll('.exchange').forEach(el => el.addEventListener('click', () => { chartState.exchange = el.dataset.exchange; openChart(); }));
document.querySelectorAll('[data-pair]').forEach(el => el.addEventListener('click', () => openChart(el.dataset.pair)));
$('#chartForm').addEventListener('submit', e => { e.preventDefault(); openChart($('#chartSymbol').value); });

['search','direction','minChange','sort'].forEach(id => $(`#${id}`).addEventListener(id === 'search' ? 'input' : 'change', () => { state.preset = ''; render(); }));
$('#marketMap').addEventListener('click', event => {
  const tile = event.target.closest('[data-map-symbol]');
  if (tile) {
    const asset = state.rows.find(row => row.symbol === tile.dataset.mapSymbol);
    if (asset) openMarketPair(chartPairFor(asset) || asset.symbol + 'USDT');
  }
});
document.querySelectorAll('[data-preset]').forEach(button => button.addEventListener('click', () => {
  const preset = button.dataset.preset;
  state.preset = preset;
  state.category = preset === 'alts' ? ALT_CATEGORY : preset === 'volume' ? 'Криптовалюты' : 'Все';
  state.krakenOnly = preset === 'volume';
  state.cryptoExpanded = preset !== 'all';
  $('#search').value = '';
  $('#direction').value = preset === 'gainers' ? 'up' : preset === 'losers' ? 'down' : 'all';
  $('#minChange').value = preset === 'movers' ? '3' : '0';
  $('#sort').value = preset === 'gainers' ? 'changeDesc' : preset === 'losers' ? 'changeAsc' : ['volume', 'alts'].includes(preset) ? 'volume' : preset === 'movers' ? 'changeDesc' : 'default';
  render();
}));
$('#clearSearch').addEventListener('click', () => { $('#search').value = ''; $('#search').focus(); render(); });
document.addEventListener('keydown', e => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || document.body.classList.contains('palette-open');
  if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !typing) {
    e.preventDefault(); $('#search').focus({preventScroll:true}); $('#search').scrollIntoView({behavior:'smooth', block:'center'});
  }
  if (e.key === 'Escape' && document.activeElement === $('#search')) { $('#search').value = ''; render(); $('#search').blur(); }
});
// Header sort: first click sorts the natural way (numbers high→low, names A→Z), the next flips it.
const headingSorts = { change:['changeDesc', 'changeAsc'], price:['priceDesc', 'priceAsc'], volume:['volume', 'volumeAsc'], name:['name', 'nameDesc'] };
document.querySelectorAll('.sort-heading').forEach(button => button.addEventListener('click', () => {
  const [first, second] = headingSorts[button.dataset.sort];
  $('#sort').value = $('#sort').value === first ? second : first;
  state.preset = '';
  render();
}));
$('#export').addEventListener('click', () => {
  const fields = ['symbol','name','category','price','change','low','high','volume','source','updated'];
  const safe = value => {
    let text = String(value ?? '');
    if (typeof value === 'string' && /^[\s]*[=+\-@\t\r]/.test(text)) text = "'" + text;
    return `"${text.replace(/"/g, '""')}"`;
  };
  const csv = '\ufeff' + [fields.map(safe).join(','), ...state.filtered.map(row => fields.map(field => safe(row[field])).join(','))].join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], {type:'text/csv;charset=utf-8'}));
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const a = document.createElement('a'); a.href = url; a.download = `market-pulse-${stamp}.csv`; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
});
$('#reset').addEventListener('click', () => {
  $('#search').value = ''; $('#direction').value = 'all'; $('#minChange').value = '0'; $('#sort').value = 'default';
  state.cryptoExpanded = false; state.krakenOnly = false; state.category = 'Все'; state.preset = 'all'; render();
});
$('#refresh').addEventListener('click', () => { refresh(); refreshDerivatives(); });

/* ---------- News + calendar briefs ---------- */
function renderBrief(items) {
  $('#newsBrief').innerHTML = items.map(item => {
    const date = item.published ? new Date(item.published) : null;
    const time = date && !Number.isNaN(date.getTime()) ? shortDateTime.format(date) : '';
    return `<a class="brief-item" href="${escapeHTML(item.url)}" target="_blank" rel="noopener noreferrer"><span class="brief-meta"><span class="tag" translate="no">${escapeHTML(item.source)}</span><time>${escapeHTML(time)}</time></span><strong title="${escapeHTML(item.originalTitle || '')}">${escapeHTML(item.title)}</strong></a>`;
  }).join('') || '<p class="brief-empty">Новости временно недоступны. Откройте полный раздел или зайдите позже.</p>';
}
let newsBriefLoading=false;
async function refreshBrief() {
  if(newsBriefLoading)return;
  newsBriefLoading=true;
  $('#newsBriefStatus').textContent='Загружаем новости…';
  try {
    const response = await fetch('/api/news', {cache:'no-store',signal:AbortSignal.timeout(16000)});
    if (!response.ok) throw new Error('Ошибка сервера');
    const data = await response.json();
    if (!Array.isArray(data.items)) throw new Error('Некорректный ответ');
    const items = data.items.slice(0, 4);
    renderBrief(items);
    $('#newsBriefStatus').textContent = 'Переводим…';
    const translated = await window.translateItemsToRussian(items, ['title']);
    renderBrief(translated.items);
    const warnings = [];
    if (data.errors?.length) warnings.push(`Недоступны: ${data.errors.join(', ')}`);
    if (translated.failed) warnings.push('часть заголовков без перевода');
    $('#newsBriefStatus').textContent = warnings.length ? warnings.join(' · ') : 'Автоматический перевод Google · ссылки ведут на оригиналы';
  } catch {
    renderBrief([]);
    $('#newsBriefStatus').textContent = 'Не удалось загрузить ленту';
  } finally { newsBriefLoading=false; }
}
const impactRu = {High:'Высокая', Medium:'Средняя', Low:'Низкая'};
function renderCalendarBrief(items) {
  $('#calendarBrief').innerHTML = items.map(item => {
    const date = new Date(item.date);
    const when = Number.isNaN(date.getTime()) ? 'Время не указано' : shortDateTime.format(date);
    const unit = item.unit ? ` ${item.unit}` : '';
    const forecast = item.forecast ? `${item.forecast}${unit}` : '—';
    const previous = item.previous ? `${item.previous}${unit}` : '—';
    return `<a class="brief-item" href="/news#calendar"><span class="brief-meta"><span class="tag" translate="no">${escapeHTML(item.currency || '—')}</span><span class="impact-dot high" aria-label="Важность: ${impactRu[item.impact] || 'высокая'}"></span><time>${escapeHTML(when)}</time></span><strong title="${escapeHTML(item.originalTitle || '')}">${escapeHTML(item.title)}</strong><span class="brief-values">${item.actual ? `Факт <b>${escapeHTML(item.actual + unit)}</b> · ` : ''}Прогноз <b>${escapeHTML(forecast)}</b> · Пред. <b>${escapeHTML(previous)}</b></span></a>`;
  }).join('') || '<p class="brief-empty">Событий высокой важности до конца недели в ленте нет.</p>';
}
let calendarBriefLoading = false;
async function refreshCalendarBrief() {
  if (calendarBriefLoading) return;
  calendarBriefLoading = true;
  $('#calendarBriefStatus').textContent='Загружаем события…';
  try {
    const response = await fetch('/api/calendar', {cache:'no-store',signal:AbortSignal.timeout(16000)});
    if (!response.ok) throw new Error('Календарь недоступен');
    const data = await response.json();
    if (!Array.isArray(data.items)) throw new Error('Некорректный ответ');
    const now = Date.now();
    const high = data.items.filter(item => item.impact === 'High' && Number.isFinite(Date.parse(item.date)));
    let items = high.filter(item => Date.parse(item.date) >= now).sort((a,b) => Date.parse(a.date) - Date.parse(b.date)).slice(0, 3);
    // Late in the week nothing important may be left: show the latest releases with their actual values instead.
    const recent = !items.length;
    if (recent) items = high.filter(item => Date.parse(item.date) < now).sort((a,b) => Date.parse(b.date) - Date.parse(a.date)).slice(0, 3);
    $('#calendarBrief').dataset.mode = recent ? 'recent' : 'upcoming';
    renderCalendarBrief(items);
    $('#calendarBriefStatus').textContent = 'Переводим…';
    const translated = await window.translateItemsToRussian(items, ['title','unit']);
    renderCalendarBrief(translated.items);
    const messages = [`Источник: ${data.source || 'не указан'}`];
    if (recent && items.length) messages.unshift('Предстоящих важных событий на этой неделе нет — показаны последние');
    if (data.source === 'XOOMAR') messages.push('резервная лента, только США');
    if (data.stale) messages.push('показаны сохранённые данные');
    if (translated.failed) messages.push('часть событий без перевода');
    $('#calendarBriefStatus').textContent = messages.join(' · ');
  } catch {
    $('#calendarBrief').innerHTML = '<p class="brief-empty">Не удалось загрузить события. Откройте календарь позже.</p>';
    $('#calendarBriefStatus').textContent = 'Источник календаря временно недоступен';
  } finally { calendarBriefLoading = false; }
}
function refreshBriefs() { lastBriefRefresh = Date.now(); refreshBrief(); refreshCalendarBrief(); }
{
  const today = new Intl.DateTimeFormat('ru-RU', {weekday:'long', day:'numeric', month:'long'}).format(new Date());
  $('#today').textContent = today.charAt(0).toUpperCase() + today.slice(1);
}

/* ---------- Derivatives ---------- */
function fundingCell(value) {
  if (!Number.isFinite(value)) return '—';
  const rounded = Math.round(value * 10000) / 10000;
  return `<span class="${cls(rounded)}">${rounded > 0 ? '+' : rounded < 0 ? '−' : ''}${number(Math.abs(rounded), 4)}%</span>`;
}
const derivativesState = {rows:[], limit:25, loading:false, lastAttempt:0, fetchedAt:null};
function renderDerivatives() {
  const query = $('#derivativesSearch').value.trim().toLowerCase();
  const funding = $('#derivativesFunding').value, minimum = Number($('#derivativesOI').value), sort = $('#derivativesSort').value;
  const rows = derivativesState.rows.filter(row => row.symbol.toLowerCase().includes(query) &&
    (!minimum || (Number.isFinite(row.openInterestValue) && row.openInterestValue >= minimum)) &&
    (funding === 'all' || (Number.isFinite(row.funding) && (funding === 'positive' ? row.funding > 0 : funding === 'negative' ? row.funding < 0 : Math.abs(row.funding) >= .01))));
  const key = sort === 'volume' ? 'volume' : sort === 'oi' ? 'openInterestValue' : sort.startsWith('funding') ? 'funding' : 'change';
  const ascending = sort.endsWith('Low');
  rows.sort((a,b) => {
    if (!Number.isFinite(a[key])) return Number.isFinite(b[key]) ? 1 : 0;
    if (!Number.isFinite(b[key])) return -1;
    return ascending ? a[key] - b[key] : b[key] - a[key];
  });
  const money = value => Number.isFinite(value) ? (value > 0 ? compact(value) : '0') : '—';
  $('#derivativesRows').innerHTML = rows.slice(0, derivativesState.limit).map(row => `<tr class="clickable-row" data-hl="${escapeHTML(row.symbol)}">
    <td><button type="button" class="asset-open" data-hl="${escapeHTML(row.symbol)}" aria-label="Открыть график ${escapeHTML(row.symbol)} на Hyperliquid" translate="no">${escapeHTML(row.symbol)}</button><small>PERP · USDC</small></td>
    <td class="num">${price(row.mark)}</td><td class="num"><span class="delta ${cls(row.change)}">${change(row.change)}</span></td>
    <td class="num secondary">${money(row.volume)}</td><td class="num secondary">${money(row.openInterestValue)}</td>
    <td class="num">${fundingCell(row.funding)}</td></tr>`).join('');
  $('#derivativesEmpty').hidden = rows.length > 0;
  $('#derivativesEmpty').textContent = derivativesState.loading ? 'Загружаем контракты…' : derivativesState.rows.length ? 'По этим фильтрам контрактов нет.' : 'Данные Hyperliquid недоступны. Нажмите «Обновить».';
  $('#derivativesCount').textContent = rows.length ? `Показано ${Math.min(rows.length, derivativesState.limit)} из ${rows.length}` : '';
  $('#derivativesMore').hidden = rows.length <= derivativesState.limit;
}
$('#derivativesRows').addEventListener('click', e => {
  const el = e.target.closest('[data-hl]');
  if (!el) return;
  chartState.exchange = 'HYPERLIQUID';
  openChart(`${el.dataset.hl}USDC`); scrollToChart();
});
async function refreshDerivatives() {
  if (derivativesState.loading) return;
  derivativesState.loading = true; derivativesState.lastAttempt = Date.now();
  $('#derivativesRefresh').disabled = true;
  if (!derivativesState.rows.length) renderDerivatives();
  try {
    const response = await fetch('/api/derivatives', {cache:'no-store', signal:AbortSignal.timeout(20000)});
    if (!response.ok) throw new Error('Источник недоступен');
    const data = await response.json();
    if (!Array.isArray(data.rows) || !data.rows.length) throw new Error('Нет данных');
    derivativesState.rows = data.rows;
    derivativesState.fetchedAt = data.fetchedAt;
    const parsed = new Date(data.fetchedAt);
    const time = Number.isNaN(parsed.getTime()) ? '' : parsed.toLocaleTimeString('ru-RU', {hour:'2-digit', minute:'2-digit', second:'2-digit'});
    $('#derivativesStatus').textContent = data.stale ? `Нет связи · снимок ${time}` : `Снимок ${time}`;
    $('#derivativesStatus').classList.toggle('warning', Boolean(data.stale));
  } catch {
    $('#derivativesStatus').textContent = derivativesState.fetchedAt ? 'Нет связи · старый снимок' : 'Источник недоступен';
    $('#derivativesStatus').classList.add('warning');
  } finally {
    derivativesState.loading = false; derivativesState.lastAttempt = Date.now(); $('#derivativesRefresh').disabled = false; renderDerivatives();
  }
}
['derivativesSearch','derivativesFunding','derivativesOI','derivativesSort'].forEach(id => $(`#${id}`).addEventListener(id === 'derivativesSearch' ? 'input' : 'change', () => { derivativesState.limit = 25; renderDerivatives(); }));
$('#derivativesMore').addEventListener('click', () => { derivativesState.limit += 25; renderDerivatives(); });
$('#derivativesRefresh').addEventListener('click', refreshDerivatives);

/* ---------- Refresh cadence ---------- */
const refreshRate = $('#refreshRate');
try { const saved = localStorage.getItem('mp-refresh-rate'); if (['0','60000','120000','300000'].includes(saved)) refreshRate.value = saved; } catch {}
function describeRefresh() { $('#refreshDescription').textContent = Number(refreshRate.value) ? `Автообновление: ${Number(refreshRate.value) / 60000} мин` : 'Обновление вручную'; }
describeRefresh();
refreshRate.addEventListener('change', () => { describeRefresh(); try { localStorage.setItem('mp-refresh-rate', refreshRate.value); } catch {} });
const canFetch = () => document.visibilityState !== 'hidden' && navigator.onLine !== false;
const nearOverview=new Set();
function updateNearbyOverview(at=Date.now()) {
  if(!canFetch())return;
  const interval=Number(refreshRate.value);
  if(nearOverview.has("derivatives") && (!derivativesState.lastAttempt ||
      (interval>0 && at-derivativesState.lastAttempt>=interval)))refreshDerivatives();
  if(nearOverview.has("brief") && (!lastBriefRefresh || at-lastBriefRefresh>=300000))refreshBriefs();
}
function marketTick() {
  if (!canFetch()) return;
  const interval = Number(refreshRate.value),at=Date.now();
  if (interval && at-lastMarketAttempt>=interval)refresh();
  updateNearbyOverview(at);
}
let marketTimer = null;
function syncMarketTimer() {
  clearInterval(marketTimer); marketTimer = null;
  if (!canFetch()) return;
  marketTick();
  marketTimer = setInterval(marketTick, 5000);
}
document.addEventListener('visibilitychange', syncMarketTimer);
window.addEventListener('online', () => { syncMarketTimer(); $('.status').classList.remove('offline'); });
window.addEventListener('offline', () => { syncMarketTimer(); $('#statusText').textContent = 'Нет сети'; $('.status').classList.add('offline'); });

/* ---------- Command palette: instruments ---------- */
MP.palette?.register(() => [
  ...state.rows.map(r => ({
    group:'Инструменты', label:r.symbol, hint:r.name, keywords:`${r.name} ${r.category}`,
    meta:change(r.change), metaTone:cls(r.change),
    logo:r.category === 'Криптовалюты' && /^[a-z0-9-]+$/.test(r.id) ? `/logos/${r.id}.png` : '', icon:'coin',
    run:() => { const pair = chartPairFor(r); if (pair) { openMarketPair(pair); } else { $('#search').value = r.symbol; setCategory('Все'); scrollToScreener(); } }
  })),
  { group:'Действия', label:'Обновить котировки', hint:'Сейчас', icon:'action', run:() => { refresh(); refreshDerivatives(); } },
  { group:'Действия', label:'Только избранное', hint:'Скринер', icon:'action', run:() => { setCategory('Избранное'); scrollToScreener(); } },
  { group:'Действия', label:'Лидеры роста', hint:'Быстрый фильтр', icon:'chart', run:() => { document.querySelector('[data-preset="gainers"]').click(); scrollToScreener(); } },
  { group:'Действия', label:'Лидеры падения', hint:'Быстрый фильтр', icon:'chart', run:() => { document.querySelector('[data-preset="losers"]').click(); scrollToScreener(); } },
  { group:'Действия', label:'Скачать CSV', hint:'Показанные строки', icon:'action', run:() => $('#export').click() }
]);

/* ---------- Boot ---------- */
readURL();
render(true);
MP.revealOnScroll?.('.reveal-scroll');
if ('IntersectionObserver' in window) {
  const chartObserver = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) {
      if (!chartInitialized) openChart();
      chartObserver.disconnect();
    }
  }, {rootMargin:'400px'});
  chartObserver.observe($('#chartSection'));
} else openChart();
// Quotes are the first request. Lower panels load on approach and do
// not poll offscreen, even with the main page left open.
const initialQuotes=refresh();
if("IntersectionObserver" in window) {
  const panels=new Map([
    [$('#derivativesSection'),"derivatives"],
    [$('#calendarBrief').parentElement.parentElement,"brief"],
  ]);
  const observer=new IntersectionObserver(entries=>{
    for(const entry of entries){
      const group=panels.get(entry.target);
      if(entry.isIntersecting)nearOverview.add(group);else nearOverview.delete(group);
    }
    updateNearbyOverview();
  },{rootMargin:"170px"});
  for(const panel of panels.keys())observer.observe(panel);
} else {
  nearOverview.add("derivatives");nearOverview.add("brief");
  Promise.race([initialQuotes,new Promise(resolve=>setTimeout(resolve,1200))]).then(()=>updateNearbyOverview());
}
syncMarketTimer();
