(() => {
  const format = new Intl.NumberFormat("ru-RU",{maximumSignificantDigits:9});
  const time = t => new Date(t).toLocaleString("ru-RU");
  const kraken = {BTC:"XXBTZUSD",ETH:"XETHZUSD",SOL:"SOLUSD",XRP:"XXRPZUSD",DOGE:"XDGUSD"};
  function legacy(exchange,asset) {
    if(exchange==="kraken") return {venue:"kraken:spot",product:kraken[asset]};
    if(exchange==="hyperliquid") return {venue:"hyperliquid:perp",product:asset};
    return {venue:exchange+":spot",product:asset+"USDT"};
  }
  function mount(anchor) {
    const box=document.createElement("details");
    box.className="tool-panel";
    box.hidden=true;
    box.innerHTML='<summary>Сделки за время перерыва</summary><label hidden>Интервал <select></select></label><p role="status"></p><div class="table-scroll"><table class="liquidity-table"><thead><tr><th>Время</th><th>Сторона</th><th>Цена</th><th>Размер</th><th>Сумма</th></tr></thead><tbody></tbody></table></div><div class="tool-toolbar"><button type="button">Назад</button><button type="button">Дальше</button><button type="button">Повторить запрос</button></div>';
    anchor.after(box);
    const summary=box.querySelector("summary"),status=box.querySelector("p"),body=box.querySelector("tbody");
    const windows=box.querySelector("select");
    const [prev,next,retry]=box.querySelectorAll("button");
    let current="",offset=0,timer,request,params;
    function stop(){clearTimeout(timer);request?.abort();request=null;}
    function set(market,min=0){
      const key=market?.venue && market.product ? new URLSearchParams({...market,min:Math.max(0,Number(min)||0)}).toString() : "";
      if(key===current)return;
      stop();windows.replaceChildren();windows.parentElement.hidden=true;current=key;params=key;offset=0;box.hidden=!key;box.open=false;
      body.replaceChildren();prev.hidden=next.hidden=retry.hidden=true;
      summary.textContent="Сделки за время перерыва";status.textContent="Запрашиваем историю биржи…";
      if(key)refresh();
    }
    async function refresh(force=false){
      stop();
      if(!current || document.hidden)return;
      const active=request=new AbortController();
      let delay=60000;
      try{
        const q=new URLSearchParams(params);q.set("offset",offset);if(windows.value)q.set("end",windows.value);if(force)q.set("retry",1);
        const res=await fetch("/api/lab/trade-recovery?"+q,{signal:AbortSignal.any([active.signal,AbortSignal.timeout(20000)])});
        const data=await res.json();
        if(request!==active)return;
        if(!res.ok)throw Error(data.error||"Источник недоступен");
        const selection=windows.value;
        windows.replaceChildren(new Option("Последний перерыв",""),...data.windows.slice(1).map(t=>new Option("До "+time(t),String(t))));
        windows.value=selection;windows.parentElement.hidden=data.windows.length<2;
        const running=["working","queued"].includes(data.state);
        summary.textContent="Сделки за время перерыва · "+data.venue+" · "+data.product+" · "+data.count;
        status.textContent=time(data.start)+" — "+time(data.end)+" · начало: "+data.anchorSource+". "+
          (running?"Загружаем страницы биржи. ":data.state==="finished"?"Страницы истории обработаны. ":
            data.state==="error"?"Загрузка прервана. ":"Неполная история. ")+(data.note||"")+
          ((data.venue.startsWith("binance:") || data.venue==="mexc:spot")?" Биржа объединяет исполнения одной заявки по одной цене.":"");
        prev.hidden=offset===0;next.hidden=offset+data.rows.length>=data.count;
        retry.hidden=data.state!=="error";
        body.replaceChildren(...data.rows.map(t=>{
          const tr=document.createElement("tr");
          for(const value of [time(t.time),t.side==="buy"?"Покупка":"Продажа",format.format(t.price),format.format(t.size),format.format(t.total)+" "+data.quote]){
            const td=document.createElement("td");td.textContent=value;tr.append(td);
          }
          return tr;
        }));
        if(running)delay=3500;
      }catch(e){
        if(request!==active)return;
        status.textContent="История пока недоступна. "+e.message;retry.hidden=false;delay=15000;
      }finally{
        if(request===active){request=null;timer=setTimeout(refresh,delay);}
      }
    }
    windows.onchange=()=>{offset=0;refresh();};
    prev.onclick=()=>{offset=Math.max(0,offset-50);refresh();};
    next.onclick=()=>{offset+=50;refresh();};
    retry.onclick=()=>refresh(true);
    document.addEventListener("visibilitychange",()=>document.hidden?stop():refresh());
    window.addEventListener("online",()=>refresh());
    window.addEventListener("pagehide",stop);
    window.addEventListener("pageshow",e=>{if(e.persisted)refresh();});
    return set;
  }
  window.MPTradeHistory={legacy,mount};
})();
