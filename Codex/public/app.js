const $ = s => document.querySelector(s);
const scrollBehavior = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
function loadFavorites() {
  try { const saved = JSON.parse(localStorage.getItem('mp-favorites') || '[]'); return new Set(Array.isArray(saved) ? saved : []); }
  catch { return new Set(); }
}
const state = { rows: [], filtered: [], category: 'Все', favorites: loadFavorites(), loading: true, cryptoExpanded: false, krakenOnly: false, preset: 'all' };
function updateTerminalClock() {
  document.querySelector('#terminalClock b').textContent = new Date().toISOString().slice(11, 19);
}
updateTerminalClock();
setInterval(updateTerminalClock, 1000);
const chartState = { exchange: 'BINANCE', pair: 'BTCUSDT' };
document.addEventListener('error', e => {
  if (!(e.target instanceof HTMLImageElement) || !e.target.closest('.logo-icon, .flag-icon, .pair-icon')) return;
  if (e.target.dataset.coinId && !e.target.dataset.fallback) {
    e.target.dataset.fallback = 'true';
    e.target.src = `/api/icons/${encodeURIComponent(e.target.dataset.coinId)}`;
  } else e.target.style.display = 'none';
}, true);
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const number = (value, digits = 2) => Number.isFinite(value) ? new Intl.NumberFormat('en-US', {minimumFractionDigits: digits, maximumFractionDigits: digits}).format(value) : '—';
const price = value => !Number.isFinite(value) ? '—' : number(value, value >= 100 ? 2 : value >= 1 ? 4 : value >= 0.01 ? 4 : 6);
const compact = value => Number.isFinite(value) && value > 0 ? new Intl.NumberFormat('en-US', {notation:'compact', maximumFractionDigits:2}).format(value) : '—';
const change = value => Number.isFinite(value) ? `${value >= 0 ? '+' : ''}${number(value)}%` : '—';
const cls = value => !Number.isFinite(value) ? '' : value >= 0 ? 'positive' : 'negative';
function spark(values, value) {
  const nums = (values || []).filter(Number.isFinite);
  if (nums.length < 2) return '<span class="no-chart">—</span>';
  const sampled = nums.filter((_, i) => i % Math.max(1, Math.floor(nums.length / 35)) === 0);
  const min = Math.min(...sampled), max = Math.max(...sampled), range = max - min || 1;
  const points = sampled.map((n, i) => `${(i / (sampled.length - 1) * 100).toFixed(1)},${(26 - (n - min) / range * 22).toFixed(1)}`).join(' ');
  return `<svg viewBox="0 0 100 30" preserveAspectRatio="none" class="spark ${cls(value)}" aria-label="График цены"><polyline points="${points}"/></svg>`;
}
function icon(row) {
  const colors = ['#f7931a','#7584dd','#29a580','#9271e9','#328bc8','#d5a744'];
  let hash = [...row.symbol].reduce((sum, char) => sum + char.charCodeAt(0), 0);
  const label = row.category === 'Индексы' ? 'US' : row.category === 'Forex' ? row.symbol.slice(0,2) : row.symbol.slice(0,1);
  const fallback = `<span class="icon-fallback">${escapeHTML(label)}</span>`;
  if (row.category === 'Криптовалюты' && /^[a-z0-9-]+$/.test(row.id)) {
    return `<span class="asset-icon logo-icon" style="--asset:${colors[hash % colors.length]}">${fallback}<img src="/logos/${encodeURIComponent(row.id)}.png" alt="Логотип ${escapeHTML(row.name)}" loading="lazy"></span>`;
  }
  const currencyFlags = {USD:'us',EUR:'eu',GBP:'gb',JPY:'jp',CHF:'ch',AUD:'au',CAD:'ca',NZD:'nz'};
  if (row.category === 'Forex') {
    const pair = row.symbol.split('/');
    const first = currencyFlags[pair[0]], second = currencyFlags[pair[1]];
    if (first && second) return `<span class="pair-icon">${fallback}<img src="https://flagcdn.com/${first}.svg" alt="" loading="lazy"><img src="https://flagcdn.com/${second}.svg" alt="" loading="lazy"></span>`;
  }
  if (row.category === 'Индексы') return `<span class="asset-icon flag-icon">${fallback}<img src="https://flagcdn.com/us.svg" alt="" loading="lazy"></span>`;
  return `<span class="asset-icon" style="--asset:${colors[hash % colors.length]}">${fallback}</span>`;
}
function summary() {
  const cards = [
    {id:'bitcoin', label:'BITCOIN', tag:'КРИПТОВАЛЮТЫ', sub:'BTC / USD', glyph:'₿', color:'orange'},
    {id:'ethereum', label:'ETHEREUM', tag:'КРИПТОВАЛЮТЫ', sub:'ETH / USD', glyph:'♦', color:'purple'},
    {id:'^GSPC', label:'S&P 500', tag:'ИНДЕКСЫ США', sub:'SPX', glyph:'▥', color:'blue'},
    {id:'EURUSD=X', label:'EUR / USD', tag:'FOREX', sub:'Евро / Доллар США', glyph:'€', color:'teal'}
  ];
  $('#summary').innerHTML = cards.map(c => {
    const row = state.rows.find(x => x.id === c.id);
    return `<article class="summary-card"><div class="card-top"><span>${c.tag}</span><span>↗</span></div><div class="card-name">${row ? icon(row) : `<span class="card-icon ${c.color}">${c.glyph}</span>`}<div><strong>${c.label}</strong><small>${c.sub}${row ? ` · ${escapeHTML(row.source)}` : ''}</small></div></div><div class="card-bottom"><div><div class="card-price">${row ? price(row.price) : '—'}</div><div class="card-change ${cls(row?.change)}">${row ? change(row.change) : 'Нет данных'} <span>${row ? escapeHTML(row.period) : ''}</span></div></div>${row ? spark(row.spark,row.change) : ''}</div></article>`;
  }).join('');
}
function renderTradingWidgets() {
  const target = $('#tradingWidgets');
  const rows = state.rows.filter(r => r.category === 'Криптовалюты' && r.source === 'Kraken');
  const changes = rows.filter(r => Number.isFinite(r.change));
  const rising = changes.filter(r => r.change > 0);
  const falling = changes.filter(r => r.change < 0);
  const leader = rising.reduce((best, row) => !best || row.change > best.change ? row : best, null);
  const laggard = falling.reduce((best, row) => !best || row.change < best.change ? row : best, null);
  const volume = rows.filter(r => Number.isFinite(r.volume) && r.volume > 0)
    .reduce((best, row) => !best || row.volume > best.volume ? row : best, null);
  const ratio = rising.length + falling.length ? rising.length / (rising.length + falling.length) * 100 : 50;
  const move = (row, empty) => row ? `<strong class="${row.change > 0 ? 'tw-up' : 'tw-down'}">${escapeHTML(row.symbol)} <span>${change(row.change)}</span></strong>` : `<strong class="tw-muted">${empty}</strong>`;
  target.innerHTML = `
    <article class="tw-card"><div class="tw-label">ШИРИНА РЫНКА <span>01</span></div>
      <div class="tw-breadth"><strong class="tw-up">${changes.length ? rising.length : '—'}</strong><span> / </span><strong class="tw-down">${changes.length ? falling.length : '—'}</strong></div>
      <div class="tw-meter"><i style="width:${ratio}%"></i></div><small>${changes.length ? 'Рост / падение · от открытия Kraken' : 'Нет данных Kraken'}</small></article>
    <article class="tw-card"><div class="tw-label">ЛИДЕР РОСТА <span>02</span></div>${move(leader, changes.length ? 'Нет роста' : 'Нет данных')}<small>Kraken · от открытия</small></article>
    <article class="tw-card"><div class="tw-label">ЛИДЕР ПАДЕНИЯ <span>03</span></div>${move(laggard, changes.length ? 'Нет снижения' : 'Нет данных')}<small>Kraken · от открытия</small></article>
    <article class="tw-card"><div class="tw-label">ОБЪЁМ ЛИДЕРА <span>04</span></div><strong>${volume ? escapeHTML(volume.symbol) + ' <span>$' + compact(volume.volume) + '</span>' : '—'}</strong><small>${volume ? 'Kraken · ≈ USD за 24 часа' : 'Нет данных Kraken'}</small></article>`;
}
function renderMarketMap() {
  const rows = state.rows.filter(row => row.category === 'Криптовалюты' && row.source === 'Kraken' && Number.isFinite(row.change));
  $('#marketMap').innerHTML = rows.length ? rows.map(row => {
    const tone = row.change > 0 ? 'up' : row.change < 0 ? 'down' : 'flat';
    const intensity = Math.min(Math.abs(row.change) / 10, 1);
    return `<button class="map-tile ${tone}" style="--intensity:${(0.12 + intensity * 0.27).toFixed(2)}" data-map-symbol="${escapeHTML(row.symbol)}" title="${escapeHTML(row.name)} · Kraken · от открытия"><strong>${escapeHTML(row.symbol)}</strong><span>${change(row.change)}</span></button>`;
  }).join('') : `<span class="market-map-empty">${state.loading ? 'Загружаем данные Kraken…' : 'Данные Kraken недоступны. Карта не использует котировки других источников.'}</span>`;
}
function render() {
  const q = $('#search').value.trim().toLowerCase(), direction = $('#direction').value, sort = $('#sort').value, minimum = Number($('#minChange').value);
  let rows = state.rows.filter(r => (state.category === 'Все' || (state.category === 'Избранное' ? state.favorites.has(r.id) : r.category === state.category)) &&
    (!state.krakenOnly || r.source === 'Kraken') && `${r.symbol} ${r.name}`.toLowerCase().includes(q) &&
    (!minimum || (Number.isFinite(r.change) && Math.abs(r.change) >= minimum)) &&
    (direction === 'all' || (Number.isFinite(r.change) && (direction === 'up' ? r.change > 0 : r.change < 0))));
  if (sort === 'changeDesc') rows.sort((a,b) => (b.change ?? -Infinity) - (a.change ?? -Infinity));
  if (sort === 'changeAsc') rows.sort((a,b) => (a.change ?? Infinity) - (b.change ?? Infinity));
  if (sort === 'volume') rows.sort((a,b) => (b.volume ?? -Infinity) - (a.volume ?? -Infinity));
  if (sort === 'name') rows.sort((a,b) => a.name.localeCompare(b.name));
  const matchedCount = rows.length;
  const cryptoCount = rows.filter(r => r.category === 'Криптовалюты').length;
  let cryptoSeen = 0;
  const visible = rows.filter(r => r.category !== 'Криптовалюты' || ++cryptoSeen <= 6 || state.cryptoExpanded);
  const lastCryptoIndex = visible.reduce((last, row, index) => row.category === 'Криптовалюты' ? index : last, -1);
  state.filtered = visible;
  $('#clearSearch').hidden = !q;
  $('#export').disabled = !visible.length;
  $('#rows').innerHTML = visible.map((r, index) => `<tr class="${r.category === 'Криптовалюты' ? 'clickable-row' : ''}" ${r.category === 'Криптовалюты' ? `data-chart-pair="${escapeHTML(r.symbol)}USDT" title="Открыть график ${escapeHTML(r.symbol)}/USDT"` : ''}>
    <td><button class="favorite ${state.favorites.has(r.id) ? 'selected' : ''}" data-id="${escapeHTML(r.id)}" aria-pressed="${state.favorites.has(r.id)}" aria-label="${state.favorites.has(r.id) ? 'Убрать из избранного' : 'Добавить в избранное'} ${escapeHTML(r.symbol)}">${state.favorites.has(r.id) ? '★' : '☆'}</button></td>
    <td><div class="asset">${icon(r)}<div>${r.category === 'Криптовалюты' ? `<button class="asset-chart" data-chart-pair="${escapeHTML(r.symbol)}USDT" aria-label="Открыть график ${escapeHTML(r.symbol)}/USDT">${escapeHTML(r.symbol)}</button>` : `<strong>${escapeHTML(r.symbol)}</strong>`}<small>${escapeHTML(r.name)}</small></div><span class="category-tag">${escapeHTML(r.category)}</span></div></td>
    <td class="price">${price(r.price)}<small class="period">${escapeHTML(r.source)}</small></td><td><span class="change ${cls(r.change)}">${Number.isFinite(r.change) ? (r.change >= 0 ? '↗ ' : '↘ ') : ''}${change(r.change)}</span><small class="period">${escapeHTML(r.period)}</small></td>
    <td class="secondary">${price(r.low)}</td><td class="secondary">${price(r.high)}</td><td class="secondary">${compact(r.volume)}</td><td>${spark(r.spark,r.change)}</td></tr>${cryptoCount > 6 && index === lastCryptoIndex ? `<tr class="crypto-more-row"><td colspan="8"><button type="button" id="cryptoMore" aria-expanded="${state.cryptoExpanded}">${state.cryptoExpanded ? 'Свернуть криптовалюты ↑' : `Показать ещё криптовалюты (${cryptoCount - 6}) ↓`}</button></td></tr>` : ''}`).join('');
  $('#empty').hidden = visible.length > 0;
  const noData = !state.rows.length;
  const noFavorites = state.category === 'Избранное' && !state.favorites.size;
  $('#emptyTitle').textContent = state.loading ? 'Загружаем котировки' : noData ? 'Не удалось получить котировки' : noFavorites ? 'Сохраните нужные инструменты' : 'Нет подходящих инструментов';
  $('#emptyDescription').textContent = state.loading ? 'Подключаемся к источникам рыночных данных…' : noData ? 'Проверьте подключение и повторите запрос.' : noFavorites ? 'Нажмите на звезду рядом с тикером — он появится в избранном.' : 'Измените запрос или сбросьте фильтры, чтобы увидеть все рынки.';
  $('#emptyAction').hidden = state.loading;
  $('#emptyAction').textContent = noData ? 'Повторить загрузку' : noFavorites ? 'Посмотреть все рынки' : 'Сбросить фильтры';
  $('#rows').closest('table').setAttribute('aria-busy', String(state.loading));
  $('#shown').textContent = `Показано ${visible.length} из ${matchedCount} подходящих инструментов`;
  $('#totalCount').textContent = state.rows.length;
  $('#favCount').textContent = state.favorites.size;
  const up = state.rows.filter(r => Number.isFinite(r.change) && r.change > 0).length;
  const down = state.rows.filter(r => Number.isFinite(r.change) && r.change < 0).length;
  $('#risers').textContent = up; $('#fallers').textContent = down;
  $('#breadthFill').style.width = `${up + down ? up / (up + down) * 100 : 50}%`;
  document.querySelectorAll('.tab').forEach(el => {
    const selected = el.dataset.category === state.category;
    el.classList.toggle('active', selected);
    el.setAttribute('aria-pressed', String(selected));
  });
  document.querySelectorAll('[data-sort]').forEach(el => {
    const active = el.dataset.sort === sort || (el.dataset.sort === 'changeDesc' && sort === 'changeAsc');
    el.closest('th').setAttribute('aria-sort', active ? (sort === 'changeAsc' ? 'ascending' : 'descending') : 'none');
  });
  document.querySelectorAll('[data-side]').forEach(el => el.classList.toggle('selected', el.dataset.side === state.category));
  document.querySelectorAll('[data-preset]').forEach(el => {
    const selected = el.dataset.preset === state.preset;
    el.classList.toggle('active', selected);
    el.setAttribute('aria-pressed', String(selected));
  });
  summary();
  renderTradingWidgets();
  renderMarketMap();
}
function setCategory(category) { if (state.category !== category) state.cryptoExpanded = false; state.category = category; state.krakenOnly = false; state.preset = ''; render(); }
let marketRefreshInFlight = false;
let lastMarketAttempt = 0;
let lastMarketSuccess = 0;
async function refresh() {
  if (marketRefreshInFlight) return;
  marketRefreshInFlight = true;
  lastMarketAttempt = Date.now();
  $('#refresh').classList.add('spinning');
  try {
    const response = await fetch('/api/markets', { cache:'no-store', signal:AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error('Ошибка сервера');
    const data = await response.json();
    if (!Array.isArray(data.rows) || !Array.isArray(data.errors) || !data.rows.length) throw new Error('Нет котировок');
    state.rows = data.rows;
    lastMarketSuccess = Date.now();
    state.loading = false;
    $('#statusText').textContent = data.errors.length ? 'Частичные данные' : 'Данные получены';
    $('.status').classList.toggle('warning', data.errors.length > 0);
    $('#updateTime').textContent = `Обновлено в ${new Date(data.fetchedAt).toLocaleTimeString('ru-RU', {hour:'2-digit', minute:'2-digit'})}`;
    $('#notice').hidden = !data.errors.length;
    $('#notice').textContent = data.errors.length ? `Некоторые данные недоступны: ${data.errors.join('; ')}. Попробуйте позже.` : '';
  } catch (e) {
    state.loading = false;
    $('#statusText').textContent = 'Нет соединения';
    $('.status').classList.add('warning');
    $('#notice').hidden = false;
    $('#notice').textContent = state.rows.length ? 'Не удалось обновить данные. Показаны последние полученные котировки; время указано выше.' : 'Не удалось обновить данные. Проверьте подключение к серверу.';
  } finally { lastMarketAttempt = Date.now(); marketRefreshInFlight = false; $('#refresh').classList.remove('spinning'); render(); }
}
document.querySelectorAll('.tab').forEach(el => el.addEventListener('click', () => setCategory(el.dataset.category)));
document.querySelectorAll('[data-side]').forEach(el => el.addEventListener('click', () => { setCategory(el.dataset.side); $('#screenerSection').scrollIntoView({behavior:scrollBehavior(), block:'start'}); }));
$('#sideFavorites').addEventListener('click', () => { setCategory('Избранное'); $('#screenerSection').scrollIntoView({behavior:scrollBehavior(), block:'start'}); });
$('#rows').addEventListener('click', e => {
  if (e.target.closest('#cryptoMore')) { state.cryptoExpanded = !state.cryptoExpanded; render(); return; }
  const button = e.target.closest('[data-id]');
  if (!button) {
    const row = e.target.closest('[data-chart-pair]');
    if (row) { openChart(row.dataset.chartPair); $('#chartSection').scrollIntoView({behavior:scrollBehavior(), block:'start'}); }
    return;
  }
  const id = button.dataset.id;
  state.favorites.has(id) ? state.favorites.delete(id) : state.favorites.add(id);
  try { localStorage.setItem('mp-favorites', JSON.stringify([...state.favorites])); } catch { /* Storage may be disabled. */ }
  render();
});
let chartInitialized = false;
function openChart(pair = chartState.pair) {
  const clean = pair.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!clean) { $('#chartSymbol').focus(); return; }
  chartInitialized = true;
  chartState.pair = clean;
  $('#chartSymbol').value = clean;
  document.querySelectorAll('.exchange').forEach(el => el.classList.toggle('active', el.dataset.exchange === chartState.exchange));
  document.querySelectorAll('[data-pair]').forEach(el => el.classList.toggle('selected', el.dataset.pair === clean));
  const widget = $('#chartWidget');
  widget.replaceChildren();
  const container = document.createElement('div');
  container.className = 'tradingview-widget-container';
  container.style.cssText = 'height:100%;width:100%';
  const content = document.createElement('div');
  content.className = 'tradingview-widget-container__widget';
  content.style.cssText = 'height:calc(100% - 32px);width:100%';
  const credit = document.createElement('div');
  credit.className = 'tradingview-widget-copyright';
  const link = document.createElement('a');
  link.href = 'https://www.tradingview.com/'; link.target = '_blank'; link.rel = 'noopener noreferrer nofollow';
  link.textContent = 'Графики от TradingView';
  credit.append(link);
  const script = document.createElement('script');
  script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
  script.async = true;
  script.textContent = JSON.stringify({ autosize:true, symbol:`${chartState.exchange}:${clean}`, interval:'60', timezone:'exchange', theme:'dark', style:'1', locale:'ru', backgroundColor:'#101620', gridColor:'rgba(42, 52, 65, 0.35)', allow_symbol_change:true, hide_side_toolbar:false, withdateranges:true, support_host:'https://www.tradingview.com' });
  container.append(content, credit, script); widget.append(container);
}
document.querySelectorAll('.exchange').forEach(el => el.addEventListener('click', () => { chartState.exchange = el.dataset.exchange; openChart(); }));
document.querySelectorAll('[data-pair]').forEach(el => el.addEventListener('click', () => openChart(el.dataset.pair)));
$('#chartForm').addEventListener('submit', e => { e.preventDefault(); openChart($('#chartSymbol').value); });
['search','direction','minChange','sort'].forEach(id => $(`#${id}`).addEventListener(id === 'search' ? 'input' : 'change', () => { state.preset = ''; render(); }));
$('#marketMap').addEventListener('click', event => {
  const tile = event.target.closest('[data-map-symbol]');
  if (tile) { openChart(`${tile.dataset.mapSymbol}USDT`); $('#chartSection').scrollIntoView({behavior:scrollBehavior(), block:'start'}); }
});
document.querySelectorAll('[data-preset]').forEach(button => button.addEventListener('click', () => {
  const preset = button.dataset.preset;
  state.preset = preset;
  state.category = preset === 'volume' ? 'Криптовалюты' : 'Все';
  state.krakenOnly = preset === 'volume';
  state.cryptoExpanded = preset !== 'all';
  $('#search').value = '';
  $('#direction').value = preset === 'gainers' ? 'up' : preset === 'losers' ? 'down' : 'all';
  $('#minChange').value = preset === 'movers' ? '3' : '0';
  $('#sort').value = preset === 'gainers' ? 'changeDesc' : preset === 'losers' ? 'changeAsc' : preset === 'volume' ? 'volume' : 'default';
  render();
}));
$('#clearSearch').addEventListener('click', () => { $('#search').value = ''; $('#search').focus(); render(); });
document.addEventListener('keydown', e => {
  if ((e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) ||
      (e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey) && !e.altKey)) {
    e.preventDefault(); $('#search').focus(); $('#search').scrollIntoView({behavior:scrollBehavior(), block:'center'});
  }
  if (e.key === 'Escape' && document.activeElement === $('#search')) { $('#search').value = ''; render(); $('#search').blur(); }
});
document.querySelectorAll('[data-sort]').forEach(button => button.addEventListener('click', () => {
  const target = button.dataset.sort;
  $('#sort').value = target === 'changeDesc' && $('#sort').value === 'changeDesc' ? 'changeAsc' : target;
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
  const a = document.createElement('a'); a.href = url; a.download = 'market-pulse.csv'; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
});
$('#reset').addEventListener('click', () => { $('#search').value = ''; $('#direction').value = 'all'; $('#minChange').value = '0'; $('#sort').value = 'default'; setCategory('Все'); state.preset = 'all'; render(); });
$('#emptyAction').addEventListener('click', () => {
  if (!state.rows.length) { state.loading = true; render(); refresh(); }
  else { $('#reset').click(); $('#search').focus(); }
});
$('#refresh').addEventListener('click', refresh);
function renderBrief(items) {
  $('#newsBrief').innerHTML = items.map(item => {
    const date = item.published ? new Date(item.published) : null;
    const time = date && !Number.isNaN(date.getTime()) ? date.toLocaleString('ru-RU', {day:'numeric', month:'short', hour:'2-digit', minute:'2-digit'}) : '';
    return `<a class="news-brief-item" href="${escapeHTML(item.url)}" target="_blank" rel="noopener noreferrer"><div><span class="news-brief-source">${escapeHTML(item.source)}</span><span class="news-brief-time">${escapeHTML(time)}</span><span class="news-brief-arrow">↗</span></div><strong title="${escapeHTML(item.originalTitle || '')}">${escapeHTML(item.title)}</strong></a>`;
  }).join('') || '<p class="news-brief-empty">Новости временно недоступны. Попробуйте открыть полный раздел.</p>';
}
async function refreshBrief() {
  try {
    const response = await fetch('/api/news', {cache:'no-store'});
    if (!response.ok) throw new Error('Ошибка сервера');
    const data = await response.json();
    if (!Array.isArray(data.items)) throw new Error('Некорректный ответ');
    const items = data.items.slice(0, 3);
    renderBrief(items);
    $('#newsBriefStatus').textContent = 'Переводим последние материалы…';
    const translated = await window.translateItemsToRussian(items, ['title']);
    renderBrief(translated.items);
    const warnings = [];
    if (data.errors?.length) warnings.push(`Недоступны источники: ${data.errors.join(', ')}`);
    if (translated.failed) warnings.push('Часть материалов не переведена');
    $('#newsBriefStatus').textContent = warnings.length ? warnings.join(' · ') : 'Последние материалы источников · автоматический перевод';
  } catch {
    renderBrief([]);
    $('#newsBriefStatus').textContent = 'Не удалось загрузить ленту';
  }
}
function renderCalendarBrief(items) {
  $('#calendarBrief').innerHTML = items.map(item => {
    const date = new Date(item.date);
    const when = Number.isNaN(date.getTime()) ? 'Время не указано' : date.toLocaleString('ru-RU', {day:'numeric', month:'short', hour:'2-digit', minute:'2-digit'});
    const unit = item.unit ? ` ${item.unit}` : '';
    const forecast = item.forecast ? `${item.forecast}${unit}` : '—';
    const previous = item.previous ? `${item.previous}${unit}` : '—';
    return `<a class="calendar-brief-item" href="/news#calendar"><div class="calendar-brief-meta"><span class="calendar-brief-currency">${escapeHTML(item.currency || '—')}</span><span class="calendar-brief-impact"><i></i> ВЫСОКАЯ</span><span class="calendar-brief-time">${escapeHTML(when)}</span></div><strong title="${escapeHTML(item.originalTitle || '')}">${escapeHTML(item.title)}</strong><div class="calendar-brief-values"><span>Прогноз <b>${escapeHTML(forecast)}</b></span><span>Пред. <b>${escapeHTML(previous)}</b></span></div></a>`;
  }).join('') || '<p class="calendar-brief-empty">Предстоящих событий высокой важности в доступной ленте пока нет.</p>';
}
let calendarBriefLoading = false;
async function refreshCalendarBrief() {
  if (calendarBriefLoading) return;
  calendarBriefLoading = true;
  try {
    const response = await fetch('/api/calendar', {cache:'no-store'});
    if (!response.ok) throw new Error('Календарь недоступен');
    const data = await response.json();
    if (!Array.isArray(data.items)) throw new Error('Некорректный ответ');
    const now = Date.now();
    const items = data.items.filter(item => item.impact === 'High' && Number.isFinite(Date.parse(item.date)) && Date.parse(item.date) >= now)
      .sort((a,b) => Date.parse(a.date) - Date.parse(b.date)).slice(0, 3);
    renderCalendarBrief(items);
    $('#calendarBriefStatus').textContent = 'Переводим события…';
    const translated = await window.translateItemsToRussian(items, ['title','unit']);
    renderCalendarBrief(translated.items);
    const messages = [`Источник: ${data.source || 'не указан'}`];
    if (data.source === 'XOOMAR') messages.push('резервная лента — только США');
    if (data.stale) messages.push('источник недоступен, показаны сохранённые данные');
    if (translated.failed) messages.push('часть событий не переведена');
    $('#calendarBriefStatus').textContent = messages.join(' · ');
  } catch {
    $('#calendarBrief').innerHTML = '<p class="calendar-brief-empty">Не удалось загрузить события. Попробуйте открыть календарь позже.</p>';
    $('#calendarBriefStatus').textContent = 'Источник календаря временно недоступен';
  } finally { calendarBriefLoading = false; }
}
$('#today').textContent = new Date().toLocaleDateString('ru-RU', {day:'numeric', month:'long', year:'numeric'});
const sidebarToggle = $('#sidebarToggle');
function updateSidebar() {
  const collapsed = document.body.classList.contains('sidebar-collapsed');
  sidebarToggle.setAttribute('aria-expanded', String(!collapsed));
  sidebarToggle.setAttribute('aria-label', collapsed ? 'Открыть боковое меню' : 'Свернуть боковое меню');
}
try { document.body.classList.toggle('sidebar-collapsed', localStorage.getItem('mp-sidebar-collapsed') === '1'); } catch {}
updateSidebar();
sidebarToggle.addEventListener('click', () => {
  document.body.classList.toggle('sidebar-collapsed'); updateSidebar();
  try { localStorage.setItem('mp-sidebar-collapsed', document.body.classList.contains('sidebar-collapsed') ? '1' : '0'); } catch {}
});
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
  const money = value => Number.isFinite(value) ? `${compact(value) === '—' ? '0' : compact(value)} USDC` : '—';
  const markPrice = value => Number.isFinite(value) && value > 0 && value < .01
    ? number(value, Math.min(12, Math.max(6, Math.ceil(-Math.log10(value)) + 3))) : price(value);
  $('#derivativesRows').innerHTML = rows.slice(0, derivativesState.limit).map(row => `<tr>
    <td><strong>${escapeHTML(row.symbol)}</strong><small>PERP · USDC</small></td>
    <td>${markPrice(row.mark)}</td><td class="${cls(row.change)}">${change(row.change)}</td>
    <td>${money(row.volume)}</td><td>${money(row.openInterestValue)}</td>
    <td class="${cls(row.funding)}">${Number.isFinite(row.funding) ? `${row.funding >= 0 ? '+' : ''}${number(row.funding, 4)}%` : '—'}</td></tr>`).join('');
  $('#derivativesEmpty').hidden = rows.length > 0;
  $('#derivativesEmpty').textContent = derivativesState.loading ? 'Загружаем контракты…' : derivativesState.rows.length ? 'Контракты по выбранным фильтрам не найдены.' : 'Данные Hyperliquid недоступны.';
  $('#derivativesCount').textContent = `Показано ${Math.min(rows.length, derivativesState.limit)} из ${rows.length}`;
  $('#derivativesMore').hidden = rows.length <= derivativesState.limit;
}
async function refreshDerivatives() {
  if (derivativesState.loading) return;
  derivativesState.loading = true; derivativesState.lastAttempt = Date.now();
  $('#derivativesRefresh').disabled = true;
  if (!derivativesState.rows.length) renderDerivatives();
  try {
    const response = await fetch('/api/derivatives', {cache:'no-store', signal:AbortSignal.timeout(20000)});
    if (!response.ok) throw new Error('Источник недоступен');
    const data = await response.json();
    if (!Array.isArray(data.rows) || !data.rows.length || !Number.isFinite(Date.parse(data.fetchedAt))) throw new Error('Нет данных');
    derivativesState.rows = data.rows;
    derivativesState.fetchedAt = data.fetchedAt;
    const time = new Date(data.fetchedAt).toLocaleString('ru-RU', {day:'numeric', month:'short', hour:'2-digit', minute:'2-digit', second:'2-digit'});
    $('#derivativesStatus').textContent = data.stale ? `Нет связи · сохранённый снимок ${time}` : `Снимок ${time}`;
    $('#derivativesStatus').classList.toggle('warning', Boolean(data.stale));
  } catch {
    $('#derivativesStatus').textContent = derivativesState.fetchedAt ? `Нет связи · снимок ${new Date(derivativesState.fetchedAt).toLocaleString('ru-RU')}` : 'Источник недоступен';
    $('#derivativesStatus').classList.add('warning');
  } finally {
    derivativesState.loading = false; derivativesState.lastAttempt = Date.now(); $('#derivativesRefresh').disabled = false; renderDerivatives();
  }
}
['derivativesSearch','derivativesFunding','derivativesOI','derivativesSort'].forEach(id => $(`#${id}`).addEventListener(id === 'derivativesSearch' ? 'input' : 'change', () => { derivativesState.limit = 25; renderDerivatives(); }));
$('#derivativesMore').addEventListener('click', () => { derivativesState.limit += 25; renderDerivatives(); });
$('#derivativesRefresh').addEventListener('click', refreshDerivatives);
const refreshRate = $('#refreshRate');
try { const saved = localStorage.getItem('mp-refresh-rate'); if (['0','60000','120000','300000'].includes(saved)) refreshRate.value = saved; } catch {}
function describeRefresh() { $('#refreshDescription').textContent = Number(refreshRate.value) ? `Автообновление: ${Number(refreshRate.value) / 60000} мин` : 'Обновление вручную'; }
describeRefresh();
refreshRate.addEventListener('change', () => { describeRefresh(); try { localStorage.setItem('mp-refresh-rate', refreshRate.value); } catch {} });
function marketTick() {
  const interval = Number(refreshRate.value);
  if (document.visibilityState !== 'hidden' && navigator.onLine !== false && interval && Date.now() - lastMarketAttempt >= interval) refresh();
  if (document.visibilityState !== 'hidden' && navigator.onLine !== false && interval && Date.now() - derivativesState.lastAttempt >= interval) refreshDerivatives();
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'hidden') {
    marketTick();
    if (Date.now() - lastMarketSuccess >= 300000) { refreshBrief(); refreshCalendarBrief(); }
  }
});
window.addEventListener('online', marketTick);
render();
if ('IntersectionObserver' in window) {
  const chartObserver = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) {
      if (!chartInitialized) openChart();
      chartObserver.disconnect();
    }
  }, {rootMargin:'300px'});
  chartObserver.observe($('#chartSection'));
} else openChart();
refresh(); refreshDerivatives(); refreshBrief(); refreshCalendarBrief();
setInterval(marketTick, 5000);
setInterval(() => { if (document.visibilityState !== 'hidden' && navigator.onLine !== false) { refreshBrief(); refreshCalendarBrief(); } }, 300000);
