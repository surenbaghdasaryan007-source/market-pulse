(() => {
  const q = new URLSearchParams(location.search);
  const selected = MPNav.pair(q.get("venue"), q.get("product"));
  if (selected) {
    document.body.dataset.catalogDepth = "true";
    const host = document.querySelector(".main .content");
    const panel = document.createElement("section");
    panel.className = "card catalog-depth";
    panel.innerHTML = '<div class="card-head"><div><h2>Стакан выбранной пары</h2><p data-depth-market></p></div><button class="btn ghost" id="liquidityAssetPicker" data-market-picker type="button" aria-label="Актив: выбрать торговую пару" aria-haspopup="dialog">Актив ▾</button></div><p data-depth-state role="status"></p><div class="table-scroll"><table class="tool-table"><thead><tr><th>Сторона</th><th>Цена</th><th>Количество</th></tr></thead><tbody></tbody></table></div><p class="tool-note">Текущий снимок L2 выбранной пары. История снимков отображается выше.</p><a href="/liquidity">Вернуться к обзору ликвидности</a>';
    host.replaceChildren(panel);
    panel.querySelector("[data-depth-market]").textContent = selected.venue + " · " + selected.product;
    const status = panel.querySelector("[data-depth-state]");
    const body = panel.querySelector("tbody");
    const number = new Intl.NumberFormat("ru-RU",{maximumSignificantDigits:10});
    let busy = false;
    async function refresh() {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const r = await fetch("/api/lab/depth-history?"+new URLSearchParams(selected),{signal:AbortSignal.timeout(15000)});
        const d = await r.json();
        if(!r.ok) throw Error(d.error || "Стакан недоступен");
        body.replaceChildren();
        for(const [side,levels] of [["Продажа",d.asks],["Покупка",d.bids]]) for(const level of levels) {
          const tr=document.createElement("tr");
          for(const value of [side,number.format(level.price),number.format(level.size)]) {
            const td=document.createElement("td");td.textContent=value;tr.append(td);
          }
          body.append(tr);
        }
        status.textContent="Снимок получен в "+new Date(d.at).toLocaleTimeString();
        dispatchEvent(new CustomEvent("mp:catalog-depth-history",{detail:{...d}}));
      } catch(e) {
        body.replaceChildren();
        status.textContent=e.message;
        dispatchEvent(new CustomEvent("mp:catalog-depth-history",{detail:{error:e.message}}));
      } finally {busy=false;}
    }
    refresh();
    const timer=setInterval(refresh,15000);
    addEventListener("pagehide",()=>clearInterval(timer),{once:true});
    addEventListener("pageshow",e=>{if(e.persisted)location.reload();});
    return;
  }
  const $ = selector => document.querySelector(selector);
  const state = { data:null, asset:'BTC', venue:'hyperliquid', requestId:0, liquidationRequestId:0, liquidationDisplayedAsset:null, fetchError:false };
  const stream = { generation:0, socket:null, retry:null, ping:null, renderTimer:null, book:null, venue:null, lastUpdate:0, startedAt:0, attempts:0 };
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const formatters = new Map();
  function format(value, max = 2) {
    if (!Number.isFinite(value)) return '—';
    if (!formatters.has(max)) formatters.set(max,new Intl.NumberFormat('en-US',{maximumFractionDigits:max}));
    return formatters.get(max).format(value);
  }
  function price(value) { return format(value, value < 1 ? 6 : value < 100 ? 4 : 2); }
  function unit(venue) { return venue === 'kraken' ? 'USD' : 'USDC'; }
  function isLive() {
    return !!stream.book && !!stream.socket && stream.socket.readyState === WebSocket.OPEN && Date.now() - stream.lastUpdate < 25000;
  }
  function updateIndicator() {
    const badge = $('#bookIndicator');
    const live = isLive();
    badge.textContent = live ? 'Live' : 'Снимок · 15 с';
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
    if (state.data.venues?.[state.venue]) state.data.venues[state.venue].book = book;
    if (!stream.renderTimer) stream.renderTimer = setTimeout(() => {
      stream.renderTimer = null;
      if (generation === stream.generation) { updateIndicator(); updateNotice(); renderBook(); renderClusters(); }
    }, 350);
  }
  function startStream() {
    stopStream();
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
    const symbol = state.venue === 'kraken' ? `KRAKEN:${state.asset}USD` : `HYPERLIQUID:${state.asset}USDC.P`;
    $('#chartMarket').textContent = state.venue === 'kraken' ? `Kraken · ${state.asset}/USD · спот` : `Hyperliquid · ${state.asset}/USDC · perp`;
    $('#derivativesLink').href = `https://www.tradingview.com/symbols/${encodeURIComponent(state.asset)}USDC.P/fundamentals-derivatives/?exchange=HYPERLIQUID`;
    box.replaceChildren();
    const container = document.createElement('div');
    container.className = 'tradingview-widget-container'; container.style.cssText = 'height:100%;width:100%';
    const widget = document.createElement('div'); widget.className = 'tradingview-widget-container__widget'; widget.style.cssText = 'height:calc(100% - 32px);width:100%';
    const credit = document.createElement('div'); credit.className = 'tradingview-widget-copyright';
    const link = document.createElement('a'); link.href = 'https://www.tradingview.com/'; link.target = '_blank'; link.rel = 'noopener noreferrer nofollow'; link.textContent = 'Графики от TradingView'; credit.append(link);
    const script = document.createElement('script'); script.async = true; script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js';
    const dark = (window.MP?.theme?.() || 'dark') === 'dark';
    script.textContent = JSON.stringify({autosize:true,symbol,interval:'60',timezone:'Etc/UTC',theme:dark ? 'dark' : 'light',style:'1',locale:'ru',backgroundColor:dark ? '#141416' : '#ffffff',gridColor:dark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)',allow_symbol_change:true,hide_side_toolbar:false,withdateranges:true});
    widget.style.height = '100%';
    container.append(widget, script); box.append(container);
  }
  function renderBook() {
    updateIndicator();
    const venue = state.data?.venues?.[state.venue];
    $('#bookMarket').textContent = venue?.market || 'Выберите биржу';
    const book = venue?.book;
    if (!book || !book.bids.length || !book.asks.length) {
      $('#bidTotal').textContent = '—'; $('#askTotal').textContent = '—';
      $('#bookImbalance').textContent = '—'; $('#bookImbalanceBar').style.width = '50%';
      $('#asks').innerHTML = ''; $('#bids').innerHTML = '';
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
    const spread = asks[0].price - bids[0].price, mid = (asks[0].price + bids[0].price) / 2;
    $('#bookSpread').textContent = `Спред ${price(spread)} ${unit(state.venue)} · ${format(mid ? spread / mid * 100 : 0, 3)}%`;
  }
  function renderClusters() {
    const book = state.data?.venues?.[state.venue]?.book;
    if (!book?.bids?.length || !book?.asks?.length) {
      $('#clusters').innerHTML = '<div class="liquidity-empty">Скопления появятся после загрузки стакана выбранной биржи.</div>'; return;
    }
    const prices = [...book.bids, ...book.asks].map(row => row.price);
    const span = Math.max(...prices) - Math.min(...prices);
    // Bucket width adapts to the depth the venue returns: ~12 buckets across the book, rounded to a clean step.
    const raw = span / 12;
    const magnitude = raw > 0 ? 10 ** Math.floor(Math.log10(raw)) : 0;
    const step = magnitude ? [1, 2, 2.5, 5, 10].map(m => m * magnitude).find(v => v >= raw) : 0;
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
    $('#clusterStep').textContent = `шаг ${price(step)} ${unit(state.venue)}`;
    $('#clusters').innerHTML = clusters.map(row => `<div class="cluster-row"><span class="cluster-side ${row.side}">${row.side === 'buy' ? 'Покупка' : 'Продажа'}</span><div class="cluster-info"><strong>≈ ${price(row.bucket * step)} ${unit(state.venue)}</strong><div class="cluster-bar"><i class="${row.side}" style="width:${Math.max(2, row.value / max * 100).toFixed(1)}%"></i></div></div><strong>${format(row.value)} ${unit(state.venue)}</strong></div>`).join('') || '<div class="liquidity-empty">Недостаточно данных.</div>';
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
      const compactUsd = new Intl.NumberFormat('en-US', {notation:'compact', maximumFractionDigits:2});
      const money = value => Number.isFinite(value) ? `$${value >= 1e5 ? compactUsd.format(value) : format(value)}` : '—';
      document.querySelectorAll('[data-liquidation-period]').forEach(card => {
        const period = data.periods?.[card.dataset.liquidationPeriod] || {};
        const total = card.querySelector('strong');
        total.textContent = money(period.total);
        total.title = Number.isFinite(period.total) ? `Общая сумма: ${format(period.total)} USD` : 'Нет данных';
        const small = card.querySelector('small');
        small.classList.add('liquidation-sides');
        const side = (kind, label, value) => {
          const span = document.createElement('span');
          span.className = `liquidation-side ${kind}`;
          const title = document.createElement('span'); title.textContent = `${label}: `;
          const amount = document.createElement('b'); amount.textContent = money(value);
          span.append(title, amount); return span;
        };
        small.replaceChildren(side('long', 'Лонги', period.long), side('short', 'Шорты', period.short));
      });
      state.liquidationDisplayedAsset = asset;
      const date = new Date(data.fetchedAt);
      const missing = data.failedPeriods?.length ? ` Не загрузились периоды: ${data.failedPeriods.join(', ')}.` : '';
      $('#liquidationInfo').textContent = `Источник: Marketlight. Контракт ${data.symbol}; Биржи: ${data.scope || 'не указаны поставщиком'}. Это агрегат по USDT-деривативам. Отсутствие значения не означает ноль. Запрошено в ${date.toLocaleTimeString('ru-RU', {hour:'2-digit', minute:'2-digit'})}.${missing}`;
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
      if (isLive() && stream.venue === state.venue && data.venues?.[state.venue]) data.venues[state.venue].book = stream.book;
      state.data = data;
      state.fetchError = false;
      updateNotice();
      const date = new Date(data.fetchedAt);
      $('.status')?.classList.remove('offline');
      $('#liquidityStatus').textContent = `Снимок ${date.toLocaleTimeString('ru-RU', {hour:'2-digit', minute:'2-digit', second:'2-digit'})}`;
      render();
    } catch {
      if (requestId !== state.requestId) return;
      state.fetchError = true;
      updateNotice();
      $('#liquidityStatus').textContent = 'Нет соединения';
      $('.status')?.classList.add('offline');
      render();
    } finally { if (requestId === state.requestId) $('#liquidityRefresh').disabled = false; }
  }
  const updateAssetPicker=()=>{const node=$('#liquidityAssetPicker [data-asset-name]');if(node)node.textContent=state.asset;};
  $('#liquidityAsset').addEventListener('change', event => { state.asset = event.target.value; updateAssetPicker(); state.data = null; try { localStorage.setItem('mp-liq-asset', state.asset); } catch {} startStream(); render(); showChart(); refresh(); refreshLiquidations(); });
  $('#liquidityVenue').addEventListener('click', event => {
    const button = event.target.closest('[data-venue]');
    if (!button || button.dataset.venue === state.venue) return;
    state.venue = button.dataset.venue;
    document.querySelectorAll('#liquidityVenue [data-venue]').forEach(b => { const on = b === button; b.classList.toggle('active', on); b.setAttribute('aria-checked', String(on)); });
    try { localStorage.setItem('mp-liq-venue', state.venue); } catch {}
    startStream(); render(); showChart(); refresh();
  });
  window.addEventListener('mp:themechange', showChart);
  $('#tradeThreshold').addEventListener('change', renderTrades);
  $('#liquidityRefresh').addEventListener('click', () => { refresh(); refreshLiquidations(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { stopStream(); renderBook(); }
    else { startStream(); refresh(); refreshLiquidations(); }
  });
  window.addEventListener('pagehide', stopStream);
  // Restore the last asset and venue, and accept ?asset=ETH links.
  try {
    const params = new URLSearchParams(location.search);
    const asset = (params.get('asset') || localStorage.getItem('mp-liq-asset') || '').toUpperCase();
    if ([...$('#liquidityAsset').options].some(o => o.value === asset)) { state.asset = asset; $('#liquidityAsset').value = asset; }
    const venue = localStorage.getItem('mp-liq-venue');
    if (venue === 'kraken' || venue === 'hyperliquid') {
      state.venue = venue;
      document.querySelectorAll('#liquidityVenue [data-venue]').forEach(b => { const on = b.dataset.venue === venue; b.classList.toggle('active', on); b.setAttribute('aria-checked', String(on)); });
    }
  } catch {}
  window.MP?.palette?.register(() => [...$('#liquidityAsset').options].map(o => ({ group:'Активы', label:`${o.value} — стакан`, hint:'Ликвидность', icon:'depth', run:() => { $('#liquidityAsset').value = o.value; $('#liquidityAsset').dispatchEvent(new Event('change')); } })));
  updateAssetPicker(); showChart(); render(); startStream(); refresh(); refreshLiquidations();
  setInterval(() => { if (document.visibilityState !== 'hidden') refresh(); }, 15000);
  setInterval(() => { if (document.visibilityState !== 'hidden') refreshLiquidations(); }, 60000);
  setInterval(() => {
    if (stream.socket && Date.now() - (stream.lastUpdate || stream.startedAt) > 25000) {
      try { stream.socket.close(); } catch {}
    }
  }, 5000);
})();
