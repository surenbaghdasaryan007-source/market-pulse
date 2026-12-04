(() => {
  const $ = selector => document.querySelector(selector);
  const params=new URLSearchParams(location.search);
  const state = { data:null, asset:['BTC','ETH','SOL','XRP','DOGE'].includes(params.get('asset'))?params.get('asset'):'BTC', venue:['kraken','hyperliquid','binance','bybit'].includes(params.get('exchange'))?params.get('exchange'):'hyperliquid', requestId:0, liquidationRequestId:0, liquidationDisplayedAsset:null, fetchError:false };
  const stream = { generation:0, socket:null, retry:null, ping:null, renderTimer:null, book:null, venue:null, lastUpdate:0, startedAt:0, attempts:0 };
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  function format(value, max = 2) {
    return Number.isFinite(value) ? new Intl.NumberFormat('en-US', {maximumFractionDigits:max}).format(value) : '—';
  }
  function price(value) { return format(value, value < 1 ? 6 : value < 100 ? 4 : 2); }
  function unit(venue) { return venue === 'kraken' ? 'USD' : venue === 'hyperliquid' ? 'USDC' : 'USDT'; }
  function isLive() {
    return !!stream.book && !!stream.socket && stream.socket.readyState === WebSocket.OPEN && Date.now() - stream.lastUpdate < 25000;
  }
  function updateIndicator() {
    const badge = $('#bookIndicator');
    const live = isLive();
    badge.textContent = live ? '● LIVE' : '● СНИМОК · 15 С';
    badge.classList.toggle('live', live);
    badge.title = live ? 'Прямое соединение с выбранной биржей' : 'Нет живого потока: используется периодический снимок';
  }
  function updateNotice() {
    const live = isLive();
    const bookName = state.venue === 'kraken' ? 'Kraken: стакан' : 'Hyperliquid: стакан';
    const errors = (state.data?.errors || []).filter(error => !(live && error.startsWith(bookName)));
    if (state.fetchError) errors.push('Серверные данные о сделках и резервном стакане недоступны');
    $('#liquidityNotice').hidden = !errors.length;
    $('#liquidityNotice').textContent = errors.length ? `Часть данных недоступна: ${errors.join('; ')}. Попробуйте позже.` : '';
  }
  function stopStream() {
    stream.generation++;
    clearTimeout(stream.retry); clearInterval(stream.ping); clearTimeout(stream.renderTimer);
    stream.retry = stream.ping = stream.renderTimer = null;
    const oldSocket = stream.socket;
    if (stream.book && state.data?.venues?.[stream.venue]) state.data.venues[stream.venue].book = null;
    stream.socket = null; stream.book = null; stream.venue = null; stream.lastUpdate = 0; stream.startedAt = 0; stream.attempts = 0;
    if (oldSocket) { oldSocket.onclose = null; oldSocket.onerror = null; oldSocket.onmessage = null; try { oldSocket.close(); } catch {} }
    updateIndicator();
  }
  function applyStreamBook(book, generation) {
    if (generation !== stream.generation || !book?.bids?.length || !book?.asks?.length) return;
    stream.book = book; stream.lastUpdate = Date.now(); stream.attempts = 0;
    if (!state.data) state.data = {venues:{
      kraken:{market:`${state.asset}/USD · спот`, book:null, trades:null},
      hyperliquid:{market:`${state.asset}/USDC · бессрочный фьючерс`, book:null, trades:null}
    }, errors:[]};
    state.data.venues[state.venue] ||= {market:`${state.venue} · ${state.asset}/${unit(state.venue)}`,book:null,trades:null};
    state.data.venues[state.venue].book = book;
    updateIndicator();
    updateNotice();
    if (!stream.renderTimer) stream.renderTimer = setTimeout(() => {
      stream.renderTimer = null;
      if (generation === stream.generation) { renderBook(); renderClusters(); }
    }, 200);
  }
  function startStream() {
    stopStream();
    if(window.MPData){
      const generation=stream.generation;stream.venue=state.venue;stream.startedAt=Date.now();let tradeStop=()=>{};
      const handle={readyState:0,close(){stop();tradeStop()}};stream.socket=handle;
      const stop=MPData.subscribe({exchange:state.venue,asset:state.asset,kind:'book'},d=>{handle.readyState=d.status==='LIVE'?1:0;if(d.book&&d.status==='LIVE')applyStreamBook(d.book,generation);updateIndicator()});
      tradeStop=MPData.subscribe({exchange:state.venue,asset:state.asset,kind:'trades'},d=>{if(generation!==stream.generation||!d.rows?.length)return;state.data ||= {venues:{},errors:[]};state.data.venues[state.venue] ||= {market:`${state.venue} · ${state.asset}/${unit(state.venue)}`,book:null,trades:null};state.data.venues[state.venue].trades=d.rows.map(t=>({...t,timestamp:new Date(t.time).toISOString()}));renderTrades();renderFlow()});return;
    }
    if (document.visibilityState === 'hidden' || typeof WebSocket === 'undefined') return;
    const generation = stream.generation;
    const venue = state.venue, asset = state.asset;
    stream.venue = venue;
    function connect() {
      if (generation !== stream.generation || document.visibilityState === 'hidden') return;
      let socket;
      try { socket = new WebSocket(venue === 'kraken' ? 'wss://ws.kraken.com/v2' : 'wss://api.hyperliquid.xyz/ws'); }
      catch { stream.retry = setTimeout(connect, 15000); return; }
      stream.socket = socket;
      stream.startedAt = Date.now();
      const krakenBook = venue === 'kraken' ? OrderBookStream.createKrakenBook(25) : null;
      socket.onopen = () => {
        if (generation !== stream.generation) return;
        if (venue === 'kraken') socket.send(JSON.stringify({method:'subscribe', params:{channel:'book', symbol:[`${asset}/USD`], depth:25, snapshot:true}}));
        else {
          socket.send(JSON.stringify({method:'subscribe', subscription:{type:'l2Book', coin:asset}}));
          stream.ping = setInterval(() => { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({method:'ping'})); }, 30000);
        }
      };
      socket.onmessage = event => {
        if (generation !== stream.generation) return;
        try {
          const packet = venue === 'kraken' ? OrderBookStream.parseKraken(String(event.data)) : JSON.parse(String(event.data));
          if (venue === 'kraken') {
            if (packet.method === 'subscribe' && packet.success === false) { socket.close(); return; }
            const book = krakenBook.apply(packet);
            if (book) applyStreamBook(book, generation);
          } else if (packet.channel === 'l2Book' && packet.data?.coin === asset && Array.isArray(packet.data.levels)) {
            const levels = list => Array.isArray(list) ? list.map(item => ({price:Number(item.px),size:Number(item.sz)})).filter(item => Number.isFinite(item.price) && item.price > 0 && Number.isFinite(item.size) && item.size > 0) : [];
            applyStreamBook({bids:levels(packet.data.levels[0]), asks:levels(packet.data.levels[1]), updatedAt:new Date().toISOString()}, generation);
          }
        } catch { try { socket.close(); } catch {} }
      };
      socket.onerror = () => { try { socket.close(); } catch {} };
      socket.onclose = () => {
        if (generation !== stream.generation) return;
        clearInterval(stream.ping); stream.ping = null; stream.socket = null; stream.book = null; stream.lastUpdate = 0;
        updateIndicator();
        if (state.data?.venues?.[venue]) state.data.venues[venue].book = null;
        renderBook(); renderClusters();
        refresh();
        stream.attempts++;
        stream.retry = setTimeout(connect, Math.min(30000, 3000 * 2 ** Math.min(stream.attempts - 1, 4)));
      };
    }
    connect();
  }
  function showChart() {
    const box = $('#liquidityChart');
    const symbol = `${state.venue.toUpperCase()}:${state.asset}${unit(state.venue)}${state.venue==='hyperliquid'?'.P':''}`;
    $('#chartMarket').textContent = `${state.venue.toUpperCase()} · ${state.asset}/${unit(state.venue)} · ${state.venue==='hyperliquid'?'PERP':'СПОТ'}`;
    $('#derivativesLink').href = `https://www.tradingview.com/symbols/${encodeURIComponent(state.asset)}USDC.P/fundamentals-derivatives/?exchange=HYPERLIQUID`;
    box.replaceChildren();
    const container = document.createElement('div');
    container.className = 'tradingview-widget-container'; container.style.cssText = 'height:100%;width:100%';
    const widget = document.createElement('div'); widget.className = 'tradingview-widget-container__widget'; widget.style.cssText = 'height:calc(100% - 32px);width:100%';
    const credit = document.createElement('div'); credit.className = 'tradingview-widget-copyright';
    const link = document.createElement('a'); link.href = 'https://www.tradingview.com/'; link.target = '_blank'; link.rel = 'noopener noreferrer nofollow'; link.textContent = 'Графики от TradingView'; credit.append(link);
    const script = document.createElement('script'); script.async = true; script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
    script.textContent = JSON.stringify({autosize:true,symbol,interval:'60',timezone:'exchange',theme:'dark',style:'1',locale:'ru',backgroundColor:'#11111B',gridColor:'#242433',allow_symbol_change:true,hide_side_toolbar:false,withdateranges:true});
    container.append(widget, credit, script); box.append(container);
  }
  function renderBook() {
    updateIndicator();
    const venue = state.data?.venues?.[state.venue];
    $('#bookMarket').textContent = venue?.market || 'Выберите биржу';
    const book = venue?.book;
    if (!book || !book.bids.length || !book.asks.length) {
      $('#bidTotal').textContent = '—'; $('#askTotal').textContent = '—';
      $('#bookImbalance').textContent = '—'; $('#bookImbalanceBar').style.width = '50%';
      $('#asks').innerHTML = ''; $('#bids').innerHTML = ''; $('#depthHeatmap').textContent='Ожидаем стакан выбранной биржи…';
      $('#bookSpread').textContent = state.data ? 'Стакан этой биржи недоступен' : 'Ожидание данных…';
      return;
    }
    const bids = book.bids.slice().sort((a,b) => b.price - a.price).slice(0,20);
    const asks = book.asks.slice().sort((a,b) => a.price - b.price).slice(0,20);
    const sum = rows => rows.reduce((total, row) => total + row.price * row.size, 0);
    const bidValue = sum(bids), askValue = sum(asks), totalDepth = bidValue + askValue;
    $('#bidTotal').textContent = `${format(bidValue)} ${unit(state.venue)}`;
    $('#askTotal').textContent = `${format(askValue)} ${unit(state.venue)}`;
    const imbalance = totalDepth ? (bidValue - askValue) / totalDepth * 100 : null;
    $('#bookImbalance').textContent = imbalance === null ? '—' : `${imbalance > 0 ? '+' : ''}${format(imbalance, 1)}%`;
    $('#bookImbalanceBar').style.width = `${totalDepth ? Math.max(0, Math.min(100, bidValue / totalDepth * 100)) : 50}%`;
    const maximum = Math.max(...bids.map(row => row.price * row.size), ...asks.map(row => row.price * row.size), 1);
    const line = (row, side) => `<div class="book-row ${side}" style="--depth:${Math.min(100, row.price * row.size / maximum * 100).toFixed(2)}%"><span>${price(row.price)}</span><span>${format(row.size, 6)}</span><span>${format(row.price * row.size)}</span></div>`;
    $('#asks').innerHTML = asks.slice().reverse().map(row => line(row, 'sell')).join('');
    $('#bids').innerHTML = bids.map(row => line(row, 'buy')).join('');
    const heatRows=[...asks.slice(0,12).reverse().map(r=>({...r,side:'sell'})),...bids.slice(0,12).map(r=>({...r,side:'buy'}))];
    $('#depthHeatmap').innerHTML=heatRows.map(r=>`<div class="depth-heatmap-row ${r.side}" title="${r.side==='buy'?'Покупка':'Продажа'} · ${price(r.price)} · ${format(r.price*r.size)} ${unit(state.venue)}"><span>${price(r.price)}</span><i style="width:${Math.max(1,r.price*r.size/maximum*100).toFixed(2)}%"></i><span>${format(r.price*r.size)}</span></div>`).join('');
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
      return `<tr><td>${escape(time)}</td><td><strong>${escape(trade.venue)}</strong><small>${escape(trade.market)}</small></td><td><span class="trade-side ${escape(trade.side)}">${side}</span></td><td>${price(trade.price)}</td><td>${format(trade.size, 6)} ${escape(state.asset)}</td><td>${format(trade.price * trade.size)} ${unit(trade.venue)}</td></tr>`;
    }).join('');
    $('#tradesEmpty').hidden = trades.length > 0;
    const venuesWithTrades = Object.values(state.data?.venues || {}).filter(venue => Array.isArray(venue.trades)).length;
    $('#tradesEmpty').textContent = !state.data ? 'Загружаем сделки…' : !venuesWithTrades ? 'Сделки временно недоступны.' : `В ${all.length} последних полученных сделках нет операций выше выбранного порога. Попробуйте уменьшить порог.`;
  }
  function renderFlow() {
    const result = FlowCore.analyze(state.data?.venues?.[state.venue]?.trades);
    const delta = $('#flowDelta');
    delta.classList.remove('positive', 'negative');
    if (!result) {
      delta.textContent = '—'; $('#flowSides').textContent = '—'; $('#flowPoc').textContent = '—'; $('#flowArea').textContent = '—';
      $('#flowCoverage').textContent = 'Сделки выбранной биржи пока недоступны.';
      return;
    }
    const known = result.buy + result.sell;
    delta.textContent = known ? `${result.delta > 0 ? '+' : ''}${format(result.delta, 6)} ${state.asset}` : '—';
    if (known && result.delta !== 0) delta.classList.add(result.delta > 0 ? 'positive' : 'negative');
    $('#flowSides').textContent = known ? `${format(result.buy, 6)} / ${format(result.sell, 6)} ${state.asset}` : '—';
    $('#flowPoc').textContent = result.pocLow === result.pocHigh ? `${price(result.pocLow)} ${unit(state.venue)}` : `${price(result.pocLow)} – ${price(result.pocHigh)} ${unit(state.venue)}`;
    $('#flowArea').textContent = `${price(result.val)} – ${price(result.vah)} ${unit(state.venue)}`;
    const date = ms => new Date(ms).toLocaleString('ru-RU', {day:'numeric', month:'short', hour:'2-digit', minute:'2-digit', second:'2-digit'});
    $('#flowCoverage').textContent = `Выборка: ${result.count} сделок · ${date(result.earliest)} — ${date(result.latest)} · неизвестная сторона: ${format(result.unknown, 6)} ${state.asset} · value area ${format(result.valueAreaShare * 100, 1)}% объёма. Снимок обновляется примерно раз в 15 секунд.`;
  }
  function render() { renderBook(); renderClusters(); renderTrades(); renderFlow(); }
  function clearLiquidations(label) {
    document.querySelectorAll('[data-liquidation-period]').forEach(card => {
      card.querySelector('strong').textContent = '—';
      card.querySelector('strong').title = '';
      const small = card.querySelector('small');
      small.classList.remove('liquidation-sides');
      small.textContent = label;
    });
  }
  async function refreshLiquidations() {
    const requestId = ++state.liquidationRequestId;
    const asset = state.asset;
    if (state.liquidationDisplayedAsset !== asset) clearLiquidations('Загрузка…');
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
        const total = card.querySelector('strong');
        total.textContent = Number.isFinite(period.total) && Math.abs(period.total) >= 1e9
          ? `${new Intl.NumberFormat('en-US', {notation:'compact', maximumFractionDigits:2}).format(period.total)} USD`
          : money(period.total);
        total.title = Number.isFinite(period.total) ? `Общая сумма: ${money(period.total)}` : 'Нет данных';
        const small = card.querySelector('small');
        small.classList.add('liquidation-sides');
        const side = (kind, label, value) => {
          const span = document.createElement('span');
          span.className = `liquidation-side ${kind}`;
          const title = document.createElement('span'); title.textContent = `${label}: `;
          const amount = document.createElement('b'); amount.textContent = money(value);
          span.append(title, amount); return span;
        };
        small.replaceChildren(side('long', 'ЛОНГ', period.long), side('short', 'ШОРТ', period.short));
      });
      state.liquidationDisplayedAsset = asset;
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
      const selected=state.data?.venues?.[state.venue];if(selected){data.venues[state.venue] ||= selected;if(selected.trades)data.venues[state.venue].trades=selected.trades;}
      if (isLive() && stream.venue === state.venue){data.venues[state.venue] ||= {market:`${state.venue} · ${state.asset}/${unit(state.venue)}`,trades:null};data.venues[state.venue].book = stream.book;}
      state.data = data;
      state.fetchError = false;
      updateNotice();
      const date = new Date(data.fetchedAt);
      $('#liquidityStatus').textContent = `Снимок: ${date.toLocaleTimeString('ru-RU', {hour:'2-digit', minute:'2-digit', second:'2-digit'})}`;
      render();
    } catch {
      if (requestId !== state.requestId) return;
      state.fetchError = true;
      updateNotice();
      $('#liquidityStatus').textContent = 'Нет соединения';
      render();
    } finally { if (requestId === state.requestId) $('#liquidityRefresh').disabled = false; }
  }
  $('#liquidityAsset').addEventListener('change', event => { state.asset = event.target.value; state.data = null; startStream(); render(); showChart(); refresh(); refreshLiquidations(); });
  $('#liquidityVenue').addEventListener('change', event => { state.venue = event.target.value; startStream(); render(); showChart(); refresh(); });
  $('#tradeThreshold').addEventListener('change', renderTrades);
  $('#liquidityRefresh').addEventListener('click', () => { refresh(); refreshLiquidations(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { stopStream(); renderBook(); }
    else { startStream(); refresh(); refreshLiquidations(); }
  });
  window.addEventListener('pagehide', stopStream);
  $('#liquidityAsset').value=state.asset;$('#liquidityVenue').value=state.venue;
  showChart(); render(); startStream(); refresh(); refreshLiquidations();
  setInterval(() => { if (document.visibilityState !== 'hidden') refresh(); }, 15000);
  setInterval(() => { if (document.visibilityState !== 'hidden') refreshLiquidations(); }, 60000);
  setInterval(() => {
    if (stream.socket instanceof WebSocket && Date.now() - (stream.lastUpdate || stream.startedAt) > 25000) {
      try { stream.socket.close(); } catch {}
    }
  }, 5000);
})();
