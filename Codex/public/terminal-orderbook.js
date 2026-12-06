((root, factory) => {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TerminalOrderBook = api;
})(typeof window === 'undefined' ? globalThis : window, () => {
  const valid = r => Number.isFinite(r?.price) && r.price > 0 && Number.isFinite(r.size) && r.size > 0;
  function ladder(book, fraction = 0, limit = 12) {
    const bids = (book?.bids || []).filter(valid).sort((a,b) => b.price-a.price);
    const asks = (book?.asks || []).filter(valid).sort((a,b) => a.price-b.price);
    const bid = bids[0]?.price, ask = asks[0]?.price;
    if (!bid || !ask || bid >= ask) return null;
    const mid = bid + (ask - bid) / 2, step = fraction > 0 ? Number((mid * fraction).toPrecision(1)) : 0;
    const side = (rows, buy) => {
      const grouped = new Map();
      for (const row of rows) {
        const units = step ? row.price / step : 0;
        const nearest = Math.round(units);
        const exact = Math.abs(units - nearest) <= Number.EPSILON * 4 * Math.max(1, Math.abs(units));
        const key = !step ? row.price : exact ? nearest : buy ? Math.floor(units) : Math.ceil(units);
        const bucket = grouped.get(key) ?? {price:step ? Number((key * step).toPrecision(14)) : key,size:0,value:0};
        bucket.size += row.size;
        bucket.value += row.price * row.size;
        grouped.set(key,bucket);
      }
      let totalSize = 0, totalValue = 0;
      return [...grouped.values()].slice(0,limit).map(row => ({
        ...row,totalSize:totalSize+=row.size,totalValue:totalValue+=row.value
      }));
    };
    return {bids:side(bids,true),asks:side(asks,false),bid,ask,mid,spread:ask-bid,step};
  }

  const priceNumber = new Intl.NumberFormat('ru-RU',{maximumSignificantDigits:13});
  const amountNumber = new Intl.NumberFormat('ru-RU',{maximumSignificantDigits:6});
  const compactNumber = new Intl.NumberFormat('ru-RU',{notation:'compact',maximumFractionDigits:2});
  const percent = new Intl.NumberFormat('ru-RU',{maximumFractionDigits:3});
  const clock = new Intl.DateTimeFormat('ru-RU',{hour:'2-digit',minute:'2-digit',second:'2-digit'});
  const price = n => priceNumber.format(n);
  const amount = n => (n >= 1e5 ? compactNumber : amountNumber).format(n);

  function mount(host) {
    host.append(document.querySelector('#terminalBookTemplate').content.cloneNode(true));
    const field = name => host.querySelector('[data-dom-'+name+']');
    const fields = Object.fromEntries('market status group unit pause volume spread mid asks bids bid ask balance bar trades tape-status'.split(' ').map(key => [key,field(key)]));
    const showText = (el,str) => { if (el.textContent !== str) el.textContent = str; };
    function makeRows(target, count, tape) {
      return Array.from({length:count}, () => {
        const row = document.createElement(tape?'li':'div');
        row.className = tape?'dom-trade':'dom-level';
        if (!tape) row.setAttribute('role','row');
        row.hidden = true;
        const cells = Array.from({length:3},() => {
          const span = document.createElement('span');
          if (!tape) span.setAttribute('role','cell');
          row.append(span);
          return span;
        });
        target.append(row);
        return {row,cells,width:null};
      });
    }
    const bids = makeRows(fields.bids,12,false), asks = makeRows(fields.asks,12,false);
    const trades = makeRows(fields.trades,14,true);
    let latest = {}, displayed = {}, paused = false, market = null, frame = 0;
    function sync() {
      frame = 0;
      const {book,quote,base,status,live,tape,tapeStatus} = displayed;
      const grid = ladder(book, +fields.group.value);
      const inQuote = fields.unit.value === 'quote';
      const qty = inQuote ? 'value':'size', cum = inQuote ? 'totalValue':'totalSize';
      showText(fields.volume,'Объём' + ((inQuote?quote:base) ? ' · '+(inQuote?quote:base) : ''));
      showText(fields.status,paused ? 'На паузе' : status || 'Подключение…');
      fields.status.classList.toggle('live', !paused && !!live);
      if (grid?.step && fields.group.title !== price(grid.step)) fields.group.title = price(grid.step);
      if (!grid?.step) fields.group.removeAttribute('title');

      function side(slots, rows, reverse) {
        const last = rows.length - 1;
        slots.forEach((slot,i) => {
          const j = reverse ? last-i : i, row = rows[j];
          slot.row.hidden = !row;
          if (!row) return;
          slot.row.toggleAttribute('data-best',j===0);
          slot.row.toggleAttribute('data-wall',row[qty]>=peak*.75);
          const width = (100*row[qty]/peak).toFixed(1)+'%';
          if (width !== slot.width) {slot.width=width;slot.row.style.setProperty('--size',width);}
          const values=[price(row.price),amount(row[qty]),amount(row[cum])];
          slot.cells.forEach((cell,k) => showText(cell,values[k]));
          const title = values.join(' / ');
          if (slot.row.title !== title) slot.row.title = title;
        });
      }
      const peak = grid ? Math.max(...grid.bids.map(r=>r[qty]),...grid.asks.map(r=>r[qty])) : 0;
      side(asks,grid?.asks || [],true); side(bids,grid?.bids || [],false);
      showText(fields.spread,grid ? 'Спред '+price(Number(grid.spread.toPrecision(8)))+' · '+percent.format(grid.spread/grid.mid*100)+'%'+(grid.step?' · шаг '+price(grid.step):'') : displayed.empty || 'Ожидаем данные…');
      showText(fields.mid,grid ? 'Mid '+price(grid.mid) : '—');
      fields.balance.hidden = !grid;
      if (grid) {
        const buy = grid.bids.at(-1).totalValue, sell = grid.asks.at(-1).totalValue;
        const ratio = Math.round(buy/(buy+sell)*100);
        showText(fields.bid,'Bid '+ratio+'%'); showText(fields.ask,'Ask '+(100-ratio)+'%');
        fields.bar.style.width = ratio+'%';
      }
      showText(fields['tape-status'],tapeStatus || 'Ожидаем сделки…');
      const input = (tape || []).filter(r => valid(r) && Number.isFinite(r.time) && r.time>0 && r.time<=8.64e15).slice().sort((a,b)=>b.time-a.time);
      trades.forEach((slot,i) => {
        const trade = input[i];
        slot.row.hidden = !trade;
        if (!trade) return;
        slot.row.classList.toggle('dom-buy',trade.side==='buy');
        slot.row.classList.toggle('dom-sell',trade.side==='sell');
        const values=[clock.format(trade.time),price(trade.price),amount(inQuote?trade.price*trade.size:trade.size)];
        slot.cells.forEach((cell,k) => showText(cell,values[k]));
        slot.row.title = (trade.side==='buy'?'Покупка':trade.side==='sell'?'Продажа':'Сторона неизвестна')+(trade.aggregated?' · агрегировано биржей':'');
      });
    }
    function schedule() { if (!frame) frame = requestAnimationFrame(sync); }
    function setPaused(value) {
      paused = value;
      fields.pause.setAttribute('aria-pressed',String(paused));
      showText(fields.pause,paused?'Продолжить':'Пауза');
      if (!paused) displayed = latest;
      schedule();
    }
    fields.pause.addEventListener('click',()=>setPaused(!paused));
    fields.group.addEventListener('change',schedule);
    fields.unit.addEventListener('change',schedule);
    return {
      update(key,label,patch) {
        if (key!==market) {
          market=key;
          latest={};
          setPaused(false);
        }
        latest={...latest,...patch};
        if (!paused) {displayed=latest;schedule();}
        showText(fields.market,label);
      }
    };
  }
  return {mount,ladder};
});
