"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const nav = require("../public/navigation");
const u = require("../exchanges/universe");
const { venues } = require("../exchanges/adapters");
const { server } = require("../server");

test("catalog identity and navigation preserve the venue product, not a rebuilt ticker", () => {
  const market = nav.pair("kraken:spot","XXMRZEUR");
  for(const path of ["/charts","/radar","/structure","/multichart","/liquidity","/orderflow","/correlation","/strength","/volatility","/alerts"]) {
    const dest = new URL(nav.pairHref(path,market,{timeframe:"4H"}),"http://test");
    assert.equal(dest.pathname,path);
    assert.equal(dest.searchParams.get("venue"), "kraken:spot");
    assert.equal(dest.searchParams.get("product"), "XXMRZEUR");
    assert.equal(dest.searchParams.get("timeframe"), "4H");
  }
  assert.equal(nav.pair("bogus", "BTCUSD"),null);
  assert.equal(nav.pair("kraken:spot", "<img>"),null);
  assert.match(nav.pairHref("/funding",market),/^\/charts\?/);
  assert.match(nav.pairHref("/funding",nav.pair("bingx:perp","BTC-USDT")),/^\/funding\?/);
  assert.match(nav.pairHref("/news",market),/^\/charts\?/);
});

test("universe response can list all 1351 markets across pages, including markets without quotes", async (t) => {
  const adapter=venues["kraken:spot"], markets=adapter.getMarkets, tickers=adapter.getTickers;
  const rows=Array.from({length:1351},(_,i)=>({raw:"COIN"+i+"EUR",base:"COIN"+i,quote:"EUR"}));
  adapter.getMarkets=async()=>rows;
  adapter.getTickers=async()=>[{raw:"COIN0EUR",price:1}];
  t.after(()=>{adapter.getMarkets=markets;adapter.getTickers=tickers;});
  await u.refresh("kraken:spot");
  const q=x=>new URLSearchParams(x);
  const last=u.page("kraken:spot",q({limit:25,offset:1350}));
  assert.equal(last.count, 1351);
  assert.equal(last.total, 1351);
  assert.equal(last.limit,25);
  assert.equal(last.rows[0].raw,"COIN1350EUR");
  assert.equal(last.rows[0].price,undefined);
  const single=u.page("kraken:spot",q({search:"COIN1350 EUR",limit:25}));
  assert.equal(single.count, 1351);
  assert.equal(single.total, 1);
  assert.equal(single.rows[0].raw,"COIN1350EUR");
  assert.equal(u.page("kraken:spot",q({limit:999})).rows.length,75);
});

test("invalid exact radar requests fail without silently switching to the five-asset radar", async (t) => {
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const url="http://127.0.0.1:"+server.address().port+"/api/lab/radar";
  for(const params of ["?venue=kraken:spot","?venue=unknown&product=BTCUSD","?venue=kraken:spot&product=BTCUSD&timeframe=no"]) {
    const r=await fetch(url+params);
    assert.equal(r.status,400);
    assert.ok((await r.json()).error);
  }
});
