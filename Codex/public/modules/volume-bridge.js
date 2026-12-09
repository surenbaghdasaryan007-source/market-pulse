import {api,content,esc,fmt,row,store,table} from "/workbench.js";

const venues={
  binance:"Binance",bybit:"Bybit",bingx:"BingX",okx:"OKX",gate:"Gate.io",
  mexc:"MEXC",bitget:"Bitget",kraken:"Kraken",hyperliquid:"Hyperliquid",
};
const markets=[
  ...["binance","bybit","bingx","okx","gate","mexc","bitget"].flatMap(v=>[v+":spot",v+":perp"]),
  "kraken:spot","hyperliquid:perp",
];
const defaults={source:"binance:spot",target:"bingx:spot"};
const marketLabel = k => venues[k?.split(":")[0]] ? venues[k.split(":")[0]]+" · "+(k.endsWith(":perp")?"Futures":"Spot") : "—";
const clock = t => t ? new Date(t).toLocaleTimeString() : "—";
const percent = v => v==null ? "—" : (v>0?"+":"")+fmt(v,3)+"%";
const options=Object.keys(venues).map(venue=>'<optgroup label="'+venues[venue]+'">'+
  markets.filter(m=>m.startsWith(venue+":")).map(k=>'<option value="'+k+'">'+marketLabel(k)+'</option>').join("")+"</optgroup>").join("");
const exactLink=(path,m,label) => m?.raw
  ? '<a href="'+path+'?'+esc(new URLSearchParams({venue:m.key,product:m.raw,timeframe:"1m"}))+'">'+esc(label)+'</a>'
  : "";
const signalLabel = {
  pending:"Ждём закрытия минуты", unavailable:"Нет сопоставимого замера", "price-only-data":"Есть цена, объём не проверить",
  "both-up":"Рост и всплеск на обеих", "price-following":"Цена растёт без локального всплеска",
  quiet:"Без локального всплеска, цена почти не изменилась", diverging:"Без локального всплеска, цена снижается",
  mixed:"Есть движение, первенство неясно",
};
const checkLink=(a,b)=>{
  if(!a?.raw||!b?.raw||!a.quote||a.quote!==b.quote||a.key===b.key||a.key.split(":")[1]!==b.key.split(":")[1])return "";
  return '<a href="/trade-check?'+esc(new URLSearchParams({venue:a.key,product:a.raw,compareVenue:b.key,compareProduct:b.raw}))+'">Сравнить стоимость сделки</a>';
};
const signalId = r => r.source.key+">"+r.target.key+"/"+r.base+"@"+r.flow?.time;
const quoteVol=v=>v?.volume==null?"Объём недоступен":fmt(v.volume,2)+" "+esc(v.unit || "");
const reactionText = (r,time) => {
  if(r?.status==="ok") {
    return percent(r.change)+(r.time!==time?" · "+esc(clock(r.time)):"")
      +"<br>"+quoteVol(r)+(r.ratio==null?"":" · "+fmt(r.ratio)+"× к обычному");
  }
  if (r?.status==="unavailable" && r.error) return "Данные биржи недоступны · "+esc(r.error);
  return ({
    forming:"Ждём закрытия минуты",pending:"Ждём закрытия минуты",unavailable:"Данные биржи недоступны",
    "not-listed":"Нет сопоставимой пары",unaligned:"Нет свечи этой минуты","no-source-window":"Нет окна источника",
    "not-observed":"Нет замера",
  })[r?.status] || "—";
};

export async function mount() {
  if(new URLSearchParams(location.search).get("quick")==="1")return (await import("/modules/market-products.js")).quick();
  const initial=new URLSearchParams(location.search), remembered=store.get("bridge-venues-v2",defaults)||defaults;
  const choose=(k,fallback)=>markets.includes(initial.get(k)??remembered[k])?(initial.get(k)??remembered[k]):fallback;
  let source=choose("source",defaults.source),target=choose("target",defaults.target),
    focus=String(initial.get("watch")??store.get("volume-bridge-watch","")??"").toUpperCase().slice(0,24),
    filter=["history","spikes"].includes(initial.get("view"))?initial.get("view"):"all",
    payload=null,generation=0,timer,inputTimer,marketTimer,outcome=null,outcomeGeneration=0,outcomeTimer,
    popup=false,first=true,seen=new Set();
  const pendingRequests=new Map();

  content.innerHTML='<section class="tool-panel"><p>Выбери две биржи и найди пару. Сравни всплеск и реакцию за ту же минуту, затем открой сравнение стаканов в строке пары.</p>'
    +'<div class="tool-toolbar" id="vbMarkets"><label>Биржа 1 <select id="vbSource">'+options+'</select></label>'
    +'<label>Биржа 2 <select id="vbTarget">'+options+'</select></label><button type="button" id="vbSwap">Поменять местами</button></div>'
    +'<form class="tool-toolbar" id="vbSearchForm"><label>Монета или пара <input id="vbSearch" type="search" maxlength="24" placeholder="Например, ZEC" autocomplete="off"></label><button>Найти</button></form>'
    +'<div class="tool-toolbar" id="vbMatches" hidden></div>'
    +'<div class="tool-toolbar"><label>Показать <select id="vbFilter"><option value="spikes">Рост со всплеском</option><option value="all">Волатильные пары в работе</option><option value="history">Журнал · до 30 минут</option></select></label>'
    +'<label><input id="vbPopup" type="checkbox"> Оповещать в этой вкладке</label>'
    +'<button type="button" id="vbClear" hidden>Снять наблюдение</button><a href="/pro">Как пользоваться</a></div>'
    +'<p id="vbAlert" class="tool-status" role="alert" hidden></p><p id="vbStatus" class="tool-status" role="status"></p><div id="vbRows"></div></section>'
    +'<section class="tool-panel" id="vbOutcome" hidden aria-labelledby="vbOutcomeTitle"><h2 id="vbOutcomeTitle" tabindex="-1">Разбор всплеска</h2>'
    +'<p id="vbOutcomeStatus" class="tool-status" role="status"></p><div id="vbOutcomeRows"></div>'
    +'<p class="tool-note">Изменение цены, не результат сделки. Комиссии и проскальзывание здесь не учитываются.</p>'
    +'<div class="tool-toolbar"><button id="vbOutcomeRefresh" type="button">Обновить разбор</button><button id="vbOutcomeClose" type="button">Закрыть разбор</button></div></section>'
    +'<details class="tool-panel"><summary>Что значат эти цифры</summary>'
    +'<p>В список попадают активные пары с достаточным оборотом на обоих рынках. Приоритет у сильных движений относительно BTC и большого суточного диапазона. BTC, ETH, XRP, DOGE и TRX не попадают в автоматический список, но доступны через поиск. Сканер проверяет минутные свечи и объём сделок для части каталога, не все пары одновременно.</p>'
    +'<p>Рост со всплеском: цена за минуту выросла не меньше чем на 0,8%, объём минимум в 3 раза выше медианы предыдущих 20 минут и от 25 000 в котировке, иногда приблизительно по обороту в монетах. Если биржа сообщает, кто инициировал сделку, показываем долю агрессивных покупок. Вторая биржа сравнивается за ту же закрытую минуту.</p>'
    +'<p>Это публичные исполнения, не переводы USDT и не личные ордера. Кто торговал, зачем и держит ли позицию, определить нельзя. Если всплеск на обеих биржах в одну минуту, кто начал первым, не видно. Нет данных ≠ нет сделок. Пары сопоставляются по тикеру; абсолютные объёмы в разных котировках не складываются. Журнал доступен до 30 минут, пока данные есть в памяти сервера.</p></details>';

  const $=id=>document.getElementById(id);
  $("vbSource").value=source;$("vbTarget").value=target;
  $("vbSearch").value=focus;$("vbFilter").value=filter;

  function linkState() {
    const p=new URLSearchParams({source,target});
    if(focus)p.set("watch",focus);
    if(filter!=="all")p.set("view",filter);
    history.replaceState(null,"","/volume-bridge?"+p);
    store.set("bridge-venues-v2",{source,target});
  }
  function resetOutcome(restoreFocus=false) {
    const previous=outcome;
    outcome=null;++outcomeGeneration;clearTimeout(outcomeTimer);$("vbOutcome").hidden=true;
    if(restoreFocus&&previous)
      [...content.querySelectorAll("[data-vb-analyze]")].find(b=>b.getClientRects().length&&b.dataset.vbAnalyze===previous.base&&b.dataset.minute===previous.minute&&b.dataset.source===previous.source)?.focus();
  }
  function render() {
    const d=payload;
    if(!d)return;
    $("vbClear").hidden=!focus;
    const watch=focus ? " · "+focus+": "+({
      watching:"наблюдаем",busy:"слоты наблюдения заняты, повторяем","not-found":"общая пара не найдена",
      unavailable:"каталог недоступен",
    }[d.focus]??"ожидаем данные") : "";
    const ready=d.rows.filter(r=>r.flow&&!r.stale&&!r.error).length;
    const availability=d.status==="busy"?"Свободных слотов пока нет, повторяем · ":
      d.status==="unavailable"?"Данные выбранной связки недоступны · ":"";
    $("vbStatus").textContent = availability+"Общих пар: "+d.coverage+" · Подходят по волатильности и обороту: "+d.eligible
      +" · Проверяем по минутам: "+d.scanning+" (свежих: "+ready+")"+watch+(d.errors.length?" · "+d.errors.join(" · "):"");
    const box=$("vbMatches"), value=$("vbSearch").value.trim();
    box.hidden=!value||value.toUpperCase()===focus;
    box.replaceChildren();
    if(!box.hidden&&!d.matches.length)
      box.textContent=d.errors.length?"Совпадения пока не найдены. Проверь данные бирж выше.":"Нет совпадений в каталогах выбранных рынков.";
    if(!box.hidden)for(const p of d.matches) {
      const b=document.createElement("button");
      b.type="button";b.dataset.vbWatch=p.base;b.textContent="Наблюдать "+p.base;
      box.append(b);
    }
    const logged=new Set(d.history.map(signalId));
    const records=filter==="history"?d.history:filter==="spikes"?d.rows.filter(r=>r.event||r.base===focus):d.rows;
    const items=filter==="history"?records:[...records].sort((a,b)=>Number(b.base===focus)-Number(a.base===focus));
    const rows=items.map(r=>{
      const f=r.flow, hist=filter==="history", live=(hist||!r.stale)&&!r.error, event=r.event&&live;
      const canAnalyze=f&&logged.has(signalId(r));
      const sourceName=marketLabel(r.source.key),targetName=marketLabel(r.target.key);
      const status=signalLabel[r.compare];
      const chartA=r.chartPair?.source??r.source,chartB=r.chartPair?.target??r.target;
      const costLink=(event||r.base===focus)?checkLink(chartA,chartB):"";
      const day=r.day?.ranges?.map((x,i)=>x==null?"":marketLabel((i?chartB:chartA).key)+" "+fmt(x,1)+"%").filter(Boolean).join(" · ");
      const watched=!(live&&f);
      const second=r.reaction?.status==="ok"?reactionText(r.reaction,f?.time):r.peerError?"Данные биржи недоступны":reactionText(r.reaction,f?.time);
      const activeHeadline = r.simultaneous||r.compare==="both-up" ? "Всплеск на обеих биржах" : "Всплеск на "+sourceName;
      return [
        '<button type="button" data-vb-watch="'+esc(r.base)+'">'+esc(r.base)+'</button><br>'
          +[exactLink("/charts",chartA,marketLabel(chartA.key)+" · "+r.base+"/"+chartA.quote),
            exactLink("/charts",chartB,marketLabel(chartB.key)+" · "+r.base+"/"+chartB.quote)].filter(Boolean).join(" / ")
          +(day?'<br>Диапазон 24ч: '+esc(day):"")
          +(costLink?'<br>'+costLink:""),
        event?"<strong>"+esc(activeHeadline)+"</strong><br>"+percent(f.change)+" · "+fmt(f.ratio,1)+"× объёма · "+quoteVol(f)
          +(f.buyShare==null?"":"<br>Агрессивные покупки: "+fmt(f.buyShare,1)+"%")
          +"<br>"+exactLink("/liquidity",r.source,"Лента сделок · "+sourceName)
          :watched?esc(r.error||(r.stale?"Ждём свежие данные":"Ждём минутные данные")):
          esc(sourceName)+"<br>"+percent(f.change)+" · "+quoteVol(f)
          +(r.otherFlow?.time===f.time?"<br>"+esc(targetName)+" · "+percent(r.otherFlow.change)+" · "+quoteVol(r.otherFlow):""),
        event?"<strong>"+esc(targetName)+"</strong><br>"+esc(status||"Реакция уточняется")+"<br>"+second
          +"<br>"+exactLink("/liquidity",r.target,"Лента сделок · "+targetName)
          :r.peerError?esc(targetName)+": биржа не ответила"
          :r.stale?"Данные устарели. Ждём новую минуту."
          :r.error?"Данные источника недоступны"
          :!f?"Ждём измерения объёма":"Пока нет роста со всплеском",
        live&&f?esc(clock(f.time)+(f.forming?" · минута ещё идёт":" · закрытая минута"))
          +(canAnalyze?'<br><button type="button" data-vb-analyze="'+esc(r.base)+'" data-minute="'+esc(f.time)
            +'" data-source="'+esc(r.source.key)+'" data-target="'+esc(r.target.key)+'">Разбор</button>':""):"—",
      ];
    });
    const headings=["Монета","Где всплеск","Что на второй бирже","Время"];
    const markup=rows.length?'<div class="vb-table">'+table(headings,rows.map(row))+'</div>'
      +'<div class="vb-cards">'+rows.map(c=>'<article class="vb-card">'+c.map((v,i)=>i===0?
        '<div>'+v+'</div>':'<div><small>'+headings[i]+'</small><br>'+v+'</div>').join("")+'</article>').join("")+'</div>':"";
    $("vbRows").innerHTML=items.length?markup:
      '<p class="tool-note">'+(d.errors.length || d.status==="unavailable" ? "Биржа не ответила или не дала сопоставимых данных. Проверяем ещё раз.":
        d.rows.some(r=>r.stale)&&!ready?"Данные устарели. Ждём свежую закрытую минуту.":
        filter==="history"?"В журнале пока нет всплесков.":
        !d.scanning?"Пока нет пар, прошедших автоматический отбор, или данных недостаточно. Можно найти любую общую пару вручную.":
        filter==="spikes"&&ready?"Среди проверенных пар сейчас нет роста со всплеском. Чтобы посмотреть, что проверяет сканер, выбери «Волатильные пары в работе».":"Ждём первые замеры с выбранных бирж.")+'</p>';
    if(popup&&!first) {
      const latest=d.history.find(r=>!seen.has(signalId(r))&&Date.now()-r.firstSeen<45000);
      if(latest) {
        $("vbAlert").hidden=false;
        $("vbAlert").textContent="Всплеск: "+latest.base+" на "+marketLabel(latest.source.key)+", "+fmt(latest.flow.ratio)+"×.";
      }
    }
    first=false;seen=new Set(d.history.map(signalId));
  }

  async function refreshOutcome() {
    clearTimeout(outcomeTimer);
    if(!outcome||document.hidden)return;
    const id=++outcomeGeneration,current=outcome;
    try {
      const d=await api("/api/lab/volume-outcome?"+new URLSearchParams(current));
      if(id!==outcomeGeneration)return;
      const stop={
        "not-found":"Этого события уже нет в журнале выбранного направления.",
        expired:"Время хранения события истекло.",
        invalid:"Не удалось прочитать идентификатор события.",
      }[d.status];
      if(stop) {$("vbOutcomeStatus").textContent=stop;$("vbOutcomeRows").replaceChildren();return;}
      $("vbOutcomeStatus").textContent=d.signal&&d.start
        ?"Первый замер: "+clock(d.signal.firstSeen)+". Отсчёт от открытия следующей минуты: "+clock(d.start)+"."
        :"Проверяем закрытые минуты на "+marketLabel(current.target)+".";
      const m=d.markets?.target??d.markets?.[current.target]??d.market;
      if(m) {
        $("vbOutcomeRows").innerHTML=table(["Биржа реакции","Через 1 мин","Через 5 мин","Через 15 мин"],[row([
          m.symbol?exactLink("/charts",{key:current.target,raw:m.symbol},marketLabel(current.target)):esc(marketLabel(current.target)),
          ...[1,5,15].map(n=>{
            const v=m.horizons?.find(h=>h.minutes===n);
            if(v?.status==="ok")return percent(v.change);
            return ({"not-listed":"Нет пары",pending:"Окно не закрыто",unavailable:"Свечи недоступны"})[v?.status]||"—";
          }),
        ])]);
      }
      if(m?.horizons?.some(h=>h.status==="pending"||h.status==="unavailable"))
        outcomeTimer=setTimeout(refreshOutcome,15000);
    } catch {
      if(id!==outcomeGeneration)return;
      $("vbOutcomeStatus").textContent="Разбор недоступен. Нажми «Обновить разбор».";
      $("vbOutcomeRows").replaceChildren();
    }
  }

  async function refresh() {
    clearTimeout(timer);const seq=++generation;
    if(document.hidden)return;
    if(source===target) {
      $("vbStatus").textContent="Выбери два разных рынка. Спот и фьючерсы одной биржи сравнивать можно.";
      return;
    }
    try {
      const key=new URLSearchParams({source,target,both:"1",watch:focus,q:$("vbSearch").value}).toString();
      if(!pendingRequests.has(key)){
        const request=api("/api/lab/volume-bridge?"+key).finally(()=>pendingRequests.delete(key));
        pendingRequests.set(key,request);
      }
      const d=await pendingRequests.get(key);
      if(seq!==generation)return;
      payload=d;render();
    } catch(e) {
      if(seq===generation) {
        $("vbStatus").textContent="Сканер пока недоступен. "+(e.message||"")+" Повторяем запрос.";
        $("vbRows").replaceChildren();
      }
    } finally {if(seq===generation)timer=setTimeout(refresh,8000);}
  }
  function changeVenues(a,b) {
    source=a;target=b;payload=null;first=true;seen.clear();++generation;
    $("vbSource").value=source;$("vbTarget").value=target;
    $("vbStatus").textContent="Подключаем выбранные рынки…";
    $("vbRows").replaceChildren();$("vbMatches").replaceChildren();
    $("vbAlert").hidden=true;
    resetOutcome();linkState();clearTimeout(timer);clearTimeout(marketTimer);marketTimer=setTimeout(refresh,450);
  }
  $("vbSource").onchange=()=>changeVenues($("vbSource").value,target);
  $("vbTarget").onchange=()=>changeVenues(source,$("vbTarget").value);
  $("vbSwap").onclick=()=>changeVenues(target,source);
  function watch(base) {
    focus=base;$("vbSearch").value=base;store.set("volume-bridge-watch",base);
    if(filter==="history")$("vbFilter").value=filter="all";
    linkState();refresh();
  }
  $("vbSearchForm").onsubmit=e=>{
    e.preventDefault();
    const key=$("vbSearch").value.trim().toUpperCase().replace(/[\s/_-]+/g,"");
    const exact=key&&payload?.matches.find(p=>[p.base,p.source.raw,p.target.raw].some(x=>x.replace(/[\s/_-]+/g,"")===key));
    if(exact)watch(exact.base);else refresh();
  };
  $("vbSearch").oninput=()=>{clearTimeout(inputTimer);inputTimer=setTimeout(refresh,275);};
  $("vbClear").onclick=()=>{focus="";$("vbSearch").value="";store.set("volume-bridge-watch","");linkState();refresh();};
  $("vbFilter").onchange=()=>{filter=$("vbFilter").value;linkState();render();};
  $("vbPopup").onchange=()=>{popup=$("vbPopup").checked;$("vbAlert").hidden=true;};
  $("vbOutcomeRefresh").onclick=refreshOutcome;
  $("vbOutcomeClose").onclick=()=>resetOutcome(true);
  content.addEventListener("click",e=>{
    const details=e.target.closest("[data-vb-analyze]");
    if(details) {
      outcome={base:details.dataset.vbAnalyze,minute:details.dataset.minute,source:details.dataset.source,target:details.dataset.target,both:"1"};
      $("vbOutcomeTitle").textContent="Разбор всплеска · "+outcome.base+" · "+marketLabel(outcome.target);
      $("vbOutcomeStatus").textContent="Загрузка…";
      $("vbOutcomeRows").replaceChildren();
      $("vbOutcome").hidden=false;$("vbOutcomeTitle").focus();refreshOutcome();return;
    }
    const b=e.target.closest("[data-vb-watch]");
    if(!b)return;
    watch(b.dataset.vbWatch);
  });
  document.addEventListener("visibilitychange",()=>{refresh();refreshOutcome();});
  addEventListener("pagehide",()=>{++generation;++outcomeGeneration;clearTimeout(timer);clearTimeout(inputTimer);clearTimeout(marketTimer);clearTimeout(outcomeTimer);},{once:true});
  refresh();
}
