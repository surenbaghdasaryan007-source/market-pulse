import {api,content,script} from "/workbench.js";

const tools=[
  ["cursor","Курсор"],["trend","Трендовая"],["horizontal","Уровень"],["ray","Луч"],
  ["rectangle","Прямоугольник"],["long","Лонг"],["short","Шорт"]
];
const instructions={
  cursor:"Тяни конец линии, чтобы изменить наклон, или середину, чтобы передвинуть её.",
  trend:"Отметь начало и конец линии на свечах.",
  ray:"Отметь начало луча и точку направления.",
  rectangle:"Отметь два противоположных угла.",
  horizontal:"Коснись нужного уровня цены.",
  long:"Отметь вход в лонг. Верхняя точка задаёт цель, нижняя — стоп.",
  short:"Отметь вход в шорт. Нижняя точка задаёт цель, верхняя — стоп."
};
export async function mount(){
  document.querySelector("#contextControls").closest(".context-card").hidden=true;
  document.querySelector("#sectionDescription").textContent="Исторические часовые свечи. Начальная цена принята за 100, время показано номерами свечей.";
  content.innerHTML=`<section class="tool-panel practice-panel">
    <div class="tool-toolbar"><h2>Слепой график</h2><button type="button" id="practiceNew">Новый случай</button></div>
    <div class="tool-toolbar" id="practiceTools" role="group" aria-label="Инструменты графика">
    ${tools.map(([id,name])=>`<button type="button" data-practice-tool="${id}" aria-pressed="${id==="cursor"}">${name}</button>`).join("")}</div>
    <p id="practiceHint" class="tool-note"></p>
    <div id="practiceChart" class="tool-chart"></div>
    <div class="tool-toolbar"><button type="button" id="practiceNext">Следующая свеча</button>
    <button type="button" id="practiceRest">Показать продолжение</button>
    <button type="button" id="practiceUndo">Отменить</button><button type="button" id="practiceRedo">Повторить</button>
    <button type="button" id="practiceRemove" disabled>Удалить объект</button></div>
    <p class="tool-status" id="practiceStatus" role="status"></p></section>`;
  const el=id=>document.getElementById(id);
  let seen=[];
  try{const saved=JSON.parse(localStorage.getItem("mp-practice-seen")||"[]");if(Array.isArray(saved))seen=saved.filter(x=>typeof x==="string").slice(-100);}catch{}
  let engine,current,offset=0,busy=false;
  const host=el("practiceChart"),status=el("practiceStatus");
  const controls=[...el("practiceTools").querySelectorAll("button")];
  function setTool(id){
    engine?.setTool(id);
    for(const button of controls)button.setAttribute("aria-pressed",String(button.dataset.practiceTool===id));
    el("practiceHint").textContent=instructions[id];
  }
  function state(loading){
    busy=loading;
    el("practiceNew").disabled=loading;
    for(const button of [el("practiceNext"),el("practiceRest")])button.disabled=loading||!current||offset>=current.continuation;
  }
  function progress(){
    status.textContent=offset===0?"Продолжение скрыто. Разметь свой сценарий.":"Открыто свечей продолжения: "+offset+" из "+current.continuation+".";
  }
  async function newCase(){
    if(busy)return;
    state(true);status.textContent="Загружаем исторический участок…";
    try{
      const [data]=await Promise.all([api("/api/lab/practice?"+new URLSearchParams({seen:seen.join(",")})),
        engine?null:script("/chart-engine.js").then(()=>MPChart.load())]);
      engine??=MPChart.create(host,{training:true});
      engine.startPractice(data.bars);
      current=data;offset=0;setTool("cursor");el("practiceRemove").disabled=true;
      seen=seen.length>=data.total?[data.id]:[...seen,data.id];
      try{localStorage.setItem("mp-practice-seen",JSON.stringify(seen));}catch{}
      progress();
    }catch{status.textContent="Не удалось загрузить случай. Нажми «Новый случай», чтобы повторить.";}
    finally{state(false);}
  }
  async function advance(rest){
    if(busy||!current||offset>=current.continuation)return;
    state(true);
    try{
      const data=await api("/api/lab/practice?"+new URLSearchParams({id:current.id,offset,rest:rest?"1":"0"}));
      engine.appendPractice(data.bars);offset+=data.bars.length;progress();
    }catch{status.textContent="Не удалось открыть продолжение. Можно повторить с той же свечи.";}
    finally{state(false);}
  }
  document.addEventListener("keydown",e=>{if(e.key==="Escape")setTool("cursor");});
  host.addEventListener("drawingcomplete",()=>setTool("cursor"));
  host.addEventListener("drawingselection",e=>{el("practiceRemove").disabled=!e.detail;});
  for(const button of controls)button.onclick=()=>setTool(button.dataset.practiceTool);
  el("practiceUndo").onclick=()=>engine?.undo();
  el("practiceRedo").onclick=()=>engine?.redo();
  el("practiceRemove").onclick=()=>engine?.removeDrawing();
  el("practiceNew").onclick=newCase;
  el("practiceNext").onclick=()=>advance(false);
  el("practiceRest").onclick=()=>advance(true);
  await newCase();
}
