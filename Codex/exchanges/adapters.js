"use strict";
// Every instrument is identified by venue, market and the venue's own product id.
const { request, num } = require("../data-hub");
const step = (decimals) =>
  Number.isInteger(Number(decimals)) && decimals != null
    ? 10 ** -Number(decimals)
    : null;
const field = (r, name, key) =>
  r.filters?.find((f) => f.filterType === name)?.[key];
function market(raw, base, quote, tick, lot, multiplier, listed) {
  if (!raw || !base || !quote) return null;
  return {
    raw,
    base,
    quote,
    tick: num(tick),
    lot: num(lot),
    multiplier: num(multiplier),
    listed: num(listed) || null,
  };
}
function ticker(
  raw,
  price,
  open,
  high,
  low,
  volume,
  bid,
  ask,
  time,
  extra = {},
) {
  const last = num(price),
    first = num(open),
    lo = num(low),
    hi = num(high),
    b = num(bid),
    a = num(ask);
  if (!(last > 0)) return null;
  return {
    raw,
    price: last,
    change: first > 0 ? 100 * (last / first - 1) : null,
    rangePct: lo > 0 && hi >= lo ? 100 * (hi / lo - 1) : null,
    volume: num(volume),
    spreadBps: b > 0 && a >= b ? (20000 * (a - b)) / (a + b) : null,
    time: num(time),
    ...extra,
  };
}
const venues = {};
function register(name, type, markets, tickers, list, quotes) {
  venues[name + ":" + type] = {
    name,
    type,
    async getMarkets() {
      return list(await request(markets)).filter(Boolean);
    },
    async getTickers() {
      return quotes(await request(tickers)).filter(Boolean);
    },
    sources: [markets, tickers],
  };
}
for (const type of ["spot", "perp"]) {
  const spot = type === "spot";
  const bn = spot
    ? "https://data-api.binance.vision/api/v3/"
    : "https://fapi.binance.com/fapi/v1/";
  register(
    "binance",
    type,
    bn + "exchangeInfo",
    bn + "ticker/24hr",
    (d) =>
      d.symbols
        .filter(
          (r) =>
            r.status === "TRADING" &&
            (spot
              ? r.isSpotTradingAllowed
              : r.contractType === "PERPETUAL" && r.quoteAsset === "USDT"),
        )
        .map((r) =>
          market(
            r.symbol,
            r.baseAsset,
            r.quoteAsset,
            field(r, "PRICE_FILTER", "tickSize"),
            field(r, "LOT_SIZE", "stepSize"),
            1,
            r.onboardDate,
          ),
        ),
    (d) =>
      d.map((r) =>
        ticker(
          r.symbol,
          r.lastPrice,
          r.openPrice,
          r.highPrice,
          r.lowPrice,
          r.quoteVolume,
          r.bidPrice,
          r.askPrice,
          r.closeTime,
          { trades: num(r.count) },
        ),
      ),
  );
  const by = "https://api.bybit.com/v5/market/",
    cat = "?category=" + (spot ? "spot" : "linear");
  function byRows(d) {
    if (d.retCode !== 0) throw Error("Bybit: " + d.retMsg);
    return d.result.list;
  }
  function byMarkets(d) {
    return byRows(d)
      .filter(
        (r) =>
          r.status === "Trading" &&
          (spot ||
            (r.contractType === "LinearPerpetual" && r.settleCoin === "USDT")),
      )
      .map((r) =>
        market(
          r.symbol,
          r.baseCoin,
          r.quoteCoin,
          r.priceFilter.tickSize,
          r.lotSizeFilter.qtyStep ?? r.lotSizeFilter.basePrecision,
          1,
          r.launchTime,
        ),
      );
  }
  register(
    "bybit",
    type,
    by + "instruments-info" + cat,
    by + "tickers" + cat,
    byMarkets,
    (d) =>
      byRows(d).map((r) =>
        ticker(
          r.symbol,
          r.lastPrice,
          r.prevPrice24h,
          r.highPrice24h,
          r.lowPrice24h,
          r.turnover24h,
          r.bid1Price,
          r.ask1Price,
          d.time,
          {
            oiBase: num(r.openInterest),
            funding: num(r.fundingRate),
            mark: num(r.markPrice),
            index: num(r.indexPrice),
          },
        ),
      ),
  );
  if (!spot)
    venues["bybit:perp"].getMarkets = async () => {
      const rows = [],
        seen = new Set();
      let cursor = "";
      do {
        const d = await request(
          by +
            "instruments-info" +
            cat +
            "&limit=1000&cursor=" +
            encodeURIComponent(cursor),
        );
        rows.push(...byMarkets(d));
        cursor = d.result.nextPageCursor;
        if (cursor && seen.has(cursor)) throw Error("Bybit: repeated cursor");
        seen.add(cursor);
      } while (cursor);
      return rows;
    };
  const bx =
    "https://open-api.bingx.com/openApi/" +
    (spot ? "spot/v1/" : "swap/v2/quote/");
  const bxData = (d) => {
    if (Number(d.code) !== 0) throw Error("BingX: " + d.msg);
    return d.data;
  };
  register(
    "bingx",
    type,
    bx + (spot ? "common/symbols" : "contracts"),
    bx + (spot ? "ticker/24hr" : "ticker"),
    (d) =>
      (spot ? bxData(d).symbols : bxData(d))
        .filter((r) =>
          spot
            ? r.status === 1 && r.apiStateBuy && r.apiStateSell
            : r.status === 1 && r.currency === "USDT",
        )
        .map((r) => {
          const [base, quote] = r.symbol.split("-");
          return market(
            r.symbol,
            base,
            quote,
            r.tickSize ?? step(r.pricePrecision),
            r.stepSize ?? step(r.quantityPrecision),
            1,
            r.launchTime || r.timeOnline,
          );
        }),
    (d) =>
      bxData(d).map((r) =>
        ticker(
          r.symbol,
          r.lastPrice,
          r.openPrice,
          r.highPrice,
          r.lowPrice,
          r.quoteVolume,
          r.bidPrice,
          r.askPrice,
          r.closeTime,
        ),
      ),
  );
  const ok = "https://www.okx.com/api/v5/",
    inst = "?instType=" + (spot ? "SPOT" : "SWAP");
  register(
    "okx",
    type,
    ok + "public/instruments" + inst,
    ok + "market/tickers" + inst,
    (d) =>
      d.data
        .filter(
          (r) =>
            r.state === "live" &&
            (spot || (r.ctType === "linear" && r.settleCcy === "USDT")),
        )
        .map((r) => {
          const [base, quote] = r.instId.split("-");
          return market(
            r.instId,
            r.baseCcy || base,
            r.quoteCcy || quote,
            r.tickSz,
            r.lotSz,
            spot
              ? 1
              : r.ctValCcy === base
                ? num(r.ctVal) * num(r.ctMult)
                : null,
            r.listTime,
          );
        }),
    (d) =>
      d.data.map((r) =>
        ticker(
          r.instId,
          r.last,
          r.open24h,
          r.high24h,
          r.low24h,
          spot ? r.volCcy24h : null,
          r.bidPx,
          r.askPx,
          r.ts,
          spot ? {} : { baseVolume: num(r.volCcy24h) },
        ),
      ),
  );
  const gate =
    "https://api.gateio.ws/api/v4/" + (spot ? "spot/" : "futures/usdt/");
  register(
    "gate",
    type,
    gate + (spot ? "currency_pairs" : "contracts"),
    gate + "tickers",
    (d) =>
      d
        .filter((r) =>
          spot
            ? r.trade_status === "tradable"
            : !r.in_delisting && r.status === "trading" && r.type === "direct",
        )
        .map((r) => {
          if (spot)
            return market(
              r.id,
              r.base,
              r.quote,
              step(r.precision),
              step(r.amount_precision),
              1,
              r.buy_start * 1000,
            );
          const [base, quote] = r.name.split("_");
          return market(
            r.name,
            base,
            quote,
            r.order_price_round,
            r.enable_decimal ? null : 1,
            r.quanto_multiplier,
            r.launch_time * 1000,
          );
        }),
    (d) =>
      d.map((r) =>
        ticker(
          r.currency_pair || r.contract,
          r.last,
          null,
          r.high_24h,
          r.low_24h,
          r.quote_volume ?? r.volume_24h_quote,
          r.highest_bid,
          r.lowest_ask,
          r.cur_time,
          {
            change: num(r.change_percentage),
            mark: num(r.mark_price),
            index: num(r.index_price),
            funding: num(r.funding_rate),
          },
        ),
      ),
  );
  const mx = "https://api.mexc.com/api/" + (spot ? "v3/" : "v1/contract/");
  register(
    "mexc",
    type,
    mx + (spot ? "exchangeInfo" : "detail"),
    mx + (spot ? "ticker/24hr" : "ticker"),
    (d) =>
      (spot ? d.symbols : d.data)
        .filter((r) =>
          spot
            ? r.status === "1" && r.isSpotTradingAllowed
            : r.state === 0 && r.settleCoin === "USDT",
        )
        .map((r) =>
          market(
            r.symbol,
            r.baseAsset || r.baseCoin,
            r.quoteAsset || r.quoteCoin,
            spot ? step(r.quotePrecision) : r.priceUnit,
            spot ? r.baseSizePrecision : r.volUnit,
            spot ? 1 : r.contractSize,
            r.createTime,
          ),
        ),
    (d) =>
      (spot ? d : d.data).map((r) =>
        ticker(
          r.symbol,
          r.lastPrice,
          r.openPrice,
          r.highPrice ?? r.high24Price,
          r.lowPrice ?? r.lower24Price,
          r.quoteVolume ?? r.amount24,
          r.bidPrice ?? r.bid1,
          r.askPrice ?? r.ask1,
          r.closeTime ?? r.timestamp,
          spot
            ? {}
            : {
                change:
                  num(r.riseFallRate) === null ? null : 100 * r.riseFallRate,
                mark: num(r.fairPrice),
                index: num(r.indexPrice),
                funding: num(r.fundingRate),
              },
        ),
      ),
  );
  const bg = "https://api.bitget.com/api/v2/" + (spot ? "spot/" : "mix/"),
    q = spot ? "" : "?productType=USDT-FUTURES";
  register(
    "bitget",
    type,
    bg + (spot ? "public/symbols" : "market/contracts") + q,
    bg + "market/tickers" + q,
    (d) =>
      d.data
        .filter((r) =>
          spot
            ? r.status === "online"
            : r.symbolStatus === "normal" && r.symbolType === "perpetual",
        )
        .map((r) =>
          market(
            r.symbol,
            r.baseCoin,
            r.quoteCoin,
            spot
              ? step(r.pricePrecision)
              : step(r.pricePlace) * Number(r.priceEndStep),
            spot ? step(r.quantityPrecision) : r.sizeMultiplier,
            1,
            r.openTime,
          ),
        ),
    (d) =>
      d.data.map((r) =>
        ticker(
          r.symbol,
          r.lastPr,
          r.open ?? r.open24h,
          r.high24h,
          r.low24h,
          r.quoteVolume,
          r.bidPr,
          r.askPr,
          r.ts,
          {
            mark: num(r.markPrice),
            index: num(r.indexPrice),
            funding: num(r.fundingRate),
            oiBase: num(r.holdingAmount),
          },
        ),
      ),
  );
}
const kr = "https://api.kraken.com/0/public/";
register(
  "kraken",
  "spot",
  kr + "AssetPairs",
  kr + "Ticker",
  (d) =>
    Object.entries(d.result)
      .filter(
        ([, r]) =>
          r.status === "online" && r.wsname && !r.altname.endsWith(".d"),
      )
      .map(([id, r]) => {
        const [base, quote] = r.wsname.split("/");
        return market(
          id,
          base === "XBT" ? "BTC" : base === "XDG" ? "DOGE" : base,
          quote === "XBT" ? "BTC" : quote,
          r.tick_size,
          step(r.lot_decimals),
          1,
        );
      }),
  (d) =>
    Object.entries(d.result).map(([id, r]) =>
      ticker(
        id,
        r.c[0],
        null,
        r.h[1],
        r.l[1],
        r.v[1] * r.p[1],
        r.b[0],
        r.a[0],
        null,
        { trades: num(r.t[1]) },
      ),
    ),
);
const hl = "https://api.hyperliquid.xyz/info";
const hlRead = () =>
  require("../data-hub").cached("hl:universe:meta", 45000, () =>
    request(hl, { type: "metaAndAssetCtxs" }),
  );
venues["hyperliquid:perp"] = {
  name: "hyperliquid",
  type: "perp",
  sources: [hl],
  async getMarkets() {
    const [meta] = await hlRead();
    return meta.universe
      .filter((r) => !r.isDelisted)
      .map((r) => market(r.name, r.name, "USDC", null, step(r.szDecimals), 1));
  },
  async getTickers() {
    const [meta, ctx] = await hlRead();
    return ctx.flatMap((r, i) => {
      const t = ticker(
        meta.universe[i].name,
        r.midPx,
        r.prevDayPx,
        null,
        null,
        r.dayNtlVlm,
        null,
        null,
        null,
        {
          funding: num(r.funding),
          mark: num(r.markPx),
          index: num(r.oraclePx),
          oiBase: num(r.openInterest),
        },
      );
      return t ? [t] : [];
    });
  },
};
module.exports = { venues, market, ticker };
