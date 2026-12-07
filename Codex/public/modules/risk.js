import { api, content, ctx, esc, fmt, store, table, row, script } from "/workbench.js";

const good=n=>Number.isFinite(n)&&n>0;
const pairSafe=(venue,product)=>MPNav.pair(venue,product);
const number=(f,k)=>f.elements[k].value===""?null:Number(f.elements[k].value);

export async function mount() {
  await script("/position-sizing-core.js");
  const key="risk-calculator", stored=store.get(key,{});
  // Old saved examples contained default fees and cross-market amounts.
  const saved=stored?.version===2?stored:{};
  const q=new URLSearchParams(location.search), pair=pairSafe(ctx.venue,ctx.product);
  const exactType=pair ? pair.venue.endsWith(":perp")?"perp":"spot" : null;
  let metadata=null, fromPlan=null, checking=false, dirty=false;
  if(q.get("planner")==="1"&&pair){
    try {
      const pack=JSON.parse(sessionStorage.getItem("mp-planner-chart")||"null"), m=pack?.market;
      const index=Number(q.get("planIndex")??0), s=Number.isSafeInteger(index)&&index>=0?pack?.analysis?.scenarios?.[index]:null;
      const dir=s?.direction==="long"?1:s?.direction==="short"&&exactType==="perp"?-1:0;
      const entry=dir===1?s?.entryHigh:s?.entryLow, stop=s?.stop;
      const targets=Array.isArray(s?.targets)?s.targets.slice(0,3):[];
      if(m?.venue===pair.venue&&m?.product===pair.product&&m.type===exactType&&dir&&targets.length&&
         [entry,stop,...targets].every(good)&&dir*(entry-stop)>0&&targets.every(t=>dir*(t-entry)>0)){
        fromPlan={entry,stop,targets,side:dir===1?"long":"short",base:m.base,quote:m.quote};
      }
    }catch{}
  }
  // Values from the Telegram link are external inputs, not verified fills.
  const linkLevel=k=>{const v=q.get(k);return v&&/^[0-9.]+(?:e[+-]?[0-9]+)?$/i.test(v)&&v.length<=26?Number(v):null;};
  let fromLink=null;
  if(!fromPlan&&pair&&q.get("source")==="telegram") {
    const side=q.get("side"), sign=side==="long"?1:side==="short"&&exactType==="perp"?-1:0;
    const entry=linkLevel("entry"), stop=linkLevel("stop"), target=linkLevel("target");
    if(sign&&[entry,stop,target].every(good)&&sign*(entry-stop)>0&&sign*(target-entry)>0)
      fromLink={side,entry,stop,target};
  }
  const pairKey=pair?pair.venue+"/"+pair.product:"legacy/"+ctx.exchange+"/"+ctx.asset;
  const sameSavedMarket=saved.market===pairKey;
  const levels=fromPlan||fromLink||((sameSavedMarket&&saved.levels)||{});
  const capitalRows=[
    ["balance","Баланс",sameSavedMarket?saved.balance:null],["riskPct","Риск от баланса, %",saved.riskPct],
    ["entry","Цена входа",levels.entry],["stop","Стоп",levels.stop],
    ["target","Цель (необязательно)",fromPlan?.targets[0]??levels.target],
  ];
  const limits=store.get("risk-limits",{daily:200,maxTrade:2})||{};
  const chartHref=pair?MPNav.pairHref("/charts",pair,{timeframe:ctx.timeframe,risk:"1"}):
    "/charts?"+new URLSearchParams({...ctx,symbol:ctx.asset+(ctx.exchange==="kraken"?"USD":"USDT"),risk:"1"});
  content.innerHTML=`<section class="tool-panel"><h2>Калькулятор позиции</h2>
    <p id="riskMarket" class="tool-note"></p>
    ${fromPlan?'<p class="tool-note">Из сценария взяты граница входа с наибольшим риском, стоп и первая цель. Баланс и риск задаёшь ты.</p>':
      fromLink?'<p class="tool-note">Вход, стоп и цель заполнены из ссылки. Сверь уровни и актуальность сценария; баланс и риск задаёшь ты.</p>':
      q.get("planner")==="1"?'<p class="tool-note">Сохранённый сценарий не найден. Можно указать уровни вручную или вернуться к анализу.</p>':""}
    <form id="riskForm" class="tool-form">
      ${exactType?"":'<label>Рынок<select name="market"><option value="spot">Спот</option><option value="perp">Линейные фьючерсы</option></select></label>'}
      <label>Направление<select name="side"><option value="long">Лонг / покупка</option><option value="short">Шорт</option></select></label>
      ${capitalRows.map(([k,title,val])=>`<label><span${k==="balance"?' id="riskBalanceLabel"':""}>${title}</span><input name="${k}" type="number" step="any" min="0" ${k==="riskPct"?'max="100"':""} inputmode="decimal" value="${esc(val??"")}"></label>`).join("")}
      <label id="riskLeverage">Плечо <input name="leverage" type="number" step="any" inputmode="decimal" min="1" value="${esc((sameSavedMarket?saved.leverage:null)??1)}"></label>
      <button type="submit">Рассчитать</button><button type="button" id="riskFromChart">Взять уровни графика</button>
      <a href="${esc(chartHref)}">Установить уровни на графике</a>
    </form>
    <p id="riskMessage" class="tool-status" role="status" aria-live="polite"></p>
  </section><div id="riskResults"></div>
  <p class="tool-note">Расчёт без комиссий, проскальзывания и фандинга. Фактическая маржа и убыток при исполнении могут отличаться. Ликвидация не рассчитывается. Это калькулятор, не ордер.</p>
  <details class="tool-panel"><summary>Лимиты виртуального счёта</summary>
    <div class="tool-toolbar"><label>Дневной лимит, USD <input id="dailyRisk" type="number" min="0" value="${esc(limits.daily??"")}"></label>
      <label>Макс. риск сделки, % <input id="tradeRisk" type="number" min="0" max="100" value="${esc(limits.maxTrade??"")}"></label>
      <button type="button" id="saveRiskLimits">Сохранить лимиты</button></div><div id="riskDashboard"></div>
  </details>`;
  const $=id=>content.querySelector("#"+id), form=$("riskForm"), msg=$("riskMessage"), results=$("riskResults");
  if(form.elements.market)form.elements.market.value=saved.type==="perp"?"perp":"spot";
  form.elements.side.value=(fromPlan?.side??levels.side)==="short"?"short":"long";
  const type=()=>exactType||form.elements.market.value;
  const quote=()=>metadata?.quote||fromPlan?.quote||null, base=()=>metadata?.base||fromPlan?.base||null;
  const showUnit=(n,u,d=9)=>fmt(n,d)+(u?" "+esc(u):"");
  function updateControls(){
    const spot=type()==="spot";
    const short=form.elements.side.querySelector('option[value="short"]');
    short.hidden=spot;short.disabled=spot;
    if(spot)form.elements.side.value="long";
    $("riskLeverage").hidden=spot;form.elements.leverage.disabled=spot;
    $("riskBalanceLabel").textContent="Баланс"+(quote()?", "+quote():" (в валюте котировки)");
    $("riskMarket").textContent=pair ? pair.product+" · "+pair.venue+" · "+(spot?"спот":"линейные фьючерсы"):
      "Выбери точный инструмент в каталоге, чтобы использовать валюту и шаг количества биржи.";
  }
  function dashboard(riskPct){
    const a=store.get("paper-account",{trades:[],positions:[],initial:10000,balance:10000})||{},
      lim=store.get("risk-limits",{daily:200,maxTrade:2})||{},
      today=new Date().toISOString().slice(0,10);
    const day=(a.trades||[]).filter(t=>new Date(t.time)>=new Date(today)).reduce((s,t)=>s+(Number(t.pnl)||0),0);
    const openRisk=(a.positions||[]).reduce((s,p)=>s+(p.stop?Math.abs(p.entry-p.stop)*p.quantity:Infinity),0);
    $("riskDashboard").innerHTML=table(["Показатель","Значение"],[
      ["PnL сегодня, USD",fmt(day)],["Открытый риск",openRisk===Infinity?"Нет ограничения стопом":fmt(openRisk)],
      ["Просадка от старта, %",a.initial>0?fmt(Math.max(0,(a.initial-a.balance)/a.initial*100)):"—"],
      ["Проверка введённого риска",!good(riskPct)?"—":riskPct<=lim.maxTrade?"Соблюдено":"ПРЕВЫШЕНО"],
      ["Дневной лимит",-day<=lim.daily?"Соблюдено":"ПРЕВЫШЕН"],
    ].map(row));
  }
  function render(write=false){
    updateControls();
    const args={balance:number(form,"balance"),riskPct:number(form,"riskPct"),entry:number(form,"entry"),
      stop:number(form,"stop"),target:number(form,"target"),leverage:type()==="spot"?1:number(form,"leverage"),
      market:type(),side:form.elements.side.value,lot:metadata?.lot,multiplier:metadata?.multiplier};
    dashboard(args.riskPct);
    const r=PositionSizingCore.size(args);
    if(!r.ok){
      results.replaceChildren();msg.textContent=write?r.message:"Введи баланс, риск, вход и стоп.";
      return;
    }
    if(write&&!fromPlan&&!fromLink)store.set(key,{version:2,market:pairKey,type:args.market,balance:args.balance,riskPct:args.riskPct,
      leverage:args.leverage,levels:{entry:args.entry,stop:args.stop,target:args.target,side:args.side}});
    const qty=showUnit(r.quantity,base(),12), unit=quote();
    const marketBound=r.bound==="funds"? (type()==="perp"?"Размер ограничен доступной маржой.":"Размер ограничен балансом."):"Размер ограничен заданным риском.";
    const rows=[
      ["Номинал позиции",showUnit(r.notional,unit)],["Для открытия",showUnit(r.margin,unit)+(type()==="perp"?" · начальная маржа":" · стоимость покупки")],
      ["При достижении стопа",showUnit(r.loss,unit)+" · "+fmt(r.riskUsed,4)+"% баланса"],
      ...(r.profit===null?[]:[["При достижении цели",showUnit(r.profit,unit)],["Цель / риск",fmt(r.rr,3)]]),
      ...(r.baseStep&&type()==="perp"&&r.orderQuantity!==null&&metadata.multiplier!==1?
        [["Количество в единицах заявки биржи",fmt(r.orderQuantity,12)]]:[]),
    ];
    const details=r.baseStep?"Количество округлено вниз по шагу биржи: "+showUnit(r.baseStep,base(),12)+".":
      checking?"Пока это теоретический размер: проверяем шаг количества…":"Шаг биржи не подтверждён. Количество теоретическое, без округления.";
    const targets=fromPlan&&fromPlan.targets.length>1?fromPlan.targets.slice(1).map(t=>{
      const each=PositionSizingCore.size({...args,target:t});
      return each.ok?row([fmt(t,12),showUnit(each.profit,unit),fmt(each.rr,3)]):null;
    }).filter(Boolean):[];
    results.innerHTML=`<section class="tool-panel"><h3>Размер позиции: ${qty}</h3>
      <p class="tool-note">${marketBound} ${details}</p>${table(["Показатель","Расчёт"],rows.map(row))}
      ${targets.length?'<details><summary>Другие цели сценария при полном выходе</summary>'+table(["Цена цели","Результат без издержек","Цель / риск"],targets)+"</details>":""}
    </section>`;
    msg.textContent="Расчёт по введённым данным.";
  }
  form.onsubmit=e=>{e.preventDefault();dirty=true;render(true);};
  form.oninput=()=>{
    dirty=true;
    updateControls();
    results.replaceChildren();
    msg.textContent="Параметры изменены. Нажми «Рассчитать».";
  };
  $("riskFromChart").onclick=()=>{
    const l=store.get("chart-risk-levels",{})||{};
    if(l.asset!==ctx.asset||l.exchange!==ctx.exchange||(l.venue||null)!==(ctx.venue||null)){
      msg.textContent="Уровни для этой пары не найдены. Установи их на том же графике.";
      return;
    }
    for(const k of ["entry","stop","target"]){const price=l[k==="target"?"take":k];if(good(price))form.elements[k].value=price;}
    if(type()==="perp"&&good(l.entry)&&good(l.stop))
      form.elements.side.value=l.stop>l.entry?"short":"long";
    dirty=true;render(true);
  };
  $("saveRiskLimits").onclick=()=>{
    const d=$("dailyRisk"), t=$("tradeRisk");
    if(!d.checkValidity()||!t.checkValidity()||d.value===""||t.value==="")return;
    store.set("risk-limits",{daily:+d.value,maxTrade:+t.value});
    dashboard(number(form,"riskPct"));
  };
  checking=!!pair;
  render();
  if(pair){
    try {
      const d=await api("/api/lab/universe?"+new URLSearchParams({venue:pair.venue,only:pair.product,limit:1}));
      const m=d.key===pair.venue&&d.rows?.find(r=>r.raw===pair.product);
      const age=Date.now()-d.marketTime;
      if(m&&good(d.marketTime)&&age>=-5000&&age<=30*60*1000&&m.base&&m.quote)metadata=m;
    }catch{}
    finally{
      const hadResult=!!results.firstChild;
      checking=false;
      updateControls();
      if(hadResult||!dirty)render();
    }
  }
}
