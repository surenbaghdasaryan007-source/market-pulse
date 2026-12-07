(() => {
  "use strict";
  const nav = window.MPNav;
  if (!nav) return;
  const locale = new Intl.NumberFormat("ru-RU", {maximumSignificantDigits: 9});
  const fmt = (value) => Number.isFinite(value) ? locale.format(value) : "—";
  const read = () => {
    try {return localStorage.getItem("mp-catalog-venue");} catch {return null;}
  };
  const remember = (venue) => {
    try {localStorage.setItem("mp-catalog-venue",venue);} catch {}
  };
  const names={kraken:"Kraken",hyperliquid:"Hyperliquid",binance:"Binance",bybit:"Bybit",bingx:"BingX",okx:"OKX",gate:"Gate.io",mexc:"MEXC",bitget:"Bitget"};
  const cache=new Map(), cacheTtl=12000, cacheCap=18;
  let dialog = null, dismiss = null;
  function mount(host, options = {}) {
    const route = options.route || location.pathname;
    const current = new URLSearchParams(location.search);
    const venues = nav.catalogVenues.filter(v => (!options.onlyVenue || v === options.onlyVenue) && (!nav.perpetualOnly.has(route) || v.endsWith(":perp")));
    const defaults = [options.venue,current.get("venue"),read(),...venues];
    host.innerHTML = `<form class="market-picker-controls"><label>Биржа и рынок<select aria-label="Биржа и рынок"></select></label><label>Пара<input type="search" maxlength="60" placeholder="Например, STRK, XMR или EUR" autocomplete="off"></label><button type="submit" class="btn ghost">Найти</button><details class="market-picker-filter"><summary>Категории и объём</summary><div class="market-picker-controls"><label>Категория<select data-category aria-label="Категория рынка"><option value="">Все пары</option><option value="new">Листинг за 30 дней</option><option value="volatile">Волатильные альткоины · диапазон ≥8%</option><option value="movers">Сильное движение · ±5% за 24ч</option><option value="active-volume">Оборот от 1 млн за 24ч</option><option value="wide-spread">Широкий спред · от 25 б.п.</option></select></label><label>Мин. оборот 24ч<select data-volume aria-label="Минимальный оборот"><option value="0">Без ограничений</option><option value="100000">100 000</option><option value="500000">500 000</option><option value="1000000">1 000 000</option><option value="5000000">5 000 000</option></select></label></div><p class="market-picker-note">Оборот в единицах котировки USD, USDT или USDC. Листинг отображается только там, где биржа публикует дату. Рыночные категории не присваивают тему токен по одному тикеру.</p><button type="button" class="btn ghost" data-reset-filters>Сбросить фильтры</button></details><label class="market-picker-column-toggle"><input type="checkbox" data-market-columns> Изменение и объём</label></form>
      <p class="market-picker-status" role="status"></p>
      <p class="market-picker-note"></p>
      <div class="table-scroll market-picker-scroll"><table class="tool-table" data-enhanced><thead><tr><th scope="col">Пара</th><th scope="col">Цена</th><th scope="col">24ч %</th><th scope="col">Объём 24ч</th></tr></thead><tbody></tbody></table></div>
      <nav class="market-picker-pages" aria-label="Страницы каталога"><button class="btn ghost" type="button" data-prev>Назад</button><button class="btn ghost" type="button" data-next>Дальше</button></nav>`;
    const get = (s) => host.querySelector(s);
    const select = get("select"), input = get("input"), body = get("tbody"), status = get('[role="status"]');
    const category=get("[data-category]"), volume=get("[data-volume]");
    const note = get(".market-picker-note"), prev = get("[data-prev]"), next = get("[data-next]");
    const listable = !!options.onPick || nav.exactRoutes.has(route);
    note.textContent = listable ? "Выбор откроет точную пару на выбранной бирже. Прочерк означает, что биржа не вернула значение." :
      "Выбор откроет график пары. Данные этой вкладки по-прежнему зависят от её собственного покрытия.";
    const groups=new Map();
    for (const v of venues) {
      const [ex,type] = v.split(":");
      if(!groups.has(ex)) {
        const group=document.createElement("optgroup");
        group.label=names[ex]||ex.toUpperCase();
        groups.set(ex,group);select.append(group);
      }
      groups.get(ex).append(new Option((names[ex]||ex.toUpperCase())+" · "+(type==="perp"?"Фьючерсы":"Спот"),v));
    }
    const columns=get("[data-market-columns]"), scroll=get(".market-picker-scroll");
    columns.checked=!matchMedia("(max-width: 660px)").matches;
    function setColumns(){scroll.classList.toggle("market-picker-compact",!columns.checked);}
    columns.onchange=setColumns;setColumns();
    select.value = defaults.find(v=>venues.includes(v));
    let offset = 0, pending = null, serial = 0, debounce = 0;
    const size = 25;
    async function load() {
      clearTimeout(debounce);
      pending?.abort();
      const controller = new AbortController(), request = ++serial;
      pending = controller;
      const venue = select.value, params = new URLSearchParams({venue,search:input.value.trim().replace("/", " "),offset,limit:size,category:category.value,min:volume.value});
      status.textContent = "Загружаем каталог…";
      body.replaceChildren();
      prev.disabled = next.disabled = true;
      try {
        const key=params.toString(), saved=cache.get(key);
        let data;
        if(saved&&Date.now()-saved.at<cacheTtl) data=saved.data;
        else {
          const res=await fetch("/api/lab/universe?"+key,{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])});
          data=await res.json();
          if(!res.ok||!Array.isArray(data.rows)) throw Error(data.error||"Источник недоступен");
          if(data.status==="REST"&&data.count>0) {
            cache.delete(key);cache.set(key,{at:Date.now(),data});
            if(cache.size>cacheCap)cache.delete(cache.keys().next().value);
          }
        }
        if(serial!==request)return;
        status.textContent = data.count
          ? `Найдено: ${fmt(data.total)} из ${fmt(data.count)}${data.rows.length ? ` · показано ${fmt(data.offset+1)}–${fmt(data.offset+data.rows.length)}` : ""}${data.status === "Partial" ? " · данные частичные" : ""}`
          : (data.status==="Offline" ? "Каталог биржи недоступен. Выберите другой рынок." : "Нет доступных пар.");
        if((category.value && category.value!=="new" || Number(volume.value)>0) && !data.quoteFresh)
          status.textContent += " · нет свежих котировок для фильтра";
        prev.disabled = data.offset <= 0;
        next.disabled = data.offset + data.rows.length >= data.total;
        const fragment=document.createDocumentFragment();
        for (const market of data.rows) {
          const pair = nav.pair(venue,market.raw);
          if (!pair) continue;
          const tr = document.createElement("tr"), td = document.createElement("td"), a = document.createElement("a");
          a.textContent = market.base+"/"+market.quote;
          a.title = market.raw;
          a.href = nav.pairHref(route,pair,{
            ...(route === "/algo-radar" && current.get("tab")==="active"?{tab:"active"}:{}),
            timeframe: options.timeframe || current.get("timeframe") || "1H"
          });
          a.addEventListener("click",(e)=>{
            remember(venue);
            if (options.onPick && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
              e.preventDefault();
              options.onPick(pair,market);
            }
          });
          td.append(a); tr.append(td);
          for (const value of [fmt(market.price),fmt(market.change),
            Number.isFinite(market.volume) ? fmt(market.volume)+" "+market.quote : "—"]) {
            const cell = document.createElement("td");
            cell.textContent = value; tr.append(cell);
          }
          fragment.append(tr);
        }
        body.replaceChildren(fragment);
      } catch(e) {
        if (serial === request && !controller.signal.aborted)
          status.textContent = "Не удалось загрузить каталог. Повторите поиск или выберите другую биржу.";
      }
    }
    select.onchange = () => {remember(select.value);offset=0;load();};
    category.onchange=volume.onchange=()=>{offset=0;load();};
    get("[data-reset-filters]").onclick=()=>{category.value="";volume.value="0";offset=0;load();};
    input.oninput = () => {clearTimeout(debounce); ++serial; pending?.abort(); body.replaceChildren(); prev.disabled=next.disabled=true; status.textContent="Поиск…"; debounce=setTimeout(()=>{offset=0;load();},250);};
    get("form").onsubmit = (e) => {e.preventDefault();offset=0;load();};
    prev.onclick = () => {offset=Math.max(0,offset-size);load();};
    next.onclick = () => {offset+=size;load();};
    load();
    return () => {++serial;clearTimeout(debounce);pending?.abort();};
  }
  function open(options = {}) {
    if (dialog?.open) return;
    const anchor = document.activeElement;
    dialog ||= document.createElement("dialog");
    dialog.className="market-picker-dialog";
    dialog.setAttribute("aria-label","Все торговые пары");
    dialog.innerHTML='<header class="market-picker-heading"><strong>Все торговые пары</strong><button type="button" class="btn ghost">Закрыть</button></header><div data-market-picker-body></div>';
    (document.fullscreenElement || document.body).append(dialog);
    dialog.querySelector("button").onclick=()=>dialog.close();
    dialog.onclose = () => {dismiss?.(); anchor?.focus?.();};
    dialog.showModal();
    dismiss=mount(dialog.querySelector("[data-market-picker-body]"),{
      ...options,
      ...(options.onPick ? {onPick(pair,market){dialog.close();options.onPick(pair,market);}} : {})
    });
    dialog.querySelector("input").focus();
  }
  window.MPMarketPicker = {open};
  document.addEventListener("click",(event)=>{
    const trigger = event.target.closest("[data-market-picker]");
    if (!trigger) return;
    open({venue:trigger.dataset.marketVenue,timeframe: document.querySelector("[data-timeframe][aria-pressed=true]")?.dataset.timeframe});
  });
  const toggle=document.querySelector("#marketCatalogToggle"), host=document.querySelector("#marketCatalogMain");
  let clean;
  if (toggle && host) {
    const filters = new URLSearchParams(location.search);
    function setCatalog(view) {
      if (!host.hidden && view && clean) return;
      host.hidden = !view;
      toggle.setAttribute("aria-expanded",String(view));
      toggle.textContent = view ? "К подборке" : "Все пары";
      if (view) clean = mount(host,{route:"/"});
      else {clean?.();clean=null;}
    }
    toggle.onclick = () => setCatalog(host.hidden);
    const category = filters.get("category") || filters.get("market");
    if (!filters.has("favorites") && (!category || category === "Криптовалюты"))
      setCatalog(true);
    document.addEventListener("click",(event)=>{
      const side=event.target.closest("[data-side]"), favorites=event.target.closest("#sideFavorites");
      if(side || favorites) setCatalog(side?.dataset.side === "Криптовалюты");
    });
  }
})();
