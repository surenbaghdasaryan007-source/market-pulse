const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const base = process.env.QA_BASE_URL || "http://localhost:3056";
(async () => {
  const browser = await chromium.launch({
    executablePath: "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  try {
    for (const width of [1440, 390]) {
      const context = await browser.newContext({
        viewport: { width, height: 900 },
        ignoreHTTPSErrors: true,
        proxy:
          base.startsWith("https:") && process.env.HTTPS_PROXY
            ? { server: process.env.HTTPS_PROXY }
            : undefined,
      });
      const page = await context.newPage(),
        errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(base + "/algo-radar?tab=catalog&venue=kraken:spot");
      await page.locator("[data-star]").first().waitFor();
      await page.locator("#arNext").click();
      await page.waitForFunction(() =>
        document.querySelector("#arPage").textContent.startsWith("76"),
      );
      await page.locator("#arPrev").click();
      await page.locator("#arSearch").fill("XXBTZUSD");
      await page.locator('[data-star="XXBTZUSD"]').waitFor();
      await page.locator('[data-star="XXBTZUSD"]').click();
      await page.locator("#arFav").check();
      await page.waitForFunction(
        () => document.querySelectorAll("[data-star]").length === 1,
      );
      const download = page.waitForEvent("download");
      await page.locator("#arExport").click();
      assert.match((await download).suggestedFilename(), /catalog/);
      await page.locator('#arRows a[href*="/charts?"]').first().click();
      await page.waitForFunction(
        () =>
          /REST|STALE/.test(
            document.querySelector("#chartFeedStatus")?.textContent,
          ),
        {},
        { timeout: 45000 },
      );
      assert.match(page.url(), /product=XXBTZUSD/);
      await page.goto(base + "/orderflow?venue=kraken:spot&product=XXBTZUSD");
      await page.waitForFunction(
        () =>
          document.querySelectorAll("#salesRows tr").length > 2 &&
          document.querySelectorAll("#domRows tr").length > 2,
        {},
        { timeout: 45000 },
      );
      await page.goto(
        base + "/algo-radar?tab=active&venue=kraken:spot&product=XXBTZUSD",
      );
      await page.waitForFunction(() =>
        document.querySelector("#arStatus")?.textContent.includes("shortlist"),
      );
      await page.locator("#arAlert summary").click();
      await page.locator("#arRule button").click();
      await page.waitForFunction(() =>
        document
          .querySelector("#arRuleStatus")
          .textContent.includes("сохранено"),
      );
      await page.locator("[data-tab=wallet]").click();
      assert(await page.locator("#arWallet form input").isVisible());
      await page.goto(base + "/algo-radar?tab=rankings&venue=kraken:spot");
      await page.waitForFunction(
        () => document.querySelector('#arRows a[href*="/charts?"]'),
        {},
        { timeout: 60000 },
      );
      await page.locator("#arRankSort").selectOption("relativeVolume");
      await page.goto(
        base + "/multichart?venue=kraken:spot&product=XXBTZUSD&cell=1",
      );
      await page.waitForFunction(
        () =>
          /REST|STALE/.test(
            document.querySelectorAll("[data-status]")[1]?.textContent,
          ),
        {},
        { timeout: 45000 },
      );
      assert.equal(
        await page.locator("[data-asset]").nth(1).inputValue(),
        "XXBTZUSD",
      );
      assert.deepEqual(errors, []);
      console.log(
        width +
          "px: catalog, pagination, search, favorites, export, chart, tape, depth, tracker, alert, wallet panel, activity rankings and multichart passed",
      );
      await context.close();
    }
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
