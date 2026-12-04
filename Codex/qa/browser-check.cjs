/* Real-source integration checks. Run against a local server; no production writes. */
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
(async () => {
  const base = process.env.QA_BASE_URL || "http://localhost:3013",
    artifacts = process.env.QA_ARTIFACTS || "/tmp/market-pulse-qa";
  await fs.mkdir(artifacts, { recursive: true });
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  const context = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
    }),
    page = await context.newPage(),
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    for (const path of [
      "/",
      "/radar",
      "/structure",
      "/liquidations",
      "/whales",
      "/multichart",
      "/arbitrage",
      "/orderflow",
      "/alerts",
      "/journal",
      "/intelligence",
      "/settings",
      "/liquidity",
      "/charts",
      "/news",
    ]) {
      const r = await page.goto(base + path);
      assert.equal(r.status(), 200);
      await page.waitForSelector(".nav-category");
      assert.equal(await page.locator(".nav-category").count(), 5);
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
        false,
        path + " desktop overflow",
      );
    }
    console.log("PASS 15 routes, navigation and desktop widths");
    await page.goto(base + "/journal");
    await page.waitForSelector("#tradeForm");
    for (const [name, value] of Object.entries({
      asset: "BTC",
      exchange: "QA paper",
      entry: "100",
      exit: "110",
      size: "2",
      fees: "1",
      stop: "95",
      take: "110",
      opened: "2026-12-01T10:00",
      closed: "2026-12-01T11:00",
      strategy: "QA",
      reason: "Local browser integration test",
    }))
      await page.locator(`[name="${name}"]`).fill(value);
    await page.locator("#tradeForm button[type=submit]").click();
    await page.waitForSelector("[data-edit]");
    assert((await page.locator("#journalTable").innerText()).includes("19"));
    await page.reload();
    await page.waitForSelector("[data-edit]");
    assert((await page.locator("#journalTable").innerText()).includes("QA"));
    await page.locator("[data-remove]").click();
    await page.waitForFunction(
      () => document.querySelectorAll("[data-edit]").length === 0,
    );
    console.log("PASS journal create, statistics, persistence and deletion");
    await page.goto(base + "/alerts");
    await page.waitForSelector("#alertName");
    await page.locator("#alertName").fill("QA unreachable price");
    await page.locator('[data-value="0"]').fill("99999999999");
    await page.locator("#saveAlert").click();
    await page.waitForSelector("[data-pause-rule]");
    await page.locator("[data-pause-rule]").click();
    assert((await page.locator("#alertRules").innerText()).includes("Пауза"));
    await page.reload();
    await page.waitForSelector("[data-remove-rule]");
    assert(
      (await page.locator("#alertRules").innerText()).includes(
        "QA unreachable",
      ),
    );
    await page.locator("[data-remove-rule]").click();
    console.log("PASS alert builder, pause, persistence and deletion");
    await page.goto(base + "/multichart");
    await page.waitForSelector("#multiCount");
    await page.locator("#multiCount").selectOption("8");
    await page.waitForFunction(
      () => document.querySelectorAll(".multi-cell").length === 8,
    );
    await page.locator("#syncAsset").check();
    await page.locator("[data-asset]").first().selectOption("BTC");
    await page.waitForFunction(() => MPFeed.activeSubscriptions === 1);
    assert.equal(await page.locator(".mp-plot").count(), 8);
    await page.screenshot({
      path: artifacts + "/multichart.jpg",
      fullPage: true,
    });
    console.log(
      "PASS eight chart engines share one identical OHLCV subscription",
    );
    await page.goto(base + "/structure");
    await page.waitForFunction(
      () => document.querySelectorAll("#structureChart canvas").length > 0,
      { timeout: 25000 },
    );
    await page.locator("#scanUniverse").click();
    await page.waitForFunction(
      () =>
        document.querySelectorAll("#universeStructure tbody tr").length === 5,
      { timeout: 30000 },
    );
    await page.screenshot({ path: artifacts + "/structure.jpg" });
    console.log("PASS structure rendering and five-asset scan");
    await page.goto(base + "/radar");
    await page.waitForSelector("#radarRows");
    await page.waitForSelector(".nav-category");
    await page.keyboard.press("Control+k");
    assert(await page.locator("#commandPalette").isVisible());
    await page.locator("#commandPalette input").fill("журнал");
    assert(
      (await page.locator(".search-results").innerText()).includes("журнал"),
    );
    await page.keyboard.press("Escape");
    await page.screenshot({ path: artifacts + "/radar.jpg" });
    console.log("PASS Ctrl+K and radar");
    await page.goto(base + "/intelligence");
    await page.waitForSelector("[data-prompt]");
    await page.locator("[data-prompt]").first().click();
    await page.waitForFunction(
      () =>
        document
          .querySelector("#intelligenceAnswer")
          .textContent.includes("Результат"),
      { timeout: 30000 },
    );
    assert(
      (await page.locator("#intelligenceAnswer").innerText()).includes(
        "kraken",
      ),
    );
    console.log("PASS real-data algorithmic compression query");
    await page.goto(base + "/liquidity?asset=ETH&exchange=kraken");
    await page.waitForSelector("#heatStatus");
    await page.waitForFunction(
      () => document.querySelector("#heatStatus").textContent.includes("LIVE"),
      { timeout: 30000 },
    );
    await page.waitForTimeout(2500);
    assert.equal(await page.locator("#liquidityAsset").inputValue(), "ETH");
    assert.equal(await page.locator("#liquidityVenue").inputValue(), "kraken");
    assert(
      await page.evaluate(
        () => document.querySelector("#historyCanvas").width > 0,
      ),
    );
    console.log("PASS real L2 heatmap and preserved ETH/Kraken context");
    await page.goto(base + "/orderflow");
    await page.waitForFunction(
      () => document.querySelector("#flowStatus")?.textContent.includes("LIVE"),
      { timeout: 30000 },
    );
    await page.waitForTimeout(2000);
    assert((await page.locator("#salesRows tbody tr").count()) > 0);
    console.log("PASS real aggressor tape and CVD rendering");
    await page.setViewportSize({ width: 400, height: 800 });
    for (const route of [
      "/journal",
      "/radar",
      "/multichart",
      "/liquidity",
      "/alerts",
      "/settings",
      "/orderflow",
      "/whales",
      "/arbitrage",
      "/structure",
      "/intelligence",
    ]) {
      await page.goto(base + route);
      await page.waitForTimeout(1200);
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
        false,
        route + " mobile overflow",
      );
    }
    await page.goto(base + "/radar");
    await page.waitForSelector("#allSections");
    await page.locator("#allSections").click();
    assert(await page.locator(".sidebar").isVisible());
    await page.locator(".nav-backdrop").click({ position: { x: 390, y: 20 } });
    await page.waitForTimeout(1200);
    await page.screenshot({ path: artifacts + "/mobile.jpg" });
    console.log("PASS eleven mobile routes and section drawer");
    assert.deepEqual(errors, []);
    console.log("PASS no application JavaScript errors");
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
