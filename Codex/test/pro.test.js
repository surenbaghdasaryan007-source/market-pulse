const { test } = require("node:test");
const a = require("node:assert/strict");
const p = require("../public/pro-core");
test("risk sizes after both fees/slippage and handles inverse/short signs", () => {
  const r = p.risk({
    deposit: 10000,
    riskPct: 1,
    entry: 100,
    stop: 95,
    take: 110,
  });
  a(r.loss <= 100);
  a(r.quantity < 20);
  a(r.rr > 1);
  a.throws(() => p.risk({ entry: 100, stop: 110, take: 120 }));
  const inv = p.risk({
    entry: 100,
    stop: 110,
    take: 80,
    side: "Short",
    model: "inverse",
  });
  a(inv.loss > 0 && inv.profit > 0);
  a.equal(p.liquidation(100, 1, "Short", "inverse"), null);
});
test("correlation aligns returns and rejects constant price series", () => {
  const x = [1, 2, 3, 4].map((v, i) => ({ time: i, value: v }));
  a.equal(p.pearson(x, x).value, 1);
  a.equal(
    p.pearson(
      x,
      x.map((v) => ({ ...v, value: -v.value })),
    ).value,
    -1,
  );
  a.equal(
    p.pearson(
      x,
      x.map((v) => ({ ...v, value: 0 })),
    ).value,
    null,
  );
});
test("session clock uses London DST rather than fixed UTC offsets", () => {
  const rows = [Date.UTC(2026, 0, 5, 8), Date.UTC(2026, 6, 5, 7)].map((t) => ({
    time: t / 1000,
    open: 100,
    close: 101,
    high: 102,
    low: 99,
    volume: 1,
  }));
  a.equal(p.sessions(rows).filter((x) => x.name === "London").length, 2);
});
test("source health records failed HTTP attempts without URL query or secret body", async () => {
  const health = require("../source-health");
  await a.rejects(
    health.monitored("https://example.com/info?wallet=private", async () => {
      throw new Error("HTTP 403");
    }),
  );
  const source = health
    .health()
    .find((x) => x.source === "https://example.com/info");
  a.equal(source.status, "OFFLINE");
  a.equal(source.updatedAt, null);
  a(!JSON.stringify(health.health()).includes("wallet=private"));
  await health.monitored("https://example.com/info", async () => ({
    ok: true,
  }));
  a.equal(
    health.health().find((x) => x.source === "https://example.com/info").status,
    "REST",
  );
});
test("session overlays classify complete 5m windows, gaps and unsupported coarse candles", () => {
  const start = Date.UTC(2026, 11, 1) / 1000,
    rows = Array.from({ length: 108 }, (_, i) => ({
      time: start + i * 300,
      open: 100,
      close: 101,
      high: 102,
      low: 99,
      volume: 1,
    }));
  a.equal(p.sessions(rows, 300).find((s) => s.name === "Asian").partial, false);
  a.equal(
    p
      .sessions(
        rows.filter((_, i) => i !== 10),
        300,
      )
      .find((s) => s.name === "Asian").partial,
    true,
  );
  a.equal(p.sessions(rows, 7200).length, 0);
});
