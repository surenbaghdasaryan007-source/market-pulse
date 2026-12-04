import { content, ctx, esc, store, script } from "/workbench.js";
export async function mount() {
  for (const s of [
    "/chart-math.js",
    "/chart-engine.js",
    "/market-feed.js",
    "/structure-core.js",
  ])
    await script(s);
  await MPChart.load();
  let saved = store.get("multichart", { count: 2, cells: [] }),
    count = [2, 4, 6, 8].includes(saved.count) ? saved.count : 2,
    cells = [],
    syncing = false;
  const config = Array.from({ length: 8 }, (_, i) => ({
    ...{
      asset: MPNav.assets[i % 5],
      exchange: "kraken",
      timeframe: "1H",
      indicators: [],
      structures: [],
    },
    ...saved.cells?.[i],
  }));
  content.innerHTML =
    '<div class="tool-toolbar"><label>Сетка <select id="multiCount">' +
    [2, 4, 6, 8]
      .map((n) => `<option ${count === n ? "selected" : ""}>${n}</option>`)
      .join("") +
    '</select></label><label><input id="syncAsset" type="checkbox">Синхронный актив</label><label><input id="syncTime" type="checkbox" checked>Временная область</label><label><input id="syncCrosshair" type="checkbox" checked>Перекрестие</label><button id="saveMulti">Сохранить конфигурацию</button><span id="multiStatus" class="tool-status"></span></div><div id="multiGrid" class="multichart-grid"></div><p class="tool-note">Один поток OHLCV на одинаковую биржу, пару и таймфрейм; до восьми движков. При скрытой вкладке потоки приостанавливаются. Курсор синхронизирует время и цену; цена другого актива может находиться вне его шкалы. Индикаторы и структуры каждого окна независимы.</p>';
  const save = () => store.set("multichart", { count, cells: config });
  function destroy() {
    cells.forEach((c) => {
      c.stop?.();
      c.offRange?.();
      c.offCross?.();
      c.chart.destroy();
    });
    cells = [];
  }
  async function mountCells() {
    destroy();
    const grid = document.querySelector("#multiGrid");
    grid.innerHTML = "";
    for (let i = 0; i < count; i++) {
      const c = config[i],
        box = document.createElement("section");
      box.className = "multi-cell";
      box.innerHTML = `<header><select data-asset aria-label="Актив окна ${i + 1}">${MPNav.assets.map((a) => `<option ${a === c.asset ? "selected" : ""}>${a}</option>`).join("")}</select><select data-exchange aria-label="Биржа окна ${i + 1}">${["kraken", "binance", "bybit"].map((a) => `<option ${a === c.exchange ? "selected" : ""}>${a}</option>`).join("")}</select><select data-tf aria-label="Таймфрейм окна ${i + 1}">${["1m", "5m", "15m", "30m", "1H", "4H", "12H", "1D", "1W"].map((a) => `<option ${a === c.timeframe ? "selected" : ""}>${a}</option>`).join("")}</select><button data-full aria-label="Полный экран окна ${i + 1}">⛶</button></header><details><summary>Индикаторы и структура</summary><div>${["EMA", "SMA", "RSI", "MACD", "VWAP"].map((a) => `<label><input type="checkbox" data-ind="${a}" ${c.indicators.includes(a) ? "checked" : ""}>${a}</label>`).join("")}</div><div>${StructureCore.types.map((a) => `<label><input type="checkbox" data-smc="${a}" ${c.structures.includes(a) ? "checked" : ""}>${a}</label>`).join("")}</div></details><p data-status class="tool-status">OFFLINE · подключение</p><div class="tool-chart"></div>`;
      grid.append(box);
      const chart = MPChart.create(box.querySelector(".tool-chart"), {
          storageKey: `mp-multi-draw:${i}`,
        }),
        cell = { chart, box, stop: null };
      cells.push(cell);
      function connect() {
        cell.stop?.();
        const symbol = c.asset + (c.exchange === "kraken" ? "USD" : "USDT");
        chart.indicators(
          c.indicators.filter(
            (x) => x !== "VWAP" || !["1D", "1W"].includes(c.timeframe),
          ),
        );
        let closedKey = "";
        cell.stop = MPFeed.start({
          exchange: c.exchange,
          symbol,
          timeframe: c.timeframe,
          onData(rows) {
            chart.setData(rows);
            const key = rows.at(-2)?.time + ":" + c.structures.join(",");
            if (key !== closedKey) {
              closedKey = key;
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
              }[c.timeframe];
              chart.setStructures(
                c.structures.length
                  ? StructureCore.scan(rows, {
                      ...store.get("structure-rules", {}),
                      seconds,
                    }).events.filter(
                      (e) =>
                        c.structures.includes(e.type) && e.status === "active",
                    )
                  : [],
              );
            }
          },
          onStatus(kind, text) {
            box.querySelector("[data-status]").textContent =
              (kind === "live"
                ? "LIVE"
                : kind === "snapshot"
                  ? "REST"
                  : chart.candles.length
                    ? "STALE"
                    : "OFFLINE") +
              " · " +
              text;
            document.querySelector("#multiStatus").textContent =
              `Подписок: ${MPFeed.activeSubscriptions} · окон: ${count}`;
          },
        }).stop;
        save();
      }
      cell.connect = connect;
      box.querySelector("[data-asset]").onchange = (e) => {
        c.asset = e.target.value;
        if (document.querySelector("#syncAsset").checked) {
          config.slice(0, count).forEach((x, j) => {
            x.asset = c.asset;
            cells[j].box.querySelector("[data-asset]").value = c.asset;
            cells[j].connect();
          });
        } else connect();
      };
      box.querySelector("[data-exchange]").onchange = (e) => {
        c.exchange = e.target.value;
        connect();
      };
      box.querySelector("[data-tf]").onchange = (e) => {
        c.timeframe = e.target.value;
        connect();
      };
      box.querySelectorAll("[data-ind],[data-smc]").forEach(
        (x) =>
          (x.onchange = () => {
            c.indicators = [...box.querySelectorAll("[data-ind]:checked")].map(
              (x) => x.dataset.ind,
            );
            c.structures = [...box.querySelectorAll("[data-smc]:checked")].map(
              (x) => x.dataset.smc,
            );
            connect();
          }),
      );
      box.querySelector("[data-full]").onclick = () =>
        document.fullscreenElement
          ? document.exitFullscreen()
          : box.requestFullscreen();
      cell.offRange = chart.onRange((range) => {
        if (syncing || !range || !document.querySelector("#syncTime").checked)
          return;
        syncing = true;
        try {
          cells.forEach((other) => {
            if (other !== cell) other.chart.syncRange(range);
          });
        } finally {
          syncing = false;
        }
      });
      cell.offCross = chart.onCrosshair((p) => {
        if (syncing || !document.querySelector("#syncCrosshair").checked)
          return;
        syncing = true;
        try {
          const candle = chart.candles.find((c) => c.time === p.time);
          cells.forEach((other) => {
            if (other !== cell)
              other.chart.syncCrosshair(p.time, candle?.close);
          });
        } finally {
          syncing = false;
        }
      });
      connect();
    }
  }
  document.querySelector("#multiCount").onchange = (e) => {
    count = +e.target.value;
    save();
    mountCells();
  };
  document.querySelector("#saveMulti").onclick = () => {
    save();
    document.querySelector("#multiStatus").textContent =
      "Конфигурация сохранена в браузере";
  };
  await mountCells();
  addEventListener("pagehide", destroy, { once: true });
}
