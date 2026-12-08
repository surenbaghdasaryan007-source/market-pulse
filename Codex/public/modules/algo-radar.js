import "/trade-history.js";
import { content, esc, fmt, table, row, api, store } from "/workbench.js";
import { download } from "./pro-shared.js";
import { walletPanel } from "./algo-wallet.js";
const labels = [
  "TWAP",
  "Order Slicing",
  "VWAP Execution",
  "Iceberg",
  "Absorption",
  "Accumulation",
  "Distribution",
  "Aggressive Buying",
  "Aggressive Selling",
  "Pump Activity",
  "Dump Activity",
  "Spoofing Suspected",
  "Cross-Exchange Activity",
];
const options = (items) =>
  items
    .map(([v, t]) => '<option value="' + esc(v) + '">' + esc(t) + "</option>")
    .join("");
const tickerKey = value => String(value??"").toUpperCase().replace(/[\s/_-]+/g,"");
const stamp = (t) => (t ? new Date(t).toLocaleString() : "—");
const url = (route, data) => route + "?" + new URLSearchParams(data);
const venueKeys = [
  "kraken:spot",
  "hyperliquid:perp",
  ...["binance", "bybit", "bingx", "okx", "gate", "mexc", "bitget"].flatMap(
    (x) => [x + ":spot", x + ":perp"],
  ),
];
export async function mount() {
  const params = new URLSearchParams(location.search),
    saved = store.get("algo-filters", {}),
    favorites = new Set(store.get("algo-favorites", []));
  let tab = params.get("tab") || "events",
    key = params.get("venue") || saved.venue || "kraken:spot",
    offset = 0;
  if (!venueKeys.includes(key)) key = "kraken:spot";
  if (!["catalog", "events", "active", "wallet", "rankings"].includes(tab))
    tab = "events";
  let priority = params.get("product") || "",
    catalog = null,
    rankings = null,
    radar = null,
    serial = 0,
    timer,
    searchTimer,
    pairTimer,pairSerial=0,
    shown = [],
    walletStop = null;
  content.innerHTML =
    '<div class="tool-toolbar" id="algoTabs">' +
    [
      ["events", "События"],
      ["active", "Active Algorithms"],
      ["catalog", "Каталог"],
      ["rankings", "Рейтинг активности"],
      ["wallet", "TWAP Hyperliquid"],
    ]
      .map(([k, t]) => '<button data-tab="' + k + '">' + t + "</button>")
      .join("") +
    "</div>" +
    '<div id="algoMain"><div class="tool-toolbar"><label>Рынок <select id="arVenue">' +
    options(venueKeys.map((v) => [v, v.replace(":", " · ")])) +
    '</select></label><label>Поиск <input type="search" id="arSearch" maxlength="60" placeholder="Актив или пара"></label><label><input id="arFav" type="checkbox"> Избранное</label><button id="arRefresh">Обновить</button><button id="arExport">Экспорт JSON</button></div><div id="arPairSuggestions" class="tool-toolbar" hidden></div><p id="arPairStatus" class="tool-status" hidden></p><details id="arTape" class="tool-panel" open hidden><summary>Лента сделок</summary><p id="arTapeStatus" class="tool-note"></p><div id="arTapeRows"></div></details>' +
    '<div class="tool-toolbar" id="arCatalogFilters"><label>Рейтинг <select id="arSort">' +
    options([
      ["volume", "Оборот"],
      ["range", "Диапазон 24ч, %"],
      ["gainers", "Лидеры роста"],
      ["losers", "Лидеры падения"],
      ["spread", "Узкий спред"],
      ["funding", "Funding"],
      ["new", "Дата листинга"],
    ]) +
    '</select></label><label>Мин. оборот USD / USDT / USDC <select id="arMin">' +
    options(
      [0, 100000, 500000, 1000000, 5000000].map((v) => [
        v,
        v ? fmt(v) : "Без ограничений",
      ]),
    ) +
    '</select></label><label>Котировка <input id="arQuote" size="6" maxlength="16" placeholder="Все"></label></div>' +
    '<div class="tool-toolbar" id="arEventFilters"><label>Паттерн <select id="arType">' +
    options([["", "Все"], ...labels.map((v) => [v, v])]) +
    '</select></label><label>Сторона <select id="arSide">' +
    options([
      ["", "Все"],
      ["buy", "Buy"],
      ["sell", "Sell"],
    ]) +
    "</select></label>" +
    [
      ["arScore", "Мин. оценка", 100],
      ["arVol", "Мин. оборот окна"],
      ["arCount", "Мин. сделок"],
      ["arDuration", "Мин. секунд"],
    ]
      .map(
        ([id, name, max]) =>
          "<label>" +
          name +
          ' <input style="width:75px" type="number" min="0" ' +
          (max ? 'max="' + max + '"' : "") +
          ' id="' +
          id +
          '" value="0"></label>',
      )
      .join("") +
    '<label>Статус <select id="arState">' +
    options([
      ["", "Все"],
      ...["ACTIVE", "PAUSED", "INACTIVE", "DATA UNAVAILABLE"].map((v) => [
        v,
        v,
      ]),
    ]) +
    '</select></label><label>Сортировка <select id="arOrder">' +
    options([
      ["last", "Последние"],
      ["score", "Выраженность"],
      ["volume", "Объём"],
      ["count", "Исполнения"],
    ]) +
    "</select></label></div>" +
    '<div id="arRankFilters" class="tool-toolbar"><label>Рейтинг <select id="arRankSort">' +
    options([
      ["atrPct", "ATR%"],
      ["volatility", "Волатильность"],
      ["relativeVolume", "Необычный объём"],
      ["change5", "Лидеры 5m"],
      ["relativeStrength", "Сила к BTC"],
      ["events", "Algo Activity"],
      ["breakout", "Пробой компрессии"],
    ]) +
    '</select></label></div><p class="tool-status" id="arStatus"  role="status"></p><div id="arRows"></div><details class="tool-panel" id="arAlert"><summary>Уведомление для инструмента</summary><form class="tool-toolbar" id="arRule"><label>Биржевой ID <input id="arProduct" required maxlength="100"></label><label>Паттерн <select id="arPattern"></select></label><label>Сторона <select id="arDirection"><option value="">Любая</option><option>buy</option><option>sell</option></select></label><label>Оценка ≥ <input id="arLimit" type="number" min="0" max="100" value="65" required></label><label>Пауза, сек <input type="number" id="arCooldown" min="30" value="300" required></label><label><input type="checkbox" id="arBrowser">Браузер</label><label><input type="checkbox" id="arTelegram">Telegram</label><button>Создать</button></form><p class="tool-status" id="arRuleStatus"></p><a href="/alerts">Управление и настройка Telegram</a></details><div id="arPages" class="tool-toolbar"><button id="arPrev">Назад</button><span id="arPage"></span><button id="arNext">Далее</button></div><p id="arNote" class="tool-note"></p></div><div id="arWallet" hidden></div>';
  const $ = (id) => document.getElementById(id);
  const controls = [
    "arSearch",
    "arSort",
    "arMin",
    "arQuote",
    "arType",
    "arSide",
    "arScore",
    "arVol",
    "arCount",
    "arDuration",
    "arState",
    "arOrder",
    "arRankSort",
  ];
  for (const id of controls) if (saved[id] != null) $(id).value = saved[id];
  if(priority)$("arSearch").value=priority;
  if(params.has("pattern"))$("arType").value=labels.includes(params.get("pattern"))?params.get("pattern"):"";
  $("arVenue").value = key;
  $("arPattern").innerHTML = options(labels.map((t) => [t, t]));
  $("arProduct").value = priority;
  $("arRule").onsubmit = async (e) => {
    e.preventDefault();
    const product = $("arProduct").value.trim(),
      venue = key,
      pattern = $("arPattern").value,
      side = $("arDirection").value,
      score = +$("arLimit").value,
      cooldown = +$("arCooldown").value;
    const browser = $("arBrowser").checked,
      telegram = $("arTelegram").checked;
    try {
      if (
        browser &&
        (!("Notification" in window) ||
          (await Notification.requestPermission()) !== "granted")
      )
        throw Error("Нет разрешения на уведомления браузера");
      const d = await api(url("/api/lab/universe", { venue, search: product }));
      const market = d.rows.find((m) => m.raw === product);
      if (!market || !d.deep)
        throw Error("Для этого ID нет глубокого мониторинга");
      const rules = store.get("alerts", []);
      if (rules.length >= 12) throw Error("Уже создано 12 правил");
      rules.push({
        id: crypto.randomUUID(),
        name: pattern + " " + product + " " + side,
        asset: market.base,
        exchange: venue.split(":")[0],
        timeframe: "1m",
        venue,
        product,
        pattern,
        side,
        logic: "AND",
        conditions: [{ type: "algo", op: ">=", value: score }],
        created: Date.now(),
        cooldown,
        enabled: true,
        pausedUntil: 0,
        lastTriggered: 0,
        browser,
        telegram,
      });
      store.set("alerts", rules);
      $("arRuleStatus").textContent =
        "Правило сохранено. Проверка в открытой вкладке каждые 30 секунд.";
    } catch (e) {
      $("arRuleStatus").textContent = e.message;
    }
  };
  const remember = () =>
    store.set("algo-filters", {
      venue: key,
      ...Object.fromEntries(controls.map((id) => [id, $(id).value])),
    });
  const star = (raw) =>
    '<button data-star="' +
    esc(raw) +
    '" aria-label="Избранное ' +
    esc(raw) +
    '" aria-pressed="' +
    favorites.has(key + "/" + raw) +
    '">' +
    (favorites.has(key + "/" + raw) ? "★" : "☆") +
    "</button>";
  const chart = (raw, event) =>
    url("/charts", {
      venue: key,
      product: raw,
      timeframe: "1m",
      ...(event ? { algo: event } : {}),
    });
  function render() {
    if (tab === "wallet") return;
    if (tab === "catalog" && catalog) {
      const d = catalog;
      shown = d.rows;
      $("arStatus").textContent =
        d.status +
        " · " +
        key +
        " · " +
        d.count +
        " инструментов · каталог " +
        stamp(d.marketTime) +
        " · тикеры " +
        stamp(d.quoteTime) +
        " " +
        d.errors.join(" · ");
      $("arRows").innerHTML = table(
        [
          "☆",
          "Инструмент",
          "Цена",
          "Δ 24ч %",
          "Диапазон %",
          "Оборот в котировке",
          "Спред, б.п.",
          "Funding %",
          "OI, base",
          "Шаг цены / лот",
          "Мониторинг",
        ],
        shown.map((m) =>
          row([
            star(m.raw),
            '<a href="' +
              esc(chart(m.raw)) +
              '">' +
              esc(m.base) +
              " / " +
              esc(m.quote) +
              "</a>",
            fmt(m.price, 8),
            fmt(m.change),
            fmt(m.rangePct),
            fmt(m.volume),
            fmt(m.spreadBps),
            fmt(m.funding == null ? null : 100 * m.funding, 5),
            fmt(m.oiBase),
            fmt(m.tick, 10) + " / " + fmt(m.lot, 10),
            '<details><summary>Инструменты</summary><button data-spec="' +
              esc(m.raw) +
              '">Спецификация и котировка</button><div data-spec-info></div>' +
              [
                ["structure", "SMC"],
                ["multi-timeframe", "Таймфреймы"],
                ["sessions", "Сессии"],
                ["orderflow", "Order Flow"],
                ["multichart", "Multichart"],
                ["risk", "Риск"],
                ["replay", "Replay"],
                ["backtest", "Backtest"],
              ]
                .map(
                  ([route, t]) =>
                    '<a href="' +
                    esc(
                      url("/" + route, {
                        venue: key,
                        product: m.raw,
                        timeframe: "1m",
                        ...(route === "multichart"
                          ? { cell: params.get("cell") || 0 }
                          : {}),
                      }),
                    ) +
                    '">' +
                    t +
                    "</a>",
                )
                .join(" · ") +
              "</details>" +
              (d.deep
                ? '<button data-watch="' + esc(m.raw) + '">Наблюдать</button>'
                : ""),
          ]),
        ),
      );
      $("arPrev").disabled = offset <= 0;
      $("arNext").disabled = offset + 75 >= d.total;
      $("arPage").textContent = d.total
        ? offset + 1 + "–" + Math.min(offset + 75, d.total) + " из " + d.total
        : "0 результатов";
      $("arNote").textContent =
        "Источник " +
        d.sources.join(" · ") +
        ". Диапазон = (high / low − 1) × 100. Обороты выражены в котировке пары. Фильтр USD включает USD, USDT и USDC по номиналу. Пустое поле означает отсутствие значения.";
    } else if (tab === "rankings" && rankings) {
      const metric = $("arRankSort").value,
        search = $("arSearch").value.toUpperCase();
      shown = rankings.rows
        .filter(
          (r) =>
            (r.raw + " " + r.base).toUpperCase().includes(search) &&
            (!$("arFav").checked || favorites.has(key + "/" + r.raw)),
        )
        .sort((a, b) => (b[metric] ?? -Infinity) - (a[metric] ?? -Infinity));
      $("arStatus").textContent =
        key +
        " · рассчитано " +
        shown.filter((r) => r.time).length +
        " · обработано " +
        rankings.rows.length +
        " / " +
        rankings.selected +
        " · " +
        stamp(rankings.at);
      $("arRows").innerHTML = table(
        [
          "☆",
          "Инструмент",
          "ATR %",
          "σ 15m, %",
          "Объём / средний",
          "Δ 5m %",
          "Δ 15m %",
          "Δ 1H %",
          "Δ 4H %",
          "Δ 24H %",
          "К BTC, п.п.",
          "Пробой",
          "События 15m",
          "Закрытие / статус",
        ],
        shown.map((r) =>
          row([
            star(r.raw),
            '<a href="' + esc(chart(r.raw)) + '">' + esc(r.raw) + "</a>",
            ...[
              r.atrPct,
              r.volatility,
              r.relativeVolume,
              r.change5,
              r.change15,
              r.change60,
              r.change240,
              r.change1440,
              r.relativeStrength,
            ].map((x) => fmt(x, 3)),
            r.breakout == null ? "—" : r.breakout ? "Да" : "Нет",
            fmt(r.events),
            esc(stamp(r.time)) + " " + esc(r.error || ""),
          ]),
        ),
      );
      $("arNote").textContent =
        "До 100 инструментов на биржевой рынок. ATR — 14 закрытых свечей 15m; σ — отклонение 20 лог-доходностей. Объём сравнивается с предыдущими 20 свечами. Сила к BTC — разность часовых доходностей при совпадающем времени закрытия. Пробой — выход закрытием из пяти свечей с диапазоном менее 45% предыдущих 15. Подборка заполняется постепенно.";
    } else if (tab !== "catalog" && radar) {
      const d = radar,
        match = $("arSearch").value.trim().toUpperCase();
      shown = d.events
        .filter(
          (e) =>
            (tab !== "active" || e.status === "ACTIVE") &&
            (!$("arFav").checked || favorites.has(key + "/" + e.raw)) &&
            (!match || tickerKey(e.raw).includes(tickerKey(match)) || tickerKey(e.base).includes(tickerKey(match))) &&
            (!$("arType").value || e.type === $("arType").value) &&
            (!$("arSide").value || e.side === $("arSide").value) &&
            (!$("arState").value || e.status === $("arState").value) &&
            e.score >= +$("arScore").value &&
            e.volume >= +$("arVol").value &&
            e.count >= +$("arCount").value &&
            (e.last - e.start) / 1000 >= +$("arDuration").value,
        )
        .sort((a, b) => b[$("arOrder").value] - a[$("arOrder").value]);
      const live = d.instruments.filter((m) => Date.now() - m.last < 60000);
      $("arStatus").textContent =
        (live.length ? "LIVE" : "Ожидание / OFFLINE") +
        " · " +
        key +
        " · " +
        live.length +
        "/" +
        d.instruments.length +
        " потоков сделок · shortlist " +
        d.activeCount +
        " · " +
        stamp(d.at) +
        (d.issue ? " · " + d.issue : "") +
        (!d.supported ? " · Для этого рынка доступен каталог и график." : "");
      $("arRows").innerHTML = table(
        [
          "☆",
          "Актив / биржа",
          "Гипотеза / сторона",
          "Оценка",
          "Ср. объём",
          "Ср. интервал, с",
          "Сделок",
          "Объём окна",
          "Начало / длительность, с",
          "Δ цены %",
          "Δ CVD, base",
          "Статус / данные",
        ],
        shown
          .slice(0, 150)
          .map((e) =>
            row([
              star(e.raw),
              '<a href="' +
                esc(chart(e.raw, e.id)) +
                '">' +
                esc(e.base + "/" + e.quote) +
                "</a><br>" +
                esc(key),
              "<details><summary>" +
                esc(e.type + " · " + e.side) +
                "</summary>" +
                esc(e.reason) +
                "<br>" +
                esc(e.id) +
                "<br>Последнее исполнение " +
                esc(stamp(e.last)) +
                "</details>",
              fmt(e.score),
              fmt(e.average),
              fmt(e.interval == null ? null : e.interval / 1000),
              fmt(e.count),
              fmt(e.volume) + " " + esc(e.quote),
              esc(stamp(e.start)) + " / " + fmt((e.last - e.start) / 1000),
              fmt(e.change, 3),
              fmt(e.delta, 6),
              esc(e.status) + "<br>" + esc(e.quality),
            ]),
          ),
      );
      if (!shown.length && priority) {
        const notice = document.createElement("p");
        notice.className = "tool-note";
        const type = $("arType").value;
        notice.textContent = (type ? "Событий «" + type + "»" : "Событий")
          + (tab === "active" ? " со статусом ACTIVE" : "")
          + " по " + priority + " с этими фильтрами пока нет. Лента выше показывает реальные сделки независимо от фильтров.";
        $("arRows").replaceChildren(notice);
        if (tab === "active" || type || $("arSide").value || $("arState").value || $("arFav").checked
          || ["arScore", "arVol", "arCount", "arDuration"].some(id => +$(id).value)) {
          const reset = document.createElement("button");
          reset.type = "button";
          reset.dataset.resetEvents = "1";
          reset.textContent = "Показать все паттерны пары";
          $("arRows").append(reset);
        }
      }
      const depthSamples = d.instruments.reduce((sum, instrument) => sum + (instrument.bookSamples || 0), 0);
      const activeL2 = d.instruments.filter(m=>m.lastBookTime>0&&d.at-m.lastBookTime<15000);
      const pickedL2=activeL2.find(m=>m.raw===priority);
      $("arNote").textContent =
        "Наблюдаемые паттерны потока. Оценка 0–100 отражает выраженность. Объём и CVD относятся к окну наблюдения. Пауза означает отсутствие новых признаков. Коллектор работает при открытом разделе, история до 1 часа в RAM. " +
        (activeL2.length ? "L2: " + activeL2.length + " активных стаканов"+(pickedL2 ? " · "+pickedL2.raw+": "+pickedL2.bookUpdates+" обновлений":"")+". " : "") +
        (depthSamples ? "Снимки L2 без точного времени стакана: " + depthSamples + " (не используются для Iceberg). " : "") +
        (d.instruments.length
          ? "Инструменты: " +
            d.instruments.map((m) => m.raw + " (" + m.received + ")").join(", ")
          : "");
    }
    $("arExport").disabled = !shown.length;
    renderPairStatus();
  }
  function eventView(){return tab==="events" || tab==="active";}
  function renderPairStatus() {
    const warning=$("arPairStatus");
    const messages=[];
    if(eventView() && priority) {
      const m=radar?.instruments.find(r=>r.raw===priority);
      if(radar?.priorityMissing) messages.push(priority+": инструмент не найден на этом рынке.");
      else if(!m) messages.push(priority+": ожидаем подключения к наблюдению.");
      else if(!m.last || radar.at-m.last>=60000) messages.push(priority+": подписка выбрана, свежих сделок пока нет.");
      else messages.push(priority+": сделки поступают. Здесь появляются только обнаруженные паттерны, не каждая сделка.");
    }
    if(eventView() && key==="bingx:perp" && ["","Iceberg","Absorption"].includes($("arType").value))
      messages.push("BingX Futures: доступные снимки стакана не подтверждают Iceberg или Absorption. На этом рынке доступны паттерны по сделкам; для Iceberg нужен другой источник L2.");
    warning.hidden=!messages.length;
    warning.textContent=messages.join(" ");
    renderTape();
  }
  function updateRecoveredTape(){
    const node=$("arTapeRows");
    node.recovery ||= MPTradeHistory.mount(node);
    node.recovery(eventView() && priority ? {venue:key,product:priority} : null);
  }
  function renderTape() {
    updateRecoveredTape();
    const panel = $("arTape");
    panel.hidden = !eventView() || !priority;
    if (panel.hidden) return;
    panel.querySelector("summary").textContent = "Лента сделок · " + priority;
    const prints = radar?.tape || [], latest = prints[0];
    const m = radar?.instruments.find(r => r.raw === priority);
    $("arTapeStatus").textContent = latest
      ? (m?.last && Date.now() - m.last < 60000 ? "Последняя сделка: " : "Нет свежих сделок. Последняя полученная: ")
        + stamp(latest.time) + " · до 12 сделок с момента подключения"
      : "Ждём первые сделки из биржевого потока.";
    $("arTapeRows").innerHTML = latest ? table(
      ["Время", "Сторона", "Цена", "Количество"],
      prints.map(t => row([esc(stamp(t.time)), t.side === "buy" ? "Buy" : "Sell", fmt(t.price, 10), fmt(t.size, 10)])),
    ) : "";
  }
  function suggestPairs(){
    clearTimeout(pairTimer);
    const mine=++pairSerial, box=$("arPairSuggestions");
    box.hidden=true;box.replaceChildren();
    const value=$("arSearch").value.trim();
    if(!eventView()||value.length<2||priority&&tickerKey(value)===tickerKey(priority))return;
    pairTimer=setTimeout(async()=>{
      try {
        const result=await api(url("/api/lab/algo-search",{venue:key,q:value}));
        if(mine!==pairSerial)return;
        const msg=document.createElement("span");
        msg.textContent=result.status==="offline"?"Каталог рынка недоступен.":
          result.match==="alternate-quote"?"Такой котировки нет. Доступные пары:":
          result.rows.length?"Поиск фильтрует события. Чтобы включить наблюдение, выбери пару:":
          "В каталоге этого рынка совпадений нет.";
        box.append(msg);
        for(const pair of result.rows) {
          const b=document.createElement("button");
          b.type="button";b.dataset.watch=pair.raw;b.textContent="Наблюдать "+pair.base+"/"+pair.quote;
          box.append(b);
        }
        box.hidden=false;
      } catch {
        if(mine!==pairSerial)return;
        box.textContent="Каталог рынка не ответил. Попробуй обновить страницу.";
        box.hidden=false;
      }
    },250);
  }
  async function refresh() {
    clearTimeout(timer);
    const seq = ++serial;
    if (tab === "wallet" || document.hidden) return;
    const args = { venue: key };
    if (tab === "catalog")
      Object.assign(args, {
        search: $("arSearch").value,
        offset,
        min: $("arMin").value,
        sort: $("arSort").value,
        quote: $("arQuote").value.trim().toUpperCase(),
        ...($("arFav").checked
          ? {
              only: [...favorites]
                .filter((v) => v.startsWith(key + "/"))
                .map((v) => v.slice(key.length + 1))
                .join("|"),
            }
          : {}),
      });
    else if (priority) args.product = priority;
    try {
      const d = await api(
        url(
          "/api/lab/" +
            (tab === "catalog"
              ? "universe"
              : tab === "rankings"
                ? "rankings"
                : "algo"),
          args,
        ),
      );
      if (seq !== serial) return;
      if (tab === "catalog") catalog = d;
      else if (tab === "rankings") rankings = d;
      else radar = d;
      render();
    } catch (e) {
      if (seq === serial) {
        $("arStatus").textContent = "OFFLINE · " + e.message;
        if (eventView() && priority) {
          renderTape();
          $("arTapeStatus").textContent = "Ошибка обновления ленты. " + $("arTapeStatus").textContent;
        }
      }
    } finally {
      if (seq === serial)
        timer = setTimeout(refresh, tab === "catalog" ? 60000 : 4000);
    }
  }
  function show() {
    ++serial;
    clearTimeout(timer);
    walletStop?.();
    walletStop = null;
    shown = [];
    radar = catalog = rankings = null;
    for (const b of content.querySelectorAll("[data-tab]"))
      b.setAttribute("aria-pressed", b.dataset.tab === tab);
    $("algoMain").hidden = tab === "wallet";
    $("arWallet").hidden = tab !== "wallet";
    $("arCatalogFilters").hidden = $("arPages").hidden = tab !== "catalog";
    $("arEventFilters").hidden = tab === "catalog" || tab === "rankings";
    $("arRankFilters").hidden = tab !== "rankings";
    $("arRows").replaceChildren();
    $("arNote").textContent = "";
    $("arStatus").textContent = "Подключение к " + key + "…";
    $("arExport").disabled = true;
    updateURL();
    renderPairStatus();
    suggestPairs();
    if (tab === "wallet") walletStop = walletPanel($("arWallet"));
    else refresh();
  }
  function updateURL() {
    history.replaceState(
      null,
      "",
      url("/algo-radar", {
        tab,
        venue: key,
        ...(params.has("cell") ? { cell: params.get("cell") } : {}),
        ...(priority ? { product: priority } : {}),
        ...(eventView() ? { pattern: $("arType").value } : {}),
      }),
    );
  }
  content.onclick = (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.resetEvents) {
      for (const id of ["arType", "arSide", "arState"]) $(id).value = "";
      for (const id of ["arScore", "arVol", "arCount", "arDuration"]) $(id).value = "0";
      $("arFav").checked = false;
      const wasActive = tab === "active";
      tab = "events";
      remember();
      if (wasActive) show();
      else { updateURL(); render(); }
      return;
    }
    if (b.dataset.tab) {
      tab = b.dataset.tab;
      offset = 0;
      show();
    }
    if (b.dataset.star) {
      const k = key + "/" + b.dataset.star;
      if (favorites.has(k)) favorites.delete(k);
      else favorites.add(k);
      store.set("algo-favorites", [...favorites]);
      if (tab === "catalog" && $("arFav").checked) refresh();
      else render();
    }
    if (b.dataset.spec) {
      const box = b.parentElement.querySelector("[data-spec-info]");
      b.disabled = true;
      box.textContent = "Загрузка…";
      api(url("/api/lab/instrument", { venue: key, product: b.dataset.spec }))
        .then((d) => {
          const t = d.ticker,
            m = d.market;
          box.textContent = [
            m.raw,
            m.base + "/" + m.quote,
            "Шаг цены " + fmt(m.tick, 10),
            "Шаг размера " + fmt(m.lot, 10),
            "Множитель " + fmt(m.multiplier, 10),
            "Mark " + fmt(t.mark, 8),
            "Index " + fmt(t.index, 8),
            "OI base " + fmt(t.oiBase, 6),
            "OI в единицах источника " + fmt(t.oiNative),
            "Funding % " + fmt(t.funding == null ? null : t.funding * 100, 6),
            "Начисление " + stamp(t.nextFunding),
            "Проверено " + stamp(d.derivativesChecked || d.time),
            ...d.errors,
          ].join(" · ");
        })
        .catch((e) => (box.textContent = e.message))
        .finally(() => (b.disabled = false));
    }
    if (b.dataset.watch) {
      priority = b.dataset.watch;
      $("arProduct").value = priority;
      if (!eventView()) tab = "events";
      $("arSearch").value = priority;
      remember();
      show();
    }
  };
  $("arVenue").onchange = () => {
    key = $("arVenue").value;
    priority = "";
    offset = 0;
    remember();
    show();
  };
  for (const id of [...controls, "arFav"])
    $(id).addEventListener(id === "arSearch" ? "input" : "change", () => {
      remember();
      offset = 0;
      if (tab === "catalog") {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(refresh, 220);
      } else {render();if(id==="arSearch")suggestPairs();if(id==="arType")updateURL();}
    });
  $("arPrev").onclick = () => {
    offset = Math.max(0, offset - 75);
    refresh();
  };
  $("arNext").onclick = () => {
    offset += 75;
    refresh();
  };
  $("arRefresh").onclick = refresh;
  $("arExport").onclick = () =>
    download("market-pulse-" + tab + ".json", {
      venue: key,
      asOf:
        tab === "catalog" ? catalog?.quoteTime : (rankings?.at ?? radar?.at),
      rows: shown,
    });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      ++serial;
      clearTimeout(timer);
    } else refresh();
  });
  addEventListener(
    "pagehide",
    () => {
      ++serial;
      clearTimeout(timer);
      clearTimeout(searchTimer);clearTimeout(pairTimer);++pairSerial;
      walletStop?.();
    },
    { once: true },
  );
  show();
}
