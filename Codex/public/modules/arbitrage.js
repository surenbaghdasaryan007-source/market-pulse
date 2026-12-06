import {
  content,
  ctx,
  qualified,
  api,
  esc,
  fmt,
  table,
  row,
  store,
  script,
} from "/workbench.js";
export async function mount() {
  await script("/arbitrage-core.js");
  const saved = store.get("arbitrage", {
    capital: 10000,
    fees: {
      binance: 0.1,
      bybit: 0.1,
      okx: 0.1,
      kraken: 0.26,
      hyperliquid: 0.045,
    },
    slippageBps: 5,
  });
  if(qualified && !Object.hasOwn(saved.fees,ctx.exchange))saved.fees[ctx.exchange]=0.1;
  content.innerHTML = `<div class="tool-panel"><div class="tool-toolbar"><label>Капитал в котировке <input id="arbCapital" type="number" min="1" value="${saved.capital}"></label><label>Доп. запас slippage, bps <input id="arbSlippage" type="number" min="0" value="${saved.slippageBps}"></label><label>Режим <select id="arbMode"><option value="all">Все</option><option value="same">Одинаковый рынок</option><option value="basis">Spot / Futures basis</option><option value="funding">Funding arbitrage</option></select></label><button id="refreshArb">Обновить</button></div><details><summary>Комиссии taker за каждую сторону, % · пользовательские оценки</summary><div class="tool-toolbar">${Object.keys(
    saved.fees,
  )
    .map(
      (k) =>
        `<label>${k}<input data-fee="${k}" type="number" min="0" step=".001" value="${saved.fees[k]}"></label>`,
    )
    .join(
      "",
    )}</div></details></div><div id="arbStatus" class="tool-status">REST · запрос стаканов…</div><div id="arbSelected"></div><div id="arbRows"></div><div id="arbCoverage" class="tool-panel"></div><p class="tool-note">Сравниваются только одинаковые базовый актив и валюта котировки: USD, USDT и USDC не приравниваются. Валовой спред — best bid / best ask. Расчётный спред учитывает доступную глубину, две заданные комиссии входа и дополнительный запас. Funding линейно нормализован к 8ч, не прогноз выплаты. Цена и funding из разных моментов; снимки старше 30с исключены. Переводы, выход из позиций, borrow и задержки исполнения не включены. Автоторговли нет.</p>`;
  let data = null,
    loading = false;
  function render() {
    if (!data) return;
    saved.capital = +document.querySelector("#arbCapital").value;
    saved.slippageBps = +document.querySelector("#arbSlippage").value;
    document
      .querySelectorAll("[data-fee]")
      .forEach((x) => (saved.fees[x.dataset.fee] = Math.max(0, +x.value)));
    store.set("arbitrage", saved);
    const mode = document.querySelector("#arbMode").value;
    const result = ArbitrageCore.compare(data.rows, saved)
      .filter(x=>!data.selected || x.buy.isSelected || x.sell.isSelected).filter(
      (x) =>
        mode === "all" ||
        (mode === "same" && x.buy.market === x.sell.market) ||
        (mode === "basis" && x.buy.market !== x.sell.market) ||
        (mode === "funding" &&
          x.buy.market === "perpetual" &&
          x.sell.market === "perpetual"),
    );
    if(data.selected) {
      const s=data.selected;
      const stale=Date.now()-s.time>30000;
      document.querySelector("#arbSelected").innerHTML =
        `<div class="tool-panel"><strong>${esc(s.key+" · "+s.raw)}</strong><p class="tool-note">Лучший bid ${fmt(s.bids[0].price,12)} · ask ${fmt(s.asks[0].price,12)} ${esc(s.quote)} · ${stale?"устарел · ":""}${esc(new Date(s.time).toLocaleTimeString())}</p>${data.limit?"<p class='tool-note'>"+esc(data.limit)+"</p>":""}</div>`;
    }
    document.querySelector("#arbRows").innerHTML = table(
      [
        "Купить",
        "Продать",
        "Котировка",
        "Режим",
        "Валовой %",
        "Расчётный %",
        "Slippage %",
        "Комиссии %",
        "Funding 8H buy/sell %",
        "Глубина",
      ],
      result
        .slice(0, 100)
        .map((x) =>
          row([
            esc(x.buy.exchange + " " + x.buy.market),
            esc(x.sell.exchange + " " + x.sell.market),
            esc(x.buy.quote),
            esc(x.kind || ""),
            fmt(x.gross, 4),
            fmt(x.net, 4),
            fmt(x.slippage, 4),
            fmt(x.fees, 3),
            fmt(x.funding8buy, 5) + " / " + fmt(x.funding8sell, 5),
            esc(x.reason || "Размер покрыт снимком"),
          ]),
        ),
    );
    document.querySelector("#arbCoverage").innerHTML = table(
      ["Источник", "Рынок", "Статус", "Время / причина"],
      data.coverage.map((c) => {
        const q = data.rows.find(
          (r) => r.exchange === c.exchange && r.market === c.market,
        );
        return row([
          esc(c.exchange),
          esc(c.market),
          q ? (Date.now() - q.time > 30000 ? "STALE" : "REST") : c.status,
          esc(
            c.error ||
              new Date(q?.time || data.time).toLocaleString() +
                (q?.timestampType === "receipt" ? " · время получения" : ""),
          ),
        ]);
      }),
    );
    document.querySelector("#arbStatus").textContent =
      `REST · ${qualified ? ctx.product : ctx.asset} · ${new Date(data.time).toLocaleTimeString()} · доступно рынков ${data.rows.length}`;
  }
  async function refresh() {
    if (loading) return;
    loading = true;
    try {
      data = await api("/api/lab/arbitrage?" + new URLSearchParams(qualified
        ? {venue:ctx.venue,product:ctx.product} : {asset:ctx.asset}));
      render();
    } catch (e) {
      render();
      document.querySelector("#arbStatus").textContent =
        (data ? "STALE · предыдущий снимок" : "OFFLINE") + " · " + e.message;
    } finally {
      loading = false;
    }
  }
  document.querySelector("#refreshArb").onclick = refresh;
  content
    .querySelectorAll("input,select")
    .forEach((el) => (el.onchange = render));
  await refresh();
  const timer = setInterval(refresh, 20000);
  addEventListener("pagehide", () => clearInterval(timer), { once: true });
}
