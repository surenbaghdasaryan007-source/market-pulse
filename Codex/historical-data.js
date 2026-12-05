"use strict";
const { history, TF, normalize } = require("./chart-data");
const { cached } = require("./data-hub");
function parameters(exchange, symbol, timeframe, options) {
  const { start, end, limit = 3000 } = options;
  const seconds = TF[timeframe] * 60;
  if (
    !["binance", "bybit", "kraken"].includes(exchange) ||
    !seconds ||
    !/^([A-Z0-9]{2,16})(USD|USDT)$/.test(symbol) ||
    !(exchange === "kraken"
      ? symbol.endsWith("USD")
      : symbol.endsWith("USDT")) ||
    ![start, end, limit].every(Number.isSafeInteger) ||
    start < 1262304000 ||
    end <= start ||
    end > Math.floor(Date.now() / 1000) ||
    limit < 50 ||
    limit > 5000
  )
    throw Object.assign(
      new Error("Проверьте биржу, пару, диапазон UTC и лимит 50–5000"),
      { status: 400 },
    );
  return { start, end, limit, seconds };
}
async function range(exchange, symbol, timeframe, options, load = history) {
  const p = parameters(exchange, symbol, timeframe, options);
  let cursor = p.end,
    rows = [],
    pages = 0,
    lastResponse;
  for (let i = 0; i < Math.ceil(p.limit / 600) + 1; i++) {
    lastResponse = await load(
      exchange,
      symbol,
      timeframe,
      exchange === "kraken" ? {} : { before: cursor },
    );
    pages++;
    const page = normalize(lastResponse.candles).filter(
      (c) =>
        c.time < cursor &&
        c.time + p.seconds <= p.end &&
        c.time + p.seconds <= Date.now() / 1000,
    );
    if (!page.length) break;
    rows = normalize([...page, ...rows]);
    const earliest = page[0].time;
    if (
      earliest <= p.start ||
      rows.filter((c) => c.time >= p.start).length >= p.limit ||
      exchange === "kraken" ||
      earliest >= cursor
    )
      break;
    cursor = earliest;
  }
  const matching = rows.filter(
      (c) => c.time >= p.start && c.time + p.seconds <= p.end,
    ),
    truncated =
      matching.length > p.limit ||
      (matching.length === p.limit && matching[0]?.time > p.start);
  rows = matching.slice(-p.limit);
  if (!rows.length)
    throw Object.assign(
      new Error(
        exchange === "kraken"
          ? "Kraken OHLC предоставляет только последнее ограниченное окно. Для старых дат выберите Binance или Bybit."
          : "Источник не вернул свечей в выбранном диапазоне",
      ),
      { status: 422 },
    );
  const from = rows[0].time,
    to = rows.at(-1).time + p.seconds,
    gaps = rows
      .slice(1)
      .filter((c, i) => c.time - rows[i].time !== p.seconds).length,
    partial =
      from > p.start + p.seconds ||
      to < p.end - p.seconds ||
      gaps > 0 ||
      truncated;
  return {
    ...lastResponse,
    candles: rows,
    fetchedAt: new Date().toISOString(),
    status: "REST",
    coverage: {
      requestedStart: p.start,
      requestedEnd: p.end,
      from,
      to,
      returned: rows.length,
      pages,
      gaps,
      truncated,
      partial,
      canPage: exchange !== "kraken",
      reason:
        exchange === "kraken"
          ? "Kraken: latest OHLC window only"
          : truncated
            ? "Ограничено пользовательским лимитом"
            : gaps
              ? "Есть пропуски источника"
              : partial
                ? "Источник вернул неполное окно"
                : "Доступное окно получено",
    },
  };
}
async function historicalRange(exchange, symbol, timeframe, options) {
  parameters(exchange, symbol, timeframe, options);
  return cached(
    "historical:" + JSON.stringify([exchange, symbol, timeframe, options]),
    60000,
    () => range(exchange, symbol, timeframe, options),
  );
}
module.exports = { range, historicalRange, parameters };
