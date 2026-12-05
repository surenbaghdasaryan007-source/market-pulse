(function () {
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
  let structureEnabled = [];
  try {
    structureEnabled = JSON.parse(
      localStorage.getItem("mp-chart-structures") || "[]",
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
    `</div><div class="tool-toolbar"><label>Режим <select id="smcPreset">${["Custom", "Minimal", "Intraday", "Scalping", "Swing", "Advanced"].map((x) => "<option>" + x + "</option>").join("")}</select></label><label>Скрыть заполненные <input id="smcHideFilled" type="checkbox" checked></label><label>Opacity <input id="smcOpacity" type="range" min=".08" max=".15" step=".01" value=".11"></label><label>Цвет OB <input id="smcColor" type="color" value="#8b5cf6"></label><label>Старший TF <select id="smcHTF"><option>15m</option><option>30m</option><option>1H</option><option>4H</option><option>12H</option><option>1D</option><option>1W</option></select></label><button id="smcLoadHTF" type="button">Добавить HTF</button><button id="smcClearHTF" type="button">Убрать HTF</button><span id="smcHTFStatus"></span><label><input id="sessionOverlay" type="checkbox">Trading Sessions (≤1H)</label></div>`;
  $("#pulseTools").append(structureDetails);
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
  $("#smcOpacity").value = smcPrefs.opacity || 0.11;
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
          "/api/chart?" + new URLSearchParams({ ...state, timeframe: tf }),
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
              e.status === "active" &&
              (!$("#smcHideFilled").checked ||
                e.lifecycle !== "Fully Mitigated"),
          )
      : [];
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
    engine.setStructures(events.sort((a, b) => a.time - b.time));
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
      colors: { "Order Block": $("#smcColor").value },
    });
    localStorage.setItem(
      "mp-smc-display",
      JSON.stringify({
        opacity: +$("#smcOpacity").value,
        color: $("#smcColor").value,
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
  const mobileQuery = window.matchMedia("(max-width:700px)");
  const adaptTools = () => {
    $("#chartToolsDetails").open = !mobileQuery.matches;
  };
  mobileQuery.addEventListener("change", adaptTools);
  adaptTools();
  normalize();
  if (state.exchange === "bingx") state.engine = "tradingview";
  function save() {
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
    $("#terminalExchange").value = state.exchange;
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
    $("#chartFit").hidden = state.engine !== "pulse";
    $("#chartMethod").textContent =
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
    '<button data-tool="vertical">Вертикаль</button><button data-tool="ray">Луч</button><button data-tool="rectangle">Зона</button><button data-tool="fibonacci">Fibonacci</button><button data-tool="edit">Редактировать точки</button><button id="drawingRedo">Redo</button><label><input id="drawingMagnet" type="checkbox">Magnet OHLC</label>';
  $("#pulseTools").append(drawingExtra);
  $("#drawingRedo").onclick = () => engine?.redo();
  $("#drawingMagnet").onchange = (e) => engine?.magnet(e.target.checked);
  $("#pulseTools").append(extra);
  extra.querySelectorAll("[data-risk]").forEach(
    (b) =>
      (b.onclick = () => {
        riskPick = b.dataset.risk;
        setTool("cursor");
        message("Нажмите цену на графике: " + riskPick);
      }),
  );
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
  $("#chartPNG").onclick = () => {
    if (!engine) return;
    const a = document.createElement("a");
    a.href = engine.screenshot();
    a.download = "market-pulse-" + state.symbol + ".png";
    a.click();
  };
  const price = MPChart.fmt;
  function readout(c) {
    if (!c) return;
    $("#ohlcReadout").textContent =
      `O ${price(c.open)}  H ${price(c.high)}  L ${price(c.low)}  C ${price(c.close)}  V ${price(c.volume)}`;
  }
  async function mount() {
    const token = ++generation;
    smcCacheKey = "";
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
    $("#ohlcReadout").textContent = "";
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
      engine = MPChart.create(host, {
        storageKey: `mp-draw:${state.exchange}:${state.symbol}:${state.timeframe}`,
        onHover: readout,
      });
      engine.magnet($("#drawingMagnet").checked);
      engine.structureStyle({
        opacity: +$("#smcOpacity").value,
        colors: { "Order Block": $("#smcColor").value },
      });
      engine.onClick((point) => {
        if (!riskPick) return;
        const levels = JSON.parse(
          localStorage.getItem("mp-chart-risk-levels") || "{}",
        );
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
      feed = MPFeed.start({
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
          : "Выберите две точки на графике.",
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
