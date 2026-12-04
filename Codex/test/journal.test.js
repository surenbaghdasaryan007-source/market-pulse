const { test } = require("node:test");
const assert = require("node:assert/strict");
const j = require("../public/journal-core");
const base = {
  asset: "BTC",
  side: "Long",
  entry: 100,
  exit: 110,
  size: 2,
  fees: 1,
  quote: "USDT",
  opened: "2026-01-01T00:00:00Z",
  closed: "2026-01-02T00:00:00Z",
  stop: 95,
  take: 110,
};
test("journal handles long/short after fees, ROI, planned RR and chronological drawdown", () => {
  const a = j.trade(base),
    b = j.trade({
      ...base,
      side: "Short",
      stop: 105,
      take: 90,
      exit: 110,
      closed: "2026-01-03T00:00:00Z",
    });
  assert.equal(a.pnl, 19);
  assert.equal(a.rr, 2);
  assert.equal(b.pnl, -21);
  const s = j.stats([b, a], 1000);
  assert.equal(s.maxDD, 21);
  assert.equal(s.pnl, -2);
  assert.equal(s.winrate, 50);
  assert.equal(s.expectancy, -1);
  assert.equal(j.trade({ ...base, exit: "", closed: "" }).pnl, null);
});
test("CSV round-trips quoted multiline notes and rejects partial invalid imports", () => {
  const trade = j.trade({ ...base, notes: 'a,"b"\nnext' });
  const parsed = j.parseCSV(j.csv([trade]));
  assert.equal(parsed[0].notes, trade.notes);
  assert.equal(parsed[0].pnl, 19);
  assert.throws(() =>
    j.parseCSV(
      "asset,side,entry,size,opened,quote\nBTC,Long,0,1,2026-01-01,USD",
    ),
  );
  assert.throws(() => j.trade({ ...base, stop: 110 }));
});
