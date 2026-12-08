import { api, content, esc, fmt, row, table } from "/workbench.js";

const marketNames={kraken:"Kraken",hyperliquid:"Hyperliquid",binance:"Binance",bybit:"Bybit",bingx:"BingX",
  okx:"OKX",gate:"Gate.io",mexc:"MEXC",bitget:"Bitget"};
const styles={scalping:"Скальпинг",intraday:"Внутри дня",swing:"Несколько дней"};
const windows={scalping:"1m",intraday:"5m",swing:"1H"};
const frames=["1m","5m","15m","30m","1H","4H","12H","1D","1W"];
const sideText=v=>({long:"Лонг",short:"Шорт",bullish:"Лонг",bearish:"Шорт",buy:"Лонг",sell:"Шорт"})[v]||"—";
const statusText=v=>({
  "setup":"Есть условные сценарии","no-setup":"Сценариев по условиям нет","no-data":"Данных для расчёта недостаточно",
  "watching":"Наблюдаем","waiting":"Ждём условия","triggered":"Условие сработало","active":"Активен",
  "invalidated":"Условие отменено","expired":"Срок истёк","stopped":"Достигнут уровень отмены",
  "targets-hit":"Цели достигнуты","target-hit":"Цель достигнута","ambiguous":"Порядок внутри свечи неизвестен",
  "tracked":"Отслеживается","pending":"Ждём условия","no-coverage":"Нет данных",
  "WAITING":"Ждём условия","APPROACHING POI":"Цена подходит к зоне","CONFIRMATION REQUIRED":"Нужно подтверждение",
  "TRIGGERED":"Условие сработало","ACTIVE":"Активен","STOP HIT":"Достигнут стоп","INVALIDATED":"Отменён",
  "EXPIRED":"Срок истёк","TP1":"Достигнута первая цель","TP2":"Достигнута вторая цель","TP3":"Достигнута третья цель","DATA UNAVAILABLE":"Нет доступных данных","insufficient_history":"Недостаточно истории",
  "no_executed_trades":"Закрытых модельных сделок нет"
})[v]||v||"—";
const styleText=v=>styles[v]||v||"—";
const venueText=v=>{
  const [key,kind]=String(v||"").split(":");
  return key ? (marketNames[key]||key)+" · "+(kind==="perp"?"Futures":"Spot") : "—";
};
const num=(v,d=12)=>fmt(v,d);
const date=v=>{
  if(v===null||v===undefined||v==="")return "—";
  const t=typeof v==="number" ? new Date(v>=1e12?v:v*1000) : new Date(v);
  return Number.isFinite(t.getTime())?t.toLocaleString("ru-RU"):"—";
};
const list=v=>Array.isArray(v)?v:v==null?[]:[v];
const stringify=v=>typeof v==="string" ? v : typeof v==="number"?String(v):
  v&&typeof v==="object"?v.message||v.reason||v.label||v.code||JSON.stringify(v):"";
const reasons=v=>list(v).map(stringify).filter(Boolean);
const textList=v=>{const rs=reasons(v);return rs.length?"<ul>"+rs.map(r=>"<li>"+esc(r)+"</li>").join("")+"</ul>":"";};
const typeText=v=>({base:"Основной",alternative:"Альтернативный",continuation:"По направлению движения",reversal:"Разворот",
  bullish_continuation:"Продолжение вверх",bearish_continuation:"Продолжение вниз",bullish_reversal:"Разворот вверх",
  bearish_reversal:"Разворот вниз","breakout-retest":"Пробой с ретестом",breakout:"Пробой",sweep:"Снятие ликвидности"})[v]||v||"Условный сценарий";
function level(v){
  if(v==null)return "—";
  if(typeof v==="number")return num(v);
  if(Array.isArray(v)&&v.length===2&&v.every(Number.isFinite))return num(v[0])+"–"+num(v[1]);
  if(typeof v==="object"){
    const low=v.low??v.min??v.from??v.bottom,high=v.high??v.max??v.to??v.top;
    if(Number.isFinite(low)&&Number.isFinite(high))return low===high?num(low):num(low)+"–"+num(high);
    if(Number.isFinite(v.price??v.level??v.value))return num(v.price??v.level??v.value);
  }
  return stringify(v)||"—";
}
function labels(m,pair){
  const instrument=m?.base&&m?.quote ? m.base+"/"+m.quote : pair?.product||m?.product||m?.raw||"—";
  return instrument+" · "+venueText(pair?.venue||m?.venue||m?.key);
}
function action(path,pair,label,more={}) {
  return '<a class="btn ghost" href="'+esc(MPNav.pairHref(path,pair,more))+'">'+esc(label)+'</a>';
}
function chartFrame(value,style) {
  const candidates=[value?.entryTimeframe,value?.timeframe,value?.tf,value?.entryFrame,
    value?.frames?.entry,value?.frames?.at?.(-1)?.timeframe,value?.frames?.at?.(-1)?.tf];
  return candidates.find(v=>frames.includes(v)) || windows[style] || "15m";
}

const zoneStatus=s=>({active:"Активна",mitigated:"Протестирована",partial:"Частично заполнена",invalidated:"Инвалидирована",expired:"Истекла"})[s]||s||"—";

export async function mount() {
  const q=new URLSearchParams(location.search);
  function takeInvite() {
    const candidate=new URLSearchParams(location.hash.slice(1)).get("invite");
    if(candidate===null) return null;
    history.replaceState(null,"",location.pathname+location.search);
    return candidate.length<=400 ? candidate : null;
  }
  const invite=takeInvite();
  const direct=MPNav.pair(q.get("venue"),q.get("product"));
  const validStyle=Object.hasOwn(styles,q.get("style"))?q.get("style"):"intraday";
  const validRR=Number(q.get("minRR"));
  let currentStyle=validStyle;
  let selected=direct||{venue:"bingx:perp",product:"BTC-USDT"}, metadata=null;
  let result=null, ticket=0, sectionTicket=0, access={pro:false,enabled:false}, loading=false;
  const venueOptions=MPNav.catalogVenues.map(v=>'<option value="'+esc(v)+'">'+esc(venueText(v))+'</option>').join("");
  const styleOptions=Object.entries(styles).map(([v,label])=>'<option value="'+v+'">'+label+'</option>').join("");
  content.innerHTML=`<section class="tool-panel" aria-labelledby="tpModeTitle">
    <h2 id="tpModeTitle">Сценарии рынка</h2>
    <div class="tool-toolbar"><label>Режим <select id="tpMode"><option value="free">Обычный анализ</option><option value="pro">PRO · Telegram</option></select></label></div>
  </section>
  <div id="tpFreeSlot"><div id="tpManual">
  <section class="tool-panel" aria-labelledby="tpIntro">
    <h2 id="tpIntro">Если рынок подтвердит условие</h2>
    <p>Выбери пару и стиль. Планировщик проверит разные сценарии: пробой, возврат к зоне и снятие ликвидности. Если найдёт условия, покажет вход, отмену и ближайшие цели.</p>
    <form id="tpForm" class="tool-toolbar">
      <label>Биржа и рынок <select id="tpVenue">${venueOptions}</select></label>
      <button type="button" class="btn ghost" id="tpPair" aria-haspopup="dialog">Выбрать пару</button>
      <label>Стиль <select id="tpStyle">${styleOptions}</select></label>
      <label>Цель / риск, минимум <input id="tpRR" type="number" min="1" max="5" step=".1" value="2" required inputmode="decimal"></label>
      <button type="submit" class="btn" id="tpAnalyze">Анализировать</button>
    </form>
    <p id="tpSelection" class="tool-note"></p>
    <p class="tool-note">2 означает, что до первой учитываемой цели потенциал должен быть не менее двух расстояний до отмены. Это проверка сценария, а не обещание прибыли. Объяснения строятся по правилам, не языковой моделью. Здесь нет автоторговли.</p>
  </section>
  <p id="tpStatus" class="tool-status" role="status" aria-live="polite"></p>
  <div id="tpResult"></div></div></div>
  <div id="tpProView" hidden>
  <section class="tool-panel" aria-labelledby="tpProHeading">
    <h2 id="tpProHeading">PRO · подтверждённые сценарии в Telegram</h2>
    <p>Не нужно выбирать монету, биржу или фильтры. Сканер проверяет доступные рынки сам. Уведомление появляется только при подтверждённом условии: в нём есть зона интереса, стоп, цели и соотношение цели к риску.</p>
    <p class="tool-note">Уведомление не открывает сделку и не рассчитывает твою маржу. Для размера позиции есть калькулятор в сообщении. Если подтверждения нет, бот молчит.</p>
    <p class="tool-note">Сканер работает, пока сервер сайта активен. На бесплатном хостинге сервер может уснуть, поэтому доставка 24/7 не гарантирована.</p>
    <p id="tpAccess" class="tool-status" role="status">Проверяем доступ…</p>
    <button id="tpLogout" type="button" class="btn ghost" hidden>Выйти из Pro</button>
    <form id="tpAccessForm" class="tool-toolbar" hidden>
      <label>Код доступа <input id="tpToken" type="password" autocomplete="off" maxlength="512" required></label>
      <button type="submit" class="btn ghost">Активировать PRO</button>
    </form>
    <div id="tpTelegram" hidden>
      <p id="tpTGStatus" class="tool-status" role="status">Проверяем подключение Telegram…</p>
      <p id="tpTGDetails" class="tool-note"></p>
      <div class="tool-toolbar">
        <button type="button" id="tpTGConnect" hidden>Подключить Telegram</button>
        <a id="tpTGLink" class="btn" target="_blank" rel="noopener noreferrer" hidden>Открыть бота и нажать Start</a>
        <button type="button" class="btn ghost" id="tpTGRefresh" hidden>Проверить подключение</button>
        <button type="button" class="btn ghost" id="tpTGDisconnect" hidden>Отключить Telegram</button>
      </div>
    </div>
  </section>
  <details class="tool-panel" id="tpAdvanced" hidden>
    <summary>Ручной анализ и инструменты PRO</summary>
    <div id="tpProManual"></div>
    <div id="tpProControls" hidden>
      <div class="tool-toolbar">
        <button type="button" id="tpTrack">Журнал наблюдения</button>
        <label><input type="checkbox" id="tpAlertsLocal"> События в этой вкладке</label>
        <button type="button" id="tpAlertsBrowser">Уведомления браузера</button>
        <a href="/alerts">Настройки уведомлений и Telegram</a>
      </div>
      <p id="tpAlert" class="tool-status" role="status"></p>
      <p class="tool-note">Подходящие сценарии добавляются в журнал этой сессии, если доступен свежий стакан и подтверждены параметры контракта. Подписка и оплата здесь не подключены.</p>
      <form id="tpScanForm" class="tool-toolbar">
        <label>Направление <select id="tpScanSide"><option value="">Любое</option><option value="long">Лонг</option><option value="short">Шорт</option></select></label>
        <label>Стратегия <input id="tpScanStrategy" type="search" maxlength="80" placeholder="Например, пробой"></label>
        <label>Качество условий, от <input id="tpScanQuality" type="number" min="0" max="100" step="1" value="0"></label>
        <label>Оборот 24ч, от <input id="tpScanVolume" type="number" min="0" max="1000000000000" step="1" value="0"></label>
        <button type="submit" id="tpScan">Поиск на этой бирже</button>
      </form>
      <form id="tpBacktestForm" class="tool-toolbar">
        <button type="submit" id="tpBacktest">Проверить на истории</button>
      </form>
      <p class="tool-note">Историческая проверка показывает результат до торговых расходов, не фактическую доходность.</p>
      <p id="tpProStatus" class="tool-status" role="status"></p><div id="tpProResult"></div>
    </div>
  </details></div>`;

  const $=id=>content.querySelector("#"+id), venue=$("tpVenue"), style=$("tpStyle"), rr=$("tpRR"), mode=$("tpMode");
  const out=$("tpResult"), proOut=$("tpProResult");
  venue.value=selected.venue;style.value=validStyle;
  if(Number.isFinite(validRR) && validRR>=1 && validRR<=5)rr.value=String(validRR);
  // User-visible stale results are cleared when the requested instrument or settings change.
  function updateControls(){
    const trade=selected&&selected.venue===venue.value;
    $("tpSelection").textContent=trade?"Выбрано: "+labels(metadata,selected):"Выбери точную пару на "+venueText(venue.value)+".";
    $("tpAnalyze").disabled=loading||!trade;
    $("tpBacktest").disabled=!trade;
  }
  function clearResult(){
    result=null;++ticket;++sectionTicket;loading=false;
    out.replaceChildren();proOut.replaceChildren();$("tpProStatus").textContent="";
    $("tpStatus").textContent=selected?"Готово к анализу.":"Сначала выбери пару.";
    updateControls();
  }
  function choosePair(){
    if(!window.MPMarketPicker){
      $("tpStatus").textContent="Каталог ещё загружается. Попробуй снова.";
      return;
    }
    MPMarketPicker.open({route:"/trade-planner",venue:venue.value,onPick(pair,m){
      selected=pair;metadata=m;venue.value=pair.venue;
      clearResult();
    }});
  }
  $("tpPair").onclick=choosePair;
  venue.onchange=()=>{if(selected?.venue!==venue.value){selected=null;metadata=null;}clearResult();};
  style.onchange=()=>{currentStyle=style.value;clearResult();};
  rr.oninput=clearResult;
  let tgTimer, tgSeq=0, tgInFlight=false, tgPolls=0, tgUrl=null, tgExpiry=null;
  if(invite) $("tpToken").value=invite;
  let preference=invite?"pro":q.get("mode");
  function haltTelegramPoll(){
    clearTimeout(tgTimer);tgTimer=null;tgPolls=0;tgSeq++;tgInFlight=false;
  }
  function setMode(view,{replace=false}={}){
    mode.value=view==="pro"?"pro":"free";
    const proView=mode.value==="pro";
    $("tpFreeSlot").hidden=proView;$("tpProView").hidden=!proView;
    (proView?$("tpProManual"):$("tpFreeSlot")).append($("tpManual"));
    $("tpAdvanced").hidden=!proView||!access.pro;
    if(!proView){haltTelegramPoll();stopAlerts();}
    if(replace){
      preference=mode.value;
      const p=new URLSearchParams(location.search);
      p.delete("auto");p.set("mode",mode.value);
      history.replaceState(null,"","/trade-planner?"+p);
    }
    clearResult();
    if(proView&&access.pro)fetchTelegram();
  }
  mode.onchange=()=>setMode(mode.value,{replace:true});
  window.addEventListener("hashchange",()=>{
    const next=takeInvite();
    if(next && !access.pro) {
      $("tpToken").value=next;
      setMode("pro",{replace:true});
    }
  });
  function setAccess(data){
    access={pro:data?.pro===true,enabled:data?.enabled===true};
    $("tpLogout").hidden=!access.pro;
    $("tpAccessForm").hidden=!access.enabled||access.pro;
    $("tpTelegram").hidden=!access.pro;
    $("tpProControls").hidden=!access.pro;
    $("tpAdvanced").hidden=!access.pro||mode.value!=="pro";
    if(!access.pro){
      haltTelegramPoll();stopAlerts();tgUrl=null;tgExpiry=null;
      $("tpTGLink").removeAttribute("href");$("tpTGLink").hidden=true;
    }
    $("tpAccess").textContent=access.pro?"PRO доступен в этой сессии.":
      access.enabled?"Бета без списаний. Введи личный код приглашения. Для повторного входа открой личную ссылку или введи тот же код до окончания его срока.":
      "Доступ PRO сейчас не настроен. Обычный анализ работает без кода.";
  }
  async function getAccess(){
    try{
      setAccess(await api("/api/lab/trade-planner/access"));
      setMode(preference==="pro"||preference!=="free"&&access.pro&&!direct?"pro":"free");
    }catch(e){
      setAccess({});setMode(preference==="pro"?"pro":"free");
      $("tpAccess").textContent="Не удалось проверить PRO. Можно переключиться на обычный анализ.";
    }
  }
  $("tpLogout").onclick=async()=>{
    $("tpLogout").disabled=true;
    try {
      await api("/api/lab/trade-planner/access",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"logout"})});
      location.reload();
    } catch { $("tpAccess").textContent="Не удалось выйти. Попробуй ещё раз."; }
    finally { $("tpLogout").disabled=false; }
  };
  $("tpAccessForm").onsubmit=async e=>{
    e.preventDefault();const field=$("tpToken"),button=e.currentTarget.querySelector("button");
    const token=field.value;field.value="";button.disabled=true;
    try {
      const data=await api("/api/lab/trade-planner/access",{
        method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({token})
      });
      if(data?.pro===true){setAccess({pro:true,enabled:true});setMode("pro",{replace:true});}
      else await getAccess();
    }catch(e){$("tpAccess").textContent="Не удалось активировать PRO. Проверь код или попробуй снова позже.";}
    finally{button.disabled=false;}
  };

  function telegramUrl(value){
    try{
      const u=new URL(value);
      if(u.protocol==="https:"&&u.hostname==="t.me"&&!u.port&&!u.username&&!u.password&&
          /^\/[A-Za-z0-9_]{4,64}$/.test(u.pathname)&&/^[A-Za-z0-9_-]{1,64}$/.test(u.searchParams.get("start")||""))
        return u.href;
    }catch{}
    return null;
  }
  function renderTelegram(d={}){
    const configured=d?.configured===true, ready=configured&&d?.ready!==false,
      linked=d?.linked===true, active=ready&&d?.active===true, pending=d?.pending===true||d?.state==="pending";
    const state=$("tpTGStatus"), details=$("tpTGDetails"), anchor=$("tpTGLink");
    if(linked||!configured||d.state==="expired"){tgUrl=null;tgExpiry=null;}
    if(d?.url){
      tgUrl=telegramUrl(d.url);
      const linkExpiry=d.linkExpiresAt??d.expiresAt;
      const expiry=typeof linkExpiry==="number"?(linkExpiry>=1e12?linkExpiry:linkExpiry*1000):Date.parse(linkExpiry);
      tgExpiry=Number.isFinite(expiry)?expiry:null;
    }
    if(tgExpiry!==null&&tgExpiry<=Date.now()){tgUrl=null;tgExpiry=null;}
    $("tpTGConnect").hidden=!ready||linked||!!tgUrl;
    $("tpTGDisconnect").hidden=!linked;
    $("tpTGRefresh").hidden=!configured||active;
    if(tgUrl&&!linked&&ready){
      anchor.href=tgUrl;anchor.hidden=false;
    }else{anchor.removeAttribute("href");anchor.hidden=true;}
    state.textContent=!configured?"Отправка в Telegram пока не настроена.":
      !ready?(linked?"Telegram подключён, но отправка сейчас недоступна.":"Telegram настроен, но подключение сейчас недоступно."):
      linked ? (active?"Telegram подключён. Оповещения включены.":"Telegram подключён. Активная отправка не подтверждена.") :
      tgUrl?"Открой бота в Telegram и нажми Start. Связь проверится автоматически.":
      pending?"Подключение незавершено. Если ссылка потерялась, можно начать заново.":"Telegram не подключён.";
    const facts=[];
    if(tgExpiry&&tgUrl)facts.push("Ссылка до "+date(tgExpiry));
    if(Array.isArray(d.markets)&&d.markets.length)facts.push("Охват: "+d.markets.slice(0,12).map(v=>typeof v==="string"&&MPNav.catalogVenues.includes(v)?venueText(v):stringify(v)).filter(Boolean).join(", "));
    if(typeof d.reason==="string")facts.push(d.reason);
    details.textContent=facts.join(" · ");
  }
  async function fetchTelegram(action){
    if(mode.value!=="pro"||!access.pro||tgInFlight)return;
    const seq=++tgSeq;tgInFlight=true;clearTimeout(tgTimer);tgTimer=null;
    if(action==="disconnect"||action==="connect")tgPolls=0;
    const ids=["tpTGConnect","tpTGRefresh","tpTGDisconnect"];
    ids.forEach(id=>{$(id).disabled=true;});
    if(action)$("tpTGStatus").textContent=action==="connect"?"Готовим защищённую ссылку…":"Отключаем оповещения…";
    try{
      const d=await api("/api/lab/trade-planner/telegram",action?{
        method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action})
      }:undefined);
      if(seq!==tgSeq)return;
      if(action==="disconnect"){tgUrl=null;tgExpiry=null;}
      renderTelegram(d);
      if(action==="connect"&&tgUrl)tgPolls=8;
      if(!action&&d.linked)tgPolls=0;
      if(tgPolls>0&&!document.hidden)tgTimer=setTimeout(()=>{tgPolls--;fetchTelegram();},5000);
    }catch(e){
      if(seq!==tgSeq)return;
      $("tpTGStatus").textContent="Не удалось проверить Telegram: "+e.message;
      $("tpTGRefresh").hidden=false;
    }finally{
      if(seq===tgSeq){tgInFlight=false;ids.forEach(id=>{$(id).disabled=false;});}
    }
  }
  $("tpTGConnect").onclick=()=>fetchTelegram("connect");
  $("tpTGDisconnect").onclick=()=>fetchTelegram("disconnect");
  $("tpTGRefresh").onclick=()=>fetchTelegram();
  document.addEventListener("visibilitychange",()=>{
    if(!document.hidden&&tgPolls>0&&mode.value==="pro")fetchTelegram();
  });
  addEventListener("pagehide",haltTelegramPoll);

  function renderLinks(pair,tf){
    return '<div class="tool-toolbar">'+[
      ["/charts","График"],["/structure","Smart Money"],["/liquidity","Стакан"],["/orderflow","Поток сделок"],
      ["/algo-radar","Algo Radar"],["/risk","Риск"],["/trade-check","Проверка исполнения"],
    ].map(([path,label])=>action(path,pair,label,{timeframe:tf})).join("")+"</div>";
  }
  function chartLink(pair,a,index,scenario){
    const tf=chartFrame(scenario||a,currentStyle);
    return '<a class="btn ghost" href="'+esc(MPNav.pairHref("/charts",pair,{
      timeframe:tf,planner:"1",...(Number.isInteger(index)?{planIndex:String(index)}:{})
    }))+'" data-tp-chart>На графике</a>';
  }
  function riskLink(pair,scenario,index){
    return '<a class="btn ghost" href="'+esc(MPNav.pairHref("/risk",pair,{
      timeframe:chartFrame(scenario,currentStyle),planner:"1",planIndex:String(index)
    }))+'" data-tp-chart>Рассчитать риск</a>';
  }
  function renderScenario(s,i,pair,a,pro){
    const heading=s.title||typeText(s.strategy||s.type||s.kind||s.setup);
    const side=sideText(s.direction||s.side);
    const rule=s.rules?.confirmation;
    const condition=s.confirm??s.condition??s.trigger??s.confirmation;
    const entry=Number.isFinite(s.entryLow)&&Number.isFinite(s.entryHigh)?[s.entryLow,s.entryHigh]:s.entryZone??s.entry??s.entryPrice;
    const invalidation=s.invalidation??s.stop??s.stopLoss;
    const targets=list(s.targets??s.takeProfits??s.tp);
    const targetText=targets.map((t,i)=>esc("Цель "+(i+1)+": "+level(t))).join("<br>");
    const reward=s.rr??s.riskReward??s.minRR;
    const blurb=s.explanation??s.summary??s.description;
    return `<section class="tool-panel"><h3>${esc(heading)} · ${esc(side)}</h3>
      ${blurb?"<p>"+esc(stringify(blurb))+"</p>":""}
      <p><strong>Что ждать:</strong> ${esc(stringify(condition)||"—")}</p>
      <p><strong>Область интереса:</strong> ${esc(level(entry))}</p>
      <p><strong>Где сценарий отменяется:</strong> ${esc(level(invalidation))}</p>
      ${Number.isFinite(s.stop)?"<p><strong>Уровень стопа:</strong> "+esc(num(s.stop))+"</p>":""}
      ${targetText?"<p>"+targetText+"</p>":""}
      ${Number.isFinite(reward)?"<p><strong>Цель / риск:</strong> "+esc(num(reward,2))+" до расходов</p>":""}
      ${s.expiresAt?"<p class='tool-note'>Если условие не выполнится, сценарий истекает "+esc(date(s.expiresAt))+".</p>":""}
      ${pro?renderEvidence(s,rule):textList(reasons(s.reasons).slice(0,2))}
      <div class="tool-toolbar">${chartLink(pair,a,i,s)}${riskLink(pair,s,i)}</div></section>`;
  }
  function renderEvidence(s,rule){
    const lines=[...reasons(s.confirmations),...reasons(s.evidence),...reasons(s.risks),...reasons(s.reasons)];
    const targetProof=list(s.targets).flatMap(t=>t&&typeof t==="object" ? reasons(t.source??t.reason??t.type) : []);
    const quality=Number.isFinite(s.quality)?"<p>Качество условий: "+num(s.quality,1)+"/100. Это не вероятность исполнения или успеха.</p>":"";
    const formal=rule?.level&&["closeAbove","closeBelow"].includes(rule.kind) ?
      "<p>Формальная проверка: закрытие "+(rule.kind==="closeAbove"?"выше ":"ниже ")+num(rule.level)+
      (rule.requiresTouch?", после касания зоны":"")+(rule.requiresRetest?", с ретестом":"")+".</p>":"";
    const names={structure:"Структура",mtf:"Таймфреймы",poi:"Зона интереса",liquidity:"Структурная ликвидность",volume:"Объём",flow:"Поток сделок",algo:"Algo Radar",derivatives:"Деривативы"};
    const breakdown=Object.entries(s.qualityBreakdown||{}).filter(([k,v])=>names[k]&&Number.isFinite(v))
      .map(([k,v])=>row([esc(names[k]),num(v,0)+"/"+num(s.qualityWeights?.[k],0)]));
    return lines.length||targetProof.length||quality||formal ? "<details><summary>На чём основан сценарий</summary>"+
      quality+formal+(breakdown.length?table(["Фактор","Баллы"],breakdown):"")+textList([...lines,...targetProof])+"</details>":"";
  }
  function renderTechnical(d,pair){
    const a=d.analysis||{}, zones=list(a.zones).slice(0,20), f=list(a.frames);
    const frameTable=f.length?table(["Таймфрейм","Роль / состояние","Последние данные"],f.map(frame=>row([
      esc(frame?.timeframe??frame?.tf??frame?.id??(typeof frame==="string"?frame:null)),
      esc(({bull:"Восходящий",bear:"Нисходящий",neutral:"Нейтральный"})[frame?.trend]??frame?.status??"—"),
      esc(date(frame?.asOf??frame?.time??frame?.lastTime??frame?.latest))+
      (frame?.issues?.length?"<br>"+esc(frame.issues.join(" · ")):"")
    ]))):"";
    const zonesTable=zones.length?table(["Тип зоны","Уровень","Таймфрейм","Источник"],zones.map(z=>row([
      esc(z.kind??z.type??z.label),esc(level(z)),esc(z.timeframe??z.tf),esc(stringify(z.reason??z.source))
    ]))):"";
    const c=d.context||{}, scores=a.scores||{}, oi=c.derivatives||{}, liq=c.liquidations||{};
    const liquidations=(side,title)=> Number.isFinite(liq[side+"Base"])
      ? [title+" ("+(liq.baseUnit||"базовый актив")+")",liq[side+"Base"]]
      : Number.isFinite(liq[side+"Contracts"]) ? [title+" (контракты)",liq[side+"Contracts"]]
      : [title+(liq.quoteUnit?" ("+liq.quoteUnit+")":""),liq[side+"Quote"]];
    const measures=[
      ["Дельта недавних сделок в котировке",c.flow?.deltaQuote],["Спред L2, б.п.",c.depth?.spreadBps],
      ["Дисбаланс L2, %",c.depth?.imbalance==null?null:c.depth.imbalance*100],
      ["Фандинг, %",oi.fundingPercent],["Открытый интерес ("+(oi.openInterestUnit||"базовый актив")+")",oi.openInterestBase],
      ["Открытый интерес ("+(oi.openInterestNativeUnit==="contracts"?"контракты":"единицы биржи")+")",oi.openInterestNative],
      ["Открытый интерес ("+(oi.openInterestQuoteUnit||"денежный номинал")+")",oi.openInterestQuote],
      ...(liq.interval?[liquidations("long","Ликвидации лонгов · "+liq.interval),liquidations("short","Ликвидации шортов · "+liq.interval)]:[]),
      ["Корреляция с BTC",c.btc?.correlation],["Относительная сила к BTC, п.п.",c.btc?.relativeStrengthPct],
      ["Реализованная волатильность, % на свечу",c.volatility?.realizedPct],
      ["Объём к обычному, ×",scores.relativeVolume]
    ].filter(([,n])=>Number.isFinite(n)).map(([k,v])=>row([esc(k),num(v,5)]));
    return "<details class='tool-panel'><summary>Технические детали и источники</summary>"+frameTable+zonesTable+
      (measures.length?"<h3>Дополнительные наблюдения</h3>"+table(["Показатель","Значение"],measures):"")+renderSources(d)+
      "<p class='tool-note'>Индикаторы относятся к выбранному рынку. Недоступные данные не заменяются нулём и не предполагаются подтверждёнными.</p></details>";
  }
  function renderSources(d){
    const sources=list(d.sources);
    if(!sources.length)return "";
    const sourceStatus={ok:"Есть данные",stale:"Устарели",insufficient:"Недостаточно данных",
      unobserved:"Нет источника наблюдений",partial:"Частичные данные",unavailable:"Недоступно",not_applicable:"Не относится к этому рынку"};
    return table(["Источник","Покрытие","Время / причина"],sources.map(s=>row([
      esc(s?.label??s?.source??s?.name??s?.venue??s?.id??(typeof s==="string"?s:null)),
      esc(sourceStatus[s?.status]??s?.status),
      esc([s?.asOf?date(s.asOf):null,s?.reason].filter(Boolean).join(" · "))
    ])));
  }
  function render(d,pair,wantsPro){
    const a=d.analysis||{};
    const planStatus=a.status||"no-data", pass=planStatus==="setup";
    const scenarios=pass?list(a.scenarios).filter(s=>s&&typeof s==="object").slice(0,8):[];
    const pro=wantsPro && access.pro && d.tier!=="free";
    const tf=chartFrame(a,currentStyle);
    $("tpStatus").textContent=statusText(planStatus)+" · "+labels(d.market,pair)+" · "+styleText(currentStyle)+" · "+date(a.asOf);
    const notes=[...reasons(a.reasons),...reasons(a.warnings),...reasons(d.warnings),...reasons(d.tracking?.reason)].slice(0,12);
    const checks=list(a.diagnostics).filter(x=>x?.label&&x?.reason);
    const checkStatus={setup:"Подходит",watch:"Ждём подтверждения","no-setup":"Условия не выполнены","no-data":"Не хватает данных"};
    const checksPanel=checks.length?"<details class='tool-panel'"+(scenarios.length?"":" open")+
      "><summary>Что проверил планировщик · "+checks.length+"</summary>"+
      table(["Стратегия","Результат","Почему"],checks.map(x=>row([
        esc(x.label),esc(checkStatus[x.status]??statusText(x.status)),esc(x.reason)
      ])))+"</details>":"";
    const basicZones=list(a.zones).slice(0,5);
    const basicZonePanel=basicZones.length ? "<section class='tool-panel'><h3>Ближайшие зоны</h3>"+table(
      ["Зона","Границы","Свечи","Статус"],
      basicZones.map(z=>row([esc(z.type),esc(level(z)),esc(z.timeframe),esc(zoneStatus(z.status))]))
    )+"</section>" : "";
    out.innerHTML='<section class="tool-panel"><h2>'+esc(labels(d.market,pair))+'</h2>'+
      (scenarios.length?"<p>Это варианты «если → то». Пока условие не выполнено, это не вход в сделку.</p>":
      "<p>"+esc(planStatus==="no-data"?"Нет проверенных данных для построения сценария.":"На выбранных условиях сигнала нет. Не нужно открывать сделку только ради сделки.")+"</p>")+
      textList(notes)+renderLinks(pair,tf)+(scenarios.length||basicZones.length?'<div class="tool-toolbar">'+chartLink(pair,a)+"</div>":"")+
      '</section>'+scenarios.map((s,i)=>renderScenario(s,i,pair,a,pro)).join("")+checksPanel+
      (pro?renderTechnical(d,pair):basicZonePanel+
        "<details class='tool-panel'><summary>Источники и доступность данных</summary>"+renderSources(d)+"</details>");
  }

  function queryBase(){
    return {venue:venue.value,...(selected?{product:selected.product}:{}),style:style.value,minRR:rr.value};
  }
  $("tpForm").onsubmit=async e=>{
    e.preventDefault();if(!selected || selected.venue!==venue.value || loading)return;
    const at=++ticket,pair={...selected},view=mode.value==="pro"&&access.pro?"pro":"free";
    loading=true;out.replaceChildren();result=null;updateControls();
    $("tpStatus").textContent="Проверяем свечи и условия выбранной пары…";
    const params=new URLSearchParams({...queryBase(),mode:view});
    const urlParams=new URLSearchParams(params);
    history.replaceState(null,"","/trade-planner?"+urlParams);
    try{
      const d=await api("/api/lab/trade-planner?"+params);
      if(at!==ticket)return;
      result={data:d,pair,market:{...d.market,...pair}};
      render(d,pair,view==="pro");
    }catch(e){if(at===ticket)$("tpStatus").textContent="Анализ недоступен: "+e.message;}
    finally{if(at===ticket){loading=false;updateControls();}}
  };
  out.addEventListener("click",e=>{
    if(e.target.closest("[data-tp-chart]") && result){
      try {sessionStorage.setItem("mp-planner-chart",JSON.stringify({
        market:result.market,analysis:result.data.analysis
      }));}catch{}
    }
  });

  function proParams(kind){
    const params=queryBase();
    if(kind==="opportunities"){
      delete params.product;
      params.direction=$("tpScanSide").value;
      params.strategy=$("tpScanStrategy").value.trim();
      params.minQuality=$("tpScanQuality").value;
      params.minVolume=$("tpScanVolume").value;
    }
    return new URLSearchParams(params);
  }
  async function loadPro(kind){
    if(!access.pro)return;
    const at=++sectionTicket;
    $("tpProStatus").textContent="Загружаем данные PRO…";proOut.replaceChildren();
    try {
      const d=await api("/api/lab/trade-planner/"+kind+(kind==="track"?"":"?"+proParams(kind)));
      if(at!==sectionTicket)return;
      $("tpProStatus").textContent=d.status==="busy"?"Сервис занят; попробуй позже.":
        d.status==="insufficient_history"||d.status==="no_executed_trades"||d.status==="no-data" ?
        statusText(d.status)+".":"Данные получены.";
      if(kind==="track")renderTracker(d);
      else if(kind==="opportunities")renderOpportunities(d);
      else renderBacktest(d);
    }catch(e){if(at===sectionTicket)$("tpProStatus").textContent="PRO: "+e.message;}
  }
  $("tpTrack").onclick=()=>loadPro("track");
  $("tpScanForm").onsubmit=e=>{e.preventDefault();if($("tpForm").checkValidity()||!selected)loadPro("opportunities");};
  $("tpBacktestForm").onsubmit=e=>{e.preventDefault();if(selected)loadPro("backtest");};

  function renderTracker(d){
    const rows=list(d.rows);
    proOut.innerHTML="<h3>Журнал наблюдения</h3>"+(!rows.length?"<p>В этой сессии ещё нет сценариев, принятых на наблюдение.</p>":"")+table(["Рынок","Сценарий","Состояние","Проверен","Основание"],rows.map(r=>row([
      esc(labels(r.market,r.market)),esc(sideText(r.scenario?.direction??r.scenario?.side)+" · "+typeText(r.scenario?.strategy??r.scenario?.type??r.scenario?.kind)),
      esc(statusText(r.status))+(r.verifiedStatus&&r.verifiedStatus!==r.status?"<br>Последний проверенный: "+esc(statusText(r.verifiedStatus)):""),
      esc(date(r.checkedAt??r.lastCandle)),esc(stringify(r.reason))
    ])))+"<p class='tool-note'>Разметка основана на наблюдаемых свечах. Она не подтверждает, что была открыта сделка.</p>";
  }
  function renderOpportunities(d){
    const rows=list(d.rows);
    const checked=d.checked??d.checkedCount??null, universe=d.universe??d.candidates??null;
    proOut.innerHTML="<h3>Подходящие сценарии</h3>"+(checked!==null?"<p>Данных хватило по "+esc(d.available??checked)+
      " из "+esc(checked)+" проверенных рынков. Всего в каталоге: "+esc(universe)+".</p>":"")+
      textList(d.warning??d.warnings)+(rows.length?table(["Рынок","Сценарий","Область входа","Стоп / первая цель","Цель / риск",""],rows.map(r=>{
        const market=r.market||{}, pair=MPNav.pair(market.venue,market.product);
        const s=r.scenario||{};
        return row([esc(labels(market,pair)),esc(sideText(s.direction??s.side)+" · "+typeText(s.strategy??s.type??s.kind)),
          esc(level([s.entryLow,s.entryHigh])),esc(num(s.stop)+" / "+level(s.targets?.[0])),
          esc(num(s.rr??s.riskReward,2)),pair?action("/trade-planner",pair,"Проверить пару",{style:style.value,minRR:rr.value,mode:"pro",auto:"1"}):"—"]);
      })):"")+"<p class='tool-note'>Это ограниченная выборка, не рейтинг всего рынка. Отсутствие результата не означает отсутствие движения.</p>";
  }
  function renderBacktest(d){
    const c=d.coverage||{};
    proOut.innerHTML="<h3>Историческая проверка</h3>"+
      "<p>"+esc(d.status==="ok"?"Есть завершённые модельные сделки":statusText(d.status))+".</p>"+
      "<p class='tool-note'>Период: "+esc(date(c.from))+" – "+esc(date(c.to))+" · проверено свечей: "+esc(c.evaluatedBars)+". "+
      "Результат до торговых расходов.</p>"+
      table(["Сценарий","Завершено","Пропуски / незакрыто","Плюс / минус","Profit factor","Средний R","Просадка R","Цель"],list(d.strategies).map(r=>row([
        esc(typeText(r.id)),esc(r.completed),esc((r.skipped??"—")+" / "+(r.unclosed??"—")),esc((r.wins??"—")+" / "+(r.losses??"—")),
        num(r.profitFactor,3),num(r.expectancyR,3),num(r.maxDrawdownR,3),
        r.takeProfitHitRate==null?"—":num(r.takeProfitHitRate*100,2)+"%"
      ])))+"<p class='tool-note'>"+esc(stringify(d.method))+" Результат на прошлом не обещает результата в будущем.</p>"+textList(d.unsupported);
  }
  let alertTimer, alertPending=false, browserAlerts=false, alertStarted=0, lastAlert=0;
  const seenEvents=new Set();
  const notifyStatuses=new Set(["TRIGGERED","ACTIVE","STOP HIT","INVALIDATED","EXPIRED","TP1","TP2","TP3"]);
  function stopAlerts(){
    clearInterval(alertTimer);alertTimer=null;alertStarted=0;lastAlert=0;seenEvents.clear();
    $("tpAlertsLocal").checked=false;browserAlerts=false;
  }
  async function pollAlerts(){
    if(!access.pro||!alertStarted||document.hidden||alertPending)return;
    alertPending=true;
    const started=alertStarted;
    try {
      const d=await api("/api/lab/trade-planner/track");
      if(started!==alertStarted)return;
      const fresh=[];
      for(const r of list(d.rows))for(const x of list(r.events)){
        const t=typeof x?.time==="number"?(x.time>=1e12?x.time:x.time*1000):Date.parse(x?.time);
        if(!r.id||!notifyStatuses.has(x.status)||!(t>=started))continue;
        const key=r.id+"/"+x.status+"/"+t;
        if(seenEvents.has(key))continue;
        seenEvents.add(key);
        while(seenEvents.size>120)seenEvents.delete(seenEvents.values().next().value);
        fresh.push({status:x.status,time:t,market:r.market});
      }
      if(!fresh.length||Date.now()-lastAlert<45000)return;
      lastAlert=Date.now();
      fresh.sort((a,b)=>b.time-a.time);
      const top=fresh[0];
      const notice=labels(top.market,top.market)+" · "+statusText(top.status)+(fresh.length>1?" · ещё "+(fresh.length-1):"");
      $("tpAlert").textContent=notice;
      if(browserAlerts&&window.Notification?.permission==="granted"){
        try{new Notification("Market Pulse · наблюдение",{body:notice,tag:"mp-trade-planner"});}catch{}
      }
    }catch{}
    finally{alertPending=false;}
  }
  function startAlerts(){
    if(!access.pro||alertTimer)return;
    alertStarted=Date.now();seenEvents.clear();
    alertTimer=setInterval(pollAlerts,30000);
    $("tpAlert").textContent="Новые события будут показаны, пока эта вкладка открыта и видима.";
  }
  $("tpAlertsLocal").onchange=()=>{
    if($("tpAlertsLocal").checked)startAlerts();
    else {stopAlerts();$("tpAlert").textContent="Оповещения в этой вкладке отключены.";}
  };
  $("tpAlertsBrowser").onclick=async()=>{
    if(!access.pro)return;
    if(!window.Notification){$("tpAlert").textContent="Системные уведомления не поддерживаются. Можно включить сообщения во вкладке.";return;}
    let permission=Notification.permission;
    if(permission==="default")try{permission=await Notification.requestPermission();}catch{}
    browserAlerts=permission==="granted";
    if(!browserAlerts){$("tpAlert").textContent="Браузер не разрешил системные уведомления. Можно включить сообщения во вкладке.";return;}
    $("tpAlertsLocal").checked=true;startAlerts();$("tpAlert").textContent="Уведомления браузера включены для этой вкладки.";
  };
  document.addEventListener("visibilitychange",pollAlerts);
  addEventListener("pagehide",stopAlerts);
  clearResult();
  await getAccess();
  if(q.get("auto")==="1"&&direct&&(mode.value==="free"||access.pro)){
    if(mode.value==="pro")$("tpAdvanced").open=true;
    $("tpForm").requestSubmit();
  }
}
