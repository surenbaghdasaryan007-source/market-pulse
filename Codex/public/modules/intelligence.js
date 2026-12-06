import {
  content,
  ctx,
  qualified,
  api,
  esc,
  fmt,
  table,
  row,
  link,
  store,
  script,
} from "/workbench.js";
const QUALIFIED_PROMPTS = ["Сводка по выбранной паре", "Структура и компрессия на 1H", "Повышенный объём", "Ликвидность рядом с ценой"];
const STRUCTURE_TYPES = new Set(["BOS","CHoCH","MSS","FVG","Order Block","Liquidity Sweep","Compression"]);
export function qualifiedEvents(data, venue, product, intent) {
  return (data.events || [])
    .filter(e=>e.venue===venue && e.product===product && Number.isFinite(e.time))
    .filter(e=>intent.summary ||
      (intent.compression && e.type==="Compression") ||
      (intent.structure && STRUCTURE_TYPES.has(e.type)) ||
      (intent.volume && e.type==="volume"))
    .sort((a,b)=>b.time-a.time).slice(0,30);
}
async function mountQualified() {
  const {venue,product}=ctx, exact={venue,product};
  const name=esc(venue+" · "+product);
  content.innerHTML=`<section class="tool-panel"><h2>Алгоритмическая аналитика · ${name}</h2><p class="tool-note">Анализируется только выбранная пара. События рассчитаны по правилам на реальных данных, без прогноза и без языковой модели.</p><form id="intelligenceForm" class="tool-toolbar"><input id="intelligenceQuery" style="flex:1;min-width:200px" aria-label="Аналитический запрос" maxlength="500"><button type="submit">Анализировать</button></form><div class="tool-toolbar">${QUALIFIED_PROMPTS.map(q=>`<button type="button" data-prompt="${q}">${q}</button>`).join("")}</div></section><div id="intelligenceAnswer" aria-live="polite"></div>`;
  const answer=content.querySelector("#intelligenceAnswer"), input=content.querySelector("#intelligenceQuery");
  let request=0;
  async function run() {
    const q=input.value.trim(), current=++request, intent=IntelligenceCore.interpret(q);
    const tf=intent.timeframe || ctx.timeframe;
    const wantsOHLCV=intent.summary || intent.compression || intent.structure || intent.volume;
    const blocks=[];
    if(intent.oiDivergence)blocks.push("<p class='tool-note'>Дивергенция OI и цены для точной пары не рассчитывается: текущих значений недостаточно без синхронизированной истории.</p>");
    if(!wantsOHLCV && !intent.liquidity) {
      answer.innerHTML=blocks.join("") || "<p class='tool-note'>Выберите сводку, структуру, компрессию, объём или скопления ликвидности.</p>";
      return;
    }
    answer.innerHTML="<p class='tool-status'>REST · получаем данные выбранной пары…</p>";
    await Promise.all([
      wantsOHLCV ? (async()=>{
        let html="<h2>Свечи · "+esc(tf)+"</h2>";
        try {
          const d=await api("/api/lab/radar?"+new URLSearchParams({...exact,timeframe:tf}));
          const coverage=d.coverage?.find(c=>c.asset===product && c.exchange===venue);
          if(!coverage || coverage.status!=="REST") throw Error("Источник не подтвердил покрытие выбранной пары");
          const observed=Date.parse(coverage.updatedAt);
          html+="<p class='tool-status'>REST · "+name+" · "+esc(Number.isFinite(observed)?new Date(observed).toLocaleString():"время получения не указано")+"</p>";
          const events=qualifiedEvents(d,venue,product,intent);
          html+=table(["Событие","Время","Score","Наблюдение"],events.map(e=>row([
            esc(e.type),esc(new Date(e.time).toLocaleString()),fmt(e.score,0),esc(e.reason)
          ])));
          html+="<p class='tool-note'>"+esc(d.method)+"</p>";
        }catch(e){html+="<p class='tool-error'>Свечи недоступны · "+esc(e.message)+"</p>";}
        blocks[1]=html;
      })() : null,
      intent.liquidity ? (async()=>{
        let html="<h2>Снимок лимитных заявок</h2>";
        try {
          const d=await api("/api/lab/depth?"+new URLSearchParams(exact));
          if(d.key!==venue || d.raw!==product || !Number.isFinite(d.at) || !d.bids?.length || !d.asks?.length || d.bids[0].price>=d.asks[0].price)
            throw Error("Нет проверенного снимка выбранного рынка");
          const mid=(d.bids[0].price+d.asks[0].price)/2;
          if(!(mid>0) || !Number.isFinite(mid)) throw Error("Некорректные цены снимка");
          if(Date.now()-d.at>30000)throw Error("Последний снимок устарел");
          const levels=[...d.bids.map(l=>({...l,side:"Bid"})),...d.asks.map(l=>({...l,side:"Ask"}))]
            .map(l=>({...l,value:l.price*l.size,distance:Math.abs(l.price/mid-1)*100}))
            .filter(l=>Number.isFinite(l.value) && l.value>=100000 && Number.isFinite(l.distance) && l.distance<=.5)
            .sort((a,b)=>b.value-a.value).slice(0,10);
          html+="<p class='tool-status'>REST · "+name+" · "+esc(new Date(d.at).toLocaleString())+"</p>";
          html+=table(["Сторона","Цена","Стоимость · "+(d.quote||"котировка"),"От mid, %"],levels.map(l=>row([esc(l.side),fmt(l.price,12),fmt(l.value),fmt(l.distance,4)])));
          html+="<p class='tool-note'>Уровни от 100 000 единиц котировки в пределах 0,5% от середины стакана. Видимая глубина ограничена снимком; заявки могут быть сняты. Снимок и свечи не подтверждают одновременность событий.</p>";
        }catch(e){html+="<p class='tool-error'>Стакан недоступен · "+esc(e.message)+"</p>";}
        blocks[2]=html;
      })() : null
    ]);
    if(current!==request)return;
    answer.innerHTML="<p class='tool-note'>Запрос: "+esc(q)+" · анализируется "+name+"</p>"+
      blocks.join("")+'<p><a href="'+esc(MPNav.pairHref("/charts",exact,{timeframe:tf}))+'">Открыть график той же пары</a></p>';
  }
  content.querySelector("#intelligenceForm").onsubmit=e=>{e.preventDefault();run();};
  content.querySelectorAll("[data-prompt]").forEach(b=>b.onclick=()=>{input.value=b.dataset.prompt;run();});
  input.value=QUALIFIED_PROMPTS[0];
  await run();
}
export async function mount() {
  await script("/intelligence-core.js");
  if(qualified)return mountQualified();
  await script("/structure-core.js");
  content.innerHTML = `<section class="tool-panel"><h2>Алгоритмическая аналитика</h2><p class="tool-note">Детерминированный движок правил по реальным данным. Языковая модель и платные AI API не используются. Ответ показывает применённые условия, источник и время наблюдения.</p><form id="intelligenceForm" class="tool-toolbar"><input id="intelligenceQuery" style="flex:1;min-width:200px" aria-label="Аналитический запрос" placeholder="Найди активы с компрессией на 1H" maxlength="500"><button type="submit">Анализировать</button></form><div class="tool-toolbar">${["Найди активы с компрессией на 1H", "Покажи монеты, где растёт OI и падает цена", "Найди повышенный объём возле скоплений ликвидности", "Сводка по рынку"].map((q) => `<button data-prompt="${q}">${q}</button>`).join("")}</div></section><div id="intelligenceAnswer"></div>`;
  let busy = false,
    lastAssets = [];
  async function analyze(q) {
    if (busy) return;
    busy = true;
    const answer = document.querySelector("#intelligenceAnswer"),
      intent = IntelligenceCore.interpret(q),
      tf = intent.timeframe || ctx.timeframe;
    answer.innerHTML =
      '<p class="tool-status">REST · сбор подтверждённых данных…</p>';
    lastAssets = [];
    try {
      if (
        !intent.compression &&
        !intent.oiDivergence &&
        !intent.volume &&
        !intent.liquidity &&
        !intent.structure &&
        !intent.summary
      ) {
        answer.innerHTML =
          '<p class="tool-note">Поддерживаются запросы о компрессии, структуре, OI и падающей цене, повышенном объёме, близкой ликвидности и сводке. Укажите один из этих критериев или выберите пример.</p>';
        return;
      }
      let html = `<p class="tool-note">Запрос: ${esc(q)} · распознано: ${esc(JSON.stringify(intent))}</p>`;
      if (intent.oiDivergence) {
        const d = await api("/api/lab/derivatives"),
          result = IntelligenceCore.oiCandidates(d);
        lastAssets = result.rows.map((r) => r.asset);
        html +=
          `<h2>OI растёт, цена падает · Hyperliquid perpetual USDC</h2><p class="tool-status">REST · ${new Date(d.time).toLocaleString()}</p>` +
          (result.known
            ? table(
                ["Актив", "OI изменение %", "Mark изменение %", "Funding %/ч"],
                result.rows.map((r) =>
                  row([
                    esc(r.asset),
                    fmt(r.oiChange, 4),
                    fmt(r.priceChange, 4),
                    fmt(r.funding === null ? null : r.funding * 100, 5),
                  ]),
                ),
              ) +
              `<p class="tool-note">Сравнение тех же активов между ${new Date(result.from).toLocaleTimeString()} и ${new Date(result.to).toLocaleTimeString()}; это наблюдаемый интервал, не исторический ${tf}.</p>`
            : `<p>${esc(result.reason)}. Повторите через 30 секунд; неизвестные значения не заменяются нулями.</p>`);
      } else if (
        intent.compression ||
        intent.structure ||
        (intent.volume && intent.liquidity)
      ) {
        if (!["kraken", "binance", "bybit"].includes(ctx.exchange))
          throw new Error(
            "Для совместимого анализа структуры и spot-стакана выберите Kraken, Binance или Bybit",
          );
        const assets = intent.asset ? [intent.asset] : MPNav.assets,
          results = [];
        for (let i = 0; i < assets.length; i += 2) {
          const r = await Promise.allSettled(
            assets.slice(i, i + 2).map(async (asset) => {
              const d = await api(
                  "/api/chart?" +
                    new URLSearchParams({
                      exchange: ctx.exchange,
                      symbol:
                        asset + (ctx.exchange === "kraken" ? "USD" : "USDT"),
                      timeframe: tf,
                    }),
                ),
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
                }[tf],
                s = StructureCore.scan(d.candles, {
                  ...store.get("structure-rules", {}),
                  seconds,
                }),
                last = d.candles
                  .filter((c) => c.time * 1000 + seconds * 1000 <= Date.now())
                  .at(-1);
              let found = s.events.filter(
                (e) =>
                  e.status === "active" &&
                  last.time - e.time <= seconds * 20 &&
                  (intent.compression ? e.type === "Compression" : true),
              );
              const prev = d.candles
                  .filter((c) => c.time < last.time)
                  .slice(-20),
                mean = prev.reduce((a, c) => a + c.volume, 0) / prev.length,
                volumeRatio = mean > 0 ? last.volume / mean : null;
              let distance = null,
                bookStatus = null;
              if (intent.volume && intent.liquidity) {
                const snapshot = await api(
                  "/api/lab/history?" +
                    new URLSearchParams({
                      exchange: ctx.exchange,
                      asset,
                      kind: "book",
                    }),
                );
                bookStatus = snapshot.status;
                if (snapshot.status === "LIVE" && snapshot.book) {
                  const levels = [
                    ...snapshot.book.bids,
                    ...snapshot.book.asks,
                  ].filter((l) => l.price * l.size >= 100000);
                  distance = levels.length
                    ? Math.min(
                        ...levels.map(
                          (l) => Math.abs(l.price / last.close - 1) * 100,
                        ),
                      )
                    : null;
                }
                found =
                  volumeRatio >= 2 && distance !== null && distance <= 0.5
                    ? [
                        {
                          type: "Volume + liquidity",
                          reason: `Объём ${volumeRatio.toFixed(2)}×; уровень ≥100k котировки в ${distance.toFixed(3)}% от закрытия`,
                        },
                      ]
                    : [];
              }
              return {
                asset,
                found,
                volumeRatio,
                distance,
                bookStatus,
                time: d.fetchedAt,
              };
            }),
          );
          results.push(
            ...r.map((v, j) =>
              v.status === "fulfilled"
                ? v.value
                : { asset: assets[i + j], error: v.reason.message },
            ),
          );
        }
        lastAssets = results.filter((r) => r.found?.length).map((r) => r.asset);
        html +=
          `<h2>Результат · ${esc(ctx.exchange)} spot · ${tf}</h2>` +
          table(
            ["Актив", "Статус", "Найдено", "Причина / покрытие", "График"],
            results.map((r) =>
              row([
                esc(r.asset),
                r.error ? "OFFLINE" : "REST",
                r.found?.length || "—",
                esc(
                  r.error ||
                    r.found
                      ?.map((e) => e.type + ": " + e.reason)
                      .slice(-3)
                      .join("; ") ||
                    (intent.liquidity
                      ? `Стакан ${r.bookStatus || "OFFLINE"}; нужен наблюдаемый LIVE-стакан. Откройте ликвидность для накопления.`
                      : "Подтверждённых совпадений за 20 закрытых свечей нет"),
                ),
                `<a href="${link("/charts", r.asset, { timeframe: tf, symbol: r.asset + (ctx.exchange === "kraken" ? "USD" : "USDT") })}">Открыть</a>`,
              ]),
            ),
          );
        html +=
          '<p class="tool-note">Объём повышен при ≥2× среднего 20 предыдущих свечей. Близкая ликвидность: наблюдаемый уровень ≥100k котировки на расстоянии ≤0,5%; заявки могут быть сняты. Отсутствие живого стакана означает неизвестное условие.</p>';
      } else {
        const d = await api(
          "/api/lab/radar?" +
            new URLSearchParams({ exchange: ctx.exchange, timeframe: tf }),
        );
        lastAssets = [...new Set(d.events.map((e) => e.asset))];
        html +=
          "<h2>Наблюдаемые аномалии</h2>" +
          table(
            ["Актив", "Событие", "Score", "Объяснение"],
            d.events
              .slice(0, 30)
              .map((e) =>
                row([esc(e.asset), esc(e.type), e.score, esc(e.reason)]),
              ),
          ) +
          `<p class="tool-note">${esc(d.method)}</p><p class="tool-status">${new Date(d.time).toLocaleString()}</p>`;
        try {
          const d = await api("/api/lab/derivatives");
          html +=
            "<h2>OI, Funding, объём · Hyperliquid USDC perpetual</h2>" +
            table(
              ["Актив", "Mark", "OI базовый", "Funding %/ч", "Объём 24ч USDC"],
              d.rows.map((r) =>
                row([
                  esc(r.asset),
                  fmt(r.price),
                  fmt(r.oi),
                  fmt(r.funding === null ? null : r.funding * 100, 5),
                  fmt(r.volume24h),
                ]),
              ),
            );
        } catch {
          html += "<p>OFFLINE · Hyperliquid</p>";
        }
      }
      answer.innerHTML =
        html +
        (lastAssets.length
          ? '<button id="saveWatchlist">Добавить найденные активы в избранное</button>'
          : "");
      document
        .querySelector("#saveWatchlist")
        ?.addEventListener("click", () => {
          store.set("favorite-assets", [
            ...new Set([...store.get("favorite-assets", []), ...lastAssets]),
          ]);
          document.querySelector("#saveWatchlist").textContent =
            "Список наблюдения сохранён";
        });
    } catch (e) {
      answer.innerHTML = '<p class="tool-error">' + esc(e.message) + "</p>";
    } finally {
      busy = false;
    }
  }
  document.querySelector("#intelligenceForm").onsubmit = (e) => {
    e.preventDefault();
    analyze(document.querySelector("#intelligenceQuery").value);
  };
  document.querySelectorAll("[data-prompt]").forEach(
    (b) =>
      (b.onclick = () => {
        document.querySelector("#intelligenceQuery").value = b.dataset.prompt;
        analyze(b.dataset.prompt);
      }),
  );
}
