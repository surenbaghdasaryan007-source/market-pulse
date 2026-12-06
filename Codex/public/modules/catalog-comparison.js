import { api, content, ctx, esc, fmt, row, table } from "/workbench.js";
import { core } from "./pro-shared.js";

export async function mountCatalogComparison(kind) {
  const c = await core();
  const seconds=c.TF[ctx.timeframe];
  const p={venue:ctx.venue,product:ctx.product,timeframe:ctx.timeframe};
  const fetchBars = (market) => api("/api/lab/candles?"+new URLSearchParams(market));
  content.innerHTML = '<div class="tool-toolbar"><button type="button" data-compare-pair>Выбрать вторую пару</button></div><p class="tool-status" role="status"></p><div data-compare-results></div><p class="tool-note">Расчёт по закрытым свечам двух пар одной биржи, по общему времени. Это не рейтинг всех инструментов.</p>';
  const status=content.querySelector('[role="status"]'), target=content.querySelector('[data-compare-results]');
  let generation=0;
  async function compare(market) {
    const task=++generation;
    target.replaceChildren();
    status.textContent="Загрузка "+p.product+" / "+market.product;
    try {
      const [a,b]=await Promise.all([fetchBars(p),fetchBars({...market,timeframe:p.timeframe})]);
      if(task!==generation)return;
      if(a.quote!==b.quote) throw Error("Выберите пару с той же валютой котировки: "+a.quote);
      const now=Date.now()/1000;
      const left=a.candles.filter(x=>x.time+seconds<=now);
      const right=b.candles.filter(x=>x.time+seconds<=now);
      const byTime=new Map(right.map(x=>[x.time,x.close]));
      const common=left.filter(x=>byTime.has(x.time)).slice(-200);
      const xs=[],ys=[];
      for(let i=1;i<common.length;i++){
        const prev=common[i-1], next=common[i];
        if(next.time-prev.time!==seconds)continue;
        xs.push({time:next.time,value:Math.log(next.close/prev.close)});
        ys.push({time:next.time,value:Math.log(byTime.get(next.time)/byTime.get(prev.time))});
      }
      if(xs.length<3)throw Error("Недостаточно совпадающих закрытых свечей");
      const leftChange=Math.expm1(xs.reduce((sum,r)=>sum+r.value,0))*100;
      const rightChange=Math.expm1(ys.reduce((sum,r)=>sum+r.value,0))*100;
      const title=kind==="correlation"?"Pearson r":"Разница, п.п.";
      const result=kind==="correlation" ? c.pearson(xs,ys).value : leftChange-rightChange;
      target.innerHTML=table(["Пара","Сравнение",title,"Доходностей"],[
        row([esc(a.base+"/"+a.quote),esc(b.base+"/"+b.quote),fmt(result,4),fmt(xs.length)])
      ]);
      status.textContent=p.venue+" · "+p.timeframe;
    }catch(e){if(task===generation)status.textContent=e.message;}
  }
  status.textContent="Выберите вторую пару на "+ctx.venue+".";
  content.querySelector("[data-compare-pair]").onclick=()=>window.MPMarketPicker.open({
    venue:ctx.venue,onlyVenue:ctx.venue,onPick:compare,
  });
}
