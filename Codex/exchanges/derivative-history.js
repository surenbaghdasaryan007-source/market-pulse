"use strict";

const { refresh } = require("./universe");
const { BYBIT_MARKET:BYBIT } = require("./bybit-market");
const { cached, num, request } = require("../data-hub");

const LIMIT = 96;
const HOUR = 3600000;
const GATE = "https://api.gateio.ws/api/v4/futures/usdt/";
const supports = (venue, kind) =>
  ["gate:perp", "bybit:perp"].includes(venue) ||
  (["hyperliquid:perp","okx:perp","bitget:perp"].includes(venue) && kind === "funding");
const httpError = (message, status) => Object.assign(new Error(message), { status });

function normalize(rows, mapper, kind, now) {
  if (!Array.isArray(rows)) throw httpError("Биржа вернула некорректный ответ", 502);
  const values = new Map();
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const [time, value] = mapper(row);
    if (!Number.isSafeInteger(time) || time <= 0 || time > now + 60000 ||
        !Number.isFinite(value) || (kind === "oi" && value < 0)) continue;
    values.set(time, { time, value });
  }
  if (rows.length && !values.size)
    throw httpError("Нет корректных наблюдений в ответе биржи", 502);
  return [...values.values()].sort((a, b) => a.time - b.time).slice(-LIMIT);
}

function createDerivativeHistory({ lookup = refresh, fetchJSON = request, cache = cached, now = Date.now } = {}) {
  return async function derivativeHistory(venue, product, kind) {
    if (kind !== "funding" && kind !== "oi") throw httpError("Неизвестная метрика", 400);
    if (typeof product !== "string" || !product || product.length > 100)
      throw httpError("Укажите контракт", 400);
    if (!supports(venue, kind))
      return { venue, product, kind, status: "unsupported", rows: [] };
    const { markets } = await lookup(venue);
    const known = markets.rows.get(product);
    if (!known && !(venue === "bybit:perp" && markets.error))
      throw httpError(markets.error || "Контракт отсутствует в каталоге", markets.error ? 503 : 404);
    return cache(`derivative-history:${venue}:${product}:${kind}`, 120000, async () => {
      const at = now();
      const symbol = encodeURIComponent(product);
      const funding = kind === "funding";
      let market = known;
      if (!market) {
        // The same mainnet can verify the exact active linear contract even if
        // the bulk catalog endpoint failed. Never infer a base from the symbol.
        const d = await fetchJSON(BYBIT + "instruments-info?category=linear&symbol=" + symbol);
        if (d?.retCode !== 0 || d.result?.category !== "linear")
          throw httpError("Каталог Bybit временно недоступен", 503);
        const item = d.result.list?.find(r => r.symbol === product && r.contractType === "LinearPerpetual" && r.status === "Trading");
        if (!item?.baseCoin) throw httpError("Контракт отсутствует в каталоге Bybit", 404);
        market = { base: item.baseCoin };
      }
      let data, mapper, source, unit = funding ? "%" : market.base, interval = funding ? null : "1h";
      if (venue === "gate:perp") {
        source = "Gate";
        if (!funding && (!Number.isFinite(market.multiplier) || market.multiplier <= 0))
          throw httpError("Неизвестен размер контракта Gate", 503);
        data = await fetchJSON(GATE + (funding ? "funding_rate" : "contract_stats") +
          "?contract=" + symbol + "&limit=" + LIMIT + (funding ? "" : "&interval=1h"));
        mapper = funding
          ? row => [Number(row.t) * 1000, num(row.r) === null ? null : num(row.r) * 100]
          : row => [Number(row.time) * 1000, num(row.open_interest) === null ? null : num(row.open_interest) * market.multiplier];
      } else if (venue === "bybit:perp") {
        source = "Bybit";
        const payload = await fetchJSON(BYBIT + (funding ? "funding/history" : "open-interest") +
          "?category=linear&symbol=" + symbol + "&limit=" + LIMIT + (funding ? "" : "&intervalTime=1h"));
        if (payload?.retCode !== 0)
          throw httpError("Bybit: данные истории временно недоступны", 502);
        data = payload.result?.list;
        if (!funding && (payload.result?.category !== "linear" || payload.result?.symbol !== product))
          throw httpError("Bybit вернул историю другого контракта", 502);
        if (funding && Array.isArray(data) && data.some(row => row?.symbol !== product))
          throw httpError("Bybit вернул историю другого контракта", 502);
        mapper = funding
          ? row => [Number(row.fundingRateTimestamp), num(row.fundingRate) === null ? null : num(row.fundingRate) * 100]
          : row => [Number(row.timestamp), num(row.openInterest)];
      } else if (venue === "okx:perp") {
        source = "OKX";
        const payload=await fetchJSON("https://www.okx.com/api/v5/public/funding-rate-history?instId="+symbol+"&limit="+LIMIT);
        if(payload?.code!=="0" || !Array.isArray(payload.data) ||
           payload.data.some(row=>row?.instId!==product || row.instType!=="SWAP"))
          throw httpError("OKX вернул некорректную историю контракта",502);
        data=payload.data;
        mapper=row=>[Number(row.fundingTime),num(row.realizedRate)===null ? null : num(row.realizedRate)*100];
      } else if (venue === "bitget:perp") {
        source = "Bitget";
        const payload=await fetchJSON("https://api.bitget.com/api/v2/mix/market/history-fund-rate?symbol="+symbol+
          "&productType=USDT-FUTURES&pageNo=1&pageSize="+LIMIT);
        if(payload?.code!=="00000" || !Array.isArray(payload.data) || payload.data.some(row=>row?.symbol!==product))
          throw httpError("Bitget вернул некорректную историю контракта",502);
        data=payload.data;
        mapper=row=>[Number(row.fundingTime),num(row.fundingRate)===null ? null : num(row.fundingRate)*100];
      } else {
        source = "Hyperliquid";
        interval = "1h";
        data = await fetchJSON("https://api.hyperliquid.xyz/info", {
          type: "fundingHistory", coin: product, startTime: at - LIMIT * HOUR, endTime: at,
        });
        if (Array.isArray(data) && data.some(row => row?.coin !== product))
          throw httpError("Hyperliquid вернул историю другого контракта", 502);
        mapper = row => [Number(row.time), num(row.fundingRate) === null ? null : num(row.fundingRate) * 100];
      }
      const rows = normalize(data, mapper, kind, at);
      return { venue, product, kind, source, unit, interval, at, rows, status: rows.length ? "ok" : "empty" };
    });
  };
}

module.exports = { createDerivativeHistory, derivativeHistory: createDerivativeHistory() };
