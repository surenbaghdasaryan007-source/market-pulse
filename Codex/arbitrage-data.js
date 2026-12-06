const { request, cached, num, ASSETS } = require("./data-hub");
async function comparisons(asset) {
  if (!ASSETS.includes(asset))
    throw Object.assign(new Error("Неверный актив"), { status: 400 });
  return cached("arbitrage:" + asset, 15000, async () => {
    const at = Date.now(),
      rows = [],
      coverage = [];
    const add = (exchange, market, quote, bids, asks, time, extra = {}) => {
      const levels = (a) =>
        a
          .map((x) => ({ price: num(x[0]), size: num(x[1]) }))
          .filter((x) => x.price > 0 && x.size > 0);
      const bid = levels(bids),
        ask = levels(asks);
      if (!bid.length || !ask.length) throw new Error("Пустой стакан");
      rows.push({
        asset,
        exchange,
        market,
        quote,
        bids: bid,
        asks: ask,
        time: time || at,
        receivedAt: Date.now(),
        timestampType: time ? "exchange" : "receipt",
        funding: null,
        fundingHours: null,
        ...extra,
      });
      coverage.push({ exchange, market, status: "REST" });
    };
    const jobs = [
      [
        "binance",
        "spot",
        async () => {
          const d = await request(
            `https://data-api.binance.vision/api/v3/depth?symbol=${asset}USDT&limit=100`,
          );
          add("binance", "spot", "USDT", d.bids, d.asks, null);
        },
      ],
      [
        "binance",
        "perpetual",
        async () => {
          const [d, f, info] = await Promise.all([
            request(
              `https://fapi.binance.com/fapi/v1/depth?symbol=${asset}USDT&limit=100`,
            ),
            request(
              `https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${asset}USDT`,
            ),
            cached("binance-funding-info", 3600000, () =>
              request("https://fapi.binance.com/fapi/v1/fundingInfo"),
            ),
          ]);
          add("binance", "perpetual", "USDT", d.bids, d.asks, d.T, {
            funding: num(f.lastFundingRate),
            fundingHours:
              info.find((x) => x.symbol === asset + "USDT")
                ?.fundingIntervalHours || 8,
          });
        },
      ],
      ...["spot", "linear"].map((category) => [
        "bybit",
        category === "spot" ? "spot" : "perpetual",
        async () => {
          const d = await request(
            `https://api.bybit.com/v5/market/orderbook?category=${category}&symbol=${asset}USDT&limit=50`,
          );
          if (d.retCode !== 0) throw new Error(d.retMsg);
          let extra = {};
          if (category === "linear") {
            const [f, i] = await Promise.all([
              request(
                `https://api.bybit.com/v5/market/tickers?category=linear&symbol=${asset}USDT`,
              ),
              request(
                `https://api.bybit.com/v5/market/instruments-info?category=linear&symbol=${asset}USDT`,
              ),
            ]);
            extra = {
              funding: num(f.result?.list?.[0]?.fundingRate),
              fundingHours:
                num(i.result?.list?.[0]?.fundingInterval) / 60 || null,
            };
          }
          add(
            "bybit",
            category === "spot" ? "spot" : "perpetual",
            "USDT",
            d.result.b,
            d.result.a,
            d.result.ts,
            extra,
          );
        },
      ]),
      [
        "kraken",
        "spot",
        async () => {
          const pair =
            asset === "BTC"
              ? "XBTUSD"
              : asset === "DOGE"
                ? "XDGUSD"
                : asset + "USD";
          const d = await request(
            `https://api.kraken.com/0/public/Depth?pair=${pair}&count=100`,
          );
          if (d.error?.length) throw new Error(d.error.join(","));
          const b = Object.values(d.result)[0];
          add("kraken", "spot", "USD", b.bids, b.asks, null);
        },
      ],
      [
        "hyperliquid",
        "perpetual",
        async () => {
          const [d, m] = await Promise.all([
            request("https://api.hyperliquid.xyz/info", {
              type: "l2Book",
              coin: asset,
            }),
            cached("hyper-meta", 20000, () =>
              request("https://api.hyperliquid.xyz/info", {
                type: "metaAndAssetCtxs",
              }),
            ),
          ]);
          const i = m[0].universe.findIndex((x) => x.name === asset);
          add(
            "hyperliquid",
            "perpetual",
            "USDC",
            d.levels[0].map((x) => [x.px, x.sz]),
            d.levels[1].map((x) => [x.px, x.sz]),
            d.time,
            { funding: num(m[1][i]?.funding), fundingHours: 1 },
          );
        },
      ],
      ...["SPOT", "SWAP"].map((type) => [
        "okx",
        type === "SPOT" ? "spot" : "perpetual",
        async () => {
          const id = asset + "-USDT" + (type === "SWAP" ? "-SWAP" : "");
          const d = await request(
            `https://www.okx.com/api/v5/market/books?instId=${id}&sz=100`,
          );
          if (d.code !== "0" || !d.data?.[0])
            throw new Error(d.msg || "Нет стакана");
          let multiplier = 1,
            extra = {};
          if (type === "SWAP") {
            const [i, f] = await Promise.all([
              cached("okx-contract:" + id, 3600000, () =>
                request(
                  `https://www.okx.com/api/v5/public/instruments?instType=SWAP&instId=${id}`,
                ),
              ),
              request(
                `https://www.okx.com/api/v5/public/funding-rate?instId=${id}`,
              ),
            ]);
            const inst = i.data?.[0];
            if (inst?.ctValCcy !== asset)
              throw new Error("Неизвестная единица контракта");
            multiplier = num(inst.ctVal);
            if (!(multiplier > 0)) throw new Error("Нет ctVal");
            const rate = f.data?.[0];
            extra = {
              funding: num(rate?.fundingRate),
              fundingHours: rate
                ? (+rate.nextFundingTime - +rate.fundingTime) / 3600000
                : null,
            };
          }
          add(
            "okx",
            type === "SPOT" ? "spot" : "perpetual",
            "USDT",
            d.data[0].bids.map((x) => [x[0], +x[1] * multiplier]),
            d.data[0].asks.map((x) => [x[0], +x[1] * multiplier]),
            +d.data[0].ts,
            extra,
          );
        },
      ]),
    ];
    await Promise.all(
      jobs.map(async ([exchange, market, fn]) => {
        try {
          await fn();
        } catch (e) {
          coverage.push({
            exchange,
            market,
            status: "OFFLINE",
            error: e.message,
          });
        }
      }),
    );
    return { asset, rows, coverage, time: Date.now() };
  });
}
module.exports = { comparisons };

// Only exact venue-native products mapped here can borrow comparisons from
// the established benchmark feed. A matching ticker alone is not identity.
const IDENTITY_KEYS = {
  "gate:spot": asset => asset+"_USDT",
  "gate:perp": asset => asset+"_USDT",
  "binance:spot": asset => asset+"USDT",
  "binance:perp": asset => asset+"USDT",
  "bybit:spot": asset => asset+"USDT",
  "bybit:perp": asset => asset+"USDT",
  "okx:spot": asset => asset+"-USDT",
  "okx:perp": asset => asset+"-USDT-SWAP",
  "hyperliquid:perp": asset => asset,
};
function canonicalBenchmark(venue,product,base,quote) {
  if (!Object.hasOwn(IDENTITY_KEYS,venue)||!ASSETS.includes(base)) return null;
  const expectedQuote=venue==="hyperliquid:perp"?"USDC":"USDT";
  return quote===expectedQuote && product===IDENTITY_KEYS[venue](base) ? base : null;
}
function createExactComparisons({
  depth=(venue,product)=>require("./exchanges/depth").book(venue,product),
  benchmark=comparisons,
}={}) {
  return async(venue,product)=>{
    if (typeof venue!=="string" || typeof product!=="string" ||
        !/^[\p{L}\p{N}_.:/ -]{1,100}$/u.test(product) || product.trim()!==product) {
      throw Object.assign(new Error("Укажите биржу и точную пару"),{status:400});
    }
    const d=await depth(venue,product);
    if(d.raw!==product || d.key!==venue || !d.base || !d.quote ||
       !d.bids?.length || !d.asks?.length || d.bids[0].price>=d.asks[0].price) {
      throw Object.assign(new Error("Точный стакан недоступен"),{status:503});
    }
    const [exchange,type]=venue.split(":");
    const market=type==="spot"?"spot":"perpetual";
    const identity=canonicalBenchmark(venue,product,d.base,d.quote);
    const selected={...d,asset:identity || d.base,exchange,market,isSelected:true,
      time:d.time>=1e12&&d.time<=Date.now()+5000 ? d.time : d.at,
      timestampType:d.time>=1e12&&d.time<=Date.now()+5000 ? "exchange" : "receipt"};
    const anchor={exchange,market,status:"REST"};
    let peers=[],coverage=[anchor],limit=identity ? null :
      "Для этой пары нет проверенного сопоставления между биржами. Показан только выбранный стакан.";
    if(identity) {
      try {
        const data=await benchmark(identity);
        const same=r=>r.exchange===exchange && r.market===market;
        const matching=r=>r.asset===identity && r.quote===selected.quote;
        peers=data.rows.filter(r=>!same(r)&&matching(r));
        const benchmarkSelf=data.rows.find(r=>same(r)&&matching(r));
        if(benchmarkSelf) {
          selected.funding=benchmarkSelf.funding;
          selected.fundingHours=benchmarkSelf.fundingHours;
        }
        const expectedQuote={binance:"USDT",bybit:"USDT",okx:"USDT",kraken:"USD",hyperliquid:"USDC"};
        coverage.push(...data.coverage.filter(c=>!same(c)&&expectedQuote[c.exchange]===selected.quote));
        if(!peers.length)limit="Нет доступных сопоставленных стаканов в той же валюте котировки.";
      } catch {
        limit="Сопоставленные стаканы временно недоступны; показан выбранный рынок.";
      }
    }
    return {asset:d.base,quote:d.quote,selected,rows:[selected,...peers],coverage,time:Date.now(),limit};
  };
}
module.exports.exactComparisons=createExactComparisons();
module.exports.createExactComparisons=createExactComparisons;
