import {
  content,
  ctx,
  esc,
  fmt,
  table,
  row,
  script,
  link,
} from "/workbench.js";
import { core, candles } from "./pro-shared.js";
export async function mount() {
  const c = await core();
  await script("/structure-core.js");
  content.innerHTML =
    '<button id="refresh">Обновить матрицу</button><p id="mtfStatus" class="tool-status"></p><div id="mtfRows"></div><p class="tool-note">Каждый интервал анализируется независимо по закрытым свечам. Pivot подтверждается с задержкой, сигналы из будущих свечей не используются. Последняя формирующаяся свеча исключена. Ликвидность здесь — подтверждённые swing-уровни, не стакан. Согласованность — доля направленных таймфреймов, не торговый сигнал.</p>';
  async function load() {
    const b = document.querySelector("#refresh");
    b.disabled = true;
    const result = [];
    for (const tf of Object.keys(c.TF)) {
      try {
        const d = await candles(ctx.asset, tf),
          rows = d.candles.filter(
            (v) => v.time + c.TF[tf] <= Date.now() / 1000,
          ),
          s = StructureCore.scan(rows, { seconds: c.TF[tf] }),
          v = c.volatility(rows, c.TF[tf]),
          events = s.events.filter((e) => e.status === "active"),
          last = rows.at(-1),
          structures = events
            .filter((e) =>
              [
                "BOS",
                "CHoCH",
                "MSS",
                "FVG",
                "Order Block",
                "Compression",
              ].includes(e.type),
            )
            .slice(-6);
        result.push({ tf, trend: s.trend });
        document
          .querySelector("#mtfRows")
          .insertAdjacentHTML(
            "beforeend",
            `<section class="tool-panel"><h3><a href="${link("/charts", ctx.asset, { timeframe: tf, symbol: ctx.asset + (ctx.exchange === "kraken" ? "USD" : "USDT") })}">${tf}</a> · ${esc(s.trend)}</h3>${table(["RSI 14", "ATR %", "Объём base", "Импульс % (5 свечей)", "Последние структуры", "Источник"], [row([fmt(c.math.rsi(rows.map((v) => v.close)).at(-1)), fmt(v.atrPct), fmt(last?.volume), fmt(rows.length > 5 ? (last.close / rows.at(-6).close - 1) * 100 : null), esc(structures.map((e) => e.type + " " + fmt(e.low) + "–" + fmt(e.high)).join("; ")), esc(`REST ${ctx.exchange} · ${new Date(d.fetchedAt).toLocaleTimeString()}`)])])}</section>`,
          );
      } catch (e) {
        document
          .querySelector("#mtfRows")
          .insertAdjacentHTML(
            "beforeend",
            `<p>${tf} · OFFLINE · ${esc(e.message)}</p>`,
          );
      }
    }
    const bull = result.filter((x) => x.trend === "bull").length,
      bear = result.filter((x) => x.trend === "bear").length;
    document.querySelector("#mtfStatus").textContent =
      `Bull ${bull} / Bear ${bear} / Neutral ${result.length - bull - bear} · ${result.length}/9 интервалов`;
    b.disabled = false;
  }
  document.querySelector("#refresh").onclick = () => {
    document.querySelector("#mtfRows").replaceChildren();
    load();
  };
  await load();
}
