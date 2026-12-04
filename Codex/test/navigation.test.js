const { test } = require("node:test");
const assert = require("node:assert/strict");
const nav = require("../public/navigation");
test("navigation has unique destinations and safe shared context", () => {
  const ids = nav.items.map((x) => x[0]);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(nav.groups.length, 5);
  assert.deepEqual(nav.context("?asset=FAKE&exchange=evil&timeframe=2H"), {
    asset: "BTC",
    exchange: "kraken",
    timeframe: "1H",
  });
  assert.equal(
    nav.context("?asset=ETH&exchange=bybit&timeframe=4H").asset,
    "ETH",
  );
});
