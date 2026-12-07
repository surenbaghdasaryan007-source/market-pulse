import {content,api,esc,fmt,script,store} from "/workbench.js";

const venueNames={binance:"Binance",bybit:"Bybit",bingx:"BingX",okx:"OKX",gate:"Gate.io",mexc:"MEXC",bitget:"Bitget",kraken:"Kraken",hyperliquid:"Hyperliquid"};
const defaultPair={venue:"bingx:spot",product:"BTC-USDT"};
const label=k=>venueNames[k.split(":")[0]]+" · "+(k.endsWith(":perp")?"Futures":"Spot");
const date=t=>Number.isFinite(t)?new Date(t*1000).toLocaleString("ru-RU"):"—";
const number=new Intl.NumberFormat("ru-RU",{maximumSignificantDigits:10});
const price=(v,unit)=>Number.isFinite(v)?number.format(v)+" "+unit:"—";
const path=(route,pair,timeframe)=>route+"?"+new URLSearchParams({...pair,timeframe});

export async function mount() {
  await script("/trade-scenarios-core.js");
  const query=new URLSearchParams(location.search);
  const stored=store.get("trade-scenario-pair",defaultPair)||defaultPair;
  let pair=MPNav.pair(query.get("venue"),query.get("product")) || MPNav.pair(stored.venue,stored.product) || defaultPair;
  let timeframe=query.get("timeframe")==="1H"?"1H":"15m";
  let generation=0,timer,last=null;
  content.innerHTML=`<section class="tool-panel">
    <h2>Проверь идею до сделки</h2>
    <p>Выбери пару и период. Учебный сигнал появится только тогда, когда закрытая свеча пробила диапазон по направлению тренда, а объём был выше обычного.</p>
    <div class="tool-toolbar">
      <button id="tsPair" type="button" class="btn">Выбрать пару</button>
      <label>Размер свечи <select id="tsTime"><option value="15m">15 минут</option><option value="1H">1 час</option></select></label>
      <button id="tsRefresh" type="button" class="btn ghost">Обновить</button>
    </div>
    <p id="tsContext" class="tool-note"></p>
  </section>
  <section class="tool-panel" aria-labelledby="tsHeading">
    <h2 id="tsHeading">Проверяем условия…</h2>
    <p id="tsStatus" class="tool-status" role="status"></p>
    <div id="tsResult"></div>
    <div class="tool-toolbar"><a id="tsChart" class="btn ghost">График пары</a><a id="tsCosts" class="btn ghost">Проверить комиссии и стакан</a></div>
  </section>
  <details class="tool-panel"><summary>Как читать, если ты новичок</summary>
    <ol><li>«Ориентир входа» — уровень пробоя. Идея предполагает, что цена вернётся к нему; если она ушла далеко, это не приглашение догонять.</li>
    <li>«Отмена идеи» — уровень, при котором сценарий уже не действует. Это не обещание, что стоп исполнится по этой цене.</li>
    <li>«Учебная цель» показывает два риска от ориентира, до комиссий и проскальзывания. Сначала понаблюдай без денег или потренируйся в <a href="/paper">Paper Trading</a>.</li></ol>
    <p>Сценарий построен по одной формальной проверке, не оценивает вероятность прибыли и не открывает ордера. Если условий нет, лучше воспринимать это как отсутствие сценария, а не как сигнал в обратную сторону.</p>
  </details>`;
  const $=id=>document.getElementById(id);
  function sync(write=false) {
    $("tsContext").textContent=label(pair.venue)+" · "+pair.product;
    $("tsTime").value=timeframe;
    $("tsChart").href=path("/charts",pair,timeframe);
    $("tsCosts").href=path("/trade-check",pair,timeframe);
    if(write) {
      history.replaceState(null,"",path("/trade-scenarios",pair,timeframe));
      store.set("trade-scenario-pair",pair);
    }
  }
  function show(result,data) {
    const l=result.levels, m=result.metrics;
    $("tsHeading").textContent=result.status==="setup"
      ? (result.direction==="short"?"Учебный сценарий на снижение":"Учебный сценарий на рост")
      : result.status==="no-setup"?"Сценария пока нет":"Недостаточно данных";
    const closed=result.latestCloseAt;
    $("tsStatus").textContent=closed?(label(pair.venue)+" · Последняя закрытая свеча: "+date(closed)):"Свежие закрытые свечи не подтверждены.";
    const reasons=(result.reasons||[]).slice(0,6);
    const card=(title,value,detail)=>'<section class="tool-panel"><h3>'+esc(title)+'</h3><p><strong>'+esc(value)+'</strong></p><p class="tool-note">'+esc(detail)+'</p></section>';
    let html="";
    if(result.status==="setup"&&l) {
      html='<div class="tool-grid">'
        +card("Ориентир входа",price(l.entry,data.quote),"Уровень для условного возврата цены. Не рыночный вход.")
        +card("Отмена идеи",price(l.invalidation,data.quote),"Если цена дошла до этого уровня, старая идея не действует.")
        +card("Учебная цель",price(l.target,data.quote),"Два риска от ориентира. Комиссии и исполнение не учтены.")
        +'</div><p class="tool-note">Модель больше не обновляет этот сценарий после '+esc(date(result.expiresAt))+'. Фактическое движение проверяй на графике.</p>';
    }
    if(reasons.length)html+='<p><strong>'+(result.status==="setup"?"Что подтвердилось":"Почему сейчас нет идеи")+'</strong></p><ul>'+reasons.map(r=>'<li>'+esc(r)+'</li>').join('')+'</ul>';
    if(m&&Number.isFinite(m.relativeVolume))
      html+='<p class="tool-note">Объём закрытой свечи: '+fmt(m.relativeVolume,2)+'× к медиане предыдущих 20 свечей.</p>';
    $("tsResult").innerHTML=html;
  }
  async function refresh(clear=false) {
    clearTimeout(timer);
    const seq=++generation;
    if(document.hidden)return;
    if(clear||!last) {
      $("tsHeading").textContent="Проверяем условия…";
      $("tsResult").replaceChildren();
    } else if(last.result.status==="setup" && last.result.expiresAt*1000<=Date.now()) {
      $("tsHeading").textContent="Окно сценария истекло";
      $("tsResult").replaceChildren();
    }
    $("tsStatus").textContent="Загружаем закрытые свечи «"+label(pair.venue)+"».";
    $("tsRefresh").disabled=true;
    try {
      const data=await api("/api/lab/candles?"+new URLSearchParams({...pair,timeframe}));
      if(seq!==generation)return;
      if(data.exchange!==pair.venue.split(":")[0]||data.market!==pair.venue.split(":")[1]||data.symbol!==pair.product||data.timeframe!==timeframe)
        throw Error("Биржа вернула свечи другого рынка");
      const result=TradeScenariosCore.detect(data.candles,{timeframe,market:data.market,now:Date.now()});
      last={result,data};
      show(result,data);
      const expires=result.status==="setup"?result.expiresAt*1000-Date.now():60_000;
      timer=setTimeout(refresh,Math.max(1000,Math.min(60_000,expires)));
    } catch {
      if(seq!==generation)return;
      last=null;
      $("tsHeading").textContent="Данные биржи недоступны";
      $("tsStatus").textContent="Не удалось получить свечи выбранной пары. Обнови или выбери другой рынок. Сценарий не рассчитан.";
      $("tsResult").replaceChildren();
      timer=setTimeout(refresh,60_000);
    } finally {
      if(seq===generation)$("tsRefresh").disabled=false;
    }
  }
  $("tsTime").onchange=()=>{timeframe=$("tsTime").value;last=null;sync(true);refresh(true);};
  $("tsRefresh").onclick=()=>refresh();
  $("tsPair").onclick=()=>window.MPMarketPicker.open({route:"/trade-scenarios",venue:pair.venue,timeframe,onPick(selected){
    pair={venue:selected.venue,product:selected.product};last=null;sync(true);refresh(true);
  }});
  document.addEventListener("visibilitychange",()=>{if(document.hidden){++generation;clearTimeout(timer);}else refresh();});
  addEventListener("pagehide",()=>{++generation;clearTimeout(timer);},{once:true});
  sync();refresh();
}
