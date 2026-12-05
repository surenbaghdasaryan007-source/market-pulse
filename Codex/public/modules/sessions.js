import { content, ctx, esc, fmt, table, row } from "/workbench.js";
import { core, candles } from "./pro-shared.js";
export async function mount() {
  const c = await core();
  content.innerHTML =
    '<button id="refresh">Обновить</button><p id="sessionStatus" class="tool-status"></p><div id="sessionRows"></div><p class="tool-note">Крипторынок работает 24/7. Сессии — аналитические интервалы: Tokyo 09–18, London 08–17 и New York 08–17 по местному времени. IANA timezone учитывает DST; время в таблице — часовой пояс браузера. Сессии могут пересекаться. High/Low и объём рассчитаны только по полученным закрытым часовым свечам; неполное окно явно помечено.</p>';
  async function load() {
    const b = document.querySelector("#refresh");
    b.disabled = true;
    try {
      const d = await candles(ctx.asset, "1H"),
        rows = d.candles.filter((v) => v.time + 3600 <= Date.now() / 1000);
      document.querySelector("#sessionRows").innerHTML = table(
        [
          "Дата",
          "Сессия",
          "Покрытие локального окна",
          "High",
          "Low",
          "Range %",
          "Изм. %",
          "Объём base",
          "Пробой / Sweep",
        ],
        c
          .sessions(rows)
          .reverse()
          .slice(0, 90)
          .map((s) =>
            row([
              esc(s.date),
              esc(s.name),
              `${new Date(s.start * 1000).toLocaleTimeString()}–${new Date((s.end + 3600) * 1000).toLocaleTimeString()} ${s.partial ? "PARTIAL" : ""}`,
              fmt(s.high),
              fmt(s.low),
              fmt(s.rangePct),
              fmt(s.change),
              fmt(s.volume),
              esc([s.breakout, s.sweep].filter(Boolean).join(" / ") || "—"),
            ]),
          ),
      );
      document.querySelector("#sessionStatus").textContent =
        `REST · ${ctx.exchange} · ${new Date(d.fetchedAt).toLocaleString()} · timezone ${Intl.DateTimeFormat().resolvedOptions().timeZone}`;
    } catch (e) {
      document.querySelector("#sessionStatus").textContent =
        "OFFLINE · " + e.message;
    }
    b.disabled = false;
  }
  document.querySelector("#refresh").onclick = load;
  await load();
}
