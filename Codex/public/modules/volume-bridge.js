import {api,content,esc,fmt,row,store,table} from "/workbench.js";

const clock = t => t ? new Date(t).toLocaleTimeString() : "—";
const percent = value => value==null ? "—" : (value>0?"+":"")+fmt(value,3)+"%";
const chart = (venue,product,label) => product
  ? '<a href="/charts?'+esc(new URLSearchParams({venue,product,timeframe:"1m"}))+'">'+esc(label)+'</a>'
  : "";
const tradeCheck = (venue,product,label) => product
  ? '<a href="/trade-check?'+esc(new URLSearchParams({venue,product}))+'">'+esc(label)+'</a>'
  : "";
const result = (value,time) => {
  if (value?.status==="ok") return percent(value.change)+(value.time!==time?" · "+clock(value.time):"");
  return ({
    forming:"После закрытия", "not-listed":"Нет пары", unavailable:"Нет данных биржи",
    unaligned:"Нет свечи этой минуты", "no-binance-window":"Нет окна Binance",
  })[value?.status] || "—";
};
export function mount() {
  const initial=new URLSearchParams(location.search);
  let focus=(initial.get("watch")??store.get("volume-bridge-watch","")).toUpperCase(),
    filter=["history","spikes"].includes(initial.get("view"))?initial.get("view"):"all", payload=null, generation=0, timer, inputTimer,
    outcome=null, outcomeGeneration=0, outcomeTimer,
    popup=false, seen=new Set();
  content.innerHTML='<div class="tool-panel"><p>Видишь всплеск на Binance Spot, даже если торгуешь на BingX. Сравни изменение цены на BingX за ту же минуту. Начни с фильтра «Только всплески».</p><div class="tool-toolbar"><a href="/pro">Как пользоваться · Market Pulse Pro</a></div>'
    +'<form class="tool-toolbar" id="vbSearchForm"><label>Пара <input id="vbSearch" type="search" maxlength="24" placeholder="Например, ZEC" autocomplete="off"></label><button>Найти</button></form>'
    +'<div class="tool-toolbar" id="vbMatches" hidden></div>'
    +'<div class="tool-toolbar"><label>Показать <select id="vbFilter"><option value="all">Все отслеживаемые</option><option value="spikes">Только всплески</option><option value="history">Журнал · 30 минут</option></select></label>'
    +'<label><input id="vbPopup" type="checkbox"> Оповещать в этой вкладке</label>'
    +'<button type="button" id="vbClear" hidden>Снять наблюдение</button></div>'
    +'<p id="vbAlert" class="tool-status" role="alert" hidden></p><p id="vbStatus" class="tool-status" role="status"></p><div id="vbRows"></div></div><section class="tool-panel" id="vbOutcome" hidden aria-labelledby="vbOutcomeTitle"><h2 id="vbOutcomeTitle" tabindex="-1">Разбор всплеска</h2><p id="vbOutcomeStatus" class="tool-status" role="status"></p><div id="vbOutcomeRows"></div><p class="tool-note">Изменение цены после наблюдения, не результат сделки. Комиссии и проскальзывание здесь не учитываются.</p><div class="tool-toolbar"><button id="vbOutcomeRefresh" type="button">Обновить разбор</button><button id="vbOutcomeClose" type="button">Закрыть разбор</button></div></section>'
    +'<details class="tool-panel"><summary>Как считается всплеск</summary><p>Фактический оборот сделок Binance Spot в USDT сравнивается с медианой 20 предыдущих полных минут. Всплеск: от 3×, 25 000 USDT и 20 сделок. Текущая минута может ещё идти: объём не прогнозируется. Сторона — доля объёма сделок с агрессивным покупателем, не приток капитала и не рекомендация.</p>'
    +'<p>Для всплеска на BingX сравниваем цены открытия и закрытия той же минуты. В обычных строках, пока минута Binance ещё идёт, показываем предыдущую закрытую минуту BingX с её временем. Совпадение по времени не доказывает, что одна биржа вызвала движение другой. Сопоставление по тикеру USDT из каталогов, без объединения объёмов бирж.</p>'
    +'<p>Автоподборка: 12 ликвидных пар и 6 активных по 24-часовому движению, плюс выбранные через поиск. Данные обновляются порциями; время замера указано в строке. Журнал хранится в памяти сервера, только пока сканер активно используют.</p></details>';
  const $=id=>document.getElementById(id);
  $("vbSearch").value=focus;
  $("vbFilter").value=filter;
  function syncURL() {
    const p=new URLSearchParams();
    if(focus)p.set("watch",focus);
    if(filter!=="all")p.set("view",filter);
    history.replaceState(null,"","/volume-bridge"+(p.size?"?"+p:""));
  }
  function render() {
    const d=payload;
    if(!d)return;
    $("vbClear").hidden=!focus;
    const watch=focus ? " · "+focus+": "+({
      watching:"наблюдаем",busy:"слоты наблюдения заняты, повторяем", "not-found":"общая пара не найдена",
    })[d.focus] : "";
    const ready=d.rows.filter(r=>r.flow&&!r.stale).length;
    $("vbStatus").textContent = "Каталог совместимых пар: "+d.coverage+" · Автоотбор: "+d.scanning
      +" · Свежих замеров: "+ready+watch+(d.errors.length?" · "+d.errors.join(" · "):"");
    const box=$("vbMatches"), value=$("vbSearch").value.trim();
    box.hidden=!value || value.toUpperCase()===focus;
    box.replaceChildren();
    if(!box.hidden && !d.matches.length) box.textContent="Нет совпадений в каталогах Binance Spot и BingX.";
    if(!box.hidden) for(const p of d.matches) {
      const b=document.createElement("button");
      b.type="button"; b.dataset.vbWatch=p.base; b.textContent="Наблюдать "+p.base+"/USDT";
      box.append(b);
    }
    const logged=new Set(d.history.map(r=>r.base+"@"+r.flow.time));
    const records=filter==="history"?d.history:filter==="spikes"?d.rows.filter(r=>r.flow?.spike&&!r.stale):d.rows;
    const items=filter==="history"?records:[...records].sort((a,b)=>Number(b.base===focus)-Number(a.base===focus));
    $("vbRows").innerHTML=items.length?table(
      ["Пара / графики","Минута / замер","Оборот Binance Spot","К обычному","Покупки агрессора","Δ Binance Spot","Δ BingX Spot","Δ BingX Futures"],
      items.map(r=>{
        const f=r.flow, live=!r.stale&&!r.error;
        const analyze=f&&logged.has(r.base+"@"+f.time);
        const label=f?(f.forming?(r.firstSeen?"замер до закрытия":"незакрытая"):"закрыта"):"";
        const measured=r.firstSeen?"замечено "+clock(r.firstSeen):r.checkedAt?"замер "+clock(r.checkedAt):"";
        return row([
          '<button type="button" data-vb-watch="'+esc(r.base)+'">'+esc(r.base+"/USDT")+'</button><br>'
            +[chart("binance:spot",r.binance,"Binance"),chart("bingx:spot",r.spot,"BingX Spot"),chart("bingx:perp",r.perp,"BingX Futures")].filter(Boolean).join(" · ")
            + "<br>" + [tradeCheck("bingx:spot",r.spot,"Проверить Spot"),tradeCheck("bingx:perp",r.perp,"Проверить Futures")].filter(Boolean).join(" · ")
            + (analyze?'<br><button type="button" data-vb-analyze="'+esc(r.base)+'" data-minute="'+esc(f.time)+'">Разбор всплеска</button>':""),
          live&&f?esc(clock(f.time)+" · "+label+" · "+measured):esc(r.error || (r.stale?"Данные устарели":"Ждём замера")),
          live&&f?fmt(f.volume,0)+" USDT":"—",
          live&&f?.ratio!=null?(f.spike?"<strong>Всплеск · "+fmt(f.ratio)+"×</strong>":fmt(f.ratio)+"×"):"—",
          live&&f?.buyShare!=null?fmt(f.buyShare,1)+"% · "+({buy:"покупки",sell:"продажи",mixed:"смешано"})[f.pressure]:"—",
          live?percent(f?.change):"—",
          live?esc(result(r.spotReaction,f?.time)):"—",live?esc(result(r.perpReaction,f?.time)):"—",
        ]);
      }),
    ): '<p class="tool-note">'+(filter==="history"?"За время наблюдения в журнале пока нет всплесков.":filter==="spikes"?"Сейчас нет всплесков выше порога среди отслеживаемых пар.":"Ждём первые замеры с бирж.")+'</p>';
    if(popup) {
      const latest=d.history.find(r=>!seen.has(r.base+"@"+r.flow.time)&&Date.now()-r.firstSeen<45000);
      if(latest) {
        $("vbAlert").hidden=false;
        $("vbAlert").textContent="Всплеск: "+latest.base+"/USDT на Binance Spot, "+fmt(latest.flow.ratio)+"× · "+fmt(latest.flow.volume,0)+" USDT";
      }
    }
    seen=new Set(d.history.map(r=>r.base+"@"+r.flow.time));
  }
  async function refreshOutcome() {
    clearTimeout(outcomeTimer);
    if(!outcome || document.hidden)return;
    const id=++outcomeGeneration, current=outcome;
    try {
      const d=await api("/api/lab/volume-outcome?"+new URLSearchParams(current));
      if(id!==outcomeGeneration)return;
      const stop={
        "not-found":"Событие уже не в журнале. Данные хранятся в памяти до 30 минут.",
        expired:"Время хранения события истекло.",
        invalid:"Не удалось прочитать идентификатор события.",
      }[d.status];
      if(stop) {
        $("vbOutcomeStatus").textContent=stop;
        $("vbOutcomeRows").replaceChildren();
        return;
      }
      const timeText=d.signal && d.start
        ? "Первый замер: "+clock(d.signal.firstSeen)+". Отсчёт от открытия следующей минуты: "+clock(d.start)+"."
        : "Проверяем доступность закрытых минут BingX.";
      $("vbOutcomeStatus").textContent=timeText;
      if(d.markets) {
        const columns=["Рынок","Через 1 мин","Через 5 мин","Через 15 мин"];
        $("vbOutcomeRows").innerHTML=table(columns,["spot","perp"].map(k=>{
          const m=d.markets[k], label=k==="spot"?"BingX Spot":"BingX Futures";
          return row([
            m?.symbol?chart("bingx:"+k,m.symbol,label):label,
            ...[1,5,15].map(n=>{
              const v=m?.horizons?.find(h=>h.minutes===n);
              if(v?.status==="ok")return percent(v.change);
              return ({"not-listed":"Нет пары",pending:"Окно не закрыто",unavailable:"Свечи недоступны"})[v?.status]||"—";
            }),
          ]);
        }));
      }
      if(Object.values(d.markets||{}).some(m=>m.horizons?.some(h=>h.status==="pending"||h.status==="unavailable")))
        outcomeTimer=setTimeout(refreshOutcome,15000);
    } catch {
      if(id!==outcomeGeneration)return;
      $("vbOutcomeStatus").textContent="Не удалось получить разбор. Нажми «Обновить разбор».";
      $("vbOutcomeRows").replaceChildren();
    }
  }
  async function refresh() {
    clearTimeout(timer);const seq=++generation;
    if(document.hidden)return;
    try {
      const d=await api("/api/lab/volume-bridge?"+new URLSearchParams({watch:focus,q:$("vbSearch").value}));
      if(seq!==generation)return;
      payload=d;render();
    } catch {
      if(seq===generation) {
        $("vbStatus").textContent="Не удалось обновить сканер. Повторяем запрос.";
        $("vbRows").replaceChildren();
      }
    } finally {if(seq===generation)timer=setTimeout(refresh,8000);}
  }
  $("vbSearchForm").onsubmit=e=>{e.preventDefault();refresh();};
  $("vbSearch").oninput=()=>{
    clearTimeout(inputTimer);inputTimer=setTimeout(refresh,275);
  };
  $("vbClear").onclick=()=>{focus="";$("vbSearch").value="";store.set("volume-bridge-watch","");syncURL();refresh();};
  $("vbFilter").onchange=()=>{filter=$("vbFilter").value;syncURL();render();};
  $("vbPopup").onchange=()=>{popup=$("vbPopup").checked;$("vbAlert").hidden=true;};
  $("vbOutcomeRefresh").onclick=refreshOutcome;
  $("vbOutcomeClose").onclick=()=>{
    const previous=outcome;
    outcome=null;++outcomeGeneration;clearTimeout(outcomeTimer);$("vbOutcome").hidden=true;
    [...content.querySelectorAll("[data-vb-analyze]")].find(b=>b.dataset.vbAnalyze===previous?.base && b.dataset.minute===previous?.minute)?.focus();
  };
  content.addEventListener("click",e=>{
    const details=e.target.closest("[data-vb-analyze]");
    if(details) {
      outcome={base:details.dataset.vbAnalyze,minute:details.dataset.minute};
      $("vbOutcomeTitle").textContent="Разбор всплеска · "+outcome.base+"/USDT";
      $("vbOutcomeStatus").textContent="Загрузка…";
      $("vbOutcomeRows").replaceChildren();
      $("vbOutcome").hidden=false;
      $("vbOutcomeTitle").focus();
      refreshOutcome();
      return;
    }
    const b=e.target.closest("[data-vb-watch]");
    if(!b)return;
    focus=b.dataset.vbWatch;$("vbSearch").value=focus;store.set("volume-bridge-watch",focus);
    if(filter!=="all") $("vbFilter").value=filter="all";
    syncURL();refresh();
  });
  document.addEventListener("visibilitychange",()=>{refresh();refreshOutcome();});
  addEventListener("pagehide",()=>{++generation;++outcomeGeneration;clearTimeout(timer);clearTimeout(inputTimer);clearTimeout(outcomeTimer);},{once:true});
  refresh();
}
