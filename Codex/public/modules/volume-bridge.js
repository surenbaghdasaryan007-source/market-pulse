import {api,content,esc,fmt,row,store,table} from "/workbench.js";

const venues={
  binance:"Binance",bybit:"Bybit",bingx:"BingX",okx:"OKX",gate:"Gate.io",
  mexc:"MEXC",bitget:"Bitget",kraken:"Kraken",hyperliquid:"Hyperliquid",
};
const markets=[
  ...["binance","bybit","bingx","okx","gate","mexc","bitget"].flatMap(v=>[v+":spot",v+":perp"]),
  "kraken:spot","hyperliquid:perp",
];
const defaults={source:"binance:spot",target:"bingx:perp"};
const marketLabel = k => venues[k?.split(":")[0]] ? venues[k.split(":")[0]]+" · "+(k.endsWith(":perp")?"Futures":"Spot") : "—";
const clock = t => t ? new Date(t).toLocaleTimeString() : "—";
const percent = v => v==null ? "—" : (v>0?"+":"")+fmt(v,3)+"%";
const options=Object.keys(venues).map(venue=>'<optgroup label="'+venues[venue]+'">'+
  markets.filter(m=>m.startsWith(venue+":")).map(k=>'<option value="'+k+'">'+marketLabel(k)+'</option>').join("")+"</optgroup>").join("");
const exactLink=(path,m,label) => m?.raw
  ? '<a href="'+path+'?'+esc(new URLSearchParams({venue:m.key,product:m.raw,timeframe:"1m"}))+'">'+esc(label)+'</a>'
  : "";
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

export function mount() {
  const initial=new URLSearchParams(location.search), remembered=store.get("bridge-venues-v2",defaults)||defaults;
  const choose=(k,fallback)=>markets.includes(initial.get(k)??remembered[k])?(initial.get(k)??remembered[k]):fallback;
  let source=choose("source",defaults.source),target=choose("target",defaults.target),
    focus=String(initial.get("watch")??store.get("volume-bridge-watch","")??"").toUpperCase().slice(0,24),
    filter=["history","spikes"].includes(initial.get("view"))?initial.get("view"):"all",
    payload=null,generation=0,timer,inputTimer,marketTimer,outcome=null,outcomeGeneration=0,outcomeTimer,
    popup=false,first=true,seen=new Set();

  content.innerHTML='<section class="tool-panel"><p>Выбери, где искать всплеск исполненных сделок и где смотреть реакцию на него.</p>'
    +'<div class="tool-toolbar" id="vbMarkets"><label>Где всплеск <select id="vbSource">'+options+'</select></label>'
    +'<label>Где смотреть реакцию <select id="vbTarget">'+options+'</select></label><button type="button" id="vbSwap">Поменять местами</button></div>'
    +'<form class="tool-toolbar" id="vbSearchForm"><label>Монета или пара <input id="vbSearch" type="search" maxlength="24" placeholder="Например, ZEC" autocomplete="off"></label><button>Найти</button></form>'
    +'<div class="tool-toolbar" id="vbMatches" hidden></div>'
    +'<div class="tool-toolbar"><label>Показать <select id="vbFilter"><option value="all">Все отслеживаемые</option><option value="spikes">Только всплески</option><option value="history">Журнал · до 30 минут</option></select></label>'
    +'<label><input id="vbPopup" type="checkbox"> Оповещать в этой вкладке</label>'
    +'<button type="button" id="vbClear" hidden>Снять наблюдение</button><a href="/pro">Как пользоваться</a></div>'
    +'<p id="vbAlert" class="tool-status" role="alert" hidden></p><p id="vbStatus" class="tool-status" role="status"></p><div id="vbRows"></div></section>'
    +'<section class="tool-panel" id="vbOutcome" hidden aria-labelledby="vbOutcomeTitle"><h2 id="vbOutcomeTitle" tabindex="-1">Разбор всплеска</h2>'
    +'<p id="vbOutcomeStatus" class="tool-status" role="status"></p><div id="vbOutcomeRows"></div>'
    +'<p class="tool-note">Изменение цены, не результат сделки. Комиссии и проскальзывание здесь не учитываются.</p>'
    +'<div class="tool-toolbar"><button id="vbOutcomeRefresh" type="button">Обновить разбор</button><button id="vbOutcomeClose" type="button">Закрыть разбор</button></div></section>'
    +'<details class="tool-panel"><summary>Что сравнивается</summary>'
    +'<p>Слева фактический объём исполненных сделок источника. «К обычному» сравнивает его с медианой предыдущих 20 полных минут в тех же единицах. Если биржа не передаёт сторону агрессора, показываем прочерк.</p>'
    +'<p>Для всплеска справа показана та же закрытая минута другой биржи. Если справа указано отдельное время, это другая, последняя закрытая минута. «Нет данных» не значит, что сделок не было. Это не данные о неисполненных заявках и не прогноз, что вторая биржа догонит первую.</p>'
    +'<p>Сопоставление проводится по базовому тикеру в текущих каталогах, котировки указаны рядом с парами. Если котировки разные, суммы не сравниваются напрямую: на каждом рынке свой объём и своя норма. Журнал живёт в памяти до 30 минут и не собирается круглосуточно.</p></details>';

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
      [...content.querySelectorAll("[data-vb-analyze]")].find(b=>b.dataset.vbAnalyze===previous.base&&b.dataset.minute===previous.minute)?.focus();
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
    $("vbStatus").textContent = availability+"Совместимых пар: "+d.coverage+" · Сканируем: "+d.scanning
      +" · Свежих замеров: "+ready+watch+(d.errors.length?" · "+d.errors.join(" · "):"");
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
    const logged=new Set(d.history.map(r=>r.base+"@"+r.flow.time));
    const records=filter==="history"?d.history:filter==="spikes"?d.rows.filter(r=>r.flow?.spike&&!r.stale&&!r.error):d.rows;
    const items=filter==="history"?records:[...records].sort((a,b)=>Number(b.base===focus)-Number(a.base===focus));
    const sourceName=marketLabel(source),targetName=marketLabel(target);
    $("vbRows").innerHTML=items.length?table(
      ["Пара","Минута / замер",sourceName+" · объём","К обычному","Покупки агрессора","Δ "+sourceName,targetName+" · реакция"],
      items.map(r=>{
        const f=r.flow,live=(!r.stale||!!r.firstSeen)&&!r.error,canAnalyze=f&&logged.has(r.base+"@"+f.time);
        const label=f?(f.forming?(r.firstSeen?"замер до закрытия":"незакрытая"):"закрыта"):"";
        const measured=r.firstSeen?"замечено "+clock(r.firstSeen):r.checkedAt?"замер "+clock(r.checkedAt):"";
        const sourcePair=r.source?r.base+"/"+r.source.quote:r.base;
        const targetPair=r.target?r.base+"/"+r.target.quote:r.base;
        return row([
          '<button type="button" data-vb-watch="'+esc(r.base)+'">'+esc(r.base)+'</button><br>'
            +[exactLink("/charts",r.source,"График источника · "+sourcePair),exactLink("/charts",r.target,"График цели · "+targetPair)].filter(Boolean).join(" · ")
            +"<br>"+[exactLink("/orderflow",r.source,"Лента источника"),exactLink("/trade-check",r.target,"Проверить сделку")].filter(Boolean).join(" · ")
            +(canAnalyze?'<br><button type="button" data-vb-analyze="'+esc(r.base)+'" data-minute="'+esc(f.time)+'">Разбор всплеска</button>':""),
          live&&f?esc(clock(f.time)+" · "+label+" · "+measured):esc(r.error||(r.stale?"Данные устарели":"Ждём замера")),
          live&&f?quoteVol(f):"—",
          live&&f?.ratio!=null?(f.spike?"<strong>Всплеск · "+fmt(f.ratio)+"×</strong>":fmt(f.ratio)+"×"):"—",
          live&&f?.buyShare!=null?fmt(f.buyShare,1)+"% · "+({buy:"покупки",sell:"продажи",mixed:"смешано"}[f.pressure]||""):"—",
          live?percent(f?.change):"—",
          live?reactionText(r.reaction,f?.time):"—",
        ]);
      }),
    ): '<p class="tool-note">'+(filter==="history"?"В журнале этого направления пока нет всплесков.":filter==="spikes"?"Сейчас среди отслеживаемых пар нет свежих всплесков выше порога.":"Ждём первые замеры с выбранных бирж.")+'</p>';
    if(popup&&!first) {
      const latest=d.history.find(r=>!seen.has(r.base+"@"+r.flow.time)&&Date.now()-r.firstSeen<45000);
      if(latest) {
        $("vbAlert").hidden=false;
        $("vbAlert").textContent="Всплеск: "+latest.base+" на "+sourceName+", "+fmt(latest.flow.ratio)+"×.";
      }
    }
    first=false;seen=new Set(d.history.map(r=>r.base+"@"+r.flow.time));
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
      const d=await api("/api/lab/volume-bridge?"+new URLSearchParams({source,target,watch:focus,q:$("vbSearch").value}));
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
  $("vbSearchForm").onsubmit=e=>{e.preventDefault();refresh();};
  $("vbSearch").oninput=()=>{clearTimeout(inputTimer);inputTimer=setTimeout(refresh,275);};
  $("vbClear").onclick=()=>{focus="";$("vbSearch").value="";store.set("volume-bridge-watch","");linkState();refresh();};
  $("vbFilter").onchange=()=>{filter=$("vbFilter").value;linkState();render();};
  $("vbPopup").onchange=()=>{popup=$("vbPopup").checked;$("vbAlert").hidden=true;};
  $("vbOutcomeRefresh").onclick=refreshOutcome;
  $("vbOutcomeClose").onclick=()=>resetOutcome(true);
  content.addEventListener("click",e=>{
    const details=e.target.closest("[data-vb-analyze]");
    if(details) {
      outcome={base:details.dataset.vbAnalyze,minute:details.dataset.minute,source,target};
      $("vbOutcomeTitle").textContent="Разбор всплеска · "+outcome.base+" · "+marketLabel(target);
      $("vbOutcomeStatus").textContent="Загрузка…";
      $("vbOutcomeRows").replaceChildren();
      $("vbOutcome").hidden=false;$("vbOutcomeTitle").focus();refreshOutcome();return;
    }
    const b=e.target.closest("[data-vb-watch]");
    if(!b)return;
    focus=b.dataset.vbWatch;$("vbSearch").value=focus;store.set("volume-bridge-watch",focus);
    if(filter!=="all")$("vbFilter").value=filter="all";
    linkState();refresh();
  });
  document.addEventListener("visibilitychange",()=>{refresh();refreshOutcome();});
  addEventListener("pagehide",()=>{++generation;++outcomeGeneration;clearTimeout(timer);clearTimeout(inputTimer);clearTimeout(marketTimer);clearTimeout(outcomeTimer);},{once:true});
  refresh();
}
