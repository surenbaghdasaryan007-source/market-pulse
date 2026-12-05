import { content, api, esc, fmt, table, row, store } from "/workbench.js";
import { core, equitySVG, download } from "./pro-shared.js";
export async function mount() {
  await core();
  content.innerHTML =
    '<section class="tool-panel"><h2>CEX Netflow · Binance BTC · ограниченное адресное покрытие</h2><div class="tool-toolbar"><label style="min-width:0;max-width:100%">Официальный PoR адрес <select id="address" style="width:520px;max-width:100%"></select></label><label>Мин. BTC <input id="minFlow" type="number" min="0" value="0" step=".1"></label><label>Период <select id="flowPeriod"><option value="24">24H (частичное окно)</option><option value="168">7D (частичное окно)</option><option value="0">Всё доступное</option></select></label><button id="refreshFlow">Обновить</button><button id="exportFlow">CSV</button></div><p id="flowStatus" class="tool-status"></p><div id="flowMetrics" class="tool-grid"></div><div id="flowRows"></div><div id="flowCurve"></div><p id="flowCoverage" class="tool-note"></p></section>';
  let data;
  const el = (s) => content.querySelector(s);
  function render() {
    const min = +el("#minFlow").value,
      hours = +el("#flowPeriod").value,
      filtered = data.rows.filter(
        (r) =>
          r.confirmed &&
          Number.isFinite(r.inflow) &&
          Number.isFinite(r.outflow) &&
          (!hours || r.time > Date.now() - hours * 3600000) &&
          Math.max(r.inflow, r.outflow) >= min,
      ),
      incoming = filtered.reduce((s, r) => s + r.inflow, 0),
      outgoing = filtered.reduce((s, r) => s + r.outflow, 0);
    el("#flowMetrics").innerHTML = [
      ["Наблюдаемый inflow BTC", incoming],
      ["Наблюдаемый outflow BTC", outgoing],
      ["Наблюдаемый netflow BTC", incoming - outgoing],
    ]
      .map(
        ([t, v]) =>
          `<div class="tool-panel">${t}<div class="tool-metric">${fmt(v, 8)}</div></div>`,
      )
      .join("");
    el("#flowRows").innerHTML = table(
      ["Время UTC", "Тип", "In BTC", "Out BTC", "Fee BTC", "Транзакция"],
      data.rows
        .filter(
          (r) =>
            (!hours || !r.confirmed || r.time > Date.now() - hours * 3600000) &&
            Math.max(r.inflow, r.outflow) >= min,
        )
        .map((r) =>
          row([
            r.time
              ? new Date(r.time).toISOString()
              : "Pending · не в статистике",
            esc(r.type),
            fmt(r.inflow, 8),
            fmt(r.outflow, 8),
            fmt(r.fee, 8),
            `<a target="_blank" rel="noopener" href="https://mempool.space/tx/${r.id}">${esc(r.id.slice(0, 18))}…</a>`,
          ]),
        ),
    );
    let total = 0;
    el("#flowCurve").innerHTML = equitySVG(
      filtered
        .slice()
        .sort((a, b) => a.time - b.time)
        .map((r) => ({ time: r.time, value: (total += r.netflow) })),
    );
    el("#flowCoverage").innerHTML =
      esc(data.coverage) +
      `<br><a href="${data.registry.source}" target="_blank" rel="noopener">Источник меток: Binance PoR</a> · ${data.registry.addresses.length} опубликованных BTC адресов · проверены ${new Date(data.registry.time).toLocaleString()}. Регистрация адреса — атрибуция по PoR, не идентификация отправителей. Балансы/стоимость в USD не подставляются. Нет фонового сбора истории.`;
    el("#flowStatus").textContent =
      "REST · " + data.source + " · " + new Date(data.time).toLocaleString();
  }
  async function load() {
    el("#refreshFlow").disabled = true;
    try {
      data = await api(
        "/api/lab/netflow?" +
          new URLSearchParams({ address: el("#address").value }),
      );
      el("#address").innerHTML = data.registry.addresses
        .map(
          (a) =>
            `<option ${a === data.address ? "selected" : ""}>${esc(a)}</option>`,
        )
        .join("");
      render();
    } catch (e) {
      el("#flowStatus").textContent =
        (data ? "STALE" : "OFFLINE") + " · " + e.message;
    } finally {
      el("#refreshFlow").disabled = false;
    }
  }
  el("#refreshFlow").onclick = load;
  el("#address").onchange = load;
  el("#minFlow").onchange = el("#flowPeriod").onchange = () => data && render();
  el("#exportFlow").onclick = () => {
    if (data)
      download(
        "market-pulse-btc-netflow.csv",
        "time,type,confirmed,inflowBTC,outflowBTC,txid\n" +
          data.rows
            .map((r) =>
              [r.time, r.type, r.confirmed, r.inflow, r.outflow, r.id].join(
                ",",
              ),
            )
            .join("\n"),
        "text/csv",
      );
  };
  await load();
}
