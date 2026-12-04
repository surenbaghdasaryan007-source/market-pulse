(() => {
  const $ = selector => document.querySelector(selector);
  const state = { data:null, asset:'BTC', venue:'hyperliquid', requestId:0, liquidationRequestId:0 };
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  function format(value, max = 2) {
    return Number.isFinite(value) ? new Intl.NumberFormat('en-US', {maximumFractionDigits:max}).format(value) : '—';
  }
  function price(value) { return format(value, value < 1 ? 6 : value < 100 ? 4 : 2); }
  function unit(venue) { return venue === 'kraken' ? 'USD' : 'USDC'; }
  function showChart() {
    const box = $('#liquidityChart');
    const symbol = state.venue === 'kraken' ? `KRAKEN:${state.asset}USD` : `HYPERLIQUID:${state.asset}USDC.P`;
    $('#chartMarket').textContent = state.venue === 'kraken' ? `KRAKEN · ${state.asset}/USD · СПОТ` : `HYPERLIQUID · ${state.asset}/USDC · PERP`;
    $('#derivativesLink').href = `https://www.tradingview.com/symbols/${encodeURIComponent(state.asset)}USDC.P/fundamentals-derivatives/?exchange=HYPERLIQUID`;
    box.replaceChildren();
    const container = document.createElement('div');
    container.className = 'tradingview-widget-container'; container.style.cssText = 'height:100%;width:100%';
    const widget = document.createElement('div'); widget.className = 'tradingview-widget-container__widget'; widget.style.cssText = 'height:calc(100% - 32px);width:100%';
    const credit = document.createElement('div'); credit.className = 'tradingview-widget-copyright';
    const link = document.createElement('a'); link.href = 'https://www.tradingview.com/'; link.target = '_blank'; link.rel = 'noopener noreferrer nofollow'; link.textContent = 'Графики от TradingView'; credit.append(link);
    const script = document.createElement('script'); script.async = true; script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
    script.textContent = JSON.stringify({autosize:true,symbol,interval:'60',timezone:'exchange',theme:'dark',style:'1',locale:'ru',backgroundColor:'#101620',gridColor:'rgba(42,52,65,.35)',allow_symbol_change:true,hide_side_toolbar:false,withdateranges:true});
    container.append(widget, credit, script); box.append(container);
  }
  function renderBook() {
    const venue = state.data?.venues?.[state.venue];
    $('#bookMarket').textContent = venue?.market || 'Выберите биржу';
    const book = venue?.book;
    if (!book || !book.bids.length || !book.asks.length) {
      $('#bidTotal').textContent = '—'; $('#askTotal').textContent = '—';
      $('#asks').innerHTML = ''; $('#bids').innerHTML = '';
      $('#bookSpread').textContent = state.data ? 'Стакан этой биржи недоступен' : 'Ожидание данных…';
      return;
    }
    const bids = book.bids.slice().sort((a,b) => b.price - a.price).slice(0,20);
    const asks = book.asks.slice().sort((a,b) => a.price - b.price).slice(0,20);
    const sum = rows => rows.reduce((total, row) => total + row.price * row.size, 0);
    $('#bidTotal').textContent = `${format(sum(bids))} ${unit(state.venue)}`;
    $('#askTotal').textContent = `${format(sum(asks))} ${unit(state.venue)}`;
    const maximum = Math.max(...bids.map(row => row.price * row.size), ...asks.map(row => row.price * row.size), 1);
    const line = (row, side) => `<div class="book-row ${side}" style="--depth:${Math.min(100, row.price * row.size / maximum * 100).toFixed(2)}%"><span>${price(row.price)}</span><span>${format(row.size, 6)}</span><span>${format(row.price * row.size)}</span></div>`;
    $('#asks').innerHTML = asks.slice().reverse().map(row => line(row, 'sell')).join('');
    $('#bids').innerHTML = bids.map(row => line(row, 'buy')).join('');
    const spread = asks[0].price - bids[0].price, mid = (asks[0].price + bids[0].price) / 2;
    $('#bookSpread').textContent = `Спред ${price(spread)} ${unit(state.venue)} · ${format(mid ? spread / mid * 100 : 0, 3)}%`;
  }
  function renderClusters() {
    const book = state.data?.venues?.[state.venue]?.book;
    if (!book?.bids?.length || !book?.asks?.length) {
      $('#clusters').innerHTML = '<div class="liquidity-empty">Скопления появятся после загрузки стакана выбранной биржи.</div>'; return;
    }
    const mid = (book.bids[0].price + book.asks[0].price) / 2;
    const step = mid * .001;
    if (!Number.isFinite(step) || step <= 0) { $('#clusters').innerHTML = '<div class="liquidity-empty">Недостаточно данных для группировки.</div>'; return; }
    const buckets = new Map();
    for (const [side, levels] of [['buy', book.bids], ['sell', book.asks]]) {
      for (const row of levels) {
        const bucket = Math.round(row.price / step), key = `${side}:${bucket}`;
        const current = buckets.get(key) || {side, bucket, value:0};
        current.value += row.price * row.size;
        buckets.set(key, current);
      }
    }
    const clusters = [...buckets.values()].sort((a,b) => b.value - a.value).slice(0,6);
    const max = clusters[0]?.value || 1;
    $('#clusters').innerHTML = clusters.map(row => `<div class="cluster-row"><span class="cluster-side ${row.side}">${row.side === 'buy' ? 'ПОКУПКА' : 'ПРОДАЖА'}</span><div class="cluster-info"><strong>≈ ${price(row.bucket * step)} ${unit(state.venue)}</strong><div class="cluster-bar"><i class="${row.side}" style="width:${Math.max(2, row.value / max * 100).toFixed(1)}%"></i></div></div><strong>${format(row.value)} ${unit(state.venue)}</strong></div>`).join('') || '<div class="liquidity-empty">Недостаточно данных.</div>';
  }
  function renderTrades() {
    const threshold = Number($('#tradeThreshold').value);
    const all = Object.entries(state.data?.venues || {}).flatMap(([venue, data]) => (data.trades || []).map(trade => ({...trade, venue, market:data.market})));
    const trades = all.filter(trade => trade.price * trade.size >= threshold).sort((a,b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)).slice(0,50);
    $('#largeTrades').innerHTML = trades.map(trade => {
      const date = new Date(trade.timestamp);
      const time = Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('ru-RU', {day:'numeric', month:'short', hour:'2-digit', minute:'2-digit', second:'2-digit'});
      const side = trade.side === 'buy' ? 'Покупка' : trade.side === 'sell' ? 'Продажа' : 'Неизвестно';
      return `<tr><td>${escape(time)}</td><td><strong>${trade.venue === 'kraken' ? 'Kraken' : 'Hyperliquid'}</strong><small>${escape(trade.market)}</small></td><td><span class="trade-side ${escape(trade.side)}">${side}</span></td><td>${price(trade.price)}</td><td>${format(trade.size, 6)} ${escape(state.asset)}</td><td>${format(trade.price * trade.size)} ${unit(trade.venue)}</td></tr>`;
    }).join('');
    $('#tradesEmpty').hidden = trades.length > 0;
    const venuesWithTrades = Object.values(state.data?.venues || {}).filter(venue => Array.isArray(venue.trades)).length;
    $('#tradesEmpty').textContent = !state.data ? 'Загружаем сделки…' : !venuesWithTrades ? 'Сделки временно недоступны.' : `В ${all.length} последних полученных сделках нет операций выше выбранного порога. Попробуйте уменьшить порог.`;
  }
  function render() { renderBook(); renderClusters(); renderTrades(); }
  function clearLiquidations(label) {
    document.querySelectorAll('[data-liquidation-period]').forEach(card => {
      card.querySelector('strong').textContent = '—';
      card.querySelector('small').textContent = label;
    });
  }
  async function refreshLiquidations() {
    const requestId = ++state.liquidationRequestId;
    const asset = state.asset;
    clearLiquidations('Загрузка…');
    $('#liquidationInfo').textContent = 'Загружаем данные Marketlight…';
    try {
      const response = await fetch(`/api/liquidations?asset=${encodeURIComponent(asset)}`, {cache:'no-store'});
      if (!response.ok) throw new Error('Запрос не выполнен');
      const data = await response.json();
      if (requestId !== state.liquidationRequestId) return;
      if (data.status !== 'ok') {
        clearLiquidations('Нет данных');
        const messages = {
          unavailable:'Marketlight временно недоступен. Данные не подменяются нулями.',
          not_found:`Marketlight не вернул данные по ${asset}.`
        };
        $('#liquidationInfo').textContent = messages[data.status] || 'Не удалось получить данные Marketlight.';
        return;
      }
      const money = value => Number.isFinite(value) ? `${format(value)} USD` : '—';
      document.querySelectorAll('[data-liquidation-period]').forEach(card => {
        const period = data.periods?.[card.dataset.liquidationPeriod] || {};
        card.querySelector('strong').textContent = money(period.total);
        card.querySelector('small').textContent = `Лонги: ${money(period.long)} · Шорты: ${money(period.short)}`;
      });
      const date = new Date(data.fetchedAt);
      const missing = data.failedPeriods?.length ? ` Не загрузились периоды: ${data.failedPeriods.join(', ')}.` : '';
      $('#liquidationInfo').textContent = `Источник: Marketlight. Контракт ${data.symbol}; Binance Futures, Bybit Perpetual и OKX Swap, не Kraken и Hyperliquid. Отсутствие значения не означает ноль. Запрошено в ${date.toLocaleTimeString('ru-RU', {hour:'2-digit', minute:'2-digit'})}.${missing}`;
    } catch {
      if (requestId !== state.liquidationRequestId) return;
      clearLiquidations('Нет данных');
      $('#liquidationInfo').textContent = 'Не удалось загрузить ликвидации Marketlight. Попробуйте позже.';
    }
  }
  async function refresh() {
    const requestId = ++state.requestId, asset = state.asset;
    $('#liquidityRefresh').disabled = true;
    try {
      const response = await fetch(`/api/liquidity?asset=${encodeURIComponent(asset)}`, {cache:'no-store'});
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (requestId !== state.requestId) return;
      state.data = data;
      $('#liquidityNotice').hidden = !data.errors?.length;
      $('#liquidityNotice').textContent = data.errors?.length ? `Часть данных недоступна: ${data.errors.join('; ')}. Попробуйте позже.` : '';
      const date = new Date(data.fetchedAt);
      $('#liquidityStatus').textContent = `Снимок: ${date.toLocaleTimeString('ru-RU', {hour:'2-digit', minute:'2-digit', second:'2-digit'})}`;
      render();
    } catch {
      if (requestId !== state.requestId) return;
      $('#liquidityNotice').hidden = false;
      $('#liquidityNotice').textContent = 'Не удалось обновить данные. Проверьте соединение и повторите попытку.';
      $('#liquidityStatus').textContent = 'Нет соединения';
      render();
    } finally { if (requestId === state.requestId) $('#liquidityRefresh').disabled = false; }
  }
  $('#liquidityAsset').addEventListener('change', event => { state.asset = event.target.value; state.data = null; render(); showChart(); refresh(); refreshLiquidations(); });
  $('#liquidityVenue').addEventListener('change', event => { state.venue = event.target.value; render(); showChart(); });
  $('#tradeThreshold').addEventListener('change', renderTrades);
  $('#liquidityRefresh').addEventListener('click', () => { refresh(); refreshLiquidations(); });
  showChart(); render(); refresh(); refreshLiquidations(); setInterval(refresh, 15000); setInterval(refreshLiquidations, 60000);
})();
