import { content, ctx, api, esc, fmt, table, row, script } from "/workbench.js";
const periodLabels = ["1h","4h","12h","24h"];
function aggregate(d) {
  if (d.status === "unsupported_symbol") return "<p>У агрегатора нет подтверждённого соответствия для этого тикера.</p>";
  if (d.status !== "ok") return "<p>Агрегатор временно недоступен.</p>";
  return table(["Период","Всего, USDT","Long","Short","Покрытие"],
    periodLabels.map(p=>{
      const x=d.periods[p], cover=d.periodCoverage?.[p];
      const note = cover?.status === "available" ? cover.exchanges.join(" · ") || "Биржи не уточнены"
        : cover?.status === "unavailable" ? "Источник не ответил" : "Нет данных";
      return row([p,fmt(x?.total),fmt(x?.long),fmt(x?.short),esc(note)]);
    })) + '<p class="tool-note">Marketlight · '+esc(d.symbol)+' · '+esc(d.fetchedAt)+'. Агрегат по тикеру USDT-деривативов, не ликвидации выбранной spot-пары и не данные одной выбранной биржи.</p>';
}
async function mountPair() {
  const params = new URLSearchParams({venue:ctx.venue,product:ctx.product});
  content.innerHTML='<div class="tool-panel"><h2>Ликвидации: данные для выбранного тикера</h2><p data-liq-pair></p><button type="button" class="btn ghost" id="liquidationAssetPicker" data-market-picker aria-haspopup="dialog">Актив ▾</button><div id="aggregateLiq" role="status">Загрузка…</div><p class="tool-note">Поставщик отдаёт ограниченный список тикеров для каждого окна. Прочерк не означает ноль. К выбранной паре прямую ленту не подмешиваем.</p><a href="/liquidations">К прямой ленте поддерживаемых фьючерсов</a></div>';
  content.querySelector("[data-liq-pair]").textContent=ctx.venue+" · "+ctx.product;
  const host=content.querySelector("#aggregateLiq");
  let busy=false;
  async function refresh() {
    if (busy || document.hidden) return;
    busy=true;
    try {
      const d=await api("/api/lab/catalog-liquidations?"+params);
      host.innerHTML=aggregate(d);
    } catch(e) {
      host.textContent=e.message;
    } finally {busy=false;}
  }
  await refresh();
  const timer=setInterval(refresh,60000);
  addEventListener("pagehide",()=>clearInterval(timer),{once:true});
}
export async function mount() {
  if (ctx.venue) return mountPair();
  await script("/data-client.js");
  content.innerHTML =
    '<div class="tool-toolbar"><label>Период <select id="liqPeriod"><option>1</option><option>4</option><option>12</option><option>24</option></select> часов</label><button type="button" class="btn ghost" id="liquidationAssetPicker" data-market-picker data-market-venue="kraken:spot" aria-haspopup="dialog">Актив ▾</button><label>От суммы USDT <input id="liqMin" type="number" min="0" value="0"></label><details><summary>Фильтр прямой ленты</summary><label>Доступные фьючерсы <select id="liqAsset"><option value="all">Все наблюдаемые</option>' +
    MPNav.assets.map((a) => `<option>${a}</option>`).join("") +
    '</select></label></details></div><p class="tool-note">PARTIAL · наблюдаемое окно, не полная статистика рынка. Binance и Bybit имеют разное покрытие. Цена события указана в методике ниже.</p><div id="liqSummary" class="tool-grid"></div><div id="liqCoverage" class="tool-panel"></div><div id="liqDistribution"></div><h2>Крупнейшие наблюдаемые ликвидации</h2><div id="liqTape"></div><details class="tool-panel"><summary>Существующая агрегированная статистика Marketlight · отдельное покрытие</summary><div id="aggregateLiq">Загрузка…</div></details><p class="tool-note">Binance forceOrder: выборка последнего события символа за 1000мс, average fill × executed size; поэтому совокупная статистика неполная. Прямой поток Bybit allLiquidation: реальные принудительные закрытия USDT linear пяти активов. Buy = ликвидирован Long; Sell = Short. Стоимость ≈ размер × bankruptcy price из сообщения, а не точная цена исполнения. Покрытие только за наблюдаемый интервал; отсутствие событий не означает отсутствие ликвидаций рынка. OKX не включён: публичная документация недоступна из среды (403), поток не подтверждён. История ограничена 12000 событий на актив, 24ч и жизнью процесса Render.</p>';
  const states = new Map(),
    stops = [];
  let lastRender = 0;
  function render() {
    const period = +document.querySelector("#liqPeriod").value,
      asset = document.querySelector("#liqAsset").value,
      min = +document.querySelector("#liqMin").value;
    const all = [...states.values()].flatMap((d) => d.rows || []),
      events = all.filter(
        (e) =>
          e.time > Date.now() - period * 3600000 &&
          (asset === "all" || e.asset === asset) &&
          e.notional >= min,
      );
    let long = 0,
      short = 0;
    events.forEach((e) =>
      e.side === "long" ? (long += e.notional) : (short += e.notional),
    );
    const live = [...states.values()].some((s) => s.status === "LIVE");
    document.querySelector("#liqSummary").innerHTML = [
      ["Всего · наблюдаемое", live || events.length ? long + short : null],
      ["Long", live || events.length ? long : null],
      ["Short", live || events.length ? short : null],
    ]
      .map(
        ([t, v]) =>
          `<div class="tool-panel"><span>${t}</span><div class="tool-metric">${fmt(v)} USDT</div></div>`,
      )
      .join("");
    document.querySelector("#liqCoverage").innerHTML = table(
      ["Биржа", "Актив", "Статус", "Начало наблюдения", "Последнее сообщение"],
      [...states.values()].map((s) =>
        row([
          esc(s.exchange),
          esc(s.asset),
          esc(s.status),
          new Date(s.startedAt).toLocaleString(),
          s.lastAt ? new Date(s.lastAt).toLocaleString() : "—",
        ]),
      ),
    );
    document.querySelector("#liqTape").innerHTML = table(
      [
        "Время",
        "Биржа",
        "Актив",
        "Позиция",
        "Размер",
        "Цена (метод зависит от биржи)",
        "≈ USDT",
      ],
      [...events]
        .sort((a, b) => b.notional - a.notional)
        .slice(0, 100)
        .map((e) =>
          row([
            new Date(e.time).toLocaleTimeString(),
            esc(e.exchange),
            e.asset,
            e.side,
            fmt(e.size, 5),
            fmt(e.price),
            fmt(e.notional),
          ]),
        ),
    );
    const bins = Array.from({ length: 12 }, (_, i) => ({
      start: Date.now() - ((12 - i) * period * 3600000) / 12,
      long: 0,
      short: 0,
    }));
    events.forEach((e) => {
      const i = Math.min(
        11,
        Math.floor(
          (e.time - (Date.now() - period * 3600000)) /
            ((period * 3600000) / 12),
        ),
      );
      if (i >= 0) bins[i][e.side] += e.notional;
    });
    document.querySelector("#liqDistribution").innerHTML =
      "<h2>Распределение по времени</h2>" +
      table(
        ["Интервал", "Long USDT", "Short USDT", "Объём"],
        bins.map((b) =>
          row([
            new Date(b.start).toLocaleTimeString(),
            fmt(b.long),
            fmt(b.short),
            `<meter min="0" max="${Math.max(1, ...bins.map((x) => x.long + x.short))}" value="${b.long + b.short}"></meter>`,
          ]),
        ),
      );
  }
  for (const exchange of ["bybit", "binance"])
    for (const asset of MPNav.assets)
      stops.push(
        MPData.subscribe({ exchange, asset, kind: "liquidations" }, (s) => {
          states.set(exchange + asset, s);
          if (Date.now() - lastRender > 1000) {
            lastRender = Date.now();
            render();
          }
        }),
      );
  for (const el of content.querySelectorAll("input,select"))
    el.onchange = render;
  render();
  let request = 0;
  const choice = document.querySelector("#liqAsset");
  if(MPNav.assets.includes(ctx.asset)) choice.value=ctx.asset;
  async function loadAggregate() {
    const generation=++request;
    const target=document.querySelector("#aggregateLiq");
    if(choice.value==="all"){
      target.textContent="Выберите один актив для отдельной статистики Marketlight.";
      return;
    }
    target.textContent="Загрузка…";
    try{
      const d = await api("/api/liquidations?" + new URLSearchParams({asset:choice.value}));
      if(generation===request)target.innerHTML=aggregate(d);
    }catch{
      if(generation===request)target.textContent="Агрегатор недоступен.";
    }
  }
  choice.onchange=()=>{render();loadAggregate();};
  render();
  loadAggregate();
  addEventListener("pagehide", () => stops.forEach((s) => s()), { once: true });
}
