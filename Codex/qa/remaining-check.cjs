const { chromium } = require("playwright"),
  assert = require("node:assert/strict"),
  fs = require("node:fs/promises");
(async () => {
  const base = process.env.QA_BASE_URL || "http://localhost:3006",
    b = await chromium.launch({
      executablePath: "/usr/bin/chromium",
      args: ["--no-sandbox"],
    }),
    context = await b.newContext({
      ignoreHTTPSErrors: true,
      proxy:
        base.startsWith("https:") && process.env.HTTPS_PROXY
          ? { server: process.env.HTTPS_PROXY }
          : undefined,
      viewport: { width: 1440, height: 1000 },
    }),
    p = await context.newPage(),
    errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  const out = "/workspace/shared/market-pulse-remaining";
  await fs.mkdir(out, { recursive: true });
  try {
    for (const [route, selector] of [
      ["unlocks", "#unlockRows table"],
      ["netflow", "#flowRows table"],
    ]) {
      await p.goto(base + "/" + route, { waitUntil: "domcontentloaded" });
      await p.waitForSelector(selector, { timeout: 30000 });
      console.log(
        "PASS",
        route,
        await p
          .locator(route === "unlocks" ? "#unlockStatus" : "#flowStatus")
          .textContent(),
      );
      const download = p.waitForEvent("download");
      await p
        .locator(route === "unlocks" ? "#exportUnlocks" : "#exportFlow")
        .click();
      assert((await download).suggestedFilename().endsWith(".csv"));
      await p.screenshot({ path: out + "/" + route + ".png" });
      if (route === "unlocks") {
        await p.locator("#unlockYear").selectOption("2027");
        await p.waitForFunction(
          () =>
            document.querySelector("#unlockYear")?.value === "2027" &&
            !document.querySelector("#refreshUnlocks")?.disabled,
        );
        assert.match(await p.locator("#unlockRows").textContent(), /2027/);
      } else {
        await p.locator("#flowPeriod").selectOption("0");
        assert((await p.locator("#flowRows tbody tr").count()) > 0);
      }
    }
    const end = 1736121600,
      start = 1735689600;
    const response = await context.request.get(
      base +
        "/api/chart/range?" +
        new URLSearchParams({
          exchange: "binance",
          symbol: "BTCUSDT",
          timeframe: "1m",
          start,
          end,
          limit: 5000,
        }),
      { timeout: 90000 },
    );
    assert.equal(response.status(), 200);
    const d = await response.json();
    assert.equal(d.candles.length, 5000);
    assert.equal(d.coverage.gaps, 0);
    console.log("PASS real paginated history", d.coverage);
    const query =
      "?exchange=binance&asset=BTC&timeframe=1m&start=" +
      start +
      "&end=" +
      end +
      "&limit=1500";
    await p.goto(base + "/backtest" + query, { waitUntil: "domcontentloaded" });
    await p.waitForSelector("#historyRangeForm");
    await p.locator("#runTest").click();
    await p.waitForSelector("#testMetrics .tool-panel", { timeout: 90000 });
    console.log("BACKTEST", await p.locator("#testStatus").textContent());
    await p.screenshot({ path: out + "/historical-backtest.png" });
    await p.goto(base + "/replay" + query, { waitUntil: "domcontentloaded" });
    await p.waitForSelector("#replayStatus", { timeout: 90000 });
    assert.match(await p.locator("#replayStatus").textContent(), /1500/);
    await p.locator("#step").click();
    await p.screenshot({ path: out + "/historical-replay.png" });
    await p.goto(
      base + "/charts?exchange=binance&symbol=BTCUSDT&timeframe=1H",
      { waitUntil: "domcontentloaded" },
    );
    await p.waitForFunction(
      () =>
        document.querySelector("#terminalCanvas")?.getAttribute("aria-busy") ===
        "false",
      null,
      { timeout: 30000 },
    );
    await p.locator("#chartToolsDetails > summary").click();
    await p.locator("#chartOlder").click();
    await p.waitForFunction(
      () => !document.querySelector("#chartOlder")?.disabled,
      null,
      { timeout: 40000 },
    );
    assert.match(await p.locator("#chartMessage").textContent(), /1200|1201/);
    await p.locator("summary").filter({ hasText: "Smart Money" }).click();
    await p.locator("#smcPreset").selectOption("Swing");
    await p.locator("[data-smc=OTE]").check();
    await p.locator("#sessionOverlay").check();
    for (const tf of ["4H", "1D"]) {
      await p.locator("#smcHTF").selectOption(tf);
      await p.locator("#smcLoadHTF").click();
      await p.waitForFunction(
        () => !document.querySelector("#smcLoadHTF").disabled,
      );
    }
    const label = await p.locator("#smcHTFStatus").textContent();
    assert(label.includes("4H") && label.includes("1D"));
    await p.screenshot({ path: out + "/smc-sessions-mtf.png" });
    console.log("PASS main chart backfill, OTE/session controls, two HTFs");
    await p.goto(base + "/alerts", { waitUntil: "domcontentloaded" });
    await p.waitForSelector("[data-type]");
    for (const type of [
      "MSS",
      "FVG Return",
      "FVG Filled",
      "OB Return",
      "Structure Invalidated",
      "Compression Breakout",
    ])
      await p.locator("[data-type]").first().selectOption(type);
    console.log("PASS SMC lifecycle alert controls");
    await p.goto(base + "/settings", { waitUntil: "domcontentloaded" });
    await p.waitForSelector("#testAlertSound");
    await p.locator("#testAlertSound").click();
    assert(await p.locator("#alertSound").isChecked());
    await p.waitForFunction(() => window.MPSound?.state === "running");
    console.log("PASS sound opt-in/test");
    await p.setViewportSize({ width: 390, height: 844 });
    for (const route of ["unlocks", "netflow", "replay", "backtest"]) {
      await p.goto(base + "/" + route, { waitUntil: "domcontentloaded" });
      await p.waitForTimeout(1500);
      assert.equal(
        await p.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
        false,
        route + " overflow",
      );
      await p.screenshot({ path: out + "/" + route + "-mobile.png" });
    }
    assert.deepEqual(errors, []);
    console.log("PASS mobile and no page errors");
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
