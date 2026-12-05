"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { config, latestCompression, openState, tick } = require("../compression-worker");

const SECONDS = 14_400;
const candles = Array.from({ length: 47 }, (_, i) => {
  const radius = i < 32 ? 10 : i < 40 ? 50 : 12 - (i - 40) * 1.5;
  return {
    time: (120_000 + i) * SECONDS,
    open: 100, close: 100, high: 100 + radius, low: 100 - radius, volume: 5,
  };
});
const target = candles[44].time;
const closedAt = (target + SECONDS) * 1000;
const load = async () => ({ candles });

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(tmpdir(), "mp-compression-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const settings = config({
    TELEGRAM_BOT_TOKEN: "123:TEST_token",
    TELEGRAM_CHAT_ID: "-123",
    MP_ALERT_STATE_FILE: path.join(dir, "state.json"),
  });
  return { settings, state: await openState(settings.file), load, now: () => closedAt };
}

test("detects the real structure-core signal only after its candle closes", () => {
  assert.equal(latestCompression(candles, SECONDS, closedAt - 1).status, "outside-window");
  const result = latestCompression(candles, SECONDS, closedAt);
  assert.equal(result.status, "compression");
  assert.equal(result.event.confirmedAt, target);
  assert.equal(latestCompression(candles, SECONDS, closedAt + 900_000).status, "outside-window");
  assert.equal(latestCompression(candles.slice(0, 44), SECONDS, closedAt).status, "stale");
  const gap = candles.filter((_, i) => i !== 42);
  assert.equal(latestCompression(gap, SECONDS, closedAt).status, "insufficient-history");
});

test("sends only one Telegram notification without a browser, including after restart", async (t) => {
  const deps = await fixture(t);
  let sent = 0;
  const request = async (url, init) => {
    sent++;
    assert.equal(url, "https://api.telegram.org/bot123:TEST_token/sendMessage");
    assert.equal(init.method, "POST");
    const payload = JSON.parse(init.body);
    assert.equal(payload.chat_id, "-123");
    assert.match(payload.text, /компрессия · BTCUSD · 4H · kraken/);
    assert.ok(payload.text.includes(new Date(closedAt).toISOString()));
    return Response.json({ ok: true });
  };
  assert.equal((await tick(deps.settings, { ...deps, request })).status, "sent");
  assert.equal((await tick(deps.settings, { ...deps, request })).status, "duplicate");
  const state = await openState(deps.settings.file);
  assert.equal((await tick(deps.settings, { ...deps, request, state })).status, "duplicate");
  assert.equal(sent, 1);
});

test("doesn't mark failed delivery as sent and never exposes request errors containing a token", async (t) => {
  const deps = await fixture(t);
  await assert.rejects(tick(deps.settings, {
    ...deps, request: async (url) => { throw new Error(url); },
  }), (error) => error.message === "Telegram не подтвердил доставку.");
  await assert.rejects(tick(deps.settings, {
    ...deps, request: async () => Response.json({ ok: false }),
  }), /не подтвердил/);
  await assert.rejects(fs.access(deps.settings.file), { code: "ENOENT" });
  assert.equal((await tick(deps.settings, {
    ...deps, request: async () => Response.json({ ok: true }),
  })).status, "sent");
});

test("dry run and source errors do not call Telegram", async () => {
  const request = async () => assert.fail("unexpected Telegram request");
  const settings = config({}, true);
  const deps = { load, now: () => closedAt, request, dryRun: true };
  assert.equal((await tick(settings, deps)).status, "compression");
  await assert.rejects(tick(settings, {
    ...deps, load: async () => { throw new Error("offline"); },
  }), /не вернула свечи/);
});

test("rejects bad config before running", () => {
  assert.throws(() => config({}), /TELEGRAM_BOT_TOKEN/);
  assert.throws(() => config({ MP_ALERT_EXCHANGE: "kraken", MP_ALERT_SYMBOL: "BTCUSDT" }, true), /Неподдерживаемая/);
});
