let qaBrowser;
const { chromium } = require("playwright"),
  assert = require("node:assert/strict");
(async () => {
  const b = (qaBrowser = await chromium.launch({
      executablePath: "/usr/bin/chromium",
      args: ["--no-sandbox"],
    })),
    p = await b.newPage({ viewport: { width: 1440, height: 1000 } }),
    errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(
    (process.env.QA_BASE_URL || "http://localhost:3002") + "/charts",
  );
  await p.waitForFunction(
    () =>
      document.querySelector("#terminalCanvas")?.getAttribute("aria-busy") ===
      "false",
  );
  const host = p.locator("#terminalCanvas");
  const click = async (x, y) => {
    const box = await p.locator(".mp-plot").boundingBox();
    await p
      .locator(".mp-plot")
      .click({
        position: {
          x: box.width * x,
          y: Math.min(box.height - 28, box.height * y),
        },
      });
    await p.waitForTimeout(300);
  };
  const initialPlot = await p.locator(".mp-plot").boundingBox();
  assert(initialPlot.height >= p.viewportSize().height * 0.55);
  await p.locator("#chartToolsDetails > summary").click();
  await p.locator("[data-tool=vertical]").click();
  await click(0.4, 0.4);
  assert.equal(await host.getAttribute("data-drawing-count"), "1");
  await p.locator("[data-tool=rectangle]").click();
  await click(0.5, 0.3);
  await click(0.6, 0.5);
  assert.equal(await host.getAttribute("data-drawing-count"), "2");
  await p.locator("#drawingUndo").click();
  assert.equal(await host.getAttribute("data-drawing-count"), "1");
  await p.locator("#drawingRedo").click();
  assert.equal(await host.getAttribute("data-drawing-count"), "2");
  await p.locator("[data-tool=fibonacci]").click();
  await click(0.65, 0.4);
  await click(0.8, 0.6);
  assert.equal(await host.getAttribute("data-drawing-count"), "3");
  await p.locator("#drawingMagnet").check();
  await p.locator("[data-tool=horizontal]").click();
  await click(0.75, 0.5);
  assert.equal(await host.getAttribute("data-drawing-count"), "4");
  await p.locator("summary").filter({ hasText: "Smart Money" }).click();
  await p.locator("#smcPreset").selectOption("Intraday");
  await p.locator("#smcLoadHTF").click();
  await p.waitForFunction(
    () => document.querySelector("#smcLoadHTF")?.disabled === false,
  );
  console.log("HTF", await p.locator("#smcHTFStatus").innerText());
  await p.locator("[data-tool=cursor]").click();
  const plot = await p.locator(".mp-plot").boundingBox();
  await p.mouse.move(plot.x + plot.width * 0.6, plot.y + plot.height * 0.4);
  await p.mouse.wheel(-200, 0);
  await p.screenshot({
    path: "/workspace/shared/market-pulse-pro/chart-tools.png",
  });
  await p.locator("[data-risk=entry]").click();
  await click(0.5, 0.5);
  assert(
    await p.evaluate(
      () => JSON.parse(localStorage.getItem("mp-chart-risk-levels")).entry > 0,
    ),
  );
  const download = p.waitForEvent("download");
  await p.locator("#chartPNG").click();
  console.log("PNG", (await download).suggestedFilename());
  await p.reload();
  await p.waitForFunction(
    () =>
      document
        .querySelector("#terminalCanvas")
        ?.getAttribute("data-drawing-count") === "4",
  );
  console.log(
    "PASS drawing tools, undo/redo, magnet, saved objects, HTF, chart risk picking, PNG",
    errors,
  );
  assert.deepEqual(errors, []);
  await b.close();
})().catch(async (e) => {
  await qaBrowser?.close();
  console.error(e);
  process.exitCode = 1;
});
