import { content, api, esc, fmt, table, row } from "/workbench.js";
import { download } from "./pro-shared.js";
export async function mount() {
  content.innerHTML =
    '<section class="tool-panel"><h2>Token Unlocks · проверяемый календарь Aptos</h2><div class="tool-toolbar"><label>Год <select id="unlockYear">' +
    Array.from({ length: 11 }, (_, i) => 2022 + i)
      .map(
        (y) =>
          `<option ${y === new Date().getUTCFullYear() ? "selected" : ""}>${y}</option>`,
      )
      .join("") +
    '</select></label><label>Категория <select id="recipient"><option value="all">Все</option><option>Community</option><option>Foundation</option><option>Core Contributors</option><option>Investors</option></select></label><label><input id="upcoming" type="checkbox" checked>Только текущие/будущие месяцы</label><button id="refreshUnlocks">Обновить</button><button id="exportUnlocks">CSV</button></div><p id="unlockStatus" class="tool-status"></p><div id="unlockRows"></div><p id="unlockMethod" class="tool-note"></p></section>';
  const el = (s) => content.querySelector(s);
  let data;
  function filtered() {
    return data.rows.filter(
      (r) =>
        (el("#recipient").value === "all" ||
          r.recipient === el("#recipient").value) &&
        (!el("#upcoming").checked || r.periodEnd > Date.now()),
    );
  }
  function render() {
    el("#unlockRows").innerHTML = table(
      [
        "Окно UTC · точный день неизвестен",
        "Актив",
        "Ожидаемое количество",
        "Категория",
        "≈ USD по текущей цене",
        "% текущего circulating supply",
        "Источник",
      ],
      filtered().map((r) =>
        row([
          new Date(r.periodStart).toISOString().slice(0, 7) + " · весь месяц",
          r.asset,
          fmt(r.amount, 3),
          esc(r.recipient),
          fmt(data.price === null ? null : r.amount * data.price),
          fmt(
            data.circulating === null
              ? null
              : (r.amount / data.circulating) * 100,
            4,
          ),
          `<a target="_blank" rel="noopener" href="${data.source}">Aptos Foundation</a>`,
        ]),
      ),
    );
    el("#unlockStatus").textContent =
      data.status +
      " · расписание проверено " +
      new Date(data.time).toLocaleString() +
      (data.sourceIssue ? " · проверенная копия / " + data.sourceIssue : "") +
      " · рыночные поля: " +
      data.marketStatus +
      (data.marketUpdatedAt
        ? " / " + new Date(data.marketUpdatedAt).toLocaleString()
        : "");
    el("#unlockMethod").textContent =
      data.coverage +
      " Community: (510,217,359.767 − 125M)/120 в месяц; Foundation: (165M − 5M)/120. Contributors/Investors: 0 первые 12 месяцев, 3/48 на месяцах 13–18, затем 1/48 до месяца 48. Месяц 1 моделируется после launch-месяца октября 2022. Текущая цена/плавающее предложение — CoinGecko при доступности, а не историческая оценка на дату разблокировки. API бесплатный; отсутствующие поля остаются неизвестными.";
  }
  async function load() {
    el("#refreshUnlocks").disabled = true;
    el("#unlockStatus").textContent = "Проверка официального документа…";
    try {
      data = await api("/api/lab/unlocks?year=" + el("#unlockYear").value);
      render();
    } catch (e) {
      el("#unlockStatus").textContent =
        (data ? "STALE" : "OFFLINE") + " · " + e.message;
    } finally {
      el("#refreshUnlocks").disabled = false;
    }
  }
  el("#unlockYear").onchange = el("#refreshUnlocks").onclick = load;
  el("#recipient").onchange = el("#upcoming").onchange = () => data && render();
  el("#exportUnlocks").onclick = () => {
    if (data)
      download(
        "market-pulse-apt-unlocks.csv",
        "monthUTC,asset,scheduledAmount,recipient,source\n" +
          filtered()
            .map((r) =>
              [
                new Date(r.periodStart).toISOString().slice(0, 7),
                r.asset,
                r.amount,
                r.recipient,
                r.source,
              ].join(","),
            )
            .join("\n"),
        "text/csv",
      );
  };
  await load();
}
