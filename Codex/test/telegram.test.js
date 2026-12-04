const { test } = require("node:test");
const assert = require("node:assert/strict");
const telegram = require("../telegram");
test("Telegram refuses missing configuration and unauthenticated delivery without calling upstream", async () => {
  const names = [
      "TELEGRAM_BOT_TOKEN",
      "TELEGRAM_CHAT_ID",
      "ALERT_DELIVERY_KEY",
    ],
    saved = Object.fromEntries(names.map((k) => [k, process.env[k]]));
  try {
    names.forEach((k) => delete process.env[k]);
    assert.equal(telegram.configured(), false);
    await assert.rejects(
      telegram.deliver({ headers: {}, method: "POST" }),
      (e) => e.status === 503,
    );
    process.env.TELEGRAM_BOT_TOKEN = "test-not-a-secret";
    process.env.TELEGRAM_CHAT_ID = "test";
    process.env.ALERT_DELIVERY_KEY = "test-delivery";
    assert.equal(telegram.configured(), true);
    await assert.rejects(
      telegram.deliver({
        headers: { "x-delivery-key": "wrong" },
        method: "POST",
      }),
      (e) => e.status === 403 && !e.message.includes("test-not-a-secret"),
    );
  } finally {
    for (const k of names)
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
  }
});
