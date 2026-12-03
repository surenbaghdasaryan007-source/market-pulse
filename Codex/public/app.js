const $ = s => document.querySelector(s);
const state = { rows: [], category: 'Все', favorites: new Set(JSON.parse(localStorage.getItem('mp-favorites') || '[]')), loading: true };
const chartState = { exchange: 'BINANCE', pair: 'BTCUSDT' };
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
  const label = row.category === 'Индексы' ? '▥' : row.category === 'Forex' ? row.symbol.slice(0,2) : row.symbol.slice(0,1);
  return `<span class="asset-icon" style="--asset:${colors[hash % colors.length]}">${escapeHTML(label)}</span>`;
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
    return `<article class="summary-card"><div class="card-top"><span>${c.tag}</span><span>↗</span></div><div class="card-name"><span class="card-icon ${c.color}">${c.glyph}</span><div><strong>${c.label}</strong><small>${c.sub}</small></div></div><div class="card-bottom"><div><div class="card-price">${row ? price(row.price) : '—'}</div><div class="card-change ${cls(row?.change)}">${row ? change(row.change) : 'Нет данных'} <span>${row ? (row.period === '24ч' ? 'за 24ч' : 'к пред. закрытию') : ''}</span></div></div>${row ? spark(row.spark,row.change) : ''}</div></article>`;
  }).join('');
}
function render() {
  const q = $('#search').value.trim().toLowerCase(), direction = $('#direction').value, sort = $('#sort').value;
  let rows = state.rows.filter(r => (state.category === 'Все' || (state.category === 'Избранное' ? state.favorites.has(r.id) : r.category === state.category)) &&
    `${r.symbol} ${r.name}`.toLowerCase().includes(q) && (direction === 'all' || (Number.isFinite(r.change) && (direction === 'up' ? r.change > 0 : r.change < 0))));
  if (sort === 'changeDesc') rows.sort((a,b) => (b.change ?? -Infinity) - (a.change ?? -Infinity));
  if (sort === 'changeAsc') rows.sort((a,b) => (a.change ?? Infinity) - (b.change ?? Infinity));
  if (sort === 'volume') rows.sort((a,b) => (b.volume ?? -Infinity) - (a.volume ?? -Infinity));
  if (sort === 'name') rows.sort((a,b) => a.name.localeCompare(b.name));
  $('#rows').innerHTML = rows.map(r => `<tr class="${r.category === 'Криптовалюты' ? 'clickable-row' : ''}" ${r.category === 'Криптовалюты' ? `data-chart-pair="${escapeHTML(r.symbol)}USDT" title="Открыть график ${escapeHTML(r.symbol)}/USDT"` : ''}>
    <td><button class="favorite ${state.favorites.has(r.id) ? 'selected' : ''}" data-id="${escapeHTML(r.id)}" aria-label="${state.favorites.has(r.id) ? 'Убрать из избранного' : 'Добавить в избранное'}">${state.favorites.has(r.id) ? '★' : '☆'}</button></td>
    <td><div class="asset">${icon(r)}<div><strong>${escapeHTML(r.symbol)}</strong><small>${escapeHTML(r.name)}</small></div><span class="category-tag">${escapeHTML(r.category)}</span></div></td>
    <td class="price">${price(r.price)}</td><td><span class="change ${cls(r.change)}">${Number.isFinite(r.change) ? (r.change >= 0 ? '↗ ' : '↘ ') : ''}${change(r.change)}</span><small class="period">${escapeHTML(r.period)}</small></td>
    <td class="secondary">${price(r.low)}</td><td class="secondary">${price(r.high)}</td><td class="secondary">${compact(r.volume)}</td><td>${spark(r.spark,r.change)}</td></tr>`).join('');
  $('#empty').hidden = rows.length > 0;
  $('#empty').innerHTML = state.loading ? 'Загружаем рыночные данные...' : state.rows.length === 0 ? 'Не удалось загрузить данные. Проверьте подключение и попробуйте обновить страницу.' : 'Инструменты не найдены. Попробуйте изменить фильтры.';
  $('#shown').textContent = `Показано ${rows.length} из ${state.rows.length} инструментов`;
  $('#totalCount').textContent = state.rows.length;
  $('#favCount').textContent = state.favorites.size;
  const up = state.rows.filter(r => Number.isFinite(r.change) && r.change > 0).length;
  const down = state.rows.filter(r => Number.isFinite(r.change) && r.change < 0).length;
  $('#risers').textContent = up; $('#fallers').textContent = down;
  $('#breadthFill').style.width = `${up + down ? up / (up + down) * 100 : 50}%`;
  document.querySelectorAll('.tab').forEach(el => el.classList.toggle('active', el.dataset.category === state.category));
  summary();
}
function setCategory(category) { state.category = category; render(); }
async function refresh() {
  $('#refresh').classList.add('spinning');
  try {
    const response = await fetch('/api/markets', { cache:'no-store' });
    if (!response.ok) throw new Error('Ошибка сервера');
    const data = await response.json();
    state.rows = data.rows;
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
    $('#notice').textContent = 'Не удалось обновить данные. Проверьте подключение к серверу.';
  } finally { $('#refresh').classList.remove('spinning'); render(); }
}
document.querySelectorAll('.tab').forEach(el => el.addEventListener('click', () => setCategory(el.dataset.category)));
document.querySelectorAll('[data-side]').forEach(el => el.addEventListener('click', () => setCategory(el.dataset.side)));
$('#sideFavorites').addEventListener('click', () => setCategory('Избранное'));
$('#rows').addEventListener('click', e => {
  const button = e.target.closest('[data-id]');
  if (!button) {
    const row = e.target.closest('[data-chart-pair]');
    if (row) { openChart(row.dataset.chartPair); $('#chartSection').scrollIntoView({behavior:'smooth', block:'start'}); }
    return;
  }
  const id = button.dataset.id;
  state.favorites.has(id) ? state.favorites.delete(id) : state.favorites.add(id);
  localStorage.setItem('mp-favorites', JSON.stringify([...state.favorites])); render();
});
function openChart(pair = chartState.pair) {
  const clean = pair.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!clean) { $('#chartSymbol').focus(); return; }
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
['search','direction','sort'].forEach(id => $(`#${id}`).addEventListener(id === 'search' ? 'input' : 'change', render));
$('#reset').addEventListener('click', () => { $('#search').value = ''; $('#direction').value = 'all'; $('#sort').value = 'default'; setCategory('Все'); });
$('#refresh').addEventListener('click', refresh);
$('#today').textContent = new Date().toLocaleDateString('ru-RU', {day:'numeric', month:'long', year:'numeric'});
render(); openChart(); refresh(); setInterval(refresh, 60000);
