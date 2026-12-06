/* Actual sampled L2 states. Disappearance is a book change, never a claimed execution. */
(function () {
  if (document.body.dataset.catalogDepth) return;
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
    '<h2>Historical Liquidity Heatmap</h2><div class="tool-toolbar"><label>Мин. стоимость уровня <input id="heatMin" type="number" min="0" value="0"></label><label>Интенсивность <input id="heatIntensity" type="range" min="0.2" max="3" step="0.1" value="1"></label><label>Видимых снимков <input id="heatWindow" type="range" min="10" max="900" value="120"></label><label>Сдвиг назад <input id="heatOffset" type="range" min="0" max="900" value="0"></label><button id="heatLive">К последним</button></div><p id="heatStatus" class="tool-status">OFFLINE · ожидание стакана</p><canvas id="historyCanvas" class="heatmap-canvas" aria-label="История реальных снимков стакана и mid price"></canvas><p id="heatEvents" class="tool-note"></p><p class="tool-note">Реальные L2-снимки раз в 2 секунды, до 30 уровней с каждой стороны и 900 снимков в RAM сервера. История начинается при первом подписчике; после сна или перезапуска Render теряется. Пропуски связи остаются пустыми. Линия — mid price стакана, не цена сделки. Изменения видимого объёма могут означать снятие, исполнение, изменение или выход за глубину; причина неизвестна.</p>';
  if (parent.matches(".content")) parent.append(panel);
  else parent.before(panel);
  let rows = [],
    stop = null,
    currentKey = "",
    lastBook = null;
  const canvas = panel.querySelector("canvas"),
    g = canvas.getContext("2d");
  const field = (id) => panel.querySelector("#" + id);
  let info = null;
  function draw() {
    const width = canvas.clientWidth || 600,
      height = 430;
    canvas.width = width * devicePixelRatio;
    canvas.height = height * devicePixelRatio;
    g.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    g.clearRect(0, 0, width, height);
    const palette = window.MPToolTheme?.() || {
      text: getComputedStyle(document.documentElement)
        .getPropertyValue("--text-2")
        .trim(),
      strong: getComputedStyle(document.documentElement)
        .getPropertyValue("--text")
        .trim(),
    };
    const n = +field("heatWindow").value,
      offset = +field("heatOffset").value,
      visible = rows.slice(
        Math.max(0, rows.length - offset - n),
        rows.length - offset,
      );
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
    const x = (t) =>
        50 +
        ((t - visible[0].time) /
          Math.max(2000, visible.at(-1).time - visible[0].time)) *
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
            Math.min(
              18,
              ((width - 125) * 2000) /
                Math.max(2000, visible.at(-1).time - visible[0].time) +
                1,
            ),
            3,
          );
        }
    }
    g.strokeStyle = palette.strong;
    g.lineWidth = 1.5;
    g.beginPath();
    let prev = null;
    for (const s of visible) {
      if (!prev || s.time - prev.time > 6000) g.moveTo(x(s.time), y(s.mid));
      else g.lineTo(x(s.time), y(s.mid));
      prev = s;
    }
    g.stroke();
    g.fillStyle = palette.text;
    g.font = "10px monospace";
    g.fillText(new Date(visible[0].time).toLocaleTimeString(), 45, height - 8);
    g.fillText(
      new Date(visible.at(-1).time).toLocaleTimeString(),
      width - 145,
      height - 8,
    );
    g.fillText(high.toFixed(2), width - 68, 20);
    g.fillText(low.toFixed(2), width - 68, height - 35);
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
    lastBook = null;
    draw();
    stop = MPData.subscribe({ asset, exchange, kind: "book" }, (d) => {
      info = d;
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
      draw();
    });
  }
  for (const el of panel.querySelectorAll("input")) el.oninput = draw;
  field("heatLive").onclick = () => {
    field("heatOffset").value = 0;
    draw();
  };
  canvas.onwheel = (e) => {
    e.preventDefault();
    field("heatWindow").value = Math.max(
      10,
      Math.min(900, +field("heatWindow").value + Math.sign(e.deltaY) * 20),
    );
    draw();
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
          rows.length - 1,
          offset +
            Math.round(
              ((e.clientX - dragX) / canvas.clientWidth) *
                +field("heatWindow").value,
            ),
        ),
      );
      draw();
    }
  };
  new ResizeObserver(draw).observe(canvas);
  document
    .querySelector("#liquidityAsset")
    .addEventListener("change", subscribe);
  document
    .querySelector("#liquidityVenue")
    .addEventListener("click", () => requestAnimationFrame(subscribe));
  addEventListener("mp:toolthemechange", draw);
  subscribe();
  addEventListener("pagehide", () => stop?.(), { once: true });
})();
