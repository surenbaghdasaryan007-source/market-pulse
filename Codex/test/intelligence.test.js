const { test } = require("node:test");
const assert = require("node:assert/strict");
const i = require("../public/intelligence-core");
test("algorithmic queries expose interpreted conditions and unknown observation history", () => {
  assert.equal(i.interpret("Найди компрессию на 1H").timeframe, "1H");
  assert(i.interpret("растёт OI и падает цена").oiDivergence);
  assert(i.interpret("объём возле ликвидности").volume);
  assert(!i.oiCandidates({ rows: [], history: [] }).known);
  const d = {
    time: 2,
    rows: [{ asset: "ETH", oi: 12, price: 90 }],
    history: [
      { time: 1, rows: [{ asset: "ETH", oi: 10, price: 100 }] },
      { time: 2, rows: [] },
    ],
  };
  assert.equal(i.oiCandidates(d).rows[0].oiChange, 19.999999999999996);
});
