import "/trade-history.js";
import {
  content, api,
  ctx,
  esc,
  fmt,
  table,
  row,
  script,
  store,
} from "/workbench.js";
export async function mount() {
  for (const s of [
    "/data-client.js",
    "/chart-math.js",
    "/chart-engine.js",
    "/orderflow-core.js",
  ])
    await script(s);
  await MPChart.load();
  const exchange = ctx.venue ? ctx.exchange : ["kraken", "hyperliquid", "binance", "bybit"].includes(
    ctx.exchange,
  )
    ? ctx.exchange
    : "kraken";
  content.innerHTML = `<div class="tool-toolbar"><label>Шаг цены <input id="flowStep" type="number" min="0.00000001" step="any" value="${ctx.asset === "BTC" ? 10 : ctx.asset === "ETH" ? 1 : ctx.asset === "SOL" ? 0.1 : 0.001}"></label><label>Интервал, сек <select id="flowSeconds"><option>60</option><option>300</option><option>900</option></select></label><label>Крупная сделка от котировки <input id="flowLarge" type="number" min="0" value="100000"></label></div><p id="flowStatus" class="tool-status">OFFLINE · подключение</p><div id="flowStats" class="tool-grid"></div><h2>Цена по наблюдаемым исполнениям</h2><div id="flowPrice" class="tool-chart"></div><h2>CVD · базовый актив</h2><div id="cvdPlot" style="height:180px"></div><div class="tool-grid"><section class="tool-panel"><h2>Volume Delta</h2><div id="deltaRows"></div></section><section class="tool-panel"><h2>DOM · текущие лимитные заявки</h2><div id="domRows"></div></section></div><details class="tool-panel" open><summary>Footprint · buy / sell по цене и времени</summary><div id="footprintMatrix"></div><details><summary>Числовая лента footprint</summary><div id="footprintRows"></div></details></details><details class="tool-panel"><summary>Volume Profile · наблюдаемая выборка</summary><div id="profileRows"></div></details><details class="tool-panel" open><summary>Time & Sales</summary><div id="salesRows"></div></details><p class="tool-note">Источник ${esc(exchange)}, ${ctx.venue ? esc(ctx.venue+" · "+ctx.product+" · последняя REST-выборка") : exchange === "hyperliquid" ? "perpetual USDC" : exchange === "kraken" ? "spot USD" : "spot USDT"}. Все расчёты только по полученным исполнениям с известной стороной taker. CVD начинается с нуля на первой полученной сделке; не является биржевым CVD за день. До 12000 сделок в браузере; история перерыва доступна ниже в Time & Sales. При reconnect/потере данных покрытие неполное. POC — ценовой bin с максимальным объёмом; VAH/VAL — соседние bins до ≥70%. Footprint не выводится из OHLCV.</p>`;
  MPTradeHistory.mount(document.querySelector("#salesRows"))(ctx.venue?{venue:ctx.venue,product:ctx.product}:MPTradeHistory.legacy(exchange,ctx.asset));
  const theme = () => window.MPToolTheme();
  const chart = MPChart.create(document.querySelector("#flowPrice")),
    cvdHost = document.querySelector("#cvdPlot"),
    cvdChart = LightweightCharts.createChart(cvdHost, {
      layout: { background: { color: theme().bg }, textColor: theme().text },
      grid: {
        vertLines: { color: theme().line },
        horzLines: { color: theme().line },
      },
      timeScale: { timeVisible: true },
    }),
    line = cvdChart.addLineSeries({ color: theme().accent, lineWidth: 2 });
  const updateTheme = () => {
    const c = theme();
    cvdChart.applyOptions({
      layout: { background: { color: c.bg }, textColor: c.text },
      grid: { vertLines: { color: c.line }, horzLines: { color: c.line } },
    });
    line.applyOptions({ color: c.accent });
  };
  addEventListener("mp:toolthemechange", updateTheme);
  const ro = new ResizeObserver(() =>
    cvdChart.resize(cvdHost.clientWidth, 180),
  );
  ro.observe(cvdHost);
  let syncing = false;
  chart.onRange((range) => {
    if (syncing || !range || !cvdChart.timeScale().getVisibleRange()) return;
    syncing = true;
    cvdChart.timeScale().setVisibleRange(range);
    syncing = false;
  });
  cvdChart.timeScale().subscribeVisibleTimeRangeChange((range) => {
    if (syncing || !range || !chart.candles.length) return;
    syncing = true;
    chart.syncRange(range);
    syncing = false;
  });
  let trades = new Map(),
    streamStatus = null,
    book = null,
    first = true;
  function render() {
    const result = OrderFlowCore.analyze([...trades.values()], {
      priceStep: +document.querySelector("#flowStep").value || 1,
      seconds: +document.querySelector("#flowSeconds").value,
    });
    document.querySelector("#flowStats").innerHTML = [
      ["CVD", result.from === null ? null : result.cvd],
      ["Buy volume", result.from === null ? null : result.buy],
      ["Sell volume", result.from === null ? null : result.sell],
      ["Дисбаланс %", result.imbalance],
      ["POC", result.poc],
      ["VAL / VAH", fmt(result.val) + " / " + fmt(result.vah)],
    ]
      .map(
        ([t, v]) =>
          `<div class="tool-panel"><span>${t}</span><div class="tool-metric">${typeof v === "string" ? v : fmt(v, 4)}</div></div>`,
      )
      .join("");
    document.querySelector("#flowStatus").textContent =
      `${streamStatus?.status || "OFFLINE"} · ${exchange} · сделок ${trades.size} · ${result.from ? new Date(result.from).toLocaleTimeString() : "—"} — ${result.to ? new Date(result.to).toLocaleTimeString() : "—"} · ${result.divergence ? "Цена и CVD расходятся в половинах наблюдаемого окна" : "Расхождение в окне не обнаружено"}`;
    if (result.candles.length) {
      chart.setData(result.candles);
      line.setData(result.delta.map((x) => ({ time: x.time, value: x.cvd })));
      if (first) {
        first = false;
        cvdChart.timeScale().fitContent();
      }
    }
    document.querySelector("#deltaRows").innerHTML = table(
      ["Время", "Buy", "Sell", "Delta", "CVD"],
      result.delta
        .slice(-30)
        .reverse()
        .map((d) => {
          const c = result.candles.find((x) => x.time === d.time);
          return row([
            new Date(d.time * 1000).toLocaleTimeString(),
            fmt(c.buy, 5),
            fmt(c.sell, 5),
            fmt(d.delta, 5),
            fmt(d.cvd, 5),
          ]);
        }),
    );
    const times = [...new Set(result.footprint.map((f) => f.time))].slice(-8),
      cells = new Map(
        result.footprint
          .filter((f) => times.includes(f.time))
          .map((f) => [f.time + ":" + f.price, f]),
      );
    const prices = [...new Set([...cells.values()].map((f) => f.price))]
        .sort((a, b) => b - a)
        .slice(0, 30),
      maxFoot = Math.max(1, ...[...cells.values()].map((f) => f.buy + f.sell));
    document.querySelector("#footprintMatrix").innerHTML = times.length
      ? '<p class="tool-note">В ячейке: Sell × Buy, базовый актив. Последние 8 временных интервалов и до 30 ценовых bins; цвет показывает сторону и относительный объём.</p><div class="table-scroll"><table class="footprint-chart"><thead><tr><th>Цена bin</th>' +
        times
          .map(
            (t) => "<th>" + new Date(t * 1000).toLocaleTimeString() + "</th>",
          )
          .join("") +
        "</tr></thead><tbody>" +
        prices
          .map(
            (price) =>
              "<tr><th>" +
              fmt(price, 6) +
              "</th>" +
              times
                .map((time) => {
                  const f = cells.get(time + ":" + price);
                  if (!f) return "<td>—</td>";
                  const color = f.buy >= f.sell ? "57,201,154" : "244,119,140",
                    alpha = 0.06 + 0.4 * Math.sqrt((f.buy + f.sell) / maxFoot);
                  return (
                    '<td style="background:rgba(' +
                    color +
                    "," +
                    alpha.toFixed(3) +
                    ')"><span class="negative">' +
                    fmt(f.sell, 5) +
                    '</span> × <span class="positive">' +
                    fmt(f.buy, 5) +
                    "</span></td>"
                  );
                })
                .join("") +
              "</tr>",
          )
          .join("") +
        "</tbody></table></div>"
      : '<p class="tool-note">Footprint появится после получения реальных taker-сделок.</p>';
    document.querySelector("#footprintRows").innerHTML = table(
      ["Интервал", "Цена bin", "Buy", "Sell", "Delta", "Дисбаланс"],
      result.footprint
        .slice(-160)
        .reverse()
        .map((f) =>
          row([
            new Date(f.time * 1000).toLocaleTimeString(),
            fmt(f.price, 6),
            fmt(f.buy, 5),
            fmt(f.sell, 5),
            fmt(f.buy - f.sell, 5),
            f.buy >= 3 * f.sell && f.buy > 0
              ? "Buy ≥ 3× Sell"
              : f.sell >= 3 * f.buy && f.sell > 0
                ? "Sell ≥ 3× Buy"
                : "—",
          ]),
        ),
    );
    document.querySelector("#profileRows").innerHTML = table(
      ["Цена bin", "Buy", "Sell", "Всего", "Профиль"],
      result.profile
        .slice(-200)
        .reverse()
        .map((p) =>
          row([
            fmt(p.price, 6),
            fmt(p.buy, 5),
            fmt(p.sell, 5),
            fmt(p.total, 5),
            `<meter aria-label="Объём ценового bin" min="0" max="${Math.max(1, ...result.profile.map((x) => x.total))}" value="${p.total}"></meter>`,
          ]),
        ),
    );
    const threshold = +document.querySelector("#flowLarge").value;
    document.querySelector("#salesRows").innerHTML = table(
      ["Время", "Агрессор", "Цена", "Размер", "Котировка", "Крупное"],
      result.trades
        .slice(-100)
        .reverse()
        .map((t) =>
          row([
            new Date(t.time).toLocaleTimeString(),
            esc(t.side),
            fmt(t.price, 6),
            fmt(t.size, 6),
            fmt(t.price * t.size),
            t.price * t.size >= threshold ? "●" : "",
          ]),
        ),
    );
    if (book)
      document.querySelector("#domRows").innerHTML = table(
        ["Сторона", "Цена", "Размер"],
        [
          ...book.asks
            .slice(0, 10)
            .reverse()
            .map((l) => row(["Ask", fmt(l.price, 6), fmt(l.size, 5)])),
          ...book.bids
            .slice(0, 10)
            .map((l) => row(["Bid", fmt(l.price, 6), fmt(l.size, 5)])),
        ],
      );
  }
  let renderTimer = null;
  function schedule() {
    if (!renderTimer && !document.hidden)
      renderTimer = setTimeout(() => {
        renderTimer = null;
        render();
      }, 1000);
  }
  const stops = ctx.venue ? [] : [
    MPData.subscribe({ exchange, asset: ctx.asset, kind: "trades" }, (d) => {
      streamStatus = d;
      for (const t of d.rows || []) trades.set(t.id, t);
      if (trades.size > 12000) trades = new Map([...trades].slice(-12000));
      schedule();
    }),
    MPData.subscribe({ exchange, asset: ctx.asset, kind: "book" }, (d) => {
      book = d.book;
      schedule();
    }),
  ];
  if(ctx.venue){
    let stopped=false,pending=false;
    const q="?"+new URLSearchParams({venue:ctx.venue,product:ctx.product});
    async function loadSnapshot(){
      if(pending||stopped||document.hidden)return;
      pending=true;
      const [t,b]=await Promise.allSettled([api("/api/lab/tape"+q),api("/api/lab/depth"+q)]);
      pending=false;if(stopped)return;
      if(t.status==="fulfilled"){
        trades=new Map(t.value.rows.map((v,i)=>{const id=v.id??"snapshot-"+i;return [id,{...v,id}];}));
        streamStatus={status:"REST · выборка "+new Date(t.value.at).toLocaleTimeString()};
      }else streamStatus={status:"OFFLINE · сохранённая выборка"};
      book=b.status==="fulfilled"?b.value:null;if(!book)document.querySelector("#domRows").textContent="Стакан недоступен";
      render();
    }
    loadSnapshot();const timer=setInterval(loadSnapshot,10000);stops.push(()=>{stopped=true;clearInterval(timer);});
  }
  content
    .querySelectorAll("input,select")
    .forEach((el) => (el.onchange = render));
  render();
  addEventListener(
    "pagehide",
    () => {
      stops.forEach((s) => s());
      clearTimeout(renderTimer);
      chart.destroy();
      cvdChart.remove();
      ro.disconnect();
      removeEventListener("mp:toolthemechange", updateTheme);
    },
    { once: true },
  );
}
