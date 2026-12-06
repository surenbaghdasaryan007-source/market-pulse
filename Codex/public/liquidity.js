(() => {
  const q = new URLSearchParams(location.search);
  const selected = MPNav.pair(q.get("venue"), q.get("product"));
  if (selected) {
    document.body.dataset.catalogDepth = "true";
    const host = document.querySelector(".main .content");
    const panel = document.createElement("section");
    panel.className = "card catalog-depth terminal-dom";
    panel.id = "terminalBook";
    panel.setAttribute("aria-labelledby","bookTitle");
    host.replaceChildren(panel);
    const dom = TerminalOrderBook.mount(panel);
    const actions = document.createElement("div");
    actions.className = "dom-controls";
    actions.innerHTML = '<button class="btn ghost" id="liquidityAssetPicker" data-market-picker type="button" aria-label="Актив: выбрать торговую пару" aria-haspopup="dialog">Актив ▾</button><a class="btn ghost" href="/liquidity">К обзору</a>';
    panel.querySelector(".dom-controls").before(actions);
    const params = new URLSearchParams(selected);
    const key = params.toString();
    const label = selected.venue + " · " + selected.product;
    const update = patch => dom.update(key,label,patch);
    update({});
    let timer = null, controller = null, active = true;
    async function refresh() {
      if (!active || document.hidden || controller) return;
      const request = controller = new AbortController();
      const load = async name => {
        const r = await fetch("/api/lab/"+name+"?"+params,{signal:AbortSignal.any([request.signal,AbortSignal.timeout(12000)])});
        const d = await r.json();
        if(!r.ok) throw Error(d.error || "Источник недоступен");
        return d;
      };
      const stale = () => controller!==request || !active;
      await Promise.allSettled([
        load("depth-history").then(d => {
          if(stale()) return;
          update({book:d,quote:d.quote,base:d.base,status:"Снимок · "+new Date(d.at).toLocaleTimeString("ru-RU")});
          dispatchEvent(new CustomEvent("mp:catalog-depth-history",{detail:d}));
        }).catch(e => {
          if(stale()) return;
          update({book:null,status:"Стакан недоступен",empty:e.message});
          dispatchEvent(new CustomEvent("mp:catalog-depth-history",{detail:{error:e.message}}));
        }),
        load("tape").then(d => {
          if(stale()) return;
          update({tape:d.rows,tapeStatus:d.rows.length?"Последние сделки · снимок":"Нет сделок в выборке"});
        }).catch(() => {
          if(!stale()) update({tape:[],tapeStatus:"Сделки недоступны"});
        })
      ]);
      if(controller===request) controller=null;
    }
    function start() { if (!timer) timer=setInterval(refresh,15000); refresh(); }
    start();
    document.addEventListener("visibilitychange",()=>{if(!document.hidden)refresh();});
    addEventListener("pagehide",()=>{
      active=false;clearInterval(timer);timer=null;controller?.abort();controller=null;
    });
    addEventListener("pageshow",e=>{if(e.persisted){active=true;start();}});
    return;
  }
  const dom = TerminalOrderBook.mount(document.querySelector("#terminalBook"));
  const $ = selector => document.querySelector(selector);
  const state = { data:null, asset:'BTC', venue:'hyperliquid', requestId:0, liquidationRequestId:0, liquidationDisplayedAsset:null, fetchError:false };
  const stream = { generation:0, socket:null, retry:null, ping:null, renderTimer:null, book:null, venue:null, lastUpdate:0, startedAt:0, attempts:0, tape:[] };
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
    stream.socket = null; stream.book = null; stream.venue = null; stream.lastUpdate = 0; stream.startedAt = 0; stream.attempts = 0; stream.tape = [];
    if (oldSocket) { oldSocket.onclose = null; oldSocket.onerror = null; oldSocket.onmessage = null; try { oldSocket.close(); } catch {} }
  }
  function applyStreamBook(book, generation) {
    if (generation !== stream.generation || !book?.bids?.length || !book?.asks?.length) return;
    stream.book = book; stream.lastUpdate = Date.now(); stream.attempts = 0;
    if (!state.data) state.data = {venues:{
      kraken:{market:`${state.asset}/USD · спот`, book:null, trades:null},
      hyperliquid:{market:`${state.asset}/USDC · бессрочный фьючерс`, book:null, trades:null}
    }, errors:[]};
    if (state.data.venues?.[state.venue]) state.data.venues[state.venue].book = book;
    scheduleBook(generation);
  }
  function scheduleBook(generation) {
    if (!stream.renderTimer) stream.renderTimer = setTimeout(() => {
      stream.renderTimer = null;
      if (generation === stream.generation) { updateNotice(); renderBook(); renderClusters(); }
    }, 260);
  }
  function applyTrades(rows, generation) {
    if (generation !== stream.generation || !rows.length) return;
    const unique = new Map();
    for (const trade of [...stream.tape,...rows]) {
      if (trade.time>0 && trade.price>0 && trade.size>0 && trade.id!=null) unique.set(String(trade.id),trade);
    }
    stream.tape = [...unique.values()].sort((a,b)=>b.time-a.time).slice(0,40);
    scheduleBook(generation);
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
        if (venue === 'kraken') {
          socket.send(JSON.stringify({method:'subscribe', params:{channel:'book', symbol:[`${asset}/USD`], depth:25, snapshot:true}}));
          socket.send(JSON.stringify({method:'subscribe', params:{channel:'trade', symbol:[`${asset}/USD`], snapshot:true}}));
        } else {
          socket.send(JSON.stringify({method:'subscribe', subscription:{type:'trades', coin:asset}}));
          socket.send(JSON.stringify({method:'subscribe', subscription:{type:'l2Book', coin:asset}}));
          stream.ping = setInterval(() => { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({method:'ping'})); }, 30000);
        }
      };
      socket.onmessage = event => {
        if (generation !== stream.generation) return;
        try {
          const packet = venue === 'kraken' ? OrderBookStream.parseKraken(String(event.data)) : JSON.parse(String(event.data));
          if (venue === 'kraken') {
            if (packet.method === 'subscribe' && packet.success === false) {
              if (packet.result?.channel !== 'trade' && !/trade/i.test(packet.error || '')) socket.close();
              return;
            }
            if (packet.channel === 'trade' && Array.isArray(packet.data)) {
              applyTrades(packet.data.map(t=>({id:t.trade_id,time:Date.parse(t.timestamp),price:+t.price,size:+t.qty,side:t.side})),generation);
              return;
            }
            const book = krakenBook.apply(packet);
            if (book) applyStreamBook(book, generation);
          } else if (packet.channel === 'trades' && Array.isArray(packet.data)) {
            applyTrades(packet.data.filter(t=>t.coin===asset).map(t=>({id:t.tid,time:+t.time,price:+t.px,size:+t.sz,side:t.side==='B'?'buy':t.side==='A'?'sell':null})),generation);
          } else if (packet.channel === 'l2Book' && packet.data?.coin === asset && Array.isArray(packet.data.levels)) {
            const levels = list => Array.isArray(list) ? list.map(item => ({price:Number(item.px),size:Number(item.sz)})).filter(item => Number.isFinite(item.price) && item.price > 0 && Number.isFinite(item.size) && item.size > 0) : [];
            applyStreamBook({bids:levels(packet.data.levels[0]), asks:levels(packet.data.levels[1]), updatedAt:new Date().toISOString()}, generation);
          }
        } catch { try { socket.close(); } catch {} }
      };
      socket.onerror = () => { try { socket.close(); } catch {} };
      socket.onclose = () => {
        if (generation !== stream.generation) return;
        clearInterval(stream.ping); stream.ping = null; stream.socket = null; stream.book = null; stream.lastUpdate = 0; stream.tape = [];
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
    const data = state.data?.venues?.[state.venue];
    const live = isLive(), quote = unit(state.venue);
    const stamp = data?.book?.updatedAt && Date.parse(data.book.updatedAt);
    const status = live ? 'Стакан · Live' : data?.book
      ? 'Снимок'+(stamp?' · '+new Date(stamp).toLocaleTimeString('ru-RU'):'')
      : state.data || state.fetchError ? 'Стакан недоступен' : 'Подключение…';
    const tape = live && stream.tape.length ? stream.tape :
      (data?.trades || []).map(t=>({...t,time:Date.parse(t.timestamp)}));
    const tapeStatus = live && stream.tape.length ? 'Live' : tape.length ? 'Последние сделки · снимок' :
      Array.isArray(data?.trades) ? 'Нет сделок в выборке' : state.data || state.fetchError ? 'Сделки недоступны' : null;
    dom.update(state.venue+':'+state.asset,(state.venue==='kraken'?'Kraken':'Hyperliquid')+' · '+(data?.market || state.asset+'/'+quote),
      {book:data?.book,status,live,tape,tapeStatus,quote,base:state.asset,empty:state.data||state.fetchError?'Нет данных по стакану':null});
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
