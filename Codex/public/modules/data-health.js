import { content, api, esc, fmt, table, row } from "/workbench.js";
export async function mount() {
  content.innerHTML =
    '<div id="healthStats" class="tool-grid"></div><button id="healthRefresh">Обновить</button><div id="healthRows"></div><h2>REST · фактические HTTP-запросы</h2><div id="restHealth"></div><h2>Algo Radar · общие WebSocket-подписки</h2><div id="algoHealth"></div><h2>Биржи · возможности и покрытие</h2><div id="venueCapabilities"></div><p class="tool-note">Подключённый адаптер не означает, что источник отвечает. Статус каталога относится к последней фактической проверке; прочерк не означает ноль. Таблица не запускает дополнительные подключения.</p><p class="tool-note">Live = соединение активно, не гарантия нового события. Delayed = старый снимок; Partial = ограниченный поток. Binance forceOrder отдаёт последнее событие символа за 1000мс. Bybit allLiquidation — поток событий без такой выборки. История начинается при подписке, не восстанавливает пропуски и теряется после перезапуска. Ограничения: 24 upstream / 50 SSE; до 900 L2-снимков и 12000 событий. Задержка здесь — возраст последнего принятого события, не сетевой RTT. REST недоступность отдельных бирж по региону не означает недоступности их WS.</p>';
  let busy = false;
  async function refresh() {
    if (busy || document.hidden) return;
    busy = true;
    try {
      const d = await api("/api/lab/health");
      document.querySelector("#healthStats").innerHTML = [
        ["RAM RSS MB", d.memory / 1048576],
        ["Upstream", d.streams.length],
        ["SSE", d.clients],
        ["Uptime sec", d.uptime],
      ]
        .map(
          ([t, v]) =>
            `<div class="tool-panel">${t}<div class="tool-metric">${fmt(v)}</div></div>`,
        )
        .join("");
      document.querySelector("#algoHealth").innerHTML=table(["Рынок","Инструменты","Сделки","Опоздали","Разрывы","Средняя обработка, мс","Последняя сделка","Ошибка"],(d.algo||[]).map(p=>row([esc(p.key),fmt(p.selected),fmt(p.received),fmt(p.dropped),fmt(p.gaps),fmt(p.work?p.cpuMs/p.work:null,4),esc(p.latest?new Date(p.latest).toLocaleTimeString():"—"),esc(p.issue||"—")])));
      document.querySelector("#restHealth").innerHTML = table(
        [
          "Источник",
          "Статус HTTP",
          "Последний успех",
          "Возраст, сек",
          "HTTP + JSON, ms",
          "Ошибка",
        ],
        (d.rest || []).map((s) =>
          row([
            esc(s.source),
            esc(s.status),
            s.updatedAt ? new Date(s.updatedAt).toLocaleString() : "—",
            fmt(s.ageMs === null ? null : s.ageMs / 1000),
            fmt(s.latencyMs),
            esc(s.error),
          ]),
        ),
      );
      document.querySelector("#healthRows").innerHTML = table(
        [
          "Биржа",
          "Актив",
          "Поток",
          "Состояние",
          "Последнее событие",
          "Возраст, сек",
          "Событий / L2",
          "Подписчиков",
          "Переподключений",
          "Покрытие / ошибка",
        ],
        d.streams.map((s) =>
          row([
            esc(s.exchange),
            s.asset,
            s.kind,
            esc(s.status),
            s.lastEventAt ? new Date(s.lastEventAt).toLocaleString() : "—",
            fmt(s.ageMs === null ? null : s.ageMs / 1000),
            `${s.count} / ${s.snapshots}`,
            s.consumers,
            s.gaps,
            esc(s.error || s.coverage),
          ]),
        ),
      );
    } catch (e) {
      document.querySelector("#healthRows").textContent =
        "Offline · " + e.message;
    } finally {
      busy = false;
    }
  }
  const tags={available:"Доступен", stale:"Устарел",unavailable:"Недоступен",not_checked:"Не проверен"};
  async function refreshCapabilities() {
    try {
      const d=await api("/api/lab/capabilities");
      document.querySelector("#venueCapabilities").innerHTML=table(
        ["Биржа","Каталог","Пар","REST", "Стакан WS","Funding / OI история","Проблема"],
        d.rows.map(v=>row([
          esc(v.key),esc(tags[v.marketState]||v.marketState),fmt(v.exactListings),
          "Свечи · сделки · стакан",esc(v.ws.book||"—"),
          (v.rest.fundingHistory?"Есть":"—")+" / "+(v.rest.oiHistory?"Есть":"—"),
          esc(v.errors.join("; ") || "—")
        ])));
    } catch {
      document.querySelector("#venueCapabilities").textContent="Таблица возможностей временно недоступна.";
    }
  }
  document.querySelector("#healthRefresh").onclick = () => {refresh();refreshCapabilities();};
  await Promise.allSettled([refresh(),refreshCapabilities()]);
  const t = setInterval(refresh, 10000);
  addEventListener("pagehide", () => clearInterval(t), { once: true });
}
