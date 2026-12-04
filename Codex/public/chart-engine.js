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
  function create(
    host,
    {
      area = false,
      overview = false,
      storageKey = "",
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
      draft = [],
      drawings = [],
      drawingSeries = [],
      indicatorSeries = [],
      panes = [],
      destroyed = false,
      syncing = false;
    const baseOptions = {
      layout: {
        background: { type: "solid", color: colors.bg },
        textColor: colors.text,
        fontFamily:
          getComputedStyle(document.documentElement)
            .getPropertyValue("--font")
            .trim() || "Inter,sans-serif",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: colors.line },
        horzLines: { color: colors.line },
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
        localStorage.setItem(storageKey, JSON.stringify(drawings));
      } catch {}
    };
    if (storageKey)
      try {
        const d = JSON.parse(localStorage.getItem(storageKey) || "[]");
        if (Array.isArray(d))
          drawings = d
            .slice(-40)
            .filter(
              (v) =>
                ["horizontal", "trend", "measure"].includes(v.type) &&
                Array.isArray(v.points) &&
                v.points.length > 0 &&
                v.points.length <= 2 &&
                v.points.every(
                  (p) =>
                    Number.isFinite(p.time) &&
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
      for (const item of drawingSeries) {
        if (item.priceLine) series().removePriceLine(item.priceLine);
        else chart.removeSeries(item.series);
      }
      drawingSeries = [];
      for (const d of drawings) {
        if (d.type === "horizontal") {
          const pl = series().createPriceLine({
            price: d.points[0].price,
            color: colors.accent,
            lineWidth: 1,
            lineStyle: 2,
            axisLabelVisible: true,
            title: "Уровень",
          });
          drawingSeries.push({ priceLine: pl });
        } else if (
          d.points.length === 2 &&
          d.points[0].time !== d.points[1].time
        ) {
          const s = chart.addLineSeries({
            color: d.type === "measure" ? "#E0BD77" : colors.accent,
            lineWidth: 2,
            priceLineVisible: false,
            lastValueVisible: false,
            crosshairMarkerVisible: false,
            autoscaleInfoProvider: () => null,
          });
          s.setData(
            [...d.points]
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
    chart.subscribeClick((p) => {
      if (tool === "cursor" || !p.point || typeof p.time !== "number") return;
      const price = series().coordinateToPrice(p.point.y);
      if (!Number.isFinite(price) || price <= 0) return;
      draft.push({ time: p.time, price });
      if (tool === "horizontal" || draft.length === 2) {
        if (draft.length === 2 && draft[0].time === draft[1].time) {
          draft = [];
          return;
        }
        drawings.push({ type: tool, points: draft });
        drawings = drawings.slice(-40);
        draft = [];
        draw();
        changed();
        host.dispatchEvent(new CustomEvent("drawingcomplete"));
      }
    });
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
    let first = true;
    function setData(data) {
      if (destroyed) return;
      candles = data;
      const value = data.at(-1)?.close || 1,
        precision =
          value < 1
            ? Math.min(9, Math.max(4, Math.ceil(-Math.log10(value)) + 3))
            : 2;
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
        chart.timeScale().setVisibleLogicalRange({
          from: Math.max(0, data.length - (overview ? data.length : 130)),
          to: data.length + 3,
        });
      }
      refreshIndicators();
      syncing = false;
      draw();
      onHover(data.at(-1));
      resize();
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
    let structureLines = [],
      lastStructures = [];
    function setStructures(events = []) {
      lastStructures = events;
      structureLines.forEach((l) => candleSeries.removePriceLine(l));
      structureLines = [];
      const visible = events.slice(-35);
      for (const e of visible) {
        for (const price of [...new Set([e.low, e.high])])
          if (Number.isFinite(price) && price > 0)
            structureLines.push(
              candleSeries.createPriceLine({
                price,
                color:
                  e.direction === "bull"
                    ? alpha(colors.up, 0.55)
                    : e.direction === "bear"
                      ? alpha(colors.down, 0.55)
                      : alpha(colors.accent, 0.55),
                lineWidth: 1,
                lineStyle: 2,
                axisLabelVisible: false,
                title: e.type,
              }),
            );
      }
      const markers = new Map();
      for (const e of visible)
        if (candles.some((c) => c.time === e.time))
          markers.set(e.time, {
            time: e.time,
            position: e.direction === "bull" ? "belowBar" : "aboveBar",
            color: e.direction === "bull" ? colors.up : colors.accent,
            shape: e.direction === "bull" ? "arrowUp" : "arrowDown",
            text: e.type,
          });
      candleSeries.setMarkers(
        [...markers.values()].sort((a, b) => a.time - b.time),
      );
    }
    const onThemeChange = () => {
      if (destroyed) return;
      colors = themeColors();
      baseOptions.layout.background.color = colors.bg;
      baseOptions.layout.textColor = colors.text;
      baseOptions.grid.vertLines.color = baseOptions.grid.horzLines.color =
        colors.line;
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
      setMode,
      indicators,
      setTool(next) {
        tool = next;
        draft = [];
        main.style.cursor = next === "cursor" ? "crosshair" : "cell";
        chart.applyOptions({
          handleScroll: {
            pressedMouseMove: next === "cursor",
            horzTouchDrag: next === "cursor",
            vertTouchDrag: false,
          },
        });
      },
      undo() {
        drawings.pop();
        draw();
        changed();
      },
      fit() {
        chart.timeScale().fitContent();
      },
      destroy() {
        destroyed = true;
        window.removeEventListener("mp:toolthemechange", onThemeChange);
        ro.disconnect();
        panes.forEach((p) => p.chart.remove());
        chart.remove();
        host.replaceChildren();
      },
      get candles() {
        return candles;
      },
    };
  }
  window.MPChart = { load, create, fmt };
})();
