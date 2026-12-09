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
  content.innerHTML=`<section class="tool-panel"><h2>${comparison?"Сравнение стоимости сделки":esc(marketName(pair)+" · "+pair.product)}</h2>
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
  let request=0,expires;
  function clear(message) {clearTimeout(expires);reply.replaceChildren();status.textContent=message;}
  form.addEventListener("input",()=>{
    request++;btn.disabled=false;clear("Параметры изменены. Запустите расчёт снова.");
  });
  form.onsubmit=async e=>{
    e.preventDefault();
    const ticket=++request,inputs=new FormData(form);
    const fee=k=>inputs.get(k)===""||inputs.get(k)===null?null:Number(inputs.get(k));
    const common={side:inputs.get("side"),notional:Number(inputs.get("notional"))};
    const markets=comparison?[pair,peer]:[pair];
    clear(comparison?"Загружаем стаканы двух бирж…":"Загружаем снимок выбранной пары…");btn.disabled=true;
    try {
      const books=await Promise.allSettled(markets.map(m=>api("/api/lab/depth?"+new URLSearchParams(m))));
      if(ticket!==request)return;
      const now=Date.now();
      const results=books.map((value,i)=>{
        const args={...common,pair:markets[i],now,feePct:fee(i?"feePeer":"fee")};
        return {pair:markets[i],book:value.value,out:value.status==="fulfilled"?TradeCheckCore.estimate(value.value,args):{ok:false,code:"FETCH"}};
      });
      let summary="";
      if(comparison){
        const x=TradeCheckCore.compare(...results,{now});
        if(x.ok){
          const costs=x.allIn?"с указанными комиссиями":"без комиссий";
          summary=x.winner===null?`По этим снимкам стоимость одинакова (${costs}).`:
            `По этим снимкам издержки на ${esc(marketName(markets[x.winner]))} меньше примерно на ${unit(x.delta,x.quote)} (${costs}).`;
        } else summary=errors[x.code]||errors.COMPARE_DATA;
      }
      if(!comparison&&!results[0].out.ok){clear(errors[results[0].out.code]||errors.BOOK);return;}
      reply.innerHTML=(summary?`<section class="tool-panel"><strong>${summary}</strong></section>`:"")+
        `<div class="${comparison?"tool-grid":""}">${results.map(r=>singleCard(r,comparison)).join("")}</div>`;
      status.textContent=results.every(r=>r.out.ok)?"Расчёт по снимкам стакана.":"Данные одного из рынков недоступны или неполны.";
      if(comparison&&results.every(r=>r.out.ok)){
        try{
          const started=Number(sessionStorage.getItem("mp-route-start")),elapsed=Date.now()-started;
          if(started>0&&elapsed>=0&&elapsed<3600000){
            status.textContent+=" С начала загрузки главной страницы (без заставки Render): "+(elapsed/1000).toFixed(1)+" с.";
            sessionStorage.removeItem("mp-route-start");
          }
        }catch{}
      }
      const stamps=results.filter(r=>r.out.ok).map(r=>r.out.stamp);
      if(stamps.length)expires=setTimeout(()=>clear("Снимки устарели. Обновите расчёт."),Math.max(0,Math.min(...stamps)+TradeCheckCore.MAX_AGE_MS-Date.now()));
    }catch{if(ticket===request)clear("Не удалось показать расчёт. Попробуйте обновить снимки.");}
    finally{if(ticket===request)btn.disabled=false;}
  };
  addEventListener("pagehide",()=>{request++;btn.disabled=false;clear("Запустите новый расчёт для свежего снимка.");});
}
