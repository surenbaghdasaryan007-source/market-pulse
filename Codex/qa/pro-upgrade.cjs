const { chromium } = require("playwright"),
  fs = require("node:fs/promises");
(async () => {
  const browser = await chromium.launch({
      executablePath: "/usr/bin/chromium",
      args: ["--no-sandbox"],
    }),
    p = await browser.newPage({ viewport: { width: 1440, height: 1000 } }),
    errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  const out = "/workspace/shared/market-pulse-pro";
  await fs.mkdir(out, { recursive: true });
  for (const [route, selector] of [
    ["risk", "#riskResults .tool-panel"],
    ["workspace", ".pro-widget"],
    ["watchlists", "#listRows table"],
    ["correlation", "#matrix table"],
    ["strength", "#strengthRows table"],
    ["volatility", "#volRows table"],
    ["sessions", "#sessionRows table"],
    ["funding", "#mapRows table"],
    ["open-interest", "#mapRows table"],
    ["charts", ".mp-plot canvas"],
  ]) {
    const start = Date.now();
    await p.goto(
      (process.env.QA_BASE_URL || "http://localhost:3002") + "/" + route,
    );
    try {
      await p.waitForSelector(selector, { timeout: 60000 });
      if (route === "charts") {
        await p.locator("summary").filter({ hasText: "Smart Money" }).click();
        await p.locator("#smcPreset").selectOption("Intraday");
        await p.locator("#smcLoadHTF").click();
        await p.waitForTimeout(1000);
      }
      if (route === "workspace") {
        await p.locator("[data-option=asset]").first().selectOption("ETH");
        await p.locator("[data-hide]").first().click();
        await p.locator("[data-show]").first().click();
      }
      await p.screenshot({ path: out + "/" + route + ".png" });
      console.log("PASS", route, Date.now() - start, "ms");
    } catch (e) {
      console.log(
        "FAIL",
        route,
        e.message,
        await p
          .locator("#toolContent")
          .innerText()
          .catch(() => ""),
      );
    }
  }
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto(
    (process.env.QA_BASE_URL || "http://localhost:3002") + "/workspace",
  );
  await p.waitForSelector(".pro-widget");
  console.log(
    "mobile overflow",
    await p.evaluate(() => document.documentElement.scrollWidth > innerWidth),
  );
  await p.screenshot({ path: out + "/workspace-mobile.png" });
  console.log("ERRORS", JSON.stringify(errors));
  await browser.close();
  if (errors.length) process.exitCode = 1;
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
