const { chromium } = require("playwright"),
  assert = require("node:assert/strict");
(async () => {
  const b = await chromium.launch({
      executablePath: "/usr/bin/chromium",
      args: ["--no-sandbox"],
    }),
    p = await b.newPage({ viewport: { width: 400, height: 800 } }),
    errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  try {
    const base = process.env.QA_BASE_URL || "http://localhost:3003";
    for (let i = 0; i < 3; i++) {
      await p.goto(base + "/liquidations", { waitUntil: "domcontentloaded" });
      await p.waitForFunction(() => window.MPData?.activeSubscriptions === 10);
      await p.waitForFunction(() => window.MPData?.activeConnections === 1);
      const start = Date.now();
      await p.goto(base + "/whales", {
        waitUntil: "domcontentloaded",
        timeout: 10000,
      });
      await p.waitForSelector("#walletStatus");
      console.log("PASS ten channels → whales", Date.now() - start, "ms");
    }
    await p.goto(base + "/orderflow", { waitUntil: "domcontentloaded" });
    await p.waitForTimeout(800);
    await p.goto(base + "/liquidations", {
      waitUntil: "domcontentloaded",
      timeout: 10000,
    });
    await p.waitForTimeout(800);
    const d = await (await p.request.get(base + "/api/lab/health")).json();
    console.log(
      "HEALTH",
      JSON.stringify({
        rssMB: Math.round(d.memory / 1048576),
        clients: d.clients,
        streams: d.streams.length,
        consumers: d.streams.reduce((s, v) => s + v.consumers, 0),
      }),
    );
    assert(d.clients <= 2);
    assert.deepEqual(errors, []);
    console.log("ERRORS", errors);
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
