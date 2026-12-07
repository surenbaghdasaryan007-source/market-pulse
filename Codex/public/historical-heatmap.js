/* Actual sampled L2 states. Disappearance is a book change, never a claimed execution. */
(function () {
  const query=new URLSearchParams(location.search);
  const exact=MPNav.pair(query.get("venue"),query.get("product"));
  const liveStep=exact ? 10000 : 2000;
  const parent =
    document.querySelector(".liquidity-grid") ||
    document.querySelector(".book-layout") ||
    document.querySelector(".liq-layout") ||
    document.querySelector(".liquidity-layout") ||
    document.querySelector(".liquidity-grid") ||
    document.querySelector("main .content");
  const panel = document.createElement("section");
  panel.className = "card liquidity-history restored-history";
  panel.id = "historicalHeatmap";
  panel.innerHTML =
    '<h2>Historical Liquidity Heatmap</h2><div class="tool-toolbar"><label>Мин. стоимость уровня <input id="heatMin" type="number" min="0" value="0"></label><label>Интенсивность <input id="heatIntensity" type="range" min="0.2" max="3" step="0.1" value="1"></label><label>Видимых снимков <input id="heatWindow" type="range" min="10" max="900" value="120"></label><label>Сдвиг назад <input id="heatOffset" type="range" min="0" max="900" value="0"></label><button id="heatLive">К последним</button></div><p id="heatStatus" class="tool-status">OFFLINE · ожидание стакана</p><canvas id="historyCanvas" class="heatmap-canvas" aria-label="История реальных снимков стакана и mid price"></canvas><p id="heatEvents" class="tool-note"></p><p class="tool-note">Реальные L2-снимки раз в 2 секунды, до 30 уровней с каждой стороны и 900 снимков в RAM сервера. «Сейчас» хранит наблюдения в памяти. Вкладка «История 6ч» показывает сохранённые и временные снимки для поддерживаемых пар. Временные снимки могут исчезнуть после сна сервера. Пустые интервалы не дорисовываются. Белые точки в архиве и линия в «Сейчас» — середина стакана, не цена сделки. Изменения видимого объёма могут означать снятие, исполнение, изменение или выход за глубину; причина неизвестна.</p>';
  const choose=document.createElement("button");
  choose.type="button";choose.className="btn ghost";choose.dataset.marketPicker="";
  if (!exact) choose.dataset.marketVenue="kraken:spot";
  choose.textContent="Выбрать пару";panel.querySelector(".tool-toolbar").prepend(choose);
  if(exact){
    panel.querySelector("h2").textContent="Historical Liquidity Heatmap · "+exact.product;
    panel.querySelector(".tool-note:last-child").textContent=
      "«Сейчас»: до 15 уровней на сторону, сбор при просмотре, до часа в памяти сервера. «История 6ч»: сохранённые снимки и временное дополнение для поддерживаемых пар. Пропуски остаются пустыми, середина стакана не означает цену сделки.";
    parent.querySelector(".catalog-depth")?.after(panel);
  } else if (parent.matches(".content")) parent.append(panel);
  else (parent.querySelector(".liq-main > .card") || parent).after(panel);
  let rows = [],
    stop = null,
    currentKey = "",
    lastBook = null;
  const canvas = panel.querySelector("canvas"),
    g = canvas.getContext("2d");
  const field = (id) => panel.querySelector("#" + id);
  const modes=document.createElement("div");
  modes.className="tool-toolbar";
  modes.innerHTML='<button id="heatArchive" class="btn ghost" type="button" aria-pressed="false">История 6ч</button><button id="heatNow" class="btn ghost" type="button" aria-pressed="true">Сейчас</button><button id="heatArchiveCsv" class="btn ghost" type="button" hidden>CSV архива</button><span id="heatArchiveInfo" class="tool-note" role="status"></span>';
  panel.querySelector("#heatStatus").before(modes);
  const archiveBtn=field("heatArchive"), liveBtn=field("heatNow"), archiveInfo=field("heatArchiveInfo"),csv=field("heatArchiveCsv");
  const viewportCount={live:Number(field("heatWindow").value),archive:500};
  field("heatWindow").max=exact?180:240;
  function elapsed(ms) {
    if(!Number.isFinite(ms)||ms<0)return "—";
    const min=Math.floor(ms/60000);
    return min<1?"< 1 мин":min<60?min+" мин":Math.floor(min/60)+" ч "+min%60+" мин";
  }
  function summarize(d) {
    const c=d.coverage, src=d.sources, time=t=>new Date(t).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"});
    if(!c||!src)return "Архив: "+d.rows.length+" снимков · "+time(d.rows[0].time)+"–"+time(d.rows.at(-1).time)+". Пропуски не заполняются.";
    const chunks=[
      "Снимки: "+(src.cloudflare?src.cloudflare.count+" Cloudflare + ":"")+src.github.count+" GitHub + "+src.runtime.count+" временно",
      c.binsWithObservation+"/"+c.totalBins+" интервалов по "+elapsed(c.binMs)+" со снимком",
      "последний в "+time(c.latestAt)+" ("+elapsed(c.latestAgeMs)+" назад)",
      "макс. пропуск "+elapsed(c.maxGapMs),
    ];
    if(src.cloudflare?.mode==="rotation")chunks.push("сбор по очереди, не каждую минуту");
    if(["stale","unavailable"].includes(src.cloudflare?.status))chunks.push("архив Cloudflare сейчас недоступен");
    if(src.github.status==="stale"||src.github.status==="unavailable")chunks.push("архив GitHub сейчас недоступен");
    return chunks.join(" · ")+".";
  }
  let previous=null, mode="live", preferred=null, archiveGeneration=0, archiveTimer=0, drawFrame=0, resumeArchive=null;
  function scheduleDraw() {
    if (drawFrame || document.hidden) return;
    drawFrame=requestAnimationFrame(()=>{
      drawFrame=0;
      renderCanvas();
    });
  }
  function visibleRows() {return mode==="archive" ? previous?.rows || [] : rows;}
  function updateBounds() {
    const offset=field("heatOffset");
    offset.max=Math.max(0,visibleRows().length-1);
    if(+offset.value>+offset.max) offset.value=offset.max;
  }
  function activate(value) {
    if(value==="archive"&&!previous?.rows.length)return;
    if(mode!==value) {
      const range=field("heatWindow");
      viewportCount[mode]=Number(range.value);
      range.max=value==="archive"?500:exact?180:240;
      range.value=viewportCount[value];
      field("heatOffset").value=0;
    }
    mode=value;
    csv.hidden=mode!=="archive";
    csv.disabled=!previous?.rows.length;
    archiveBtn.setAttribute("aria-pressed",String(mode==="archive"));
    liveBtn.setAttribute("aria-pressed",String(mode==="live"));
    field("heatStatus").hidden=mode==="archive";
    field("heatEvents").hidden=mode==="archive";
    updateBounds();
    scheduleDraw();
  }
  archiveBtn.onclick=()=>{preferred="archive";activate("archive");};
  liveBtn.onclick=()=>{preferred="live";activate("live");};
  csv.onclick=()=>{
    if(mode!=="archive"||!previous?.rows.length)return;
    const out=["timestamp_utc,source,side,price,base_size,mid"];
    for(const row of previous.rows) {
      if(!Number.isFinite(row.time)||!Number.isFinite(row.mid))continue;
      const t=new Date(row.time);
      if(!Number.isFinite(t.getTime()))continue;
      const origin=["github","runtime","cloudflare"].includes(row.source)?row.source:"unknown";
      for(const side of ["bids","asks"])for(const level of row[side]||[]) {
        if(Number.isFinite(level.price)&&Number.isFinite(level.size))
          out.push([t.toISOString(),origin,side,level.price,level.size,row.mid].join(","));
      }
    }
    const link=document.createElement("a"), object=URL.createObjectURL(new Blob([out.join("\n")+"\n"],{type:"text/csv;charset=utf-8"}));
    link.href=object;
    link.download="market-pulse-depth-"+new Date().toISOString().slice(0,10)+".csv";
    document.body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(object),1000);
  };
  function loadArchive(params) {
    clearTimeout(archiveTimer);
    const key=++archiveGeneration;
    previous=null;
    preferred=null;
    archiveBtn.disabled=true;
    archiveBtn.textContent="История 6ч";
    activate("live");
    viewportCount.archive=240;
    archiveInfo.textContent="Проверяем архив…";
    let busy=false;
    async function refresh() {
      if(document.hidden||key!==archiveGeneration||busy)return;
      busy=true;
      try{
        const r=await fetch("/api/lab/depth-archive?"+new URLSearchParams(params),{signal:AbortSignal.timeout(8000)});
        if(!r.ok)throw Error("archive");
        const d=await r.json();
        if(key!==archiveGeneration)return;
        if(!Array.isArray(d.rows))throw Error("archive");
        previous=d;
        archiveBtn.textContent=d.sources?.cloudflare?.mode==="rotation"?"Архив до 48ч":"История 6ч";
        archiveBtn.disabled=!d.rows.length;
        if(d.rows.length){
          const summary=summarize(d);
          if(archiveInfo.textContent!==summary)archiveInfo.textContent=summary;
          if(preferred!=="live")activate("archive");
        }else{
          activate("live");
          archiveInfo.textContent=d.status==="not_collected" ? "Эта пара пока не собирается в фоне." :
            d.status==="warming" ? (d.sources?.cloudflare?.mode==="rotation"?"Пара в очереди фонового сбора. Первый снимок ещё не получен.":"Фоновый архив накапливается.") : "Архив временно недоступен.";
        }
        if(d.status==="not_collected"){resumeArchive=null;return;}
      }catch{
        if(key!==archiveGeneration)return;
        archiveInfo.textContent=previous?.rows.length ? "Не удалось обновить архив. Показаны последние полученные снимки." : "Архив временно недоступен.";
      }finally{busy=false;}
      if(key===archiveGeneration)archiveTimer=setTimeout(refresh,120000);
    }
    resumeArchive=refresh;
    refresh();
  }

  function renderCanvas() {
    const width=canvas.clientWidth, height=canvas.clientHeight;
    if(width<1||height<1||!g)return;
    const ratio=Math.min(2,devicePixelRatio||1), w=Math.round(width*ratio), h=Math.round(height*ratio);
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
    g.setTransform(ratio,0,0,ratio,0,0);
    g.clearRect(0, 0, width, height);
    const palette = window.MPToolTheme?.() || {
      text: getComputedStyle(document.documentElement)
        .getPropertyValue("--text-2")
        .trim(),
      strong: getComputedStyle(document.documentElement)
        .getPropertyValue("--text")
        .trim(),
    };
    const archiveMode=mode==="archive";
    const all=visibleRows(), frequency=archiveMode ? previous.intervalMs : liveStep;
    const n = Math.min(240,+field("heatWindow").value),
      offset = +field("heatOffset").value,
      visible = all.slice(Math.max(0,all.length-offset-n),all.length-offset);
    if (!visible.length) {
      g.fillStyle = palette.text;
      g.fillText("Нет накопленной истории выбранного потока", 15, 30);
      return;
    }
    const levels = visible.flatMap((s) => [...s.bids, ...s.asks]);
    const low = Math.min(...levels.map((x) => x.price)),
      high = Math.max(...levels.map((x) => x.price));
    if (!(high > low)) return;
    const min = +field("heatMin").value,
      max = Math.max(...levels.map((x) => x.price * x.size)),
      intensity = +field("heatIntensity").value;
    const archiveEnd=previous?.coverage?.to??Date.now(), archiveStart=archiveEnd-(previous?.horizonMs??6*3600000);
    const start=archiveMode ? archiveStart : visible[0].time;
    const span=archiveMode ? archiveEnd-archiveStart : Math.max(frequency,visible.at(-1).time-start);
    const x = (t) =>
        50 +
        ((t-start)/span) *
          (width - 125),
      y = (p) => 20 + ((high - p) / (high - low)) * (height - 55);
    for (const s of visible) {
      for (const [side, list] of [
        ["bid", s.bids],
        ["ask", s.asks],
      ])
        for (const l of list) {
          const value = l.price * l.size;
          if (value < min) continue;
          const alpha = Math.min(0.95, Math.sqrt(value / max) * intensity);
          g.fillStyle =
            side === "bid"
              ? `rgba(${document.documentElement.dataset.theme === "light" ? "46,79,255" : "166,180,250"},${alpha})`
              : `rgba(${document.documentElement.dataset.theme === "light" ? "29,29,31" : "245,245,247"},${alpha})`;
          g.fillRect(
            x(s.time),
            y(l.price),
            archiveMode ? 2 : Math.min(18,((width - 125) * frequency) / span + 1),
            3,
          );
        }
    }
    if(archiveMode) {
      // One point per observed timestamp; do not visually fill an empty period.
      g.fillStyle=palette.strong;
      for(const s of visible) g.fillRect(x(s.time)-1,y(s.mid)-1,3,3);
    } else {
      g.strokeStyle = palette.strong;
      g.lineWidth = 1.5;
      g.beginPath();
      let prev = null;
      for (const s of visible) {
        if (!prev || s.time - prev.time > frequency * (exact ? 2 : 3)) g.moveTo(x(s.time), y(s.mid));
        else g.lineTo(x(s.time), y(s.mid));
        prev = s;
      }
      g.stroke();
    }
    g.fillStyle = palette.text;
    g.font = "10px monospace";
    g.fillText(new Date(start).toLocaleTimeString(), 45, height - 8);
    g.fillText(
      new Date(archiveMode?archiveEnd:visible.at(-1).time).toLocaleTimeString(),
      width - 145,
      height - 8,
    );
        const compact=new Intl.NumberFormat("en-US",{maximumSignificantDigits:8,notation:high<0.0001?"scientific":"standard"});
    g.fillText(compact.format(high),width-72,20);
    g.fillText(compact.format(low),width-72,height-35);
  }
  function subscribe() {
    const asset = document.querySelector("#liquidityAsset").value,
      exchange =
        document.querySelector("#liquidityVenue [data-venue].active")?.dataset
          .venue ||
        document.querySelector("#liquidityVenue").value ||
        "hyperliquid",
      key = exchange + asset;
    if (key === currentKey) return;
    currentKey = key;
    stop?.();
    rows = [];
    loadArchive({exchange,asset});
    lastBook = null;
    scheduleDraw();
    stop = MPData.subscribe({ asset, exchange, kind: "book" }, (d) => {
      const beforeTime=rows.at(-1)?.time;
      if (d.history) rows = d.history;
      if (d.snapshot) {
        rows = [
          ...rows.filter((x) => x.time !== d.snapshot.time),
          d.snapshot,
        ].slice(-900);
        if (lastBook) {
          const before = new Map(
            [...lastBook.bids, ...lastBook.asks].map((x) => [x.price, x.size]),
          );
          let added = 0,
            reduced = 0;
          for (const l of [...d.snapshot.bids, ...d.snapshot.asks]) {
            const old = before.get(l.price);
            if (old === undefined || l.size > old) added++;
            if (old !== undefined && l.size < old) reduced++;
          }
          field("heatEvents").textContent =
            `Изменения в совпадающих видимых уровнях: увеличение/появление ${added}; уменьшение ${reduced}. Исчезновение вне глубины не классифицируется как снятие.`;
        }
        lastBook = d.snapshot;
      }
      field("heatStatus").textContent =
        `${d.status} · ${exchange} ${asset} · с ${new Date(rows[0]?.time || d.startedAt).toLocaleString()} · снимков ${rows.length} · последнее ${d.lastAt ? new Date(d.lastAt).toLocaleTimeString() : "—"}`;
      if(mode==="live"&&beforeTime!==rows.at(-1)?.time){updateBounds();scheduleDraw();}
    });
  }
  for (const el of panel.querySelectorAll("input")) el.oninput = scheduleDraw;
  field("heatLive").onclick = () => {
    field("heatOffset").value = 0;
    scheduleDraw();
  };
  canvas.onwheel = (e) => {
    e.preventDefault();
    field("heatWindow").value = Math.max(
      10,
      Math.min(+field("heatWindow").max, +field("heatWindow").value + Math.sign(e.deltaY) * 20),
    );
    scheduleDraw();
  };
  let dragX = 0,
    offset = 0;
  canvas.onpointerdown = (e) => {
    dragX = e.clientX;
    offset = +field("heatOffset").value;
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = (e) => {
    if (e.buttons) {
      field("heatOffset").value = Math.max(
        0,
        Math.min(
          visibleRows().length - 1,
          offset +
            Math.round(
              ((e.clientX - dragX) / canvas.clientWidth) *
                +field("heatWindow").value,
            ),
        ),
      );
      scheduleDraw();
    }
  };
  new ResizeObserver(scheduleDraw).observe(canvas);
  addEventListener("mp:toolthemechange", scheduleDraw);
  if(exact){
    loadArchive(exact);
    const cap=180;
    field("heatWindow").max=cap;
    field("heatOffset").max=0;
    field("heatStatus").textContent="Ожидаем первый снимок · "+exact.venue+" · "+exact.product;
    let historyLabel;
    const onHistory = ({detail:d})=>{
      if(d.error){
        field("heatStatus").textContent=(rows.length?"Показана последняя доступная история · ":"Нет снимков · ")+d.error;
        return;
      }
      const isDelta=Number.isSafeInteger(d.historyAfter) && rows.at(-1)?.time===d.historyAfter;
      if(isDelta && !d.history?.length && rows[0]?.time===d.historyFrom) {
        if(historyLabel && field("heatStatus").textContent!==historyLabel)field("heatStatus").textContent=historyLabel;
        return;
      }
      if(isDelta)rows=[...rows.filter(row=>row.time>=d.historyFrom),...(d.history||[])].slice(-cap);
      else rows=d.history||[];
      historyLabel=exact.venue+" · "+exact.product+" · снимков "+rows.length+
        (rows.length ? " · с "+new Date(rows[0].time).toLocaleTimeString()+" до "+new Date(rows.at(-1).time).toLocaleTimeString() : "");
      field("heatStatus").textContent=historyLabel;
      if(mode==="live"){updateBounds();scheduleDraw();}
    };
    addEventListener("mp:catalog-depth-history",onHistory);
    stop=()=>removeEventListener("mp:catalog-depth-history",onHistory);
  }else{
    document.querySelector("#liquidityAsset").addEventListener("change", subscribe);
    document.querySelector("#liquidityVenue").addEventListener("click",()=>requestAnimationFrame(subscribe));
    subscribe();
  }
  document.addEventListener("visibilitychange",()=>{if(!document.hidden){clearTimeout(archiveTimer);resumeArchive?.();scheduleDraw();}});
  addEventListener("pagehide",()=>{stop?.();++archiveGeneration;clearTimeout(archiveTimer);cancelAnimationFrame(drawFrame);},{once:true});
})();
