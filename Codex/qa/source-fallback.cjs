const { chromium } = require("playwright"),
  assert = require("node:assert/strict");
(async () => {
  const b = await chromium.launch({
      executablePath: "/usr/bin/chromium",
      args: ["--no-sandbox"],
    }),
    p = await b.newPage({ viewport: { width: 390, height: 844 } }),
    errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  try {
    await p.goto("http://localhost:3007/unlocks", {
      waitUntil: "domcontentloaded",
    });
    await p.waitForSelector("#unlockRows table");
    assert.match(await p.locator("#unlockStatus").textContent(), /STALE.*429/);
    await p.locator("#unlockYear").selectOption("2027");
    await p.waitForFunction(
      () => !document.querySelector("#refreshUnlocks").disabled,
    );
    assert.match(await p.locator("#unlockRows").textContent(), /2027/);
    assert.equal(
      await p.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
    );
    const download = p.waitForEvent("download");
    await p.locator("#exportUnlocks").click();
    assert((await download).suggestedFilename().endsWith(".csv"));
    await p.screenshot({
      path: "/workspace/shared/market-pulse-remaining/unlocks-stale-fallback.png",
    });
    assert.deepEqual(errors, []);
    console.log(
      "PASS real schedule evidence retained with STALE/HTTP429, year filter, CSV and mobile; no market values mocked",
    );
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
