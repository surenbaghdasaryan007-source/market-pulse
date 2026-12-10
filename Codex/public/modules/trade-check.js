import { content, ctx, qualified, api, esc, fmt, table, row, script } from "/workbench.js";

const venues={binance:"Binance",bybit:"Bybit",bingx:"BingX",okx:"OKX",gate:"Gate.io",mexc:"MEXC",bitget:"Bitget",kraken:"Kraken",hyperliquid:"Hyperliquid"};
function marketName(pair) {
  const [exchange,type]=pair.venue.split(":");
  return (venues[exchange]||exchange)+" · "+(type==="perp"?"Futures":"Spot");
}
const errors={
  INPUT:"Проверьте размер и ставку комиссии.",
  SIDE:"Продажа в шорт на споте без учёта займа не рассчитывается.",
  BOOK:"Стакан неполный, некорректный или не относится к выбранной паре.",
  STALE:"Нет свежего снимка стакана. Обновите расчёт.",
  OPEN_DEPTH:"В видимой части стакана не хватает объёма для полного входа.",
  CLOSE_DEPTH:"Вход покрывается, но в видимой части стакана не хватает объёма для полного обратного выхода.",
  FETCH:"Биржа не вернула стакан. Попробуйте обновить расчёт.",
  COMPARE_DATA:"Сравнение недоступно: нужен полный расчёт по обеим биржам.",
  COMPARE_MARKET:"Результаты не сравниваются: нужны одинаковые актив, валюта котировки и тип рынка.",
  COMPARE_TIME:"Снимки разошлись по времени больше чем на 5 секунд. Обновите сравнение.",
};
const unit=(value,currency,digits=8)=>Number.isFinite(value)?fmt(value,digits)+" "+esc(currency):"—";
const percent=value=>Number.isFinite(value)?fmt(value,5)+"%":"—";
const clock=ms=>new Date(ms).toLocaleTimeString("ru-RU");
function singleCard({pair,book,out}, comparison) {
  const name=esc(marketName(pair)+" · "+pair.product);
  if(!out.ok) return `<section class="tool-panel"><h2>${name}</h2><p>${errors[out.code]||errors.BOOK}</p></section>`;
  const q=book.quote;
  const headline=out.netCost===null
    ? `Вход и сразу выход: примерно ${unit(out.grossCost,q)} (${percent(out.grossPct)}) без комиссий.`
    : `Вход и сразу выход: примерно ${unit(out.netCost,q)} (${percent(out.netPct)}) с комиссиями.`;
  return `<section class="tool-panel">${comparison?`<h2>${name}</h2>`:""}<p><strong>${headline}</strong></p>
    ${comparison&&out.netCost!==null?`<p>Без комиссий: ${unit(out.grossCost,q)} (${percent(out.grossPct)}).</p>`:""}
    <p>Спред: ${percent(out.spreadPct)} · Проскальзывание на входе: ${percent(out.entrySlipPct)}</p>
    <p class="tool-note">Снимок ${esc(clock(out.stamp))} · ${out.source==="exchange"?"время биржи":"время получения"}${out.netCost===null?" · комиссия не указана":""}</p>
    <details><summary>Подробности расчёта</summary>`+
    table(["Показатель","Расчёт"],[
      ["Лучшая покупка / продажа",unit(out.bid,q,12)+" / "+unit(out.ask,q,12)],
      ["Спред стакана",unit(out.spread,q,12)+" · "+percent(out.spreadPct)],
      ["Количество",unit(out.open.base,book.base,12)],
      ["Средняя цена входа",unit(out.open.average,q,12)+" · уровней: "+out.open.levels],
      ["Проскальзывание входа от лучшей цены",percent(out.entrySlipPct)],
      ["Средняя цена обратного выхода",unit(out.close.average,q,12)+" · уровней: "+out.close.levels],
      ["Проскальзывание выхода от лучшей цены",percent(out.exitSlipPct)],
      ["Издержки без комиссий",unit(out.grossCost,q)+" · "+percent(out.grossPct)],
      ["Две комиссии по вашей ставке",unit(out.fees,q)],
      ["Издержки с комиссиями",out.netCost===null?"—":unit(out.netCost,q)+" · "+percent(out.netPct)],
      ["Средняя цена выхода для безубытка",unit(out.breakeven,q,12)],
    ].map(v=>row(v)))+
    `</details><div class="tool-toolbar"><a class="btn ghost" href="${esc(MPNav.pairHref("/liquidity",pair))}">Открыть стакан</a></div></section>`;
}

export async function mount() {
  await script("/trade-check-core.js");
  const pair=qualified ? {venue:ctx.venue,product:ctx.product} : {venue:"bingx:perp",product:"BTC-USDT"};
  const params=new URLSearchParams(location.search);
  const peer=MPNav.pair(params.get("compareVenue"),params.get("compareProduct"));
  const comparison=Boolean(qualified&&peer&&peer.venue!==pair.venue&&peer.venue.split(":")[1]===pair.venue.split(":")[1]);
  const badComparison=!comparison&&(params.has("compareVenue")||params.has("compareProduct"));
  const pilotVenues=["binance:spot","bingx:spot"];
  const pilotProduct=(venue,base)=>base+(venue==="binance:spot"?"USDT":"-USDT");
  const saveBase=comparison&&pilotVenues.includes(pair.venue)&&pilotVenues.includes(peer.venue)
    &&["ZEC","BTC","ETH"].find(base=>pilotProduct(pair.venue,base)===pair.product&&pilotProduct(peer.venue,base)===peer.product);
  const saveHref=saveBase?"/my-markets?"+new URLSearchParams({source:pair.venue,target:peer.venue,base:saveBase}):null;
  const spot=pair.venue.endsWith(":spot");
  const quotePrompt=comparison?"Одинаковый номинал на каждой бирже":"Размер позиции в валюте котировки";
  content.innerHTML=`<section class="tool-panel"><h2>${comparison?"Два стакана":esc(marketName(pair)+" · "+pair.product)}</h2>
    ${comparison?`<p>${esc(marketName(pair)+" · "+pair.product+" / "+marketName(peer)+" · "+peer.product)}</p>`:""}
    <p class="tool-note">Расчёт по видимой глубине стакана. Заявки не отправляются. Это не рекомендация открывать сделку.</p>
    <form id="tradeCheckForm" class="tool-toolbar">
      <label>Направление <select name="side"><option value="long">${spot?"Покупка (спот)":"Лонг"}</option>
        ${spot?"":'<option value="short">Шорт</option>'}</select></label>
      <label>${quotePrompt} <input name="notional" type="number" inputmode="decimal" min="0" max="100000000000000" step="any" placeholder="1000" required></label>
      <label>${comparison?esc(marketName(pair).split(" · ")[0])+" · ":""}Комиссия taker за одну сторону, % <input name="fee" type="number" inputmode="decimal" min="0" max="99.999" step="any" placeholder="Не задана"></label>
      ${comparison?`<label>${esc(marketName(peer).split(" · ")[0])} · Комиссия taker, % <input name="feePeer" type="number" inputmode="decimal" min="0" max="99.999" step="any" placeholder="Не задана"></label>`:""}
      <button type="submit" class="btn">${comparison?"Сравнить":"Проверить"}</button>
    </form>
    <p class="tool-note">Для фьючерсов укажи номинал позиции, не маржу. При пустой ставке показываем стоимость по стакану без комиссии.${comparison?" Для сравнения с комиссиями введи ставку обеих бирж. Пары сопоставлены по тикеру, котировке и типу рынка.":""}</p>
    <a href="/volume-bridge">Выбрать две биржи в межбиржевом скринере</a>
  </section>
  <p id="tradeCheckStatus" class="tool-status" role="status">${badComparison?"Для сравнения выбери разные биржи с одним типом рынка. ":""}Введите размер. Получим ${comparison?"два снимка стакана":"свежий снимок стакана"}.</p>
  <div id="tradeCheckResult"></div>
  ${saveHref?`<div class="tool-toolbar"><a href="${esc(saveHref)}">Сохранить эту связку в «Моих рынках»</a></div>`:""}
  <p class="tool-note">Модель: рыночный вход и немедленный обратный выход для того же количества на одном снимке. Реальное исполнение может отличаться. Шаги, минимальный ордер, funding, заём, налоги и ликвидации не включены.</p>`;
  const form=content.querySelector("#tradeCheckForm"),reply=content.querySelector("#tradeCheckResult");
  const status=content.querySelector("#tradeCheckStatus"),btn=form.querySelector("button[type=submit]");
  const markets=comparison?[pair,peer]:[pair];
  const nav=performance.getEntriesByType("navigation")[0];
  const ready=performance.now();
  form.dataset.readyMs=String(Math.round(ready));
  let measure=params.get("measure")==="1";
  try{
    const started=Number(sessionStorage.getItem("mp-route-start"));
    measure ||= started>0&&Date.now()-started<3600000;
  }catch{}
  const timing=document.createElement("p");
  timing.className="tool-note";timing.hidden=!measure;status.after(timing);
  let generation=0,timer,active=null;
  function showTiming(sides=[]){
    if(!measure||!nav)return;
    const ms=n=>Math.round(n)+" мс";
    const parts=["Ответ сайта "+ms(nav.responseStart),"Интерфейс после ответа "+ms(ready-nav.responseStart)];
    for(const side of sides)if(side.elapsed!=null)parts.push(marketName(side.pair)+" "+ms(side.elapsed));
    timing.textContent=parts.join(" · ");
  }
  function reset(message){
    generation++;active=null;clearTimeout(timer);btn.disabled=false;
    reply.replaceChildren();status.textContent=message;showTiming();
  }
  function refreshStatus(run){
    if(run!==active)return;
    clearTimeout(timer);
    const now=Date.now(),{sides,summary}=run;
    const expiry=[];
    for(const side of sides){
      if(side.out?.ok){
        const ttl=side.out.stamp+TradeCheckCore.MAX_AGE_MS-now;
        if(ttl>0)expiry.push(ttl);
        else{side.out={ok:false,code:"STALE"};renderSide(side);}
      }
    }
    if(expiry.length)timer=setTimeout(()=>refreshStatus(run),Math.min(...expiry));
    const pending=sides.filter(s=>s.pending);
    btn.disabled=pending.length===sides.length;
    summary.hidden=true;delete reply.dataset.compared;
    if(pending.length){
      status.textContent="Ждём "+pending.map(s=>marketName(s.pair)).join(", ")+"…";
    }else if(sides.every(s=>s.out?.ok)){
      status.textContent="Расчёт по снимкам стакана.";
      if(comparison){
        const x=TradeCheckCore.compare(...sides,{now});
        if(x.ok){
          const costs=x.allIn?"с указанными комиссиями":"без комиссий";
          summary.innerHTML=x.winner===null?`По этим снимкам стоимость одинакова (${costs}).`:
            `По этим снимкам издержки на ${esc(marketName(markets[x.winner]))} меньше примерно на ${unit(x.delta,x.quote)} (${costs}).`;
          summary.hidden=false;reply.dataset.compared="true";
        }else status.textContent=errors[x.code]||errors.COMPARE_DATA;
      }
    }else status.textContent="Доступные результаты показаны. Можно повторить запрос к отдельной бирже.";
    showTiming(sides);
  }
  function renderSide(side){
    const name=marketName(side.pair);
    side.node.innerHTML=side.pending?`<p>${esc(name)} · ждём стакан…</p>`:
      singleCard(side,comparison)+`<button type="button" data-retry="${side.index}">${side.out.ok?"Обновить":"Повторить"} · ${esc(name)}</button>`;
  }
  async function loadSide(run,side){
    if(side.pending)return;
    side.pending=true;side.out=null;side.elapsed=null;
    renderSide(side);refreshStatus(run);
    const start=performance.now();
    try{
      side.book=await api("/api/lab/depth?"+new URLSearchParams(side.pair));
      side.out=TradeCheckCore.estimate(side.book,side.args);
    }catch{side.out={ok:false,code:"FETCH"};}
    if(run!==active||run.generation!==generation)return;
    side.elapsed=performance.now()-start;side.pending=false;
    renderSide(side);refreshStatus(run);
  }
  reply.onclick=e=>{
    const retry=e.target.closest("[data-retry]");
    if(retry&&active)loadSide(active,active.sides[Number(retry.dataset.retry)]);
  };
  form.addEventListener("input",()=>reset("Параметры изменены. Запустите расчёт снова."));
  form.onsubmit=e=>{
    e.preventDefault();clearTimeout(timer);
    const inputs=new FormData(form);
    reply.innerHTML='<section class="tool-panel" hidden></section><div></div>';
    const grid=reply.lastElementChild;
    if(comparison)grid.className="tool-grid";
    const sides=markets.map((pair,index)=>{
      const fee=inputs.get(index?"feePeer":"fee"),node=document.createElement("div");
      grid.append(node);
      return {pair,index,node,pending:false,args:{pair,side:inputs.get("side"),notional:Number(inputs.get("notional")),feePct:fee?Number(fee):null}};
    });
    const run={generation:++generation,sides,summary:reply.firstElementChild};
    active=run;
    for(const side of sides)loadSide(run,side);
  };
  document.addEventListener("visibilitychange",()=>{if(!document.hidden&&active)refreshStatus(active);});
  addEventListener("pagehide",()=>reset("Запустите новый расчёт для свежего снимка."));
  showTiming();
}
