(function () {
  const plannerFrames = {
    "1m": 60, "5m": 300, "15m": 900, "30m": 1800, "1H": 3600,
    "4H": 14400, "12H": 43200, "1D": 86400, "1W": 604800,
  };
  const plannerStorageKey = "mp-planner-chart";
  const validObject = (value) => !!value && typeof value === "object" && !Array.isArray(value);
  const validPrice = (value) => Number.isFinite(value) && value > 0 && value <= 1e15;
  const validEpoch = (value, end) => Number.isSafeInteger(value) && value >= 1262304000 && value <= end;
  const knownFrame = (value) => typeof value === "string" && Object.hasOwn(plannerFrames, value);

  // sessionStorage is context for drawing, not a source of data or instructions.
  function readPlannerSnapshot(raw, context, now = Date.now()) {
    if (typeof raw !== "string" || raw.length > 131072 || !knownFrame(context.timeframe)) return null;
    let parsed;
    try { parsed = JSON.parse(raw); } catch { return null; }
    const {market, analysis} = validObject(parsed) ? parsed : {};
    if (!validObject(market) || !validObject(analysis) ||
        market.venue !== context.venue || market.product !== context.product ||
        !/^(binance|bybit|bingx|okx|gate|mexc|bitget|kraken|hyperliquid):(spot|perp)$/.test(market.venue) ||
        typeof market.product !== "string" || !market.product || market.product.length > 100 ||
        !["setup", "no-setup"].includes(analysis.status) ||
        !Number.isSafeInteger(analysis.asOf) || analysis.asOf < now - 86400000 ||
        analysis.asOf > now + 300000 ||
        !Array.isArray(analysis.frames) || analysis.frames.length > 12 ||
        !Array.isArray(analysis.zones) || analysis.zones.length > 36 ||
        !Array.isArray(analysis.scenarios) || analysis.scenarios.length > 4)
      return null;
    const asOfSec = Math.floor(analysis.asOf / 1000);
    const frame = analysis.frames.find((item) =>
      validObject(item) && item.timeframe === context.timeframe &&
      validEpoch(item.latest, asOfSec - plannerFrames[context.timeframe]));
    if (!frame) return null;
    const zones = analysis.zones.filter((z) =>
      validObject(z) && knownFrame(z.timeframe) && validEpoch(z.time, asOfSec) &&
      validEpoch(z.originTime ?? z.time, z.time) &&
      validPrice(z.low) && validPrice(z.high) && z.high >= z.low &&
      ["active", "filled", "swept"].includes(z.status) &&
      typeof z.type === "string" && /^[a-z0-9][a-z0-9 ()/_+-]{0,47}$/i.test(z.type) &&
      ["bull", "bear", "neutral"].includes(z.direction)
    ).map((z) => ({
      type: z.type, high: z.high, low: z.low, timeframe: z.timeframe,
      time: z.time, originTime: z.originTime ?? z.time, direction: z.direction, status: z.status,
      reason: typeof z.reason === "string" ? z.reason.slice(0, 180) : "",
      priority: Number.isFinite(z.priority) ? z.priority : 0,
      fillPct: Number.isFinite(z.fillPct) ? Math.max(0, Math.min(100, z.fillPct)) : 0,
    }));
    const plans = analysis.status !== "setup" ? [] : analysis.scenarios.flatMap((p, index) => {
      if (!validObject(p) || p.timeframe !== context.timeframe ||
          p.status !== "awaiting-confirmation" || !["long", "short"].includes(p.direction) ||
          !validEpoch(p.createdAt, asOfSec) || p.createdAt !== frame.latest + plannerFrames[p.timeframe] ||
          !validEpoch(p.expiresAt, p.createdAt + plannerFrames[p.timeframe] * 3) ||
          p.expiresAt <= p.createdAt || !validPrice(p.entryLow) || !validPrice(p.entryHigh) ||
          p.entryHigh < p.entryLow || !validPrice(p.stop) ||
          !Array.isArray(p.targets) || !p.targets.length || p.targets.length > 4 ||
          !p.targets.every(validPrice)) return [];
      if (p.direction === "long"
        ? p.stop >= p.entryLow || p.targets.some((t) => t <= p.entryHigh)
        : p.stop <= p.entryHigh || p.targets.some((t) => t >= p.entryLow)) return [];
      return [{
        index, direction: p.direction, createdAt: p.createdAt, expiresAt: p.expiresAt,
        entryLow: p.entryLow, entryHigh: p.entryHigh, stop: p.stop, targets: [...p.targets],
      }];
    });
    return {timeframe: context.timeframe, asOf: analysis.asOf, latest: frame.latest, zones, plans};
  }

  const plannerColors = {
    "План · вход": "#A78BFA",
    "План · стоп": "#FB7185",
    "План · цель 1": "#2DD4BF",
    "План · цель 2": "#2DD4BF",
    "План · цель 3": "#2DD4BF",
    "План · цель 4": "#2DD4BF",
  };
  function plannerOverlay(snapshot, plan, bars, showZones, showPlan) {
    if (!snapshot || !bars.length) return {events: [], range: null};
    const anchor = bars.findLastIndex((bar) => bar.time <= snapshot.latest);
    if (anchor < 0 || bars[anchor].time !== snapshot.latest) return {events: [], range: null};
    const end = bars[anchor].time;
    const start = bars[Math.max(0, anchor - 52)].time;
    const events = [];
    if (showZones) {
      const ranked = snapshot.zones.filter((z) =>
        z.time + plannerFrames[z.timeframe] <= snapshot.asOf / 1000 &&
        z.originTime <= end && (z.timeframe === snapshot.timeframe || z.time <= end));
      ranked.sort((a, b) => b.priority - a.priority || b.time - a.time);
      for (const z of ranked.slice(0, 6))
        events.push({
          ...z, type: "POI · " + z.type, originTime: Math.max(start, z.originTime),
          endTime: end, status: z.status,
          lifecycle: z.status === "filled" ? "Снимок · заполнена"
            : z.status === "swept" ? "Снимок · снята" : "Снимок анализа",
        });
    }
    if (showPlan && plan) {
      const level = (type, low, high, reason) => ({
        type, low, high, originTime: start, endTime: end, time: end,
        direction: plan.direction === "long" ? "bull" : "bear", status: "active",
        lifecycle: "Снимок; не сигнал для сделки", reason,
      });
      events.push(
        level("План · вход", plan.entryLow, plan.entryHigh, "Справочная зона входа. Требуется подтверждение."),
        level("План · стоп", plan.stop, plan.stop, "Уровень отмены сценария из снимка."),
        ...plan.targets.map((target, i) => level("План · цель " + (i + 1), target, target, "Условная цель из сценария.")),
      );
    }
    const from = bars[Math.max(0, anchor - 64)].time,
      to = bars[Math.min(bars.length - 1, anchor + 5)].time;
    return {events, range: from < to ? {from, to} : null};
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = {readPlannerSnapshot, plannerOverlay};
    return;
  }
  const $ = (s) => document.querySelector(s),
    allowedTF = ["1m", "5m", "15m", "30m", "1H", "4H", "12H", "1D", "1W"];
  let saved = {};
  try {
    const value = JSON.parse(localStorage.getItem("mp-terminal") || "{}");
    if (value && typeof value === "object" && !Array.isArray(value))
      saved = value;
  } catch {}
  const query = new URLSearchParams(location.search);
  const state = {
    engine: saved.engine === "tradingview" ? "tradingview" : "pulse",
    exchange: ["kraken", "binance", "bybit", "bingx"].includes(
      query.get("exchange") || saved.exchange,
    )
      ? query.get("exchange") || saved.exchange
      : "kraken",
    symbol: query.get("symbol") || saved.symbol || "BTCUSD",
    timeframe: allowedTF.includes(query.get("timeframe") || saved.timeframe)
      ? query.get("timeframe") || saved.timeframe
      : "1H",
    type: saved.type === "line" ? "line" : "candles",
    indicators: Array.isArray(saved.indicators)
      ? saved.indicators.filter((v) =>
          ["EMA", "SMA", "RSI", "MACD", "VWAP"].includes(v),
        )
      : [],
  };
  const venue=query.get("venue"),product=query.get("product");
  const catalog=!!product && /^(binance|bybit|bingx|okx|gate|mexc|bitget|kraken|hyperliquid):(spot|perp)$/.test(venue) && product.length<=100;
  let algoEvents=[], focusedEvent=false;
  const eventId=query.get("algo");
  const hiddenTypes=new Set();
  try {for(const t of JSON.parse(localStorage.getItem("mp-algo-hidden")||"[]"))hiddenTypes.add(t);}catch{}
  if(catalog){
    state.engine="pulse";state.exchange=venue.split(":")[0];state.symbol=product;
    const opt=new Option(venue,"catalog");$("#terminalExchange").append(opt);$("#terminalPair").readOnly=true;
    $("#terminalPair").removeAttribute("pattern");
    $("#pairForm button").textContent="Каталог";
    $('[data-engine="tradingview"]').hidden=true;
    const panel=document.createElement("details"),summary=document.createElement("summary");
    summary.textContent="Algo Radar";panel.append(summary);
    for(const name of ["TWAP","Order Slicing","VWAP Execution","Iceberg","Absorption","Accumulation","Distribution","Aggressive Buying","Aggressive Selling","Pump Activity","Dump Activity","Spoofing Suspected","Cross-Exchange Activity"]){
      const label=document.createElement("label"),input=document.createElement("input");
      input.type="checkbox";input.checked=!hiddenTypes.has(name);label.append(input," "+name+" ");panel.append(label);
      input.onchange=()=>{if(input.checked)hiddenTypes.delete(name);else hiddenTypes.add(name);localStorage.setItem("mp-algo-hidden",JSON.stringify([...hiddenTypes]));smcCacheKey="";drawStructures();};
    }
    $("#pulseTools").append(panel);
  }
  const plannerRequested = query.get("planner") === "1";
  const plannerTF = query.get("timeframe");
  let plannerSnapshot = null;
  if (plannerRequested && catalog && state.timeframe === plannerTF) {
    try {
      plannerSnapshot = readPlannerSnapshot(sessionStorage.getItem(plannerStorageKey),
        {venue, product, timeframe: plannerTF});
    } catch {}
  }
  const planIndex = query.get("planIndex");
  const requestedPlan = /^\d{1,2}$/.test(planIndex ?? "")
    ? plannerSnapshot?.plans.find((p) => p.index === Number(planIndex))
    : null;
  let plannerSelected = requestedPlan ?? plannerSnapshot?.plans[0] ?? null;
  let plannerFocusPending = !!requestedPlan;
  let plannerShowZones = true, plannerShowPlan = true, plannerHasAnchor = false;
  let plannerPanel, plannerNotice;
  const plannerMatches = () => plannerSnapshot && state.engine === "pulse" && state.timeframe === plannerTF;
  function updatePlannerStatus() {
    if (!plannerPanel) return;
    const parts = [];
    if (!plannerSnapshot) parts.push("Снимок разметки недоступен. Откройте график из анализа в той же вкладке.");
    else if (!plannerMatches()) parts.push("Снимок доступен для " + plannerTF + " на Market Pulse Chart.");
    else {
      parts.push("Снимок от " + new Date(plannerSnapshot.asOf).toLocaleString("ru-RU") + ". Уровни справочные, не сигналы на прошедших свечах.");
      if (!plannerHasAnchor) parts.push("Разметка появится, если в графике доступна свеча из снимка.");
      if (plannerSelected) parts.push(Date.now() >= plannerSelected.expiresAt * 1000
        ? "Срок сценария в снимке истёк."
        : "Сценарий условный; график не проверяет подтверждение.");
      else parts.push("Нет сохранённого сценария для этого таймфрейма.");
    }
    const statusText = parts.join(" ");
    if (plannerNotice.textContent !== statusText) plannerNotice.textContent = statusText;
  }
  if (plannerRequested) {
    plannerPanel = document.createElement("details");
    plannerPanel.open = true;
    plannerPanel.id = "chartPlanner";
    plannerPanel.innerHTML = '<summary>Торговый план · снимок</summary><div class="tool-toolbar"></div><p class="tool-note" role="status"></p>';
    const tools = plannerPanel.querySelector(".tool-toolbar");
    plannerNotice = plannerPanel.querySelector("p");
    if (plannerSnapshot) {
      const update = () => { smcCacheKey = ""; drawStructures(); updatePlannerStatus(); };
      const addToggle = (name, setter) => {
        const label = document.createElement("label"), box = document.createElement("input");
        box.type = "checkbox"; box.checked = true;
        box.onchange = () => { setter(box.checked); update(); };
        label.append(box, " " + name);
        tools.append(label);
      };
      if (plannerSnapshot.zones.length) addToggle("Зоны интереса", (v) => { plannerShowZones = v; });
      if (plannerSnapshot.plans.length) {
        addToggle("Вход, стоп и цели", (v) => { plannerShowPlan = v; });
        const label = document.createElement("label"), selector = document.createElement("select");
        label.append("Сценарий ", selector);
        for (const plan of plannerSnapshot.plans)
          selector.add(new Option((plan.index + 1) + " · " + (plan.direction === "long" ? "Лонг" : "Шорт"), String(plan.index)));
        selector.value = String(plannerSelected.index);
        selector.onchange = () => {
          plannerSelected = plannerSnapshot.plans.find((p) => p.index === Number(selector.value));
          plannerFocusPending = true;
          update();
        };
        tools.append(label);
      }
    }
    const clear = document.createElement("button");
    clear.type = "button"; clear.textContent = "Убрать снимок";
    clear.onclick = () => {
      const current = new URL(location.href);
      current.searchParams.delete("planner"); current.searchParams.delete("planIndex");
      history.replaceState(history.state, "", current);
      // Remove only the stored snapshot bound to this chart; a mismatched
      // link must not discard a snapshot from another pair or timeframe.
      if (plannerSnapshot) {
        try {
          if (readPlannerSnapshot(sessionStorage.getItem(plannerStorageKey), {venue, product, timeframe: plannerTF})?.asOf === plannerSnapshot.asOf)
            sessionStorage.removeItem(plannerStorageKey);
        } catch {}
      }
      plannerSnapshot = null; plannerSelected = null; plannerFocusPending = false;
      plannerPanel.remove(); plannerPanel = null;
      smcCacheKey = ""; drawStructures();
    };
    tools.append(clear);
    $("#pulseTools").append(plannerPanel);
    updatePlannerStatus();
  }
  let structureEnabled = [];
  try {
    structureEnabled = JSON.parse(
      localStorage.getItem("mp-chart-structures") || '["FVG","Order Block","BOS","CHoCH","Liquidity Sweep","Equilibrium"]',
    );
  } catch {}
  if (StructureCore.types.includes(query.get("event")))
    structureEnabled = [...new Set([...structureEnabled, query.get("event")])];
  const structureDetails = document.createElement("details");
  structureDetails.innerHTML =
    '<summary>Smart Money разметка</summary><div class="tool-toolbar">' +
    StructureCore.types
      .map(
        (t) =>
          '<label><input type="checkbox" data-smc="' +
          t +
          '" ' +
          (structureEnabled.includes(t) ? "checked" : "") +
          ">" +
          t +
          "</label>",
      )
      .join("") +
    `</div><div class="tool-toolbar"><label>Режим <select id="smcPreset">${["Custom", "Minimal", "Intraday", "Scalping", "Swing", "Advanced"].map((x) => "<option>" + x + "</option>").join("")}</select></label><label>Скрыть заполненные <input id="smcHideFilled" type="checkbox" checked></label><label>Заливка зон <input id="smcOpacity" type="range" min=".03" max=".15" step=".01" value=".07"></label><label>Цвет OB <input id="smcColor" type="color" value="#8b5cf6"></label><label>Старший TF <select id="smcHTF"><option>15m</option><option>30m</option><option>1H</option><option>4H</option><option>12H</option><option>1D</option><option>1W</option></select></label><button id="smcLoadHTF" type="button">Добавить HTF</button><button id="smcClearHTF" type="button">Убрать HTF</button><span id="smcHTFStatus"></span><label><input id="sessionOverlay" type="checkbox">Trading Sessions (≤1H)</label></div>`;
  $("#pulseTools").append(structureDetails);
  const displayMode=document.createElement("select");
  displayMode.setAttribute("aria-label","Плотность разметки");
  displayMode.add(new Option("Чисто","clean")); displayMode.add(new Option("Все зоны","all"));
  structureDetails.querySelector("summary").after(displayMode);
  const families={"FVG / IMB":["FVG","Inverse FVG"],"OB":["Order Block","Breaker Block","Rejection Block"],
    "Структура":["BOS","CHoCH","MSS"],"Ликвидность":["Liquidity Sweep","Equal Highs","Equal Lows","BSL","SSL"],
    "Равновесие":["Equilibrium","Premium","Discount"]};
  const familyBar=document.createElement("div");familyBar.className="tool-toolbar";displayMode.after(familyBar);
  for (const [label,types] of Object.entries(families)) {
    const button=document.createElement("button");button.type="button";button.textContent=label;
    const boxes=[...structureDetails.querySelectorAll("[data-smc]")].filter(x=>types.includes(x.dataset.smc));
    const sync=()=>button.setAttribute("aria-pressed",String(boxes.some(x=>x.checked)));
    button.onclick=()=>{const enabled=!boxes.some(x=>x.checked);boxes.forEach(x=>x.checked=enabled);structureDetails.dispatchEvent(new Event("change"));};
    structureDetails.addEventListener("change",sync);sync();familyBar.append(button);
  }
  let htfEvents = [];
  const smcPresets = {
    Minimal: ["BOS", "CHoCH", "FVG"],
    Intraday: [
      "BOS",
      "CHoCH",
      "MSS",
      "FVG",
      "Order Block",
      "Liquidity Sweep",
      "Compression",
    ],
    Scalping: [
      "BOS",
      "CHoCH",
      "FVG",
      "HH",
      "HL",
      "LH",
      "LL",
      "Liquidity Sweep",
    ],
    Swing: [
      "BOS",
      "CHoCH",
      "Order Block",
      "Equal Highs",
      "Equal Lows",
      "Premium",
      "Discount",
    ],
    Advanced: StructureCore.types,
  };
  let smcPrefs = {};
  try {
    smcPrefs = JSON.parse(localStorage.getItem("mp-smc-display") || "{}");
  } catch {}
  displayMode.value=smcPrefs.mode==="all"?"all":"clean";
  $("#smcOpacity").value = smcPrefs.opacity ?? 0.07;
  $("#smcColor").value = smcPrefs.color || "#8b5cf6";
  $("#smcHideFilled").checked = smcPrefs.hideFilled !== false;
  $("#sessionOverlay").checked = !!smcPrefs.sessions;
  $("#smcHTF").value = "4H";
  $("#smcPreset").onchange = () => {
    const selected = smcPresets[$("#smcPreset").value];
    if (selected)
      structureDetails
        .querySelectorAll("[data-smc]")
        .forEach((x) => (x.checked = selected.includes(x.dataset.smc)));
    structureDetails.dispatchEvent(new Event("change"));
  };
  $("#smcLoadHTF").onclick = async () => {
    const tf = $("#smcHTF").value,
      sec = {
        "15m": 900,
        "30m": 1800,
        "1H": 3600,
        "4H": 14400,
        "12H": 43200,
        "1D": 86400,
        "1W": 604800,
      },
      current = { "1m": 60, "5m": 300, ...sec }[state.timeframe];
    if (sec[tf] <= current) {
      $("#smcHTFStatus").textContent = "Выберите старший таймфрейм";
      return;
    }
    const token = generation;
    $("#smcLoadHTF").disabled = true;
    try {
      const response = await fetch(
          catalog ? "/api/lab/candles?"+new URLSearchParams({venue,product,timeframe:tf}) : "/api/chart?" + new URLSearchParams({ ...state, timeframe: tf }),
          { signal: AbortSignal.timeout(20000) },
        ),
        d = await response.json();
      if (!response.ok) throw new Error(d.error);
      if (token !== generation) return;
      htfEvents = htfEvents
        .filter((e) => e.timeframe !== tf)
        .concat(
          StructureCore.scan(d.candles, {
            seconds: sec[tf],
            timeframe: tf,
          }).events,
        );
      $("#smcHTFStatus").textContent =
        "REST · " +
        [...new Set(htfEvents.map((e) => e.timeframe))].join(", ") +
        " · " +
        new Date(d.fetchedAt).toLocaleTimeString();
      smcCacheKey = "";
      drawStructures();
    } catch (e) {
      $("#smcHTFStatus").textContent = "OFFLINE " + e.message;
    } finally {
      $("#smcLoadHTF").disabled = false;
    }
  };
  $("#smcClearHTF").onclick = () => {
    htfEvents = [];
    $("#smcHTFStatus").textContent = "";
    smcCacheKey = "";
    drawStructures();
  };
  let smcCacheKey = "";
  const drawStructures = () => {
    if (!engine) return;
    let rules = {};
    try {
      rules = JSON.parse(localStorage.getItem("mp-structure-rules") || "{}");
    } catch {}
    const seconds = {
      "1m": 60,
      "5m": 300,
      "15m": 900,
      "30m": 1800,
      "1H": 3600,
      "4H": 14400,
      "12H": 43200,
      "1D": 86400,
      "1W": 604800,
    }[state.timeframe];
    const cacheKey =
      state.exchange +
      state.symbol +
      state.timeframe +
      engine.candles.at(-2)?.time +
      structureEnabled.join(",");
    if (smcCacheKey === cacheKey) return;
    smcCacheKey = cacheKey;
    const events = structureEnabled.length
      ? StructureCore.scan(engine.candles, {
          ...rules,
          seconds,
          timeframe: state.timeframe,
        })
          .events.concat(htfEvents)
          .filter(
            (e) =>
              structureEnabled.includes(e.type) &&
              (displayMode.value==="all" || e.status === "active") &&
              ((!$("#smcHideFilled").checked && displayMode.value==="all") ||
                e.lifecycle !== "Fully Mitigated"),
          )
      : [];
    const currentPrice=engine.candles.at(-1)?.close;
    const distance=e=>Math.max(0,e.low-currentPrice,currentPrice-e.high);
    events.sort((a,b)=>distance(a)-distance(b)||b.time-a.time);
    const visible=[],gaps=new Set();
    for(const e of events) {
      if (["FVG","IMB"].includes(e.type)) {
        const key=JSON.stringify([e.direction,e.low,e.high,e.originTime||e.time,e.timeframe]);
        if(gaps.has(key))continue;
        gaps.add(key);
      }
      visible.push({...e});
      if(displayMode.value==="clean" && visible.length===5) break;
    }
    const leaders=[];
    for(const e of visible) {
      if(e.high<=e.low)continue;
      const end=z=>z.endTime||z.invalidatedAt||z.mitigatedAt||Infinity;
      const group=leaders.find(z=>z.low<e.high&&e.low<z.high&&(z.originTime||z.time)<=end(e)&&(e.originTime||e.time)<=end(z));
      if(group){(group.related ||= []).push(e);e.secondary=true;}
      else leaders.push(e);
    }
    events.splice(0,events.length,...visible);
    if ($("#sessionOverlay").checked && seconds <= 3600) {
      const closed = engine.candles.filter(
        (c) => c.time + seconds <= Date.now() / 1000,
      );
      events.push(
        ...ProCore.sessions(closed, seconds)
          .slice(-12)
          .map((s) => ({
            id: s.name + ":" + s.start,
            type: s.name + " Session" + (s.partial ? " (Partial)" : ""),
            time: s.start,
            originTime: s.start,
            endTime: s.end + seconds,
            low: s.low,
            high: s.high,
            direction: "neutral",
            status: "active",
            lifecycle: s.partial ? "Forming" : "Confirmed",
            reason:
              s.zone +
              " · " +
              s.date +
              " · закрытые свечи; сессии — аналитические окна крипторынка 24/7",
          })),
      );
    }
    if(catalog)for(const e of algoEvents.filter(e=>!hiddenTypes.has(e.type)).slice(0,25)){
      const snap=t=>Math.floor(t/1000/seconds)*seconds;
      events.push({type:e.type+" "+e.side.toUpperCase(),originTime:snap(e.windowStart),time:snap(e.last),endTime:snap(e.last),low:e.low,high:e.high,
        direction:e.side==="buy"?"bull":"bear",status:e.status==="ACTIVE"?"active":"inactive",lifecycle:e.status,algo:true,prints:e.prints,
        reason:e.exchange+" · "+e.marketType+" · "+e.volume.toFixed(2)+" "+e.quote+" · "+new Date(e.last).toLocaleString()+" · "+e.reason});
    }
    events.sort((a, b) => a.time - b.time);
    if (plannerMatches()) {
      const overlay = plannerOverlay(plannerSnapshot, plannerSelected, engine.candles,
        plannerShowZones, plannerShowPlan);
      plannerHasAnchor = !!overlay.range;
      if (plannerFocusPending && overlay.range) {
        engine.syncRange(overlay.range);
        plannerFocusPending = false;
      }
      updatePlannerStatus();
      // Keep the planner levels inside the renderer's 40-mark cap even
      // when regular SMC, Algo Radar and session overlays are all enabled.
      events.push(...overlay.events);
    }
    engine.setStructures(events);
  };
  structureDetails.onchange = () => {
    structureEnabled = [
      ...structureDetails.querySelectorAll("[data-smc]:checked"),
    ].map((x) => x.dataset.smc);
    localStorage.setItem(
      "mp-chart-structures",
      JSON.stringify(structureEnabled),
    );
    smcCacheKey = "";
    engine?.structureStyle({
      opacity: +$("#smcOpacity").value,
      colors: { ...plannerColors, "Order Block": $("#smcColor").value },
    });
    localStorage.setItem(
      "mp-smc-display",
      JSON.stringify({
        opacity: +$("#smcOpacity").value,
        color: $("#smcColor").value,
        mode: displayMode.value,
        hideFilled: $("#smcHideFilled").checked,
        sessions: $("#sessionOverlay").checked,
      }),
    );
    drawStructures();
  };
  let engine = null,
    feed = null,
    generation = 0,
    tool = "cursor";
  let olderRows = [],
    liveRows = [];
  const mergeRows = (a, b) =>
    [...new Map([...a, ...b].map((c) => [c.time, c])).values()]
      .sort((a, b) => a.time - b.time)
      .slice(-5000);
  function normalize() {
    state.symbol = String(state.symbol)
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "");
    const base = state.symbol.replace(/(USDT|USD)$/, "");
    state.symbol = base + (state.exchange === "kraken" ? "USD" : "USDT");
  }
  if(!catalog)normalize();
  if (!catalog && state.exchange === "bingx") state.engine = "tradingview";
  function save() {
    if(catalog)return;
    try {
      localStorage.setItem(
        "mp-context",
        JSON.stringify({
          asset: state.symbol.replace(/(USDT|USD)$/, ""),
          exchange: state.exchange,
          timeframe: state.timeframe,
        }),
      );
    } catch {}
    try {
      localStorage.setItem("mp-terminal", JSON.stringify(state));
    } catch {}
  }
  function message(text) {
    $("#chartMessage").hidden = !text;
    $("#chartMessage").textContent = text;
  }
  const effectiveIndicators = () =>
    state.indicators.filter(
      (v) => v !== "VWAP" || !["1D", "1W"].includes(state.timeframe),
    );
  function ui() {
    $("#terminalPair").value = state.symbol;
    $("#terminalExchange").value = catalog ? "catalog" : state.exchange;
    $('#terminalExchange option[value="bingx"]').disabled =
      state.engine !== "tradingview";
    $("#terminalType").value = state.type;
    $("#readoutSymbol").textContent =
      `${state.symbol} · ${state.exchange.toUpperCase()}`;
    $('[data-engine="pulse"]').setAttribute(
      "aria-pressed",
      String(state.engine === "pulse"),
    );
    $('[data-engine="tradingview"]').setAttribute(
      "aria-pressed",
      String(state.engine === "tradingview"),
    );
    document
      .querySelectorAll("[data-timeframe]")
      .forEach((b) =>
        b.setAttribute(
          "aria-pressed",
          String(b.dataset.timeframe === state.timeframe),
        ),
      );
    document
      .querySelectorAll("[data-indicator]")
      .forEach((b) =>
        b.setAttribute(
          "aria-pressed",
          String(effectiveIndicators().includes(b.dataset.indicator)),
        ),
      );
    const vwap = $('[data-indicator="VWAP"]');
    vwap.disabled = ["1D", "1W"].includes(state.timeframe);
    vwap.title = vwap.disabled
      ? "Сессионный VWAP доступен на внутридневных таймфреймах"
      : "VWAP · сброс в 00:00 UTC";
    $("#pulseTools").hidden = state.engine !== "pulse";
    updatePlannerStatus();
    $("#chartFit").hidden = state.engine !== "pulse";
    $("#chartLatest").hidden = state.engine !== "pulse";
    $("#ohlcReadout").hidden = state.engine !== "pulse";
    $("#chartMethod").textContent = catalog ? venue+" · "+product+" · REST OHLCV · UTC" :
      state.engine === "pulse"
        ? "Spot · объём в базовом активе · UTC · последняя свеча не завершена"
        : "График TradingView · выбранная биржа и пара";
  }
  let riskPick = null;
  const extra = document.createElement("div");
  extra.className = "tool-toolbar";
  extra.innerHTML =
    '<button id="chartPNG" type="button">PNG</button><button id="chartOlder" type="button">Загрузить раньше</button><span>Риск:</span><button data-risk="entry" type="button">Вход</button><button data-risk="stop" type="button">Stop</button><button data-risk="take" type="button">Take</button><a href="/risk">Калькулятор</a>';
  const drawingExtra = document.createElement("div");
  drawingExtra.className = "tool-toolbar";
  drawingExtra.innerHTML =
    '<button data-tool="long">Лонг</button><button data-tool="short">Шорт</button><button data-tool="vertical">Вертикаль</button><button data-tool="ray">Луч</button><button data-tool="rectangle">Зона</button><button data-tool="fibonacci">Fibonacci</button><button data-tool="edit">Редактировать точки</button><button id="drawingRedo">Redo</button><label><input id="drawingMagnet" type="checkbox">Magnet OHLC</label>';
  $("#chartToolsDetails .analysis-controls").append(drawingExtra);
  const selection=document.createElement("fieldset");
  selection.className="tool-toolbar"; selection.disabled=true;
  selection.innerHTML='<legend>Выбранный объект · на этом устройстве</legend><label>Цвет <input type="color" value="#38bdf8"></label><label>Толщина <select><option>1</option><option selected>2</option><option>3</option><option>4</option></select></label><label>Стиль <select><option value="solid">Линия</option><option value="dash">Штрихи</option><option value="dot">Точки</option></select></label><label><input type="checkbox"> Заблокировать</label><button type="button">Удалить</button>';
  drawingExtra.after(selection);
  const [color,width,dash,lock,remove]=selection.querySelectorAll("input,select,button");
  color.onchange=()=>engine?.editDrawing({color:color.value});
  width.onchange=()=>engine?.editDrawing({width:Number(width.value)});
  dash.onchange=()=>engine?.editDrawing({dash:dash.value});
  lock.onchange=()=>engine?.editDrawing({locked:lock.checked});
  remove.onclick=()=>engine?.removeDrawing();
  $("#terminalCanvas").addEventListener("drawingselection",({detail})=>{
    selection.disabled=!detail;
    if (!detail) return;
    color.value=detail.color; width.value=detail.width; dash.value=detail.dash; lock.checked=detail.locked;
    for(const element of [color,width,dash,remove]) element.disabled=detail.locked;
  });
  $("#drawingRedo").onclick = () => engine?.redo();
  $("#drawingMagnet").onchange = (e) => engine?.magnet(e.target.checked);
  $("#chartToolsDetails .analysis-controls").append(extra);
  const riskAsset=catalog?product:state.symbol.replace(/(?:USDT|USDC|USD)$/,"");
  extra.querySelector("a").href="/risk?"+new URLSearchParams(catalog?{venue,product,timeframe:state.timeframe}:{asset:riskAsset,exchange:state.exchange,timeframe:state.timeframe});
  extra.querySelectorAll("[data-risk]").forEach(
    (b) =>
      (b.onclick = () => {
        riskPick = b.dataset.risk;
        setTool("cursor");
        message("Нажмите цену на графике: " + riskPick);
      }),
  );
  $("#chartOlder").hidden=catalog;
  $("#chartOlder").onclick = async () => {
    if (!engine?.candles.length) return;
    if (state.exchange === "kraken")
      return message(
        "Kraken OHLC не предоставляет произвольную старую историю. Для пагинации выберите Binance/Bybit.",
      );
    if (engine.candles.length >= 5000)
      return message("Достигнут лимит 5000 свечей");
    const end = engine.candles[0].time,
      seconds = {
        "1m": 60,
        "5m": 300,
        "15m": 900,
        "30m": 1800,
        "1H": 3600,
        "4H": 14400,
        "12H": 43200,
        "1D": 86400,
        "1W": 604800,
      }[state.timeframe],
      token = generation;
    $("#chartOlder").disabled = true;
    try {
      const r = await fetch(
          "/api/chart/range?" +
            new URLSearchParams({
              ...state,
              start: Math.max(1262304000, end - seconds * 600),
              end,
              limit: 600,
            }),
          { signal: AbortSignal.timeout(30000) },
        ),
        d = await r.json();
      if (!r.ok) throw new Error(d.error);
      if (token !== generation) return;
      olderRows = mergeRows(d.candles, olderRows).slice(-4400);
      engine.setData(mergeRows(olderRows, liveRows));
      smcCacheKey = "";
      drawStructures();
      message(d.coverage.reason + " · " + engine.candles.length + " свечей");
    } catch (e) {
      if (token === generation) message(e.message);
    } finally {
      $("#chartOlder").disabled = false;
    }
  };
  $("#chartPNG").onclick = async () => {
    if (!engine) return;
    const a = document.createElement("a");
    a.href = await engine.screenshot();
    a.download = "market-pulse-" + state.symbol + ".png";
    a.click();
  };
  const price = MPChart.fmt;
  const candleFields = [...document.querySelectorAll("[data-candle-field]")];
  const candleValues = candleFields.map((field) => field.lastElementChild);
  function readout(c) {
    candleFields.forEach((field, i) => {
      const raw = c?.[field.dataset.candleField];
      const value = c ? (i < 4 ? MPChart.formatPrice(raw, c.close) : price(raw)) : "—";
      if (candleValues[i].textContent !== value) candleValues[i].textContent = value;
    });
    const direction = !c || c.close === c.open ? "" : c.close > c.open ? "up" : "down";
    if (candleFields[3].dataset.direction !== direction) candleFields[3].dataset.direction = direction;
    $("#chartLatest").disabled = !c;
  }
  async function mount() {
    const token = ++generation;
    smcCacheKey = "";
    plannerHasAnchor = false;
    olderRows = [];
    liveRows = [];
    htfEvents = [];
    $("#smcHTFStatus").textContent = "";
    feed?.stop();
    feed = null;
    engine?.destroy();
    engine = null;
    const host = $("#terminalCanvas");
    host.replaceChildren();
    message("");
    ui();
    save();
    readout();
    $("#chartFeedStatus").textContent = "Загрузка…";
    host.setAttribute("aria-busy", "true");
    if (state.engine === "tradingview") {
      const container = document.createElement("div");
      container.className = "tradingview-widget-container";
      container.style.cssText = "height:100%;width:100%";
      const widget = document.createElement("div");
      widget.className = "tradingview-widget-container__widget";
      widget.style.cssText = "height:100%;width:100%";
      const script = document.createElement("script");
      script.src =
        "https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js";
      script.async = true;
      const interval = {
        "1m": "1",
        "5m": "5",
        "15m": "15",
        "30m": "30",
        "1H": "60",
        "4H": "240",
        "12H": "720",
        "1D": "D",
        "1W": "W",
      }[state.timeframe];
      script.textContent = JSON.stringify({
        autosize: true,
        symbol: `${state.exchange.toUpperCase()}:${state.symbol}`,
        interval,
        timezone: "Etc/UTC",
        theme: window.MP?.theme?.() || "dark",
        style: state.type === "line" ? "2" : "1",
        locale: "ru",
        backgroundColor: window.MPToolTheme().bg,
        gridColor: window.MPToolTheme().line,
        allow_symbol_change: false,
        hide_side_toolbar: false,
        withdateranges: true,
        support_host: "https://www.tradingview.com",
      });
      script.onerror = () => {
        if (token === generation)
          message(
            "TradingView не загрузился. Повторите запрос или переключитесь на Market Pulse.",
          );
      };
      container.append(widget, script);
      host.append(container);
      $("#chartFeedStatus").textContent = "Внешний график · TradingView";
      host.setAttribute("aria-busy", "false");
      return;
    }
    try {
      await MPChart.load();
      if (token !== generation) return;
      selection.disabled=true;
      engine = MPChart.create(host, {
        storageKey: "mp-draw:v2:" + JSON.stringify([catalog ? venue : state.exchange + ":spot", state.symbol]),
        legacyKeys: allowedTF.flatMap(tf => {
          const keys = [`mp-draw:${catalog ? venue : state.exchange + ":spot"}:${state.symbol}:${tf}`];
          if (!catalog || venue.endsWith(":spot")) keys.push(`mp-draw:${state.exchange}:${state.symbol}:${tf}`);
          return keys;
        }),
        onHover: readout,
        terminalView: true,
      });
      engine.magnet($("#drawingMagnet").checked);
      engine.structureStyle({
        opacity: +$("#smcOpacity").value,
        colors: { ...plannerColors, "Order Block": $("#smcColor").value },
      });
      engine.onClick((point) => {
        if (!riskPick) return;
        let levels = JSON.parse(
          localStorage.getItem("mp-chart-risk-levels") || "{}",
        );
        const asset=catalog?product:state.symbol.replace(/(?:USDT|USDC|USD)$/,"");
        if(levels.asset!==asset || levels.exchange!==state.exchange || levels.venue!==venue)levels={asset,exchange:state.exchange,venue};
        levels[riskPick] = point.price;
        localStorage.setItem("mp-chart-risk-levels", JSON.stringify(levels));
        message(
          riskPick +
            " = " +
            price(point.price) +
            " · уровень сохранён для калькулятора",
        );
        riskPick = null;
      });
      engine.setMode(state.type);
      engine.indicators(effectiveIndicators());
      engine.setTool(tool);
      if(catalog && query.has("eventTime") && state.timeframe==="1m"){
        const time=query.get("eventTime"),params=new URLSearchParams({venue,product,time});
        const response=await fetch("/api/lab/trade-planner/products/event-chart?"+params,{signal:AbortSignal.timeout(18000)});
        const data=await response.json();
        if(token!==generation)return;
        host.setAttribute("aria-busy","false");
        if(!response.ok||!data.candles?.some(c=>c.time===Number(time)/1000)){
          $("#chartFeedStatus").textContent="Минута события · нет данных";
          message(data.error||"Биржа не вернула свечу на время события.");return;
        }
        const bars=data.candles;
        liveRows=bars;engine.setData(bars);drawStructures();
        engine.markVolumeEvent(Number(time)/1000);
        if(bars.length>1)engine.syncRange({from:bars[0].time,to:bars.at(-1).time});
        const live=new URL(location.href);live.searchParams.delete("eventTime");
        const link=document.createElement("a");link.href=live;link.textContent="К текущей цене";
        $("#chartFeedStatus").textContent="Минута всплеска · "+new Date(Number(time)).toLocaleString("ru-RU")+" · ";
        $("#chartFeedStatus").append(link);
        return;
      }
      feed = (catalog ? MPCatalogFeed : MPFeed).start({
        venue,product,onEvents(rows){if(token!==generation)return;algoEvents=rows;smcCacheKey="";drawStructures();
          const event=eventId && rows.find(e=>e.id===eventId);
          if(event && !focusedEvent && engine.candles.length>1){
            const bars=engine.candles,candleWidth=bars.at(-1).time-bars.at(-2).time;
            const from=Math.max(bars[0].time,event.windowStart/1000-12*candleWidth);
            const to=Math.min(bars.at(-1).time,event.last/1000+10*candleWidth);
            if(to>from){engine.syncRange({from:Math.floor(from),to:Math.floor(to)});focusedEvent=true;}
          }},
        ...state,
        onData(rows) {
          if (token !== generation) return;
          olderRows = mergeRows(
            olderRows,
            liveRows.filter((c) => c.time < rows[0]?.time),
          ).slice(-4400);
          liveRows = rows;
          engine.setData(mergeRows(olderRows, liveRows));
          drawStructures();
          host.setAttribute("aria-busy", "false");
        },
        onStatus(kind, text) {
          if (token !== generation) return;
          $("#chartFeedStatus").textContent = text;
          $("#chartFeedStatus").dataset.state = kind;
          host.setAttribute("aria-busy", String(kind === "loading"));
          if (kind === "error") message(text);
          else
            message(
              tool === "cursor"
                ? ""
                : tool === "horizontal"
                  ? "Уровень: нажмите на нужную цену на графике."
                  : "Выберите две точки на графике. Объекты сохраняются для этой пары и таймфрейма.",
            );
        },
      });
    } catch (e) {
      if (token === generation) {
        message(e.message);
        host.setAttribute("aria-busy", "false");
      }
    }
  }
  $("#pairForm").addEventListener("submit", (e) => {
    e.preventDefault();
    if(catalog){window.MPMarketPicker.open({venue,timeframe:state.timeframe});return;}
    const value = $("#terminalPair").value.trim().toUpperCase();
    if (!/^[A-Z0-9]{4,24}$/.test(value)) {
      message("Введите пару, например BTCUSD или ETHUSDT.");
      return;
    }
    state.symbol = value;
    normalize();
    mount();
  });
  $("#terminalExchange").addEventListener("change", () => {
    if(catalog){const exchange=$("#terminalExchange").value;location.href="/charts?"+new URLSearchParams({exchange,symbol:exchange==="kraken"?"BTCUSD":"BTCUSDT",timeframe:state.timeframe});return;}
    state.exchange = $("#terminalExchange").value;
    normalize();
    mount();
  });
  $("#terminalType").addEventListener("change", () => {
    state.type = $("#terminalType").value;
    save();
    if (state.engine === "pulse") engine?.setMode(state.type);
    else mount();
  });
  document.querySelectorAll("[data-timeframe]").forEach((b) =>
    b.addEventListener("click", () => {
      if (state.timeframe === b.dataset.timeframe) return;
      state.timeframe = b.dataset.timeframe;
      mount();
    }),
  );
  document.querySelectorAll("[data-engine]").forEach((b) =>
    b.addEventListener("click", () => {
      if (state.engine === b.dataset.engine) return;
      if (b.dataset.engine === "pulse" && state.exchange === "bingx") {
        message(
          "BingX доступен в TradingView. Для Market Pulse выберите Kraken, Binance или Bybit.",
        );
        return;
      }
      state.engine = b.dataset.engine;
      mount();
    }),
  );
  document.querySelectorAll("[data-indicator]").forEach((b) =>
    b.addEventListener("click", () => {
      const name = b.dataset.indicator;
      state.indicators = state.indicators.includes(name)
        ? state.indicators.filter((v) => v !== name)
        : [...state.indicators, name];
      engine?.indicators(effectiveIndicators());
      ui();
      save();
    }),
  );
  function setTool(value) {
    tool = value;
    engine?.setTool(value);
    document
      .querySelectorAll("[data-tool]")
      .forEach((b) =>
        b.setAttribute("aria-pressed", String(b.dataset.tool === value)),
      );
    message(
      value === "cursor"
        ? ""
        : value === "horizontal"
          ? "Уровень: нажмите на нужную цену на графике."
          : ["long","short"].includes(value) ? "Нажмите на цену входа. Тяните точки цели и стопа или всю позицию." : "Выберите две точки на графике.",
    );
  }
  document
    .querySelectorAll("[data-tool]")
    .forEach((b) => b.addEventListener("click", () => setTool(b.dataset.tool)));
  $("#terminalCanvas").addEventListener("drawingcomplete", () =>
    setTool("cursor"),
  );
  $("#drawingUndo").addEventListener("click", () => engine?.undo());
  $("#chartFit").addEventListener("click", () => engine?.fit());
  $("#chartLatest").addEventListener("click", () => engine?.latest());
  $("#chartRetry").addEventListener("click", () => {
    if (feed) feed.refresh();
    else mount();
  });
  $("#chartFullscreen").addEventListener("click", async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if ($("#chartWorkspace").requestFullscreen)
        await $("#chartWorkspace").requestFullscreen();
      else {
        $("#chartWorkspace").classList.toggle("expanded-chart");
        $("#chartFullscreen").setAttribute(
          "aria-pressed",
          String($("#chartWorkspace").classList.contains("expanded-chart")),
        );
      }
    } catch {
      message("Браузер не разрешил полный экран. Можно свернуть боковое меню.");
    }
  });
  $("#chartExitFullscreen").addEventListener("click", () => {
    if (document.fullscreenElement) document.exitFullscreen();
    $("#chartWorkspace").classList.remove("expanded-chart");
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      setTool("cursor");
      $("#chartWorkspace").classList.remove("expanded-chart");
    }
  });
  $("#chartSidebar").addEventListener("click", () => {
    document.body.classList.toggle("sidebar-collapsed");
    try {
      localStorage.setItem(
        "mp-sidebar-collapsed",
        document.body.classList.contains("sidebar-collapsed") ? "1" : "0",
      );
    } catch {}
    $("#chartSidebar").setAttribute(
      "aria-expanded",
      String(!document.body.classList.contains("sidebar-collapsed")),
    );
  });
  window.addEventListener("mp:toolthemechange", () => {
    if (state.engine === "tradingview") mount();
  });
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) mount();
  });
  window.addEventListener("pagehide", () => {
    generation++;
    feed?.stop();
    engine?.destroy();
  });
  mount();
})();
