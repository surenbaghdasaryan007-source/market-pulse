const { test } = require("node:test");
const assert = require("node:assert/strict");
const a = require("../public/alerts-core");
test("AND/OR alerts preserve unknown values, cooldown and pause", () => {
  const rule = {
    logic: "AND",
    enabled: true,
    conditions: [
      { type: "price", op: ">=", value: 100 },
      { type: "oi", op: ">=", value: 2 },
    ],
    cooldown: 60,
  };
  assert(!a.matches(rule, { price: 110, oi: null }, 100000));
  assert(a.matches({ ...rule, logic: "OR" }, { price: 110, oi: null }, 100000));
  assert(
    !a.matches(
      { ...rule, lastTriggered: 90000 },
      { price: 110, oi: 3 },
      100000,
    ),
  );
  assert(
    !a.matches({ ...rule, pausedUntil: 200000 }, { price: 110, oi: 3 }, 100000),
  );
  assert(!a.matches(rule, { price: 110 }, 100000));
});
