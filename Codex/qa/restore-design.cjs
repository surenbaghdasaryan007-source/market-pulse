const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
(async () => {
  const base = process.env.QA_BASE_URL || "http://localhost:3021",
    out = "/workspace/shared/market-pulse-restored";
  await fs.mkdir(out, { recursive: true });
  const browser = await chromium.launch({
    executablePath: "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  const ctx = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
      reducedMotion: "reduce",
    }),
    p = await ctx.newPage(),
    errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  try {
    if (!process.env.QA_MOBILE_ONLY) {
      await p.goto(base + "/radar");
      await p.waitForSelector("#radarRows");
      await p.locator("[data-theme-choice=dark]").click();
      await p.waitForFunction(
        () => document.documentElement.dataset.theme === "dark",
      );
      await p.screenshot({ path: out + "/radar-dark.jpg" });
      await p.locator("[data-theme-choice=light]").click();
      await p.waitForFunction(
        () => document.documentElement.dataset.theme === "light",
      );
      await p.screenshot({ path: out + "/radar-light.jpg" });
      console.log("PASS restored Radar in both current themes");
      await p.goto(base + "/charts");
      await p.waitForSelector(".mp-plot canvas", { timeout: 25000 });
      await p.waitForFunction(
        () =>
          document
            .querySelector("#terminalCanvas")
            .getAttribute("aria-busy") === "false",
        { timeout: 25000 },
      );
      await p.screenshot({ path: out + "/charts-light.jpg" });
      await p.locator("#chartToolsDetails > summary").click();
      await p.locator("[data-indicator=RSI]").click();
      await p.locator("[data-theme-choice=dark]").click();
      await p.waitForFunction(
        () => document.documentElement.dataset.theme === "dark",
      );
      await p.waitForTimeout(250);
      assert.equal(await p.locator(".mp-subpane").count(), 1);
      await p.screenshot({ path: out + "/charts-dark.jpg" });
      console.log("PASS own chart, live source, RSI and theme switch");
      await p.goto(base + "/multichart");
      await p.waitForSelector("#multiCount");
      await p.locator("#multiCount").selectOption("8");
      await p.locator("#syncAsset").check();
      await p.locator("[data-asset]").first().selectOption("BTC");
      await p.waitForFunction(() => MPFeed.activeSubscriptions === 1);
      assert.equal(await p.locator(".mp-plot").count(), 8);
      console.log("PASS 8 charts share one subscription");
      await p.goto(base + "/journal");
      await p.waitForSelector("#tradeForm");
      for (const [name, value] of Object.entries({
        asset: "BTC",
        entry: "100",
        exit: "110",
        size: "2",
        fees: "1",
        opened: "2026-12-01T10:00",
        closed: "2026-12-01T11:00",
        strategy: "QA only",
      }))
        await p.locator(`[name="${name}"]`).fill(value);
      await p.locator("#tradeForm button[type=submit]").click();
      await p.waitForSelector("[data-edit]");
      await p.reload();
      await p.waitForSelector("[data-edit]");
      assert((await p.locator("#journalTable").innerText()).includes("19"));
      await p.locator("[data-remove]").click();
      await p.waitForFunction(() => !document.querySelector("[data-edit]"));
      console.log("PASS journal create, persistence and delete");
      await p.goto(base + "/alerts");
      await p.waitForSelector("#alertName");
      await p.locator("#alertName").fill("QA unreachable");
      await p.locator('[data-value="0"]').fill("999999999999");
      await p.locator("#saveAlert").click();
      await p.waitForSelector("[data-pause-rule]");
      await p.locator("[data-pause-rule]").click();
      assert((await p.locator("#alertRules").innerText()).includes("Пауза"));
      await p.locator("[data-remove-rule]").click();
      console.log("PASS alert construction and pause");
      await p.goto(base + "/liquidity?asset=ETH&exchange=kraken");
      await p.waitForFunction(
        () =>
          document.querySelector("#heatStatus")?.textContent.includes("LIVE"),
        { timeout: 25000 },
      );
      assert.equal(await p.locator("#liquidityAsset").inputValue(), "ETH");
      assert.equal(
        await p.locator("[data-venue=kraken]").getAttribute("aria-checked"),
        "true",
      );
      await p.locator("[data-venue=hyperliquid]").click();
      await p.waitForFunction(
        () =>
          document
            .querySelector("#heatStatus")
            ?.textContent.includes("hyperliquid"),
        { timeout: 20000 },
      );
      console.log(
        "PASS preserved segmented venue controls with real historical L2",
      );
    }
    await p.setViewportSize({ width: 400, height: 800 });
    for (const route of process.env.QA_REMAINING
      ? ["/intelligence", "/settings", "/charts", "/liquidity", "/news"]
      : [
          "/",
          "/radar",
          "/structure",
          "/multichart",
          "/arbitrage",
          "/orderflow",
          "/liquidations",
          "/whales",
          "/journal",
          "/alerts",
          "/intelligence",
          "/settings",
          "/charts",
          "/liquidity",
          "/news",
        ]) {
      const r = await p.goto(base + route,{waitUntil:"domcontentloaded"});
      assert.equal(r.status(), 200);
      await p.waitForSelector(".restored-category", { state: "attached" });
      await p.waitForTimeout(800);
      assert.equal(
        await p.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
        false,
        route + " overflow",
      );
      console.log("PASS mobile " + route);
    }
    await p.goto(base + "/radar");
    await p.waitForSelector("#radarRows");
    await p.locator("[data-sections]").click();
    assert(await p.locator(".sidebar").isVisible());
    await p.screenshot({ path: out + "/mobile-menu.jpg" });
    await p.locator(".restored-close-nav").click();
    await p.screenshot({ path: out + "/mobile-radar.jpg" });
    await p.keyboard.press("Control+k");
    assert(await p.locator(".palette-backdrop").isVisible());
    await p.locator(".palette input").fill("Smart Money");
    assert(
      (await p.locator(".palette-list").innerText()).includes("Smart Money"),
    );
    await p.keyboard.press("Escape");
    console.log("PASS current palette, added sections, mobile drawer");
    assert.deepEqual(errors, []);
    console.log("PASS no JavaScript errors");
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
