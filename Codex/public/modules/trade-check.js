import { content, ctx, qualified, api, esc, fmt, table, row, script } from "/workbench.js";

export async function mount() {
  await script("/trade-check-core.js");
  const pair=qualified ? {venue:ctx.venue,product:ctx.product} : {venue:"bingx:perp",product:"BTC-USDT"};
  const exact=new URLSearchParams(pair);
  const spot=pair.venue.endsWith(":spot");
  const label=esc(pair.venue+" · "+pair.product);
  content.innerHTML=`<section class="tool-panel"><h2>${label}</h2>
    <p class="tool-note">Расчёт по видимой глубине стакана. Не отправляет заявки, не открывает сделку и не предлагает направление.</p>
    <form id="tradeCheckForm" class="tool-toolbar">
      <label>Направление <select name="side"><option value="long">${spot?"Покупка (спот)":"Лонг"}</option>
        ${spot?"":'<option value="short">Шорт</option>'}</select></label>
      <label>Размер позиции, в валюте котировки <input name="notional" type="number" inputmode="decimal" min="0" max="100000000000000" step="any" placeholder="1000" required></label>
      <label>Комиссия taker за одну сторону, % <input name="fee" type="number" inputmode="decimal" min="0" max="99.999" step="any" placeholder="Не задана"></label>
      <button type="submit" class="btn">Проверить</button>
    </form>
    <p class="tool-note">Размер указывается целиком, без комиссии; для фьючерсов это номинал позиции, не маржа. Комиссию возьмите из своего тарифа. Если поле пустое, итог с комиссией и безубыток не рассчитываются.</p>
  </section>
  <p id="tradeCheckStatus" class="tool-status" role="status">Введите размер позиции. Будет запрошен свежий снимок выбранной пары.</p>
  <div id="tradeCheckResult"></div>
  <p class="tool-note">Расчёт входа и мгновенного обратного выхода для того же количества на одном снимке. Не учитывает изменение стакана, фактическое исполнение, шаги лотов и минимальный размер заявки, funding, налоги, заём и ликвидацию. Для низколиквидных рынков и размеров вне видимой глубины результата нет.</p>`;
  const form=content.querySelector("#tradeCheckForm"), reply=content.querySelector("#tradeCheckResult");
  const status=content.querySelector("#tradeCheckStatus");
  const btn=form.querySelector("button[type=submit]");
  const errors={
    INPUT:"Проверьте размер и ставку комиссии.",
    SIDE:"Шорт без учёта займа не рассчитывается для спота.",
    BOOK:"Стакан неполный, некорректный или не относится к выбранной паре.",
    STALE:"Нет достоверного свежего снимка стакана. Попробуйте обновить расчёт.",
    OPEN_DEPTH:"Видимой глубины для полного входа не хватает. Расчёт не сделан.",
    CLOSE_DEPTH:"Вход покрывается, но полного обратного выхода в видимой глубине нет. Расчёт не сделан.",
  };
  let request=0, expires;
  function clear(statusText) {
    clearTimeout(expires);
    reply.replaceChildren();
    status.textContent=statusText;
  }
  form.addEventListener("input",()=>{
    request++;
    btn.disabled=false;
    clear("Параметры изменены. Нажмите «Проверить» для обновления.");
  });
  form.onsubmit=async e=>{
    e.preventDefault();
    const ticket=++request, inputs=new FormData(form);
    const args={pair,side:inputs.get("side"),notional:Number(inputs.get("notional")),
      feePct:inputs.get("fee")==="" ? null : Number(inputs.get("fee"))};
    clear("Загружаем снимок выбранной пары…");
    btn.disabled=true;
    try {
      const d=await api("/api/lab/depth?"+exact);
      if(ticket!==request)return;
      const out=TradeCheckCore.estimate(d,args);
      if(!out.ok){clear(errors[out.code]||errors.BOOK);return;}
      const units=(value,unit,digits=8)=>value===null?"—":fmt(value,digits)+" "+esc(unit);
      const percent=value=>value===null?"—":fmt(value,6)+"%";
      const q=d.quote;
      const headline=out.netCost===null
        ? `Вход и сразу выход: примерно ${units(out.grossCost,q)} без комиссий. Ставка комиссии не указана.`
        : `Вход и сразу выход: примерно ${units(out.netCost,q)} вместе с комиссиями.`;
      reply.innerHTML=
        `<section class="tool-panel"><p><strong>${headline}</strong></p>${
          out.breakeven===null?"":`<p class="tool-note">Чтобы выйти в ноль с этой комиссией, нужна средняя цена выхода ${units(out.breakeven,q,12)}.</p>`
        }<details><summary>Подробности расчёта</summary>`+
        table(["Показатель","Расчёт"],[
          ["Лучшая покупка / продажа",units(out.bid,q,12)+" / "+units(out.ask,q,12)],
          ["Спред стакана",units(out.spread,q,12)+" · "+percent(out.spreadPct)],
          ["Количество",units(out.open.base,d.base,12)],
          ["Средняя цена входа",units(out.open.average,q,12)+" · уровней: "+out.open.levels],
          ["Проскальзывание входа от лучшей цены",percent(out.entrySlipPct)],
          ["Средняя цена обратного выхода",units(out.close.average,q,12)+" · уровней: "+out.close.levels],
          ["Проскальзывание выхода от лучшей цены",percent(out.exitSlipPct)],
          ["Потеря при входе и выходе без комиссий",units(out.grossCost,q)+" · "+percent(out.grossPct)],
          ["Две комиссии по вашей ставке",units(out.fees,q)],
          ["Потеря при входе и выходе с комиссиями",out.netCost===null?"—":units(out.netCost,q)+" · "+percent(out.netPct)],
          ["Средняя цена выхода для безубытка",units(out.breakeven,q,12)],
        ].map(v=>row(v)))+
        `</details><div class="tool-toolbar"><a class="btn ghost" href="${esc(MPNav.pairHref("/liquidity",pair))}">Открыть стакан той же пары</a></div></section>`;
      status.textContent=`Снимок · ${new Date(out.stamp).toLocaleTimeString("ru-RU")} · ${out.source==="exchange"?"время биржи":"время получения, биржа не дала время снимка"}`;
      expires=setTimeout(()=>clear("Снимок устарел. Нажмите «Проверить», чтобы пересчитать."),Math.max(0,out.stamp+TradeCheckCore.MAX_AGE_MS-Date.now()));
    } catch(e) {
      if(ticket===request)clear("Источник стакана недоступен · "+e.message);
    } finally {if(ticket===request)btn.disabled=false;}
  };
  addEventListener("pagehide",()=>{request++;btn.disabled=false;clear("Нажмите «Проверить», чтобы получить свежий снимок.");});
}
