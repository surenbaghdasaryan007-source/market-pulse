import {api,content,esc,fmt,row,store,table} from "/workbench.js";

const clock = t => t ? new Date(t).toLocaleTimeString() : "—";
const percent = value => value==null ? "—" : (value>0?"+":"")+fmt(value,3)+"%";
const chart = (venue,product,label) => product
  ? '<a href="/charts?'+esc(new URLSearchParams({venue,product,timeframe:"1m"}))+'">'+esc(label)+'</a>'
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
    filter=initial.get("view")==="history"?"history":"all", payload=null, generation=0, timer, inputTimer,
    popup=false, seen=new Set();
  content.innerHTML='<div class="tool-panel"><p>Видишь всплеск на Binance Spot, даже если торгуешь на BingX. Сравни изменение цены на BingX за ту же минуту.</p>'
    +'<form class="tool-toolbar" id="vbSearchForm"><label>Пара <input id="vbSearch" type="search" maxlength="24" placeholder="Например, ZEC" autocomplete="off"></label><button>Найти</button></form>'
    +'<div class="tool-toolbar" id="vbMatches" hidden></div>'
    +'<div class="tool-toolbar"><label>Показать <select id="vbFilter"><option value="all">Все отслеживаемые</option><option value="spikes">Только всплески</option><option value="history">Журнал · 30 минут</option></select></label>'
    +'<label><input id="vbPopup" type="checkbox"> Оповещать в этой вкладке</label>'
    +'<button type="button" id="vbClear" hidden>Снять наблюдение</button></div>'
    +'<p id="vbAlert" class="tool-status" role="alert" hidden></p><p id="vbStatus" class="tool-status" role="status"></p><div id="vbRows"></div></div>'
    +'<details class="tool-panel"><summary>Как считается всплеск</summary><p>Фактический оборот сделок Binance Spot в USDT сравнивается с медианой 20 предыдущих полных минут. Всплеск: от 3×, 25 000 USDT и 20 сделок. Текущая минута может ещё идти: объём не прогнозируется. Сторона — доля объёма сделок с агрессивным покупателем, не приток капитала и не рекомендация.</p>'
    +'<p>Для всплеска на BingX сравниваем цены открытия и закрытия той же минуты. В обычных строках, пока минута Binance ещё идёт, показываем предыдущую закрытую минуту BingX с её временем. Совпадение по времени не доказывает, что одна биржа вызвала движение другой. Сопоставление по тикеру USDT из каталогов, без объединения объёмов бирж.</p>'
    +'<p>Автоподборка: 12 ликвидных пар и 6 активных по 24-часовому движению, плюс выбранные через поиск. Данные обновляются порциями; время замера указано в строке. Журнал хранится в памяти сервера, только пока сканер активно используют.</p></details>';
  const $=id=>document.getElementById(id);
  $("vbSearch").value=focus;
  $("vbFilter").value=filter;
  function syncURL() {
    const p=new URLSearchParams();
    if(focus)p.set("watch",focus);
    if(filter==="history")p.set("view","history");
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
    const records=filter==="history"?d.history:filter==="spikes"?d.rows.filter(r=>r.flow?.spike&&!r.stale):d.rows;
    const items=filter==="history"?records:[...records].sort((a,b)=>Number(b.base===focus)-Number(a.base===focus));
    $("vbRows").innerHTML=items.length?table(
      ["Пара / графики","Минута / замер","Оборот Binance Spot","К обычному","Покупки агрессора","Δ Binance Spot","Δ BingX Spot","Δ BingX Futures"],
      items.map(r=>{
        const f=r.flow, live=!r.stale&&!r.error;
        const label=f?(f.forming?(r.firstSeen?"замер до закрытия":"незакрытая"):"закрыта"):"";
        const measured=r.firstSeen?"замечено "+clock(r.firstSeen):r.checkedAt?"замер "+clock(r.checkedAt):"";
        return row([
          '<button type="button" data-vb-watch="'+esc(r.base)+'">'+esc(r.base+"/USDT")+'</button><br>'
            +[chart("binance:spot",r.binance,"Binance"),chart("bingx:spot",r.spot,"BingX Spot"),chart("bingx:perp",r.perp,"BingX Futures")].filter(Boolean).join(" · "),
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
  content.addEventListener("click",e=>{
    const b=e.target.closest("[data-vb-watch]");
    if(!b)return;
    focus=b.dataset.vbWatch;$("vbSearch").value=focus;store.set("volume-bridge-watch",focus);
    if(filter!=="all") $("vbFilter").value=filter="all";
    syncURL();refresh();
  });
  document.addEventListener("visibilitychange",refresh);
  addEventListener("pagehide",()=>{++generation;clearTimeout(timer);clearTimeout(inputTimer);},{once:true});
  refresh();
}
