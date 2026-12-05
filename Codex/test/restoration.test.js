const { test } = require("node:test");
const assert = require("node:assert/strict");
const { server } = require("../server");
test("restored routes and locally pinned chart library are served alongside existing pages", async (t) => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = "http://127.0.0.1:" + server.address().port;
  for (const route of [
    "/",
    "/news",
    "/liquidity",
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
    "/charts",
  ]) {
    const r = await fetch(base + route);
    assert.equal(r.status, 200, route);
    const html = await r.text();
    assert(html.includes("/styles.css"));
    assert(html.includes("/restored-nav.js"));
    if (!["/", "/news", "/liquidity"].includes(route))
      assert(!html.includes("/terminal.css"));
  }
  const vendor = await fetch(base + "/chart-vendor.js");
  assert.equal(vendor.status, 200);
  assert((await vendor.text()).includes("4.2.3"));
  assert.equal((await fetch(base + "/healthz")).status, 200);
});
test("restored adapters reject invalid sources, unsupported methods and private wallet inputs", async (t) => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = "http://127.0.0.1:" + server.address().port;
  for (const route of [
    "/api/chart?exchange=invalid&symbol=BTCUSD",
    "/api/lab/wallet?address=invalid",
    "/api/lab/history?asset=FAKE",
    "/api/lab/stream-batch?channels=bogus",
  ])
    assert.equal((await fetch(base + route)).status, 400, route);
  assert.equal(
    (await fetch(base + "/api/chart", { method: "POST" })).status,
    405,
  );
  assert.equal(
    (await fetch(base + "/api/lab/stream", { method: "HEAD" })).status,
    405,
  );
  const d = await (await fetch(base + "/api/lab/telegram-status")).json();
  assert.equal(typeof d.configured, "boolean");
  assert(!JSON.stringify(d).includes("TOKEN"));
});
test("every published workbench navigation route serves a real module", async (t) => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = "http://127.0.0.1:" + server.address().port,
    nav = require("../public/navigation");
  for (const [id, , route] of nav.items) {
    if (
      [
        "overview",
        "charts",
        "favorites",
        "derivatives",
        "liquidity",
        "calendar",
        "news",
      ].includes(id)
    )
      continue;
    assert.equal((await fetch(base + route)).status, 200, route);
    const r = await fetch(base + "/modules/" + id + ".js");
    assert.equal(r.status, 200, id + " module");
    assert((await r.text()).includes("mount"), id + " mount");
  }
  for (const path of [
    "/manifest.webmanifest",
    "/sw.js",
    "/offline.html",
    "/app-icon-192.png",
    "/app-icon-512.png",
    "/backtest-worker.js",
  ])
    assert.equal((await fetch(base + path)).status, 200, path);
  const d = await (await fetch(base + "/api/lab/health")).json();
  assert(Array.isArray(d.rest));
  assert(Array.isArray(d.streams));
});
