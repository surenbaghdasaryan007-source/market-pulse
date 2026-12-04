(function () {
  const $ = (s) => document.querySelector(s),
    names = {
      BTC: "Bitcoin",
      ETH: "Ethereum",
      SOL: "Solana",
      XRP: "XRP",
      DOGE: "Dogecoin",
    },
    periods = {
      "1D": { tf: "5m", seconds: 86400 },
      "1W": { tf: "30m", seconds: 604800 },
      "1M": { tf: "4H", seconds: 2592000 },
      "1Y": { tf: "1D", seconds: 31536000 },
    };
  let asset = "BTC",
    period = "1D",
    chart = null,
    feed = null,
    token = 0,
    lastRows = [];
  try {
    const d = JSON.parse(localStorage.getItem("mp-overview") || "{}");
    if (names[d.asset]) asset = d.asset;
    if (periods[d.period]) period = d.period;
  } catch {}
  async function mount() {
    const generation = ++token;
    $("#overviewChart").setAttribute("aria-busy", "true");
    feed?.stop();
    chart?.destroy();
    chart = null;
    lastRows = [];
    $("#overviewPrice").textContent = "—";
    $("#overviewChange").textContent = "—";
    $("#overviewAsset").textContent = names[asset];
    $("#overviewSource").textContent = `Kraken · ${asset}/USD · спот`;
    $("#overviewOpen").href = `/charts?exchange=kraken&symbol=${asset}USD`;
    document
      .querySelectorAll("[data-overview-asset]")
      .forEach((b) =>
        b.setAttribute(
          "aria-pressed",
          String(b.dataset.overviewAsset === asset),
        ),
      );
    document
      .querySelectorAll("[data-overview-period]")
      .forEach((b) =>
        b.setAttribute(
          "aria-pressed",
          String(b.dataset.overviewPeriod === period),
        ),
      );
    try {
      localStorage.setItem("mp-overview", JSON.stringify({ asset, period }));
    } catch {}
    try {
      await MPChart.load();
      if (generation !== token) return;
      chart = MPChart.create($("#overviewChart"), {
        area: true,
        overview: true,
        onHover(c) {
          if (c) {
            $("#overviewPrice").textContent = MPChart.fmt(c.close);
            $("#overviewHover").textContent =
              new Date(c.time * 1000).toLocaleString("ru-RU") +
              " · UTC " +
              new Date(c.time * 1000).toISOString().slice(11, 16);
          }
        },
      });
      feed = MPFeed.start({
        exchange: "kraken",
        symbol: asset + "USD",
        timeframe: periods[period].tf,
        onData(rows) {
          if (generation !== token) return;
          const end = rows.at(-1).time;
          lastRows = rows.filter(
            (c) => c.time >= end - periods[period].seconds,
          );
          chart.setData(lastRows);
          $("#overviewChart").setAttribute("aria-busy", "false");
          const delta = (lastRows.at(-1).close / lastRows[0].open - 1) * 100;
          $("#overviewChange").textContent =
            `${delta >= 0 ? "+" : ""}${delta.toFixed(2)}%`;
          $("#overviewChange").className = delta >= 0 ? "positive" : "negative";
        },
        onStatus(kind, text) {
          if (generation !== token) return;
          $("#overviewStatus").textContent = text;
          if (kind === "error")
            $("#overviewChart").setAttribute("aria-busy", "false");
          $("#overviewStatus").dataset.state = kind;
          $("#overviewRetry").hidden = kind !== "error";
        },
      });
    } catch (e) {
      $("#overviewStatus").textContent = e.message;
      $("#overviewRetry").hidden = false;
    }
  }
  document.querySelectorAll("[data-overview-asset]").forEach((b) =>
    b.addEventListener("click", () => {
      asset = b.dataset.overviewAsset;
      mount();
    }),
  );
  document.querySelectorAll("[data-overview-period]").forEach((b) =>
    b.addEventListener("click", () => {
      period = b.dataset.overviewPeriod;
      mount();
    }),
  );
  $("#overviewRetry").addEventListener("click", mount);
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) mount();
  });
  window.addEventListener("pagehide", () => {
    token++;
    feed?.stop();
    chart?.destroy();
  });
  mount();
})();
