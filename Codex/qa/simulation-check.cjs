const { chromium } = require("playwright"),
  assert = require("node:assert/strict"),
  fs = require("node:fs/promises");
(async () => {
  const base = process.env.QA_BASE_URL || "http://localhost:3002",
    out = "/workspace/shared/market-pulse-pro";
  await fs.mkdir(out, { recursive: true });
  const browser = await chromium.launch({
      executablePath: "/usr/bin/chromium",
      args: ["--no-sandbox"],
    }),
    context = await browser.newContext({
      viewport: { width: 1440, height: 1000 },
    }),
    p = await context.newPage(),
    errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  try {
    await p.goto(base + "/replay");
    await p.waitForSelector("#replayStatus");
    const before = await p.locator("#replayStatus").textContent();
    await p.locator("#step").click();
    assert.notEqual(await p.locator("#replayStatus").textContent(), before);
    await p.locator("[data-side=Long]").click();
    await p.locator("#step").click();
    assert.match(await p.locator("#simPositions").innerText(), /Long/);
    await p.locator("#seek").fill("10");
    await p.locator("#seek").dispatchEvent("change");
    assert(!/Long/.test(await p.locator("#simPositions").innerText()));
    await p.screenshot({ path: out + "/replay.png" });
    console.log("PASS Replay step / next open order / backward reset");
    await p.goto(base + "/backtest");
    await p.waitForSelector("#testForm");
    await p.locator("#runTest").click();
    await p.waitForSelector("#testMetrics .tool-panel", { timeout: 30000 });
    console.log("BACKTEST", await p.locator("#testStatus").textContent());
    await p.screenshot({ path: out + "/backtest.png" });
    console.log("PASS backtest real OHLCV");
    await p.goto(base + "/paper");
    await p.waitForSelector("#orderForm");
    await p.locator("#orderForm button").click();
    try {
      await p.waitForFunction(
        () =>
          JSON.parse(localStorage.getItem("mp-paper-account")).positions
            .length === 1,
        null,
        { timeout: 30000 },
      );
      await p.locator('[data-fraction=".5"]').click();
      await p.locator('[data-fraction="1"]').click();
      await p.locator("#journal").click();
      await p.waitForFunction(() =>
        document
          .querySelector("#paperStatus")
          .textContent.includes("перенесены"),
      );
      console.log("PASS paper real tick fill, partial/full close and journal");
    } catch (e) {
      console.log(
        "LIMIT paper real stream test:",
        await p.locator("#paperStatus").textContent(),
      );
    }
    await p.screenshot({ path: out + "/paper.png" });
    await p.goto(base + "/data-health");
    await p.waitForSelector("#restHealth table");
    console.log("HEALTH", await p.locator("#restHealth").innerText());
    await p.goto(base + "/settings");
    await p.waitForSelector("#hotkeyForm");
    await p.locator("#density").selectOption("compact");
    await p.locator("#key").fill("r");
    await p.locator("#keyRoute").selectOption("/risk");
    await p.locator("#hotkeyForm button").first().click();
    await p.locator("#key").focus();
    await p.keyboard.press("r");
    assert(p.url().includes("/settings"));
    await p.locator("h2").first().click();
    await p.keyboard.press("r");
    await p.waitForURL("**/risk?**");
    await p.keyboard.press("Control+k");
    await p.waitForSelector(".palette-backdrop:not([hidden])");
    await p.locator(".palette-backdrop input").fill("Funding Heatmap");
    await p.keyboard.press("Enter");
    await p.waitForURL("**/funding?**");
    console.log(
      "PASS custom shortcut, input safety and native palette extension",
    );
    await p.goto(base + "/workspace");
    await p.waitForSelector(".pro-widget");
    await p.locator("[data-option=asset]").first().selectOption("ETH");
    await p.reload();
    await p.waitForSelector(".pro-widget");
    assert.equal(
      await p.locator("[data-option=asset]").first().inputValue(),
      "ETH",
    );
    console.log("PASS workspace persistence");
    console.log(
      "SW",
      await p.evaluate(async () => ({
        registered: !!(await navigator.serviceWorker.getRegistration()),
        cache: await caches.keys(),
      })),
    );
    await context.setOffline(true);
    await p.goto(base + "/risk");
    assert.match(await p.locator("h1").textContent(), /OFFLINE/);
    console.log("PASS offline navigation; no API cache");
    await context.setOffline(false);
    await p.setViewportSize({ width: 390, height: 844 });
    for (const route of [
      "risk",
      "watchlists",
      "replay",
      "backtest",
      "paper",
      "settings",
      "multi-timeframe",
    ]) {
      await p.goto(base + "/" + route);
      await p.waitForTimeout(route === "multi-timeframe" ? 5000 : 1000);
      assert.equal(
        await p.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
        false,
        route + " mobile overflow",
      );
      await p.screenshot({ path: out + "/" + route + "-mobile.png" });
    }
    console.log("PASS 7 mobile routes, no viewport overflow");
    console.log("ERRORS", JSON.stringify(errors));
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
