import {mountCatalogComparison} from "./catalog-comparison.js";
import { content, ctx, esc, fmt, table, row, link } from "/workbench.js";
import { core, universe } from "./pro-shared.js";
export async function mount() {
  if(ctx.venue) return mountCatalogComparison("strength");
  const c = await core();
  content.innerHTML = `<div class="tool-toolbar"><label>Benchmark <select id="benchmark"><option>BTC</option><option>ETH</option><option value="market">Равновзвешенный рынок 5 активов</option>${MPNav.assets
    .filter((a) => !["BTC", "ETH"].includes(a))
    .map((a) => `<option>${a}</option>`)
    .join(
      "",
    )}</select></label><label>Закрытых свечей <input id="bars" type="number" min="3" max="500" value="100"></label><button id="load">Обновить</button></div><div id="strengthRows"></div><p class="tool-note">Relative Strength = доходность актива минус доходность benchmark в процентных пунктах. Score 0–100 — процентиль внутри текущего набора из пяти активов, не RSI и не вероятность. Все цены одной выбранной биржи и общего временного окна. Капитализация не предоставляется этим OHLCV-источником.</p>`;
  async function load() {
    document.querySelector("#load").disabled = true;
    const all = await universe(),
      step = c.TF[ctx.timeframe],
      valid = all
        .filter((x) => x.candles)
        .map((x) => ({
          ...x,
          candles: x.candles.filter((v) => v.time + step <= Date.now() / 1000),
        })),
      n = Math.max(
        3,
        Math.min(500, +document.querySelector("#bars").value || 100),
      ),
      times = valid.length
        ? valid[0].candles
            .map((v) => v.time)
            .filter((t) =>
              valid.every((x) => x.candles.some((v) => v.time === t)),
            )
            .slice(-n)
        : [],
      first = times[0],
      last = times.at(-1),
      values = valid.map((x) => ({
        ...x,
        value:
          times.length >= 3
            ? (x.candles.find((v) => v.time === last).close /
                x.candles.find((v) => v.time === first).close -
                1) *
              100
            : null,
      })),
      benchmark = document.querySelector("#benchmark").value,
      base =
        benchmark === "market"
          ? c.mean(values.map((x) => x.value).filter((v) => v !== null))
          : values.find((x) => x.asset === benchmark)?.value,
      rank = values
        .filter((x) => x.value !== null)
        .sort((a, b) => b.value - a.value);
    document.querySelector("#strengthRows").innerHTML = table(
      [
        "Актив",
        "Доходность %",
        "RS п.п.",
        "Score",
        "Объём последней свечи (base)",
        "Покрытие",
      ],
      [...rank, ...all.filter((x) => x.error)].map((x, i) =>
        row([
          `<a href="${link("/charts", x.asset, { symbol: x.asset + (ctx.exchange === "kraken" ? "USD" : "USDT") })}">${x.asset}</a>`,
          fmt(x.value),
          fmt(x.value != null && base != null ? x.value - base : null),
          fmt(
            x.error
              ? null
              : rank.length > 1
                ? ((rank.length - 1 - i) / (rank.length - 1)) * 100
                : 50,
          ),
          fmt(x.candles?.at(-1)?.volume),
          esc(
            x.error ||
              `REST ${ctx.exchange} · ${times.length} общих свечей · ${new Date(x.fetchedAt).toLocaleTimeString()}`,
          ),
        ]),
      ),
    );
    document.querySelector("#load").disabled = false;
  }
  for (const s of ["#benchmark", "#bars"])
    document.querySelector(s).onchange = load;
  document.querySelector("#load").onclick = load;
  await load();
}
