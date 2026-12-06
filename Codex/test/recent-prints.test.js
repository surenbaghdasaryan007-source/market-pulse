"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { recentPrints } = require("../exchanges/recent-prints");
test("live tape is bounded, newest first and preserves the original trade fields", () => {
  const tape = recentPrints(3);
  assert.deepEqual(tape.newest(), []);
  for (let i=1; i<=5; i++) tape.push({
    id: String(i), time: 1700000000000+i, side: "sell", price: 44, size: 1.23, aggregated: i===5,
  });
  const result = tape.newest();
  assert.deepEqual(result.map(row=>row.id), ["5","4","3"]);
  assert.deepEqual(result[0], {id:"5",time:1700000000005,side:"sell",price:44,size:1.23,aggregated:true});
  assert.deepEqual(recentPrints().newest(), []);
});
