import {
  content,
  ctx,
  esc,
  fmt,
  table,
  row,
  link,
  script,
} from "/workbench.js";
import { core, universe } from "./pro-shared.js";
export async function mount() {
  const c = await core();
  await script("/structure-core.js");
  content.innerHTML =
    '<div class="tool-toolbar"><label>Мин. ATR% <input id="atrMin" type="number" value="0" min="0" step=".1"></label><button id="refresh">Обновить</button></div><div id="volRows"></div><p class="tool-note">ATR(14) Wilder; HV — стандартное отклонение лог-доходностей закрытых свечей, annualized 365 дней. Relative volume сравнивает последнюю закрытую свечу с предыдущими 20. Compression использует те же правила StructureCore, что и график. Историческая волатильность не прогнозирует будущую.</p>';
  let data = [];
  function render() {
    document.querySelector("#volRows").innerHTML = table(
      [
        "Актив",
        "ATR",
        "ATR %",
        "HV % год",
        "Объём / средний",
        "Диапазон %",
        "Compression",
        "Источник",
      ],
      data
        .filter(
          (x) =>
            x.error ||
            x.stats.atrPct >= +document.querySelector("#atrMin").value,
        )
        .sort((a, b) => (b.stats?.atrPct || 0) - (a.stats?.atrPct || 0))
        .map((x) =>
          row([
            `<a href="${link("/structure", x.asset)}">${x.asset}</a>`,
            fmt(x.stats?.atr),
            fmt(x.stats?.atrPct),
            fmt(x.stats?.hv),
            fmt(x.stats?.volumeRatio),
            fmt(x.stats?.rangePct),
            esc(x.compression || "—"),
            esc(
              x.error ||
                `REST ${ctx.exchange} · ${new Date(x.fetchedAt).toLocaleTimeString()}`,
            ),
          ]),
        ),
    );
  }
  async function load() {
    document.querySelector("#refresh").disabled = true;
    data = (await universe()).map((x) => {
      if (x.error) return x;
      const rows = x.candles.filter(
          (v) => v.time + c.TF[ctx.timeframe] <= Date.now() / 1000,
        ),
        scan = StructureCore.scan(rows, { seconds: c.TF[ctx.timeframe] });
      return {
        ...x,
        stats: c.volatility(rows, c.TF[ctx.timeframe]),
        compression: scan.events.findLast(
          (e) => e.type === "Compression" && e.status === "active",
        )?.reason,
      };
    });
    render();
    document.querySelector("#refresh").disabled = false;
  }
  document.querySelector("#atrMin").onchange = render;
  document.querySelector("#refresh").onclick = load;
  await load();
}
