const { chromium } = require("playwright");
const assert = require("node:assert/strict");

const base = process.env.QA_BASE_URL || "http://127.0.0.1:3018";
async function check(browser, width) {
  const mobile = width <= 390;
  const page = await browser.newPage({
    viewport: { width, height: 850 }, isMobile: mobile, hasTouch: mobile,
  });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/chart-vendor.js", async route => {
    const response = await route.fetch();
    const script = await response.text();
    await route.fulfill({ response, body: script + `
      ;(() => {
        const vendor = window.LightweightCharts;
        window.LightweightCharts = { ...vendor, createChart(...args) {
          const chart = vendor.createChart(...args);
          (window.__qaCharts ||= []).push(chart);
          return chart;
        }};
      })();` });
  });
  await page.route("**/api/chart?*", async route => {
    const tf = new URL(route.request().url()).searchParams.get("timeframe");
    const step = tf === "1W" ? 604800 : 3600;
    const time = Math.floor(Date.now() / 1000 / step) * step - 179 * step;
    const candles = Array.from({ length: 180 }, (_, i) => ({
      time: time + i * step, open: 110 + i * 0.03, high: 113 + i * 0.03,
      low: 109 + i * 0.03, close: 112 + i * 0.03, volume: 3 + i,
    }));
    await route.fulfill({ json: { candles, fetchedAt: new Date().toISOString() } });
  });
  try {
    await page.goto(base + "/charts", { waitUntil: "domcontentloaded" });
    const latest = page.getByRole("button", { name: "К последним" });
    await page.waitForFunction(() => !document.querySelector("#chartLatest").disabled);
    assert.equal(await page.locator('[data-candle-field="close"]').innerText(), "C 117.37");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    const getRange = () => page.evaluate(() => window.__qaCharts.at(-1).timeScale().getVisibleLogicalRange());
    const settled = () => page.evaluate(() => new Promise(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await settled();
    const initial = await getRange();
    assert.ok(initial.to - initial.from < (mobile ? 75 : 140));
    await page.evaluate(() => {
      const chart = window.__qaCharts.at(-1);
      chart.priceScale("right").applyOptions({ autoScale: false });
      chart.timeScale().setVisibleLogicalRange({ from: 25, to: 65 });
    });
    await settled();
    assert.ok((await getRange()).to < 90);
    await latest.click();
    await settled();
    assert.ok((await getRange()).to >= 179);
    assert.ok(await page.evaluate(() => window.__qaCharts.at(-1).priceScale("right").options().autoScale));
    await page.locator("#chartFit").click();
    await settled();
    assert.ok((await getRange()).from < 5);
    if (mobile) {
      const week = page.getByRole("button", { name: "1W", exact: true });
      assert.ok((await week.boundingBox()).height >= 44);
      await week.tap();
      await page.waitForFunction(() => !document.querySelector("#chartLatest").disabled);
      assert.equal(await week.getAttribute("aria-pressed"), "true");
    }
    assert.deepEqual(errors, []);
    if (process.env.QA_SCREENSHOT_DIR)
      await page.screenshot({ path: process.env.QA_SCREENSHOT_DIR + "/mp-chart-" + width + ".png" });
    console.log(width + "px: scale reset, recent/latest, fit, OHLC and controls OK");
  } finally {
    await page.close();
  }
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined, args: ["--no-sandbox"] });
  try { for (const width of [1440, 390, 320]) await check(browser, width); }
  finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
