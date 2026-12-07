import { content, ctx, api, esc, fmt, table, row } from "/workbench.js";

const VENUE_LABELS={kraken:"Kraken",hyperliquid:"Hyperliquid",binance:"Binance",bybit:"Bybit",
  bingx:"BingX",okx:"OKX",gate:"Gate",mexc:"MEXC",bitget:"Bitget"};
const orders=[
  ["turnover","Оборот 24ч"],["rangePct","Диапазон 24ч"],["change24","Рост за 24ч"],["losers","Падение за 24ч"],
  ["spread","Узкий спред"],["atrPct","ATR% · 15m"],["volatility","Волатильность · 15m"],
  ["relativeVolume","Объём к среднему · 15m"],["relativeStrength","Относительно BTC · 1ч"],["compression","Пробой сжатия · 15m"],
];
const tech=new Set(orders.slice(5).map(([k])=>k));
const compression={up:"Пробой ↑",down:"Пробой ↓",inside:"Сжатие",none:"Нет"};
const presets=[[0,"Без фильтра"],[100000,"100 тыс."],[500000,"500 тыс."],[1000000,"1 млн"],[5000000,"5 млн"]];
function stamp(t){return t?new Date(t).toLocaleTimeString("ru-RU",{hour:"2-digit",minute:"2-digit"}):"—";}
function percent(x){return x==null?"—":fmt(x)+"%";}
function native(value,quote){return value==null?"—":fmt(value,0)+" "+esc(quote);}
export async function mount() {
  const initial=new URLSearchParams(location.search);
  const known=MPNav.catalogVenues;
  let venue=known.includes(initial.get("venue"))?initial.get("venue"):
    (ctx.venue||((ctx.exchange==="hyperliquid"?"hyperliquid:perp":ctx.exchange+":spot")));
  if(!known.includes(venue))venue="kraken:spot";
  let focused=MPNav.pair(venue,initial.get("product"))?.product||"", data, offset=0, serial=0,timer, typing;
  document.getElementById("contextControls").hidden=true;
  document.getElementById("assetActions").hidden=true;
  const options=known.map(v=>{
    const [exchange,type]=v.split(":");
    return '<option value="'+esc(v)+'">'+esc(VENUE_LABELS[exchange]+" · "+(type==="spot"?"спот":"фьючерсы"))+'</option>';
  }).join("");
  const option=(items)=>items.map(([k,v])=>'<option value="'+esc(k)+'">'+esc(v)+'</option>').join("");
  content.innerHTML='<div class="tool-toolbar"><label>Биржа и рынок <select id="volVenue">'+options+
    '</select></label><label>Рейтинг <select id="volOrder">'+option(orders)+
    '</select></label><label>Мин. оборот <select id="volMin">'+option(presets)+
    '</select></label><label>Поиск пары <input id="volSearch" type="search" maxlength="60" placeholder="Например, ETH/USDT"></label>'+
    '<button id="volRefresh" type="button">Обновить</button></div><p class="tool-status" id="volStatus" role="status"></p>'+
    '<div id="volFocus"></div><div id="volRows"></div><div class="tool-toolbar"><button id="volPrev" type="button">Назад</button>'+
    '<span id="volPage"></span><button id="volNext" type="button">Дальше</button></div>'+
    '<p class="tool-note">Оборот, диапазон и спред — данные тикера выбранной биржи. Пороги применяются только к нативной USD, USDT или USDC котировке по номиналу, без валютного пересчёта. Свечные показатели берутся только из закрытых свечей 15m; сравнение с BTC использует тот же рынок, валюту котировки и время закрытия. «—» означает нет данных, а не ноль.</p>';
  const $=id=>document.getElementById(id);
  $("volVenue").value=venue;
  if(orders.some(([k])=>k===initial.get("order")))$("volOrder").value=initial.get("order");
  if(presets.some(([k])=>String(k)===initial.get("min")))$("volMin").value=initial.get("min");
  $("volSearch").value=(initial.get("q")||"").slice(0,60);
  const queryBase=()=>({venue,order:$("volOrder").value,min:$("volMin").value,q:$("volSearch").value});
  function href(route,raw,extra) {
    const pair=MPNav.pair(venue,raw);
    return pair?MPNav.pairHref(route,pair,extra):null;
  }
  function render(d) {
    const mode=$("volOrder").value, measured=tech.has(mode);
    const sources=d.quoteFresh?"Тикеры "+stamp(d.quoteTime):"Тикеры сейчас недоступны";
    const scope=measured?" · Свечные расчёты: "+fmt(d.measured,0)+" по фильтру"+(d.measurementScope?" · проверяемая выборка "+fmt(d.measurementScope,0):""):"";
    $("volStatus").textContent="Каталог: "+fmt(d.universe,0)+" · По фильтрам: "+fmt(d.total,0)+" · "+sources+scope+
      (d.measurementBusy?" · очередь свечей занята":d.running?" · собираем свечи":"")+
      (d.errors?.length?" · "+d.errors.join(" · "):"");
    const f=d.focus, m=f?.measured;
    if(focused){
      const chart=href("/charts",focused,{timeframe:"15m"});
      $("volFocus").innerHTML='<section class="tool-panel"><h3>'+esc(f?f.base+"/"+f.quote:focused)+'</h3><p class="tool-note">'+esc(venue)+" · "+esc(focused)+'</p>'+
        (f?'<p>Оборот 24ч: '+native(f.quoteTurnover,f.quote)+" · ATR: "+percent(m?.atrPct)+" · Относительный объём: "+fmt(m?.relativeVolume)+
          " · Сила к BTC, п.п.: "+fmt(m?.relativeStrength)+" · "+esc(compression[m?.compression]||"Сжатие: —")+'</p>'+
          (!m?'<p class="tool-note">'+esc(f.measurementError||(d.focusQueued?"Ждём закрытые свечи выбранной пары.":"Расчёт этой пары пока недоступен."))+'</p>':""):
          '<p class="tool-note">Инструмент не подтверждён каталогом этого рынка.</p>')+
        (chart?'<a class="btn ghost" href="'+esc(chart)+'">График точной пары</a>':"")+
        ' <button id="volClearFocus" type="button">Снять фокус</button></section>';
      $("volClearFocus").onclick=()=>{focused="";updateLink();load();};
    }else $("volFocus").replaceChildren();
    const heads=["Пара","Оборот 24ч","Δ 24ч","Диапазон 24ч","Спред, б.п."];
    if(measured)heads.push("ATR%","σ 15m, %","Объём ×","Сила к BTC, п.п.","Сжатие");
    $("volRows").innerHTML=table(heads,d.rows.map(r=>{
      const detail=href("/volatility",r.raw,{order:mode,min:$("volMin").value,q:$("volSearch").value});
      const values=[detail?'<a href="'+esc(detail)+'">'+esc(r.base+"/"+r.quote)+'</a>':esc(r.raw),
        native(r.quoteTurnover,r.quote),percent(r.change24),percent(r.rangePct),fmt(r.spread)];
      const a=r.measured;
      if(measured)values.push(fmt(a?.atrPct),fmt(a?.volatility),fmt(a?.relativeVolume),fmt(a?.relativeStrength),esc(compression[a?.compression]||"—"));
      return row(values);
    }));
    $("volPrev").disabled=d.offset<=0;$("volNext").disabled=d.offset+d.limit>=d.total;
    $("volPage").textContent=d.total?fmt(d.offset+1,0)+"–"+fmt(Math.min(d.total,d.offset+d.limit),0)+" из "+fmt(d.total,0):"Нет записей";
  }
  function updateLink(){
    const query=new URLSearchParams(queryBase());
    if(focused)query.set("product",focused);
    history.replaceState(null,"","/volatility?"+query);
  }
  async function load(){
    clearTimeout(timer);
    const seq=++serial;
    $("volRefresh").disabled=true;
    const args={...queryBase(),view:"market",offset,limit:40};
    if(focused)args.focus=focused;
    if(focused||tech.has(args.order))args.measure="1";
    try {
      const next=await api("/api/lab/rankings?"+new URLSearchParams(args));
      if(seq!==serial)return;
      data=next;
      render(next);
    }catch(err){
      if(seq!==serial)return;
      $("volStatus").textContent="Не удалось загрузить рынок: "+err.message;
      $("volRows").replaceChildren();$("volFocus").replaceChildren();
      $("volPrev").disabled=$("volNext").disabled=true;$("volPage").textContent="—";
    }finally{
      if(seq===serial){$("volRefresh").disabled=false;if(!document.hidden)timer=setTimeout(load,args.measure==="1"?12000:30000);}
    }
  }
  const reset=()=>{offset=0;updateLink();load();};
  $("volVenue").onchange=()=>{venue=$("volVenue").value;focused="";reset();};
  $("volOrder").onchange=reset;$("volMin").onchange=reset;
  $("volSearch").oninput=()=>{clearTimeout(typing);typing=setTimeout(reset,230);};
  $("volRefresh").onclick=load;
  $("volPrev").onclick=()=>{offset=Math.max(0,offset-(data?.limit||40));load();};
  $("volNext").onclick=()=>{offset+=data?.limit||40;load();};
  document.addEventListener("visibilitychange",()=>{if(document.hidden)clearTimeout(timer);else load();});
  await load();
}
