import {
  content,
  ctx,
  api,
  esc,
  fmt,
  table,
  row,
  link,
  store,
  script,
} from "/workbench.js";
export async function mount() {
  content.textContent = ctx.venue ? "Сканирование "+ctx.product+"…" : "Сканирование подборки активов…";
  const rules = store.get("radar-rules", {
    volumeRatio: 2,
    movePct: 1,
    volatilityRatio: 2,
  });
  let d = await api(
    "/api/lab/radar?" + new URLSearchParams({ ...ctx, ...rules }),
  );
  let filter = store.get("radar-filters", {
    type: "all",
    asset: "all",
    minScore: 0,
  });
  content.innerHTML = `<div class="tool-toolbar"><label>Событие <select id="eventType"><option value="all">Все</option>${["volume", "price", "volatility", "impulse", "breakout", "oi", "funding", "divergence", "large-trade", "liquidations", "BOS", "CHoCH", "MSS", "FVG", "Order Block", "Liquidity Sweep", "Compression"].map((x) => `<option>${esc(x)}</option>`).join("")}</select></label><label>Актив <select id="eventAsset"><option value="all">Все</option>${d.universe.map((x) => `<option>${esc(x)}</option>`).join("")}</select></label><label>Score ≥ <input id="minScore" type="number" min="0" max="100" value="${filter.minScore}"></label><button id="radarPreset">Сильные аномалии ≥ 60</button><details><summary>Пороги обнаружения</summary><label>Объём × <input id="radarVolumeRatio" type="number" min="1" max="20" step=".1" value="${rules.volumeRatio}"></label><label>Движение % <input id="radarMovePct" type="number" min=".01" max="50" step=".1" value="${rules.movePct}"></label><label>Волатильность × <input id="radarVolatilityRatio" type="number" min="1" max="20" step=".1" value="${rules.volatilityRatio}"></label><button id="applyRadarRules">Применить</button></details><button id="refreshRadar">Обновить</button></div><p class="tool-note">${esc(d.method)}</p><p id="radarLiveStatus" class="tool-status">REST · ${new Date(d.time).toLocaleString()}</p><div id="radarRows"></div><details class="tool-panel"><summary>Покрытие и источники</summary>${table(
    ["Актив", "Биржа", "Статус", "Обновление"],
    d.coverage.map((c) =>
      row([
        esc(c.asset || "5 активов"),
        esc(c.exchange),
        esc(c.status),
        esc(c.error || new Date(c.updatedAt).toLocaleString()),
      ]),
    ),
  )}</details><p class="tool-note">Окно: ${esc(ctx.timeframe)}. Порог объёма ${rules.volumeRatio}×, движения ${rules.movePct}%, волатильности ${rules.volatilityRatio}×; score и фильтры не являются торговым сигналом. Для выбранной пары доступен анализ свечей; режим подборки поддерживает дополнительные источники.</p>`;
  const type = document.querySelector("#eventType"),
    asset = document.querySelector("#eventAsset"),
    min = document.querySelector("#minScore");
  type.value = filter.type;
  asset.value = d.universe.includes(filter.asset) ? filter.asset : "all";
  function render() {
    filter = { type: type.value, asset: asset.value, minScore: +min.value };
    store.set("radar-filters", filter);
    const savedHistory = store.get("radar-history", []),
      observed = new Map(
        savedHistory.map((e) => [
          e.id || [e.asset, e.exchange, e.type, e.time].join(":"),
          e,
        ]),
      );
    for (const e of d.events)
      observed.set(e.id || [e.asset, e.exchange, e.type, e.time].join(":"), e);
    store.set(
      "radar-history",
      [...observed.values()].sort((a, b) => b.time - a.time).slice(0, 300),
    );
    const events = d.events.filter(
      (e) =>
        (filter.type === "all" || e.type === filter.type) &&
        (filter.asset === "all" || e.asset === filter.asset) &&
        e.score >= filter.minScore,
    );
    document.querySelector("#radarRows").innerHTML = table(
      ["Актив", "Рынок", "Событие", "Score ↕", "Причина", "Время"],
      events.map((e) =>
        row([
          `<a href="${e.venue ? esc(MPNav.pairHref("/charts",{venue:e.venue,product:e.product},{timeframe:ctx.timeframe})) : e.exchange === "hyperliquid" ? link("/liquidity", e.asset, { exchange: "hyperliquid" }) + "#liquidityChart" : link("/charts", e.asset, { exchange: e.exchange, symbol: e.asset + (e.exchange === "kraken" ? "USD" : "USDT"), event: e.type, eventTime: Math.floor(e.time / 1000) })}">${esc(e.asset)} ↗</a>`,
          esc(e.exchange + " " + (e.market || "")),
          esc(e.type),
          fmt(e.score, 0),
          `<details><summary>${esc(e.reason)}</summary><pre>${esc(JSON.stringify(e.components || {}, null, 2))}</pre></details>`,
          new Date(e.time).toLocaleString(),
        ]),
      ),
    );
  }
  type.onchange = asset.onchange = min.oninput = render;
  document.querySelector("#radarPreset").onclick = () => {
    min.value = 60;
    render();
  };
  document.querySelector("#refreshRadar").onclick = () => location.reload();
  document.querySelector("#applyRadarRules").onclick = () => {
    store.set("radar-rules", {
      volumeRatio: +document.querySelector("#radarVolumeRatio").value,
      movePct: +document.querySelector("#radarMovePct").value,
      volatilityRatio: +document.querySelector("#radarVolatilityRatio").value,
    });
    location.reload();
  };
  const historyPanel = document.createElement("details");
  historyPanel.className = "tool-panel";
  historyPanel.innerHTML =
    '<summary>История наблюдённых событий · локально, до 300</summary><div id="radarHistory"></div>';
  content.append(historyPanel);
  historyPanel.ontoggle = () => {
    if (historyPanel.open)
      document.querySelector("#radarHistory").innerHTML = table(
        ["Время", "Актив", "Событие", "Причина"],
        store
          .get("radar-history", [])
          .slice(0, 100)
          .map((e) =>
            row([
              new Date(e.time).toLocaleString(),
              esc(e.asset),
              esc(e.type),
              esc(e.reason),
            ]),
          ),
      );
  };
  render();
  await script("/data-client.js");
  const stops = [];
  if (!ctx.venue && ["kraken", "binance", "bybit", "hyperliquid"].includes(ctx.exchange))
    for (const asset of MPNav.assets)
      stops.push(
        MPData.subscribe(
          { exchange: ctx.exchange, asset, kind: "trades" },
          () => {},
        ),
      );
  if (!ctx.venue && ctx.exchange === "bybit")
    for (const asset of MPNav.assets)
      stops.push(
        MPData.subscribe(
          { exchange: "bybit", asset, kind: "liquidations" },
          () => {},
        ),
      );
  let busy = false;
  const timer = setInterval(async () => {
    if (busy || document.hidden) return;
    busy = true;
    try {
      d = await api(
        "/api/lab/radar?" + new URLSearchParams({ ...ctx, ...rules }),
      );
      render();
      document.querySelector("#radarLiveStatus").textContent =
        "REST · " + new Date(d.time).toLocaleString();
    } catch {
      document.querySelector("#radarLiveStatus").textContent =
        "STALE · показан предыдущий снимок " +
        new Date(d.time).toLocaleString();
    } finally {
      busy = false;
    }
  }, 20000);
  addEventListener(
    "pagehide",
    () => {
      clearInterval(timer);
      stops.forEach((s) => s());
    },
    { once: true },
  );
}
