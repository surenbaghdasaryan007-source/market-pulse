const { test } = require("node:test");
const assert = require("node:assert/strict");
const w = require("../public/whale-core");
test("wallet positions preserve null liquidation and distinguish close and reversal", () => {
  const rows = w.positions({
    assetPositions: [
      {
        position: {
          coin: "ETH",
          szi: "-2",
          positionValue: "4000",
          entryPx: "2100",
          liquidationPx: null,
          unrealizedPnl: "50",
        },
      },
    ],
  });
  assert.equal(rows[0].side, "Short");
  assert.equal(rows[0].liquidation, null);
  assert.equal(w.changes(rows, [])[0].type, "Закрытие");
  assert.equal(
    w.changes(rows, [{ asset: "ETH", size: 2 }])[0].type,
    "Разворот",
  );
});
