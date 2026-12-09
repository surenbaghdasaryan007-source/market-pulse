import {api,content,esc,fmt} from "/workbench.js";
import {signIn} from "./market-products.js";
const root="/api/lab/trade-planner/products/";
const clock=t=>new Date(t).toISOString().slice(11,16);
const change=n=>(n>0?"+":"")+fmt(n,2)+"%";
function graph(canvas,series,time){
  const points=series.points,values=points.map(p=>p[1]),low=Math.min(...values),high=Math.max(...values);
  canvas.width=720;canvas.height=240;
  const g=canvas.getContext("2d"),ink=getComputedStyle(canvas).color;
  const x=t=>70+630*(t-points[0][0])/(points.at(-1)[0]-points[0][0]);
  const y=p=>198-166*(p-low)/(high-low||1);
  g.font="20px sans-serif";g.fillStyle=ink;g.strokeStyle=ink;g.lineWidth=2;
  for(const p of [low,high])g.fillText(p.toFixed(1),2,y(p)+6);
  g.fillText(clock(points[0][0]),70,228);g.fillText(clock(points.at(-1)[0]),638,228);
  g.beginPath();g.setLineDash([5,6]);g.moveTo(x(time),14);g.lineTo(x(time),200);g.stroke();g.setLineDash([]);
  g.beginPath();for(const [i,[t,p]] of points.entries()){if(i===0)g.moveTo(x(t),y(p));else g.lineTo(x(t),y(p));}g.stroke();
}
export async function mount(){
  const p=await api(root+"preview");
  content.innerHTML=`<section class="tool-panel"><h2>ZEC/USDT · 9 декабря 2026</h2>
    <p>Бесплатное превью · ${clock(p.time)} UTC. За минуту на Binance Spot прошло ${fmt(p.volume,0)} USDT — в ${fmt(p.ratio,1)} раза больше медианы за предыдущие 20 минут. Цена выросла на ${fmt(p.change,2)}%.</p>
    <p>В полном разборе — минутные цены обеих бирж и реакция BingX после всплеска. Разовый материал. Цена пока не утверждена, в бете доступ по приглашению без списаний.</p>
    <div id="productLogin"></div><p id="reportStatus" role="status"></p></section><div id="reportDetails"></div>`;
  await signIn(async()=>{
    $("reportDetails").replaceChildren();
    try{
      const d=await api(root+"report");$("reportStatus").textContent="";
      $("reportDetails").innerHTML=`<section class="tool-panel"><h2>Что произошло на BingX</h2>
        <p>За минуту всплеска цена изменилась на ${change(d.peerChange)}. От открытия следующей минуты до закрытия каждого окна: ${d.reaction.map(h=>h.minutes+" мин — "+change(h.change)).join(", ")}.</p>
        <p>Цены закрытия в USDT. Пунктир отмечает минуту всплеска, время указано в UTC. Масштаб цены на каждом графике свой.</p>
        ${d.series.map((s,i)=>`<h3>${esc(s.name)}</h3><canvas id="series${i}" style="width:100%;height:auto" role="img" aria-label="Минутные закрытия ${esc(s.name)}"></canvas>
          <details><summary>Минутные цены</summary><p>${s.points.map(([t,c])=>clock(t)+" — "+fmt(c,4)).join(" · ")}</p></details>
          <a href="${esc(s.url)}" target="_blank" rel="noopener">Исходные свечи биржи</a>`).join("")}
        <p>${esc(d.book)}</p><p>Разбор построен ретроспективно по записанным биржами свечам. Минутные данные не устанавливают очередность отдельных сделок.</p></section>`;
      d.series.forEach((s,i)=>graph($("series"+i),s,d.time));
    }catch(e){$("reportStatus").textContent=e.message;}
  });
}
const $=id=>document.getElementById(id);
