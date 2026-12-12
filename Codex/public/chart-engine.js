/* Market Pulse chart renderer: local Lightweight Charts + our indicators and drawing layer. */
(function () {
  let loading;
  const themeColors = () =>
    window.MPToolTheme?.() || {
      bg: "#141416",
      text: "#999",
      line: "rgba(128,128,128,.15)",
      accent: "#a6b4fa",
      up: "#34d27b",
      down: "#ff5a4f",
    };
  const alpha = (color, opacity) => {
    if (/^#[0-9a-f]{6}$/i.test(color))
      return `rgba(${parseInt(color.slice(1, 3), 16)},${parseInt(color.slice(3, 5), 16)},${parseInt(color.slice(5, 7), 16)},${opacity})`;
    return color;
  };
  const fmt = (n) =>
    Number.isFinite(n)
      ? new Intl.NumberFormat("en-US", {
          maximumFractionDigits: n < 1 ? 7 : 2,
        }).format(n)
      : "—";
  const pricePrecision = (value) => value > 0 && value < 1
    ? Math.min(9, Math.max(4, Math.ceil(-Math.log10(value)) + 3)) : 2;
  const priceFormatters = new Map();
  function formatPrice(value, reference = value) {
    if (!Number.isFinite(value)) return "—";
    const precision = pricePrecision(reference);
    if (!priceFormatters.has(precision))
      priceFormatters.set(precision, new Intl.NumberFormat("en-US", { maximumFractionDigits: precision }));
    return priceFormatters.get(precision).format(value);
  }
  function load() {
    if (window.LightweightCharts) return Promise.resolve();
    if (!loading)
      loading = new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = "/chart-vendor.js";
        s.onload = resolve;
        s.onerror = () => {
          loading = null;
          s.remove();
          reject(new Error("Не удалось загрузить графический движок"));
        };
        document.head.append(s);
      });
    return loading;
  }
  const isPosition = type => type === "long" || type === "short";
  function create(
    host,
    {
      area = false,
      overview = false,
      storageKey = "",
      legacyKeys = [],
      training = false,
      terminalView = false,
      onHover = () => {},
    } = {},
  ) {
    let colors = themeColors();
    host.replaceChildren();
    host.classList.add("mp-engine");
    const main = document.createElement("div");
    main.className = "mp-plot";
    main.setAttribute("role", "img");
    main.setAttribute(
      "aria-label",
      "Интерактивный график цены: перетаскивание для перемещения, колесо для масштаба",
    );
    host.append(main);
    let candles = [],
      mode = area ? "line" : "candles",
      tool = "cursor",
      draft = [], preview = null,
      drawings = [],
      pastDrawings = [],
      futureDrawings = [],
      magnet = false,
      selected = null,
      drawingSeries = [],
      indicatorSeries = [],
      panes = [],
      destroyed = false,
      syncing = false;
    const gridColors = () => terminalView
      ? { vertical: alpha(colors.strong || "#999999", 0.045), horizontal: alpha(colors.strong || "#999999", 0.065) }
      : { vertical: colors.line, horizontal: colors.line };
    const grid = gridColors();
    const baseOptions = {
      layout: {
        background: { type: "solid", color: colors.bg },
        textColor: colors.text,
        fontFamily:
          getComputedStyle(document.documentElement)
            .getPropertyValue("--font")
            .trim() || "Inter,sans-serif",
        fontSize: terminalView ? 12 : 11,
      },
      grid: {
        vertLines: { color: grid.vertical },
        horzLines: { color: grid.horizontal },
      },
      rightPriceScale: { borderColor: colors.line, minimumWidth: 72 },
      timeScale: {
        borderColor: colors.line,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 8,
      },
      crosshair: {
        mode: 0,
        vertLine: { color: colors.text, labelBackgroundColor: colors.bg },
        horzLine: { color: colors.text, labelBackgroundColor: colors.bg },
      },
      localization: { locale: "ru-RU" },
      handleScroll: { vertTouchDrag: false },
      handleScale: {
        axisPressedMouseMove: true,
        mouseWheel: true,
        pinch: true,
      },
    };
    if (training) {
      const barLabel = time => "№" + Math.round(time / 3600);
      baseOptions.localization.timeFormatter = barLabel;
      baseOptions.timeScale.tickMarkFormatter = barLabel;
      baseOptions.timeScale.rightOffset = 12;
    }
    const chart = LightweightCharts.createChart(main, baseOptions);
    const priceFormat = { type: "price", precision: 2, minMove: 0.01 };
    const candleSeries = chart.addCandlestickSeries({
      upColor: colors.up,
      downColor: colors.down,
      borderVisible: false,
      wickUpColor: colors.up,
      wickDownColor: colors.down,
      priceFormat,
    });
    const areaSeries = chart.addAreaSeries({
      lineColor: colors.accent,
      topColor: alpha(colors.accent, 0.22),
      bottomColor: alpha(colors.accent, 0),
      lineWidth: 2,
      priceFormat,
      visible: mode === "line",
    });
    candleSeries.applyOptions({ visible: mode === "candles" });
    const volume = chart.addHistogramSeries({
      priceFormat: { type: "volume" },
      priceScaleId: "volume",
      priceLineVisible: false,
      lastValueVisible: false,
    });
    chart
      .priceScale("volume")
      .applyOptions({ scaleMargins: { top: 0.83, bottom: 0 }, visible: false });
    chart.priceScale("right").applyOptions({
      scaleMargins: { top: 0.08, bottom: overview ? 0.13 : 0.23 },
    });
    if (overview) {
      volume.applyOptions({ visible: false });
      chart.applyOptions({
        timeScale: { rightOffset: 0 },
        handleScroll: {
          mouseWheel: false,
          pressedMouseMove: false,
          horzTouchDrag: false,
          vertTouchDrag: false,
        },
        handleScale: {
          axisPressedMouseMove: false,
          mouseWheel: false,
          pinch: false,
        },
      });
    }
    const series = () => (mode === "line" ? areaSeries : candleSeries);
    const changed = () => {
      try {
        if (storageKey)
          localStorage.setItem(storageKey, JSON.stringify(drawings));
      } catch {}
    };
    if (storageKey)
      try {
        const stored = localStorage.getItem(storageKey);
        let d = stored === null ? [] : JSON.parse(stored);
        if (stored === null) {
          for (const key of legacyKeys) {
            try {
              const old = JSON.parse(localStorage.getItem(key));
              if (Array.isArray(old)) d.push(...old);
            } catch {}
          }
        }
        if (Array.isArray(d))
          drawings = d
            .filter(
              (v) =>
                [
                  "horizontal",
                  "vertical",
                  "trend",
                  "ray",
                  "rectangle",
                  "fibonacci",
                  "measure", "long", "short",
                ].includes(v?.type) &&
                Array.isArray(v.points) &&
                v.points.length > 0 &&
                (isPosition(v.type) ? v.points.length === 3 : v.points.length <= 2) &&
                v.points.every(
                  (p) =>
                    Number.isFinite(p?.time) &&
                    Number.isFinite(p.price) &&
                    p.time > 0 &&
                    p.price > 0,
                ),
            );
      } catch {}
    const measurement = document.createElement("div");
    measurement.className = "mp-measurement";
    measurement.hidden = true;
    host.append(measurement);
    function resize() {
      if (destroyed) return;
      const w = main.clientWidth,
        h = main.clientHeight;
      if (w && h) chart.resize(w, h);
      for (const p of panes)
        if (p.box.clientWidth)
          p.chart.resize(p.box.clientWidth, p.box.clientHeight);
    }
    const ro = new ResizeObserver(resize);
    ro.observe(host);
    ro.observe(main);
    chart.subscribeCrosshairMove((p) => {
      const c = candles.find((c) => c.time === p.time);
      onHover(c || candles.at(-1));
    });
    function syncRanges(source) {
      source.timeScale().subscribeVisibleTimeRangeChange((range) => {
        if (syncing || !range || destroyed) return;
        syncing = true;
        try {
          for (const target of [chart, ...panes.map((p) => p.chart)])
            if (target !== source && target.timeScale().getVisibleRange())
              target.timeScale().setVisibleRange(range);
        } finally {
          syncing = false;
        }
      });
    }
    syncRanges(chart);
    function draw() {
      host.dataset.drawingCount = String(drawings.length);
      scheduleSMC();
      for (const item of drawingSeries) {
        if (item.priceLine) series().removePriceLine(item.priceLine);
        else chart.removeSeries(item.series);
      }
      drawingSeries = [];
      for (const d of drawings) {
        if (d.type === "measure" && d.points.length === 2 && d.points[0].time !== d.points[1].time) {
          const s = chart.addLineSeries({
            color: d.type === "measure" ? "#E0BD77" : colors.accent,
            lineWidth: 2,
            priceLineVisible: false,
            lastValueVisible: false,
            crosshairMarkerVisible: false,
            autoscaleInfoProvider: () => null,
          });
          let points = [...d.points];
          s.setData(
            points
              .sort((a, b) => a.time - b.time)
              .map((p) => ({ time: p.time, value: p.price })),
          );
          drawingSeries.push({ series: s });
        }
      }
      const measure = [...drawings]
        .reverse()
        .find((d) => d.type === "measure" && d.points.length === 2);
      measurement.hidden = !measure;
      if (measure) {
        const [a, b] = measure.points,
          delta = b.price - a.price;
        measurement.textContent = `Измерение: ${delta >= 0 ? "+" : ""}${fmt(delta)} · ${((delta / a.price) * 100).toFixed(2)}% · ${Math.abs(b.time - a.time) / 60} мин`;
      }
    }
    function checkpoint() {
      pastDrawings.push(JSON.stringify(drawings));
      pastDrawings = pastDrawings.slice(-40);
      futureDrawings = [];
    }
    function drawingClick(p) {
      if (["cursor", "edit"].includes(tool) || !p.point || typeof p.time !== "number") return;
      let price = series().coordinateToPrice(p.point.y);
      const candle = candles.find((c) => c.time === p.time);
      if (magnet && candle)
        price = [candle.open, candle.high, candle.low, candle.close].sort(
          (a, b) => Math.abs(a - price) - Math.abs(b - price),
        )[0];
      if (!Number.isFinite(price) || price <= 0) return;
      if (isPosition(tool)) {
        const step = candles[1]?.time - candles[0]?.time || 3600;
        const right = p.time + step * 12;
        const sign = tool === "long" ? 1 : -1;
        const distance = Math.min(price * 0.2, Math.abs(series().coordinateToPrice(p.point.y + 30) - price)) || price * 0.01;
        checkpoint();
        const drawing = {type:tool,points:[
          {time:p.time,price}, {time:right,price:price + sign * 1.5 * distance}, {time:right,price:price - sign * distance},
        ]};
        drawings.push(drawing);
        selectDrawing(drawing); draw(); changed();
        host.dispatchEvent(new CustomEvent("drawingcomplete"));
        return;
      }
      draft.push({ time: p.time, price });
      preview=null; scheduleSMC();
      if (["horizontal", "vertical"].includes(tool) || draft.length === 2) {
        if (draft.length === 2 && draft[0].time === draft[1].time && tool !== "trend") {
          draft = [];
          return;
        }
        checkpoint();
        drawings.push({ type: tool, points: draft });
        selectDrawing(drawings.at(-1));
        draft = [];
        draw();
        changed();
        host.dispatchEvent(new CustomEvent("drawingcomplete"));
      }
    }
    // Native pointer-up avoids browser double-click coalescing between two anchors.
    const onDrawingPointer = (e) => {
      if (["cursor", "edit"].includes(tool)) return;
      const r = main.getBoundingClientRect(),
        point = { x: e.clientX - r.left, y: e.clientY - r.top };
      if (
        point.x < 0 ||
        point.x > main.clientWidth - 72 ||
        point.y < 0 ||
        point.y > main.clientHeight - 24
      )
        return;
      const time = chart.timeScale().coordinateToTime(point.x);
      if (typeof time === "number") drawingClick({ point, time });
    };
    main.addEventListener("pointerup", onDrawingPointer, true);

    let activeIndicators = [],
      indicatorUpdates = [];
    function refreshIndicators() {
      const values = candles.map((c) => c.close);
      syncing = true;
      try {
        for (const update of indicatorUpdates) update(values);
        const range = chart.timeScale().getVisibleRange();
        if (range)
          panes.forEach((p) => {
            if (p.chart.timeScale().getVisibleRange())
              p.chart.timeScale().setVisibleRange(range);
          });
      } finally {
        syncing = false;
      }
    }
    function indicators(selected) {
      activeIndicators = selected;
      indicatorSeries.forEach((s) => chart.removeSeries(s));
      indicatorSeries = [];
      indicatorUpdates = [];
      for (const p of panes) {
        p.chart.remove();
        p.box.remove();
      }
      panes = [];
      const math = window.MPIndicators;
      if (!math) return;
      const overlay = (label, calculate, color) => {
        const s = chart.addLineSeries({
          color,
          lineWidth: 1,
          title: label,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
        });
        indicatorSeries.push(s);
        indicatorUpdates.push((values) =>
          s.setData(math.points(candles, calculate(values))),
        );
      };
      if (selected.includes("EMA"))
        overlay("EMA 20", (v) => math.ema(v, 20), colors.accent);
      if (selected.includes("SMA"))
        overlay("SMA 50", (v) => math.sma(v, 50), "#F5BC68");
      if (selected.includes("VWAP"))
        overlay("VWAP UTC", () => math.vwap(candles), "#69BCED");
      function pane(name) {
        const box = document.createElement("div");
        box.className = "mp-subpane";
        const label = document.createElement("span");
        label.textContent = name;
        label.className = "pane-label";
        box.append(label);
        host.append(box);
        const ch = LightweightCharts.createChart(box, {
          ...baseOptions,
          timeScale: { ...baseOptions.timeScale, visible: false },
          rightPriceScale: { borderColor: colors.line, minimumWidth: 72 },
        });
        panes.push({ box, chart: ch });
        syncRanges(ch);
        return ch;
      }
      if (selected.includes("RSI")) {
        const p = pane("RSI · 14"),
          s = p.addLineSeries({
            color: colors.accent,
            lineWidth: 1,
            priceLineVisible: false,
            lastValueVisible: false,
          });
        indicatorUpdates.push((v) =>
          s.setData(math.points(candles, math.rsi(v))),
        );
        for (const price of [30, 70])
          s.createPriceLine({
            price,
            color: "#575168",
            lineWidth: 1,
            lineStyle: 2,
            axisLabelVisible: true,
          });
      }
      if (selected.includes("MACD")) {
        const p = pane("MACD · 12 / 26 / 9"),
          h = p.addHistogramSeries({
            priceLineVisible: false,
            lastValueVisible: false,
          }),
          line = p.addLineSeries({
            color: colors.accent,
            lineWidth: 1,
            priceLineVisible: false,
            lastValueVisible: false,
          }),
          signal = p.addLineSeries({
            color: "#F5BC68",
            lineWidth: 1,
            priceLineVisible: false,
            lastValueVisible: false,
          });
        indicatorUpdates.push((v) => {
          const d = math.macd(v);
          h.setData(
            math.points(candles, d.histogram).map((p) => ({
              ...p,
              color:
                p.value >= 0 ? alpha(colors.up, 0.5) : alpha(colors.down, 0.5),
            })),
          );
          line.setData(math.points(candles, d.line));
          signal.setData(math.points(candles, d.signal));
        });
      }
      refreshIndicators();
      resize();
      const range = chart.timeScale().getVisibleRange();
      if (range) {
        syncing = true;
        panes.forEach((p) => {
          if (p.chart.timeScale().getVisibleRange())
            p.chart.timeScale().setVisibleRange(range);
        });
        syncing = false;
      }
    }
    function showLatest() {
      if (!candles.length || destroyed) return;
      const scale = chart.timeScale();
      const visibleBars = terminalView
        ? Math.max(24, Math.min(130, Math.floor((main.clientWidth - 76) / 5.5))) : 130;
      if (terminalView) chart.priceScale("right").applyOptions({ autoScale: true });
      scale.setVisibleLogicalRange({
        from: Math.max(0, candles.length - (overview ? candles.length : visibleBars)),
        to: candles.length + (terminalView && visibleBars < 75 ? 2 : 3),
      });
    }
    let first = true;
    function setData(data) {
      if (destroyed) return;
      candles = data;
      const precision = pricePrecision(data.at(-1)?.close);
      for (const s of [candleSeries, areaSeries])
        s.applyOptions({
          priceFormat: { type: "price", precision, minMove: 10 ** -precision },
        });
      syncing = true;
      candleSeries.setData(data);
      areaSeries.setData(data.map((c) => ({ time: c.time, value: c.close })));
      volume.setData(
        data.map((c) => ({
          time: c.time,
          value: c.volume,
          color:
            c.close >= c.open
              ? alpha(colors.up, 0.22)
              : alpha(colors.down, 0.22),
        })),
      );
      if (first && data.length) {
        first = false;
        showLatest();
      }
      refreshIndicators();
      syncing = false;
      draw();
      onHover(data.at(-1));
      resize();
      scheduleSMC();
    }
    function setMode(next) {
      for (const item of drawingSeries)
        if (item.priceLine) series().removePriceLine(item.priceLine);
      drawingSeries = drawingSeries.filter((i) => !i.priceLine);
      mode = next;
      candleSeries.applyOptions({ visible: mode === "candles" });
      areaSeries.applyOptions({ visible: mode === "line" });
      draw();
    }
    let lastStructures = [],
      smcFrame = 0,
      hitboxes = [],
      smcStyle = { opacity: 0.07, colors: {} };
    const overlay = document.createElement("canvas");
    overlay.className = "mp-smc-overlay";
    overlay.setAttribute("aria-hidden", "true");
    main.style.position = "relative";
    main.append(overlay);
    const editable = new Set(["trend", "ray", "rectangle", "horizontal"]);
    const svgNS = "http://www.w3.org/2000/svg";
    const handles = document.createElementNS ? document.createElementNS(svgNS, "svg") : null;
    if (handles) {
      handles.style.cssText = "position:absolute;inset:0;pointer-events:none;touch-action:none;z-index:3;overflow:hidden";
      main.append(handles);
      handles.addEventListener("touchstart", e=>{
        if(e.target.dataset.index!==undefined && !drawings[Number(e.target.dataset.index)]?.locked) e.preventDefault();
      }, {passive:false});
    }
    function selectDrawing(d) {
      selected = d;
      host.dispatchEvent(new CustomEvent("drawingselection", {detail:d ? {
        color:d.color || colors.accent, width:d.width || 2, dash:d.dash || "solid", locked:!!d.locked
      } : null}));
      scheduleSMC();
    }
    // Keep SVG targets mounted while dragging so pointer events and labels stay stable.
    const attributes = new WeakMap();
    function renderDrawings(w,h) {
      if (!handles) return;
      if (!drawings.length && !draft.length && !handles.childElementCount) return;
      handles.style.width=w+"px"; handles.style.height=h+"px";
      handles.setAttribute("width", w);
      handles.setAttribute("height", h);
      let slot = 0;
      function shape(tag, attrs, index, anchor, interactive, label) {
        let node = handles.children[slot++];
        if (node?.localName !== tag) {
          const next = document.createElementNS(svgNS,tag);
          if (node) node.replaceWith(next); else handles.append(next);
          node = next;
        }
        if (interactive && ["cursor","edit"].includes(tool)) {
          Object.assign(attrs,{"data-index":index,"data-anchor":anchor,"pointer-events":tag==="circle"||tag==="rect"&&isPosition(drawings[index].type)?"all":"stroke"});
          node.style.touchAction = "none";
        }
        const previous = attributes.get(node) || {};
        for (const key in previous) if (!(key in attrs)) node.removeAttribute(key);
        for (const key in attrs) if (attrs[key] !== previous[key]) node.setAttribute(key,attrs[key]);
        if (label !== undefined && node.textContent !== label) node.textContent = label;
        attributes.set(node,attrs);
      }
      const grips=[];
      function handle(cx,cy,i,anchor,color,visible){
        grips.push({cx,cy,i,anchor,color,visible});
      }
      function paintGrip({cx,cy,i,anchor,color,visible}){
        if(visible)shape("circle",{cx,cy,r:4.5,stroke:color,fill:colors.bg},i,anchor,false);
        shape("circle",{cx,cy,r:14,fill:"transparent",stroke:"none"},i,anchor,true);
      }
      drawings.forEach((d,i) => {
        const pts = d.points.map(p => [xAt(p.time), series().priceToCoordinate(p.price)]);
        if (!pts.flat().every(Number.isFinite)) return;
        const [x,y] = pts[0], [bx,by] = pts[1] || pts[0];
        if(isPosition(d.type)){
          const [entry,target,stop]=d.points;
          const sy=pts[2][1], color=d.color||colors.accent;
          const ratio=Math.abs((target.price-entry.price)/(entry.price-stop.price));
          for(const [end,tint] of [[by,colors.up],[sy,colors.down]]){
            shape("rect",{x,y:Math.min(y,end),width:Math.max(1,bx-x),height:Math.abs(end-y),
              fill:tint,"fill-opacity":0.16,stroke:tint,"stroke-opacity":0.72},i,-1,true);
          }
          shape("line",{x1:x,y1:y,x2:bx,y2:y,stroke:color,"stroke-width":d.width||2,"stroke-dasharray":({dash:"8 5",dot:"2 4"})[d.dash]||"none"},i,-1,false);
          const labelX=Math.max(3,Math.min(w-112,x+6));
          if(bx>0 && x<w){
            const lines=[[by,"Цель "+fmt(target.price),colors.up],[sy,"Стоп "+fmt(stop.price),colors.down],
              [y,(d.type==="long"?"Лонг ":"Шорт ")+fmt(entry.price)+" · "+fmt(ratio)+"R",color]];
            for(const [py,label,fill] of lines)shape("text",{x:labelX,y:py-4,fill,stroke:colors.bg,
              "stroke-width":2.5,"paint-order":"stroke","font-size":11,"font-weight":600},i,-1,false,label);
          }
          handle(x,y,i,0,color,selected===d);
          handle(bx,by,i,1,colors.up,selected===d);
          handle(bx,sy,i,2,colors.down,selected===d);
          return;
        }
        let tag="line", coords={x1:x,y1:y,x2:bx,y2:by};
        if (d.type==="vertical") coords={x1:x,x2:x,y1:0,y2:h};
        if (d.type==="horizontal") coords={x1:0,x2:w,y1:y,y2:y};
        if (d.type==="rectangle") { tag="rect"; coords={x:Math.min(x,bx),y:Math.min(y,by),width:Math.abs(bx-x),height:Math.abs(by-y)}; }
        if (d.type==="ray" && bx!==x) { const edge=bx>x?w:0; coords.x2=edge; coords.y2=y+(by-y)*(edge-x)/(bx-x); }
        const color=d.color || colors.accent;
        if(editable.has(d.type)) shape(tag,{...coords,stroke:color,fill:tag==="rect"?color:"none","fill-opacity":0.08,"stroke-width":d.width||2,"stroke-dasharray":({dash:"8 5",dot:"2 4"})[d.dash]||"none"},i,-1,false);
        shape(tag,{...coords,fill:"none",stroke:"transparent","stroke-width":22},i,-1,true);
        if (selected===d || d.type==="trend" || d.type==="ray")
          pts.forEach(([cx,cy],j)=>handle(cx,cy,i,j,color,selected===d));
      });
      for(const grip of grips.filter(g=>!g.visible))paintGrip(grip);
      for(const grip of grips.filter(g=>g.visible))paintGrip(grip);
      if(draft.length===1){
        const x=xAt(draft[0].time),y=series().priceToCoordinate(draft[0].price);
        if(preview){
          const bx=xAt(preview.time),by=series().priceToCoordinate(preview.price);
          const style={stroke:colors.accent,"stroke-width":1.5,"stroke-dasharray":"4 4",fill:"none"};
          if(tool==="rectangle")shape("rect",{x:Math.min(x,bx),y:Math.min(y,by),width:Math.abs(bx-x),height:Math.abs(by-y),...style},-1,-1,false);
          else shape("line",{x1:x,y1:y,x2:bx,y2:by,...style},-1,-1,false);
        }
        shape("circle",{cx:x,cy:y,r:4,stroke:colors.accent,fill:colors.bg},-1,-1,false);
      }
      while(handles.childElementCount>slot)handles.lastElementChild.remove();
    }
    let drag;
    function anchorAt(e,snap) {
      const r=main.getBoundingClientRect();
      const scale=chart.timeScale(), x=e.clientX-r.left;
      let time=scale.coordinateToTime(x);
      if(time===null && candles.length>1){
        const logical=scale.coordinateToLogical(x), last=candles.at(-1);
        if(Number.isFinite(logical) && logical>candles.length-1)
          time=last.time+Math.round(logical-candles.length+1)*(last.time-candles.at(-2).time);
      }
      let price=series().coordinateToPrice(e.clientY-r.top);
      if (typeof time!=="number" || !(price>0)) return null;
      const c=snap && magnet && candles.find(v=>v.time===time);
      if (c) price=[c.open,c.high,c.low,c.close].reduce((a,b)=>Math.abs(a-price)<Math.abs(b-price)?a:b);
      return {time,price};
    }
    function finishDrag(e,cancel=false) {
      if (!drag || drag.id!==e.pointerId) return;
      if (cancel) selected.points=drag.points;
      else if (drag.moved) {
        pastDrawings.push(drag.before); pastDrawings=pastDrawings.slice(-40); futureDrawings=[]; changed();
      }
      drag=null; if(selected?.type==="measure")draw(); else scheduleSMC(); e.stopPropagation();
    }
    main.addEventListener("pointerdown",e=>{
      if (!handles || !handles.contains(e.target) || e.target.dataset.index===undefined || drag) return;
      const d=drawings[Number(e.target.dataset.index)], start=anchorAt(e,false);
      if (!d || !start) return;
      selectDrawing(d);
      if (d.locked) return;
      drag={id:e.pointerId,start,anchor:Number(e.target.dataset.anchor),points:d.points.map(p=>({...p})),before:JSON.stringify(drawings),x:e.clientX,y:e.clientY};
      main.setPointerCapture(e.pointerId);e.stopPropagation();e.preventDefault();
    },true);
    main.addEventListener("pointermove",e=>{
      if (!drag){
        if(draft.length===1){preview=anchorAt(e,true);scheduleSMC();}
        return;
      }
      if (drag.id!==e.pointerId || !selected) return;
      if (!drag.moved && Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<4) return;
      const dest=anchorAt(e,true); if (!dest) return;
      const next=drag.points.map((p,i)=>drag.anchor===i?dest:drag.anchor>=0?p:{
        time:p.time+dest.time-drag.start.time,price:p.price+dest.price-drag.start.price
      });
      if(isPosition(selected.type)){
        if(drag.anchor===1)next[2]={...next[2],time:dest.time};
        if(drag.anchor===2)next[1]={...next[1],time:dest.time};
        const [entry,target,stop]=next, sign=selected.type==="long"?1:-1;
        if(target.time<=entry.time || sign*(target.price-entry.price)<=0 || sign*(entry.price-stop.price)<=0)return;
      }
      if(next.some(p=>p.price<=0||p.time<=0)||(next.length===2&&selected.type!=="trend"&&next[0].time===next[1].time)) return;
      selected.points=next;drag.moved=true;scheduleSMC();e.stopPropagation();
    },true);
    main.addEventListener("pointerup",e=>finishDrag(e),true);
    main.addEventListener("pointercancel",e=>finishDrag(e,true),true);
    main.addEventListener("lostpointercapture",e=>finishDrag(e,true));
    const tooltip = document.createElement("div");
    tooltip.className = "mp-smc-tooltip";
    tooltip.hidden = true;
    main.append(tooltip);
    const smcShortLabels = {
      "Order Block": "OB",
      "Inverse FVG": "iFVG",
      "Breaker Block": "BB",
      "Rejection Block": "RB",
    };
    const smcColors = {
      BOS: "#38BDF8",
      CHoCH: "#FBBF24",
      MSS: "#F59E0B",
      "Order Block": "#8B5CF6",
      "Breaker Block": "#A78BFA",
      "Liquidity Sweep": "#F97316",
      Compression: "#C084FC",
      BPR: "#A78BFA",
    };
    const structureLines = new Set([
      "BOS", "CHoCH", "MSS", "Liquidity Sweep", "False Breakout",
      "HH", "HL", "LH", "LL",
    ]);
    const pointMarks = new Set(["Liquidity Sweep", "HH", "HL", "LH", "LL"]);
    const referenceLines = new Set([
      "Equal Highs", "Equal Lows", "BSL", "SSL", "High Cluster", "Low Cluster",
      "Previous Day High", "Previous Day Low",
      "Previous Week High", "Previous Week Low",
    ]);
    function xAt(time) {
      const scale = chart.timeScale(),
        x = scale.timeToCoordinate(time);
      if (x !== null) return x;
      if (!candles.length) return null;
      let lo = 0,
        hi = candles.length - 1;
      while (lo < hi) {
        const m = Math.floor((lo + hi) / 2);
        if (candles[m].time < time) lo = m + 1;
        else hi = m;
      }
      const i = lo,
        step = candles[1]?.time - candles[0].time || 3600;
      const logical =
        time < candles[0].time
          ? (time - candles[0].time) / step
          : time > candles.at(-1).time
            ? candles.length - 1 + (time - candles.at(-1).time) / step
            : i > 0
              ? i -
                1 +
                (time - candles[i - 1].time) /
                  (candles[i].time - candles[i - 1].time)
              : 0;
      return scale.logicalToCoordinate(logical);
    }
    let hadCanvasInk=false;
    function paintStructures() {
      smcFrame = 0;
      if (destroyed) return;
      const w = main.clientWidth - 72,
        h = main.clientHeight - 24,
        dpr = devicePixelRatio || 1;
      renderDrawings(w,h);
      const needsInk=lastStructures.length>0||drawings.some(d=>d.type==="vertical"||d.type==="fibonacci");
      if(!needsInk&&!hadCanvasInk)return;
      hadCanvasInk=needsInk;
      const width=Math.max(1, Math.round(main.clientWidth * dpr)), height=Math.max(1, Math.round(main.clientHeight * dpr));
      if(overlay.width!==width) overlay.width=width;
      if(overlay.height!==height) overlay.height=height;
      const g = overlay.getContext("2d");
      if(g.setTransform) g.setTransform(dpr,0,0,dpr,0,0); else g.scale(dpr,dpr);
      g.clearRect(0, 0, main.clientWidth, main.clientHeight);
      g.save();
      g.beginPath();
      g.rect(0, 0, w, h);
      g.clip();
      hitboxes = [];
      g.font = "10px Inter,sans-serif";
      for (const d of drawings) {
        const a = d.points[0],
          b = d.points[1],
          x1 = xAt(a.time),
          y1 = series().priceToCoordinate(a.price),
          x2 = b ? xAt(b.time) : null,
          y2 = b ? series().priceToCoordinate(b.price) : null;
        if (x1 === null || y1 === null) continue;
        g.strokeStyle = colors.accent;
        g.fillStyle = colors.accent;
        g.globalAlpha = 0.8;
        g.lineWidth = 1;
        if (d.type === "vertical") {
          g.setLineDash([4, 4]);
          g.beginPath();
          g.moveTo(x1, 0);
          g.lineTo(x1, h);
          g.stroke();
          g.setLineDash([]);
        }
        if (b && x2 !== null && d.type === "fibonacci")
          for (const level of [0, 0.236, 0.382, 0.5, 0.618, 0.705, 0.786, 1]) {
            const price = b.price + (a.price - b.price) * level,
              y = series().priceToCoordinate(price);
            if (y === null) continue;
            g.beginPath();
            g.moveTo(x1, y);
            g.lineTo(x2, y);
            g.stroke();
            g.fillText(level + " · " + fmt(price), Math.min(x1, x2) + 4, y - 3);
          }
      }
      g.globalAlpha = 1;
      g.font = "500 10px Inter,sans-serif";
      const labels = [];
      for (const e of lastStructures) {
        const a = xAt(e.originTime || e.time),
          end =
            e.endTime ||
            e.invalidatedAt ||
            e.mitigatedAt ||
            candles.at(-1)?.time,
          b = xAt(structureLines.has(e.type) ? e.time : end),
          top = series().priceToCoordinate(e.high),
          bottom = series().priceToCoordinate(e.low);
        if ([a, b, top, bottom].some((v) => v === null || !Number.isFinite(v)))
          continue;
        const left = Math.max(-200, a),
          right = Math.min(w, b),
          y = Math.min(top, bottom),
          height = Math.abs(bottom - top),
          inactive = e.status !== "active" || e.lifecycle === "Fully Mitigated";
        if (right < 0 || left > w || y > h || y + height < 0) continue;
        const isSmc = !e.algo && !e.type.includes(" Session");
        const reference = referenceLines.has(e.type);
        const color = inactive
          ? "#64748B"
          : smcStyle.colors[e.type] ||
            smcColors[e.type] ||
            (reference
              ? (colors.strong || "#E2E8F0")
              : e.direction === "bull"
                ? "#2DD4BF"
                : e.direction === "bear"
                  ? "#FB7185"
                  : colors.accent);
        g.strokeStyle = color;
        g.fillStyle = color;
        g.lineWidth = 1;
        if(e.algo){
          g.globalAlpha=.85;
          for(const t of e.prints||[]){
            const px=xAt(Math.floor(t.time/1000)),py=series().priceToCoordinate(t.price);
            if(Number.isFinite(px)&&Number.isFinite(py)){
              g.beginPath();g.arc(px,py,Math.min(6,1+Math.sqrt(t.volume/5000)),0,2*Math.PI);g.fill();
            }
          }
        }
        const zone = height > 1 && !pointMarks.has(e.type);
        const fillOpacity = isSmc
          ? smcStyle.opacity * (inactive ? 0.52 : 1)
          : 0.11;
        const edgeOpacity = isSmc ? (inactive ? 0.21 : 0.38) : 0.65;
        const levelOpacity = isSmc ? (inactive ? 0.31 : 0.58) : 0.8;
        if (zone) {
          g.globalAlpha = fillOpacity / (e.secondary || e.related?.length ? 3 : 1);
          g.fillRect(left, y, Math.max(2, right - left), height);
          g.globalAlpha = edgeOpacity;
          if (!e.secondary) g.strokeRect(left, y, Math.max(2, right - left), height);
        } else {
          g.globalAlpha = levelOpacity;
          g.setLineDash(reference || e.type === "Liquidity Sweep" ? [3, 4] : []);
          g.beginPath();
          g.moveTo(left, top);
          g.lineTo(Math.max(left + 7, right), top);
          g.stroke();
          g.setLineDash([]);
        }
        g.globalAlpha = isSmc ? levelOpacity : 1;
        for (const line of e.lines || []) {
          const x1 = xAt(line.from.time),
            x2 = xAt(line.to.time),
            y1 = series().priceToCoordinate(line.from.price),
            y2 = series().priceToCoordinate(line.to.price);
          if ([x1, x2, y1, y2].every((v) => v !== null && Number.isFinite(v))) {
            g.beginPath();
            g.moveTo(x1, y1);
            g.lineTo(x2, y2);
            g.stroke();
          }
        }
        const label =
          (smcShortLabels[e.type] || e.type) +
          (e.timeframe ? " [" + e.timeframe + "]" : "") +
          (e.related?.length ? " +" + e.related.length : "") +
          (e.fillPct > 0 ? " " + Math.round(e.fillPct) + "%" : "");
        const width = g.measureText(label).width;
        if (!e.secondary && width + 6 <= w) {
          const tx = Math.max(3, Math.min(w - width - 3, left + 4));
          const ty = Math.max(12, Math.min(h - 3, y + (zone ? 12 : -4)));
          // Draw labels after all outlines and fills. Prefer recent, active
          // labels when clusters share a row; the older geometry stays visible.
          labels.push({ label, x: tx, y: ty, width, color, isSmc, inactive });
        }
        if (!e.secondary) hitboxes.push({
          left: Math.max(0, left),
          right: Math.max(left + 30, right),
          top: Math.max(0, y - 14),
          bottom: y + Math.max(18, height),
          event: e,
        });
      }
      const placed = [];
      for (const { label, x, y, width, color, isSmc, inactive } of
        labels.reverse().sort((a, b) => Number(a.inactive) - Number(b.inactive))) {
        if (placed.some((p) =>
          Math.abs(p.y - y) < 13 && p.x < x + width + 8 && x < p.x + p.width + 8
        )) continue;
        if (isSmc) {
          g.strokeStyle = colors.bg;
          g.lineWidth = 2.5;
          g.lineJoin = "round";
          g.globalAlpha = 0.86;
          g.strokeText(label, x, y);
        }
        g.fillStyle = isSmc ? (colors.strong || colors.text) : color;
        g.globalAlpha = isSmc ? (inactive ? 0.65 : 0.85) : 1;
        g.fillText(label, x, y);
        placed.push({ x, y, width });
      }
      g.restore();
    }
    function scheduleSMC() {
      if (!smcFrame && !destroyed)
        smcFrame = requestAnimationFrame(paintStructures);
    }
    chart.timeScale().subscribeVisibleLogicalRangeChange(scheduleSMC);

    const smcResize = new ResizeObserver(scheduleSMC);
    smcResize.observe(main);
    function showZone(e) {
      if(e.buttons) scheduleSMC();
      if(drag || handles?.contains(e.target)) { tooltip.hidden=true;return; }
      const w = main.clientWidth - 72,
        h = main.clientHeight - 24;
      const r = main.getBoundingClientRect(),
        x = e.clientX - r.left,
        y = e.clientY - r.top,
        hit = hitboxes.findLast(
          (b) => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom,
        );
      tooltip.hidden = !hit;
      if (hit) {
        const v = hit.event;
        tooltip.textContent = v.algo ? [v.type,v.reason,v.lifecycle].join("\n") : [
          v.type + (v.timeframe ? " [" + v.timeframe + "]" : ""),
          v.status === "active" && v.lifecycle !== "Fully Mitigated" ? "Активна" : "Закрыта",
          ...(v.related || []).map(z=>z.type+" · "+fmt(z.low)+" – "+fmt(z.high)+" · "+(z.timeframe||v.timeframe||"")+" · "+(z.status==="active"?"активна":"закрыта")),
          v.reason,
          fmt(v.low) + " – " + fmt(v.high),
          new Date(v.time * 1000).toLocaleString(),
          (v.lifecycle || v.status) +
            " · fill " +
            Math.round(v.fillPct || 0) +
            "% · retests " +
            (v.retests || 0),
          "Подтверждение: " + (v.confirmation || "закрытая свеча"),
          "Инвалидация: " + (v.invalidation || "по правилам структуры"),
        ].join("\n");
        tooltip.style.left = Math.max(0, Math.min(w - 260, x + 12)) + "px";
        tooltip.style.top = Math.max(0, Math.min(h - 150, y + 12)) + "px";
      }
    }
    main.addEventListener("pointermove",showZone);
    main.addEventListener("click",showZone);
    main.addEventListener("pointerleave", () => {
      tooltip.hidden = true;
    });
    function setStructures(events = []) {
      lastStructures = events;
      scheduleSMC();
    }
    const onThemeChange = () => {
      if (destroyed) return;
      colors = themeColors();
      baseOptions.layout.background.color = colors.bg;
      baseOptions.layout.textColor = colors.text;
      const grid = gridColors();
      baseOptions.grid.vertLines.color = grid.vertical;
      baseOptions.grid.horzLines.color = grid.horizontal;
      baseOptions.rightPriceScale.borderColor =
        baseOptions.timeScale.borderColor = colors.line;
      chart.applyOptions(baseOptions);
      candleSeries.applyOptions({
        upColor: colors.up,
        downColor: colors.down,
        wickUpColor: colors.up,
        wickDownColor: colors.down,
      });
      areaSeries.applyOptions({
        lineColor: colors.accent,
        topColor: alpha(colors.accent, 0.22),
        bottomColor: alpha(colors.accent, 0),
      });
      indicators(activeIndicators);
      setData(candles);
      setStructures(lastStructures);
    };
    window.addEventListener("mp:toolthemechange", onThemeChange);
    return {
      setStructures,
      structureStyle(options) {
        const { opacity, ...rest } = options;
        smcStyle = {
          ...smcStyle,
          ...rest,
          opacity: Number.isFinite(opacity)
            ? Math.max(0.03, Math.min(0.15, opacity))
            : smcStyle.opacity,
        };
        scheduleSMC();
      },
      onClick(cb) {
        const fn = (p) => {
          if (p.point && typeof p.time === "number")
            cb({ time: p.time, price: series().coordinateToPrice(p.point.y) });
        };
        chart.subscribeClick(fn);
        return () => chart.unsubscribeClick(fn);
      },
      async screenshot() {
        const result = chart.takeScreenshot(),
          g = result.getContext("2d");
        g.drawImage(overlay, 0, 0, result.width, result.height);
        if (handles && handles.childElementCount) {
          const image=new Image();
          image.src="data:image/svg+xml;charset=utf-8,"+encodeURIComponent(new XMLSerializer().serializeToString(handles));
          await image.decode();
          g.drawImage(image,0,0,image.naturalWidth * result.width / main.clientWidth,image.naturalHeight * result.height / main.clientHeight);
        }
        return result.toDataURL("image/png");
      },
      markVolumeEvent(time) {
        series().setMarkers([{time,position:"aboveBar",color:"#A78BFA",shape:"arrowDown",text:"Объём"}]);
      },
      syncRange(range) {
        if (range && candles.length) chart.timeScale().setVisibleRange(range);
      },
      onRange(cb) {
        chart.timeScale().subscribeVisibleTimeRangeChange(cb);
        return () => chart.timeScale().unsubscribeVisibleTimeRangeChange(cb);
      },
      onCrosshair(cb) {
        chart.subscribeCrosshairMove(cb);
        return () => chart.unsubscribeCrosshairMove(cb);
      },
      syncCrosshair(time, price) {
        if (time && price && chart.setCrosshairPosition)
          chart.setCrosshairPosition(price, time, series());
        else chart.clearCrosshairPosition?.();
      },
      setData,
      startPractice(data) {
        if(!training)return;
        drag=null; draft=[]; preview=null; selected=null; drawings=[]; pastDrawings=[]; futureDrawings=[];
        first=true;
        setData(data.slice());
        chart.timeScale().setVisibleLogicalRange({from:Math.max(0,data.length-(main.clientWidth<500?40:72)),to:data.length+11});
      },
      appendPractice(data) {
        if(!training || !data.length)return;
        const range=chart.timeScale().getVisibleLogicalRange();
        for(const bar of data){
          candles.push(bar);
          candleSeries.update(bar);
          areaSeries.update({time:bar.time,value:bar.close});
          volume.update({time:bar.time,value:bar.volume,color:alpha(bar.close>=bar.open?colors.up:colors.down,0.22)});
        }
        if(range)chart.timeScale().setVisibleLogicalRange({from:range.from+data.length,to:range.to+data.length});
        scheduleSMC();
      },
      setMode,
      indicators,
      setTool(next) {
        tool = next;
        draft = []; preview = null;
        scheduleSMC();
        main.style.cursor = next === "cursor" ? "crosshair" : "cell";
        chart.applyOptions({
          handleScroll: {
            pressedMouseMove: ["cursor","edit"].includes(next),
            horzTouchDrag: ["cursor","edit"].includes(next),
            vertTouchDrag: false,
          },
        });
      },
      magnet(value) {
        magnet = !!value;
      },
      editDrawing(patch) {
        if (!selected || (selected.locked && !("locked" in patch))) return;
        checkpoint(); Object.assign(selected,patch); changed(); selectDrawing(selected);
      },
      removeDrawing() {
        if (!selected || selected.locked) return;
        checkpoint(); drawings=drawings.filter(d=>d!==selected); selectDrawing(null); draw(); changed();
      },
      undo() {
        if (!pastDrawings.length) return;
        selectDrawing(null); futureDrawings.push(JSON.stringify(drawings));
        drawings = JSON.parse(pastDrawings.pop()); draw(); changed();
      },
      redo() {
        if (!futureDrawings.length) return;
        selectDrawing(null);
        pastDrawings.push(JSON.stringify(drawings));
        drawings = JSON.parse(futureDrawings.pop());
        draw();
        changed();
      },
      fit() {
        chart.timeScale().fitContent();
      },
      latest: showLatest,
      destroy() {
        destroyed = true;
        window.removeEventListener("mp:toolthemechange", onThemeChange);
        ro.disconnect();
        smcResize.disconnect();
        if (smcFrame) cancelAnimationFrame(smcFrame);
        panes.forEach((p) => p.chart.remove());
        chart.remove();
        host.replaceChildren();
      },
      get candles() {
        return candles;
      },
    };
  }
  window.MPChart = { load, create, fmt, formatPrice };
})();
