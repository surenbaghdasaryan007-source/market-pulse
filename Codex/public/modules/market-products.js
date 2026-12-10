import {api,content,esc,fmt,store} from "/workbench.js";

const root="/api/lab/trade-planner/products/";
const names={"binance:spot":"Binance Spot","bingx:spot":"BingX Spot"};
const date=t=>new Date(t).toLocaleString("ru-RU",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"});
const pct=n=>n==null?"нет данных":(n>0?"+":"")+fmt(n,2)+"%";
const $=id=>document.getElementById(id);
const opts=(items,current)=>items.map(([v,text])=>`<option value="${esc(v)}" ${v===current?"selected":""}>${esc(text)}</option>`).join("");
const jsonPost=body=>({method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
const venues=s=>`<label>Где искать объём <select name="source">${opts(Object.entries(names),s.source)}</select></label>
  <label>Где смотреть реакцию <select name="target">${opts(Object.entries(names),s.target)}</select></label>`;
function pairSelectors(form){
  for(const k of ["source","target"])form.elements[k].onchange=()=>{
    const other=k==="source"?"target":"source";
    form.elements[other].value=Object.keys(names).find(v=>v!==form.elements[k].value);
  };
}
function links(m,time){
  const a=new URLSearchParams({venue:m.source,product:m.sourceProduct,timeframe:"1m"});
  if(time)a.set("eventTime",time);
  const b=new URLSearchParams({venue:m.source,product:m.sourceProduct,compareVenue:m.target,compareProduct:m.targetProduct});
  return `<div class="tool-toolbar"><a href="/charts?${esc(a)}">Открыть график</a><a class="btn" href="/trade-check?${esc(b)}">Стоимость входа сейчас</a></div><small>Расчёт по текущим стаканам.</small>`;
}
function coverage(c,total){
  const age=c.last?Math.max(0,Math.floor((Date.now()-c.last-60000)/60000)):null;
  return [c.count+" из "+total+" закрытых минут",c.error?"биржа не ответила на часть запроса":"",
    age===null?"нет свечей":age>=3?"данные устарели · "+age+" мин":"последнее закрытие "+age+" мин назад"].filter(Boolean).join(" · ");
}
function eventLine(e,m,books){
  const outcomes=e.reaction.map(h=>h.minutes+" мин: "+(h.status==="ok"?pct(h.change):h.status==="pending"?(h.minutes===1?"1 минута ещё не прошла":h.minutes+" минут ещё не прошло"):"нет данных")).join(" · ");
  const labels={missing:"нет снимка",unknown:"архив недоступен",observed:"есть снимок"};
  return `<article class="tool-panel"><strong>${date(e.time)} · ${names[m.source]}</strong>
    <p>${fmt(e.volume,0)} USDT · ${fmt(e.ratio,1)}× обычного объёма · цена ${pct(e.change)}</p>
    <p>${names[m.target]} за ту же минуту: ${pct(e.peerChange)}. После закрытия минуты всплеска: ${outcomes}.</p>
    ${books?`<p>Стаканы в минуту всплеска: ${names[m.source]} — ${labels[e.books[0]]}, ${names[m.target]} — ${labels[e.books[1]]}.</p>`:""}
    ${links(m,e.time)}</article>`;
}
function result(m,day){
  const events=day?m.events:m.events.slice(0,1);
  const empty=m.sourceCoverage.error||m.targetCoverage.error?"Биржа не ответила полностью. Есть пропуски в проверке.":
    m.sourceCoverage.last&&Date.now()-m.sourceCoverage.last>4*60000?"Данные устарели.":
    !m.eligible?"Недостаточно закрытых минут для проверки.":"В проверенных минутах всплеска по заданным условиям нет.";
  return `<section class="tool-panel"><h2>${esc(m.base)}/USDT</h2><p>${date(m.start)} — ${date(m.end)} · проверено на всплеск ${m.eligible}/${m.minutes} минут.</p>
    <p>${names[m.source]}: ${coverage(m.sourceCoverage,m.minutes)}<br>${names[m.target]}: ${coverage(m.targetCoverage,m.minutes)}</p>
    ${events.length?events.map(e=>eventLine(e,m,day)).join(""):`<p>${empty}</p>${links(m)}`}</section>`;
}
export function quick(){
  const old=store.get("quick-volume",{})||{};
  content.innerHTML=`<section class="tool-panel"><h2>Найти объём</h2><form id="quickForm" class="tool-toolbar">
    <label>Пара <select name="base">${opts(["ZEC","BTC","ETH"].map(b=>[b,b+"/USDT"]),old.base||"ZEC")}</select></label>
    ${venues({source:old.source||"binance:spot",target:old.target||"bingx:spot"})}<button class="btn">Проверить последний час</button></form>
    <p>Ищем рост от 0,8% за минуту при обороте от 25 000 USDT и объёме от 3× медианы предыдущих 20 минут.</p>
    <a href="/volume-bridge">Другие пары и биржи</a></section><p id="quickStatus" role="status"></p><div id="quickResult"></div>`;
  const form=$("quickForm");pairSelectors(form);
  let ticket=0;
  form.onchange=()=>{ticket++;$("quickResult").replaceChildren();$("quickStatus").textContent="";form.querySelector("button").disabled=false;};
  form.onsubmit=async e=>{
    e.preventDefault();const seq=++ticket,params=new URLSearchParams(new FormData(form)),button=form.querySelector("button");
    store.set("quick-volume",Object.fromEntries(params));button.disabled=true;$("quickStatus").textContent="Проверяем закрытые минуты двух бирж…";$("quickResult").replaceChildren();
    try{const m=await api(root+"quick?"+params);if(seq===ticket){$("quickResult").innerHTML=result(m,false);$("quickStatus").textContent="";}}
    catch(err){if(seq===ticket)$("quickStatus").textContent=err.message;}
    finally{if(seq===ticket)button.disabled=false;}
  };
}

export async function signIn(reload){
  const hash=new URLSearchParams(location.hash.slice(1));
  const token=hash.get("invite");
  if(token)history.replaceState(null,"",location.pathname+location.search);
  $("productLogin").innerHTML=`<details ${token?"open":""}><summary>Вход по личному приглашению</summary>
    <form id="productCode" class="tool-toolbar"><label>Личный код <input name="token" type="password" required maxlength="400" autocomplete="off"></label><button>Войти</button></form></details><p role="status" id="loginMessage"></p>`;
  const login=async value=>{
    try{await api("/api/lab/trade-planner/access",jsonPost({token:value}));$("productCode").reset();$("productCode").closest("details").open=false;$("loginMessage").textContent="Вход выполнен.";await reload();}
    catch(err){$("loginMessage").textContent=err.message;}
  };
  $("productCode").onsubmit=e=>{e.preventDefault();login(e.currentTarget.elements.token.value);};
  addEventListener("hashchange",()=>{
    const next=new URLSearchParams(location.hash.slice(1)).get("invite");
    if(next){history.replaceState(null,"",location.pathname+location.search);login(next);}
  });
  if(token)await login(token);else await reload();
}
export async function markets(){
  content.innerHTML=`<section class="tool-panel" aria-labelledby="missedTitle"><h2 id="missedTitle">Что я пропустил?</h2>
    <div id="marketDigest">Загружаем сохранённые пары…</div></section>
    <section class="tool-panel"><div id="productLogin"></div><div id="marketForm"></div><p id="marketStatus" role="status"></p></section>
    <details id="marketDay" class="tool-panel" hidden><summary>История за 24 часа</summary><div id="marketHistory"></div></details>`;
  const draft=new URLSearchParams(location.search);
  let generation=0,historyLoaded=false;
  const day=$("marketDay"),digest=$("marketDigest");
  async function showHistory(){
    if(!day.open||historyLoaded)return;
    historyLoaded=true;
    const seq=generation;
    $("marketHistory").textContent="Загружаем историю…";
    try{
      const data=await api(root+"history");
      if(seq===generation)$("marketHistory").innerHTML=data.markets.map(m=>result(m,true)).join("");
    }catch(e){
      if(seq===generation){historyLoaded=false;$("marketHistory").textContent=e.message;}
    }
  }
  day.ontoggle=showHistory;
  async function showDigest(saved){
    const seq=++generation,s=saved.profile;
    day.open=false;day.hidden=!s;historyLoaded=false;$("marketHistory").replaceChildren();
    if(!s){digest.textContent="Сохрани связку, чтобы при следующем визите увидеть события по своим парам.";return;}
    const key=["visit",saved.visitScope,s.source,s.target,[...s.bases].sort().join(","),s.threshold].join("/");
    const since=store.get(key,null);
    function remember(at){
      try{store.set(key,Math.max(store.get(key,0)||0,at));return true;}catch{return false;}
    }
    if(!Number.isSafeInteger(since)||since<=0||since>saved.asOf){
      digest.textContent=remember(saved.asOf)?"Начинаем наблюдение. Здесь появятся всплески после этого визита.":"Браузер не сохраняет время визита. История за сутки доступна ниже.";
      return;
    }
    async function refresh(){
      digest.textContent="Проверяем закрытые минуты с прошлого визита…";
      try{
        const d={events:[],incomplete:false,failed:false};
        let before=null;
        do{
          const params=new URLSearchParams({since});
          if(before)params.set("before",before);
          const page=await api(root+"digest?"+params);
          if(seq!==generation)return;
          d.end??=page.end;
          d.events.push(...page.events.slice(0,3-d.events.length));
          d.incomplete||=page.incomplete;d.failed||=page.failed;
          before=page.nextBefore;
          if(before&&d.events.length<3&&!d.failed)
            digest.textContent="Проверяем более ранние минуты до "+date(before)+"…";
        }while(before&&d.events.length<3&&!d.failed);
        const cards=d.events.map(e=>{
          const href="/charts?"+new URLSearchParams({venue:e.source,product:e.sourceProduct,timeframe:"1m",eventTime:e.time});
          const horizons=e.reaction.map(h=>{
            if(h.status==="pending")return h.minutes===1?"1 минута ещё не прошла":h.minutes+" минут ещё не прошло";
            return h.minutes+" мин · "+(h.status==="ok"?pct(h.change):"нет данных");
          });
          return `<a class="missed-event" href="${esc(href)}"><strong>${esc(e.base)}/USDT · ${names[e.source]}</strong>
            <time datetime="${new Date(e.time).toISOString()}">${date(e.time)}</time>
            <span>Объём ${fmt(e.ratio,1)}× медианы предыдущих 20 минут</span>
            <span>${names[e.target]} после закрытия минуты</span><b>${horizons.join(" · ")}</b></a>`;
        });
        digest.innerHTML=`<p>С ${date(since)} · время на этом устройстве</p>`+cards.join("")+
          (cards.length?"":`<p>${d.failed?"Биржа не ответила полностью.":d.incomplete?"В доступных минутах событий нет.":"Новых всплесков по сохранённым парам нет."}</p>`)+
          (d.incomplete?"<p>Часть минут · нет данных.</p>":"")+'<button type="button">Обновить</button>';
        if(!d.failed&&!remember(d.end))digest.insertAdjacentText("beforeend"," Браузер не сохранил время визита.");
      }catch(e){
        if(seq!==generation)return;
        digest.textContent=e.message+" ";
        digest.append(document.createElement("button"));digest.lastChild.textContent="Повторить";
      }
      digest.querySelector("button").onclick=refresh;
    }
    await refresh();
  }
  await signIn(async()=>{
    generation++;day.hidden=true;digest.textContent="Загружаем сохранённые пары…";$("marketForm").replaceChildren();$("marketHistory").replaceChildren();
    try{
      const [catalog,saved]=await Promise.all([api(root+"catalog"),api(root+"profile")]);
      const source=draft.get("source"),target=draft.get("target"),base=draft.get("base");
      const fromCheck=Object.hasOwn(catalog.names,source)&&Object.hasOwn(catalog.names,target)&&source!==target&&catalog.bases.includes(base);
      let s=saved.profile||catalog.defaults;
      if(fromCheck){
        const same=saved.profile&&s.source===source&&s.target===target;
        s={source,target,bases:same?[...new Set([...s.bases,base])]:[base],threshold:s.threshold};
      }
      $("marketStatus").textContent="";
      $("marketForm").innerHTML=`<form id="marketsForm">${fromCheck?`<p id="draftMarket">Из Trade Check: ${base}/USDT · ${names[source]} → ${names[target]}. ${saved.profile&&saved.profile.source!==source?"При сохранении эта связка заменит предыдущую.":""}</p>`:""}<div class="tool-toolbar">${venues(s)}</div><fieldset><legend>Пары к USDT</legend>
        ${catalog.bases.map(b=>`<label><input type="checkbox" name="base" value="${b}" ${s.bases.includes(b)?"checked":""}> ${b}</label>`).join(" ")}</fieldset>
        <div class="tool-toolbar"><label>Порог объёма, × к медиане <input type="number" name="threshold" value="${s.threshold}" min="2" max="100" required></label>
        <button class="btn">Сохранить связку</button></div></form>
        <p>Рост цены от 0,8% и оборот от 25 000 USDT за минуту. ${saved.storage==="account"?"Связка хранится в учётной записи.":"Связка сохраняется в этом браузере для твоей учётной записи."}</p>`;
      const form=$("marketsForm");pairSelectors(form);
      form.onsubmit=async e=>{
        e.preventDefault();const f=new FormData(form),button=form.querySelector("button");button.disabled=true;
        try{await api(root+"profile",jsonPost({source:f.get("source"),target:f.get("target"),bases:f.getAll("base"),threshold:Number(f.get("threshold"))}));
          history.replaceState(null,"","/my-markets");
          $("draftMarket")?.remove();
          for(const k of ["source","target","base"])draft.delete(k);
          await showDigest(await api(root+"profile"));}
        catch(err){$("marketStatus").textContent=err.message;}finally{button.disabled=false;}
      };
      await showDigest(saved);
    }catch(e){digest.textContent="Для персональной истории войди по приглашению."; $("marketStatus").textContent=e.message;}
  });
}
