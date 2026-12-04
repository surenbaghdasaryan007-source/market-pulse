const { timingSafeEqual } = require("node:crypto");
let lastDelivery = 0;
const configured = () =>
  Boolean(
    process.env.TELEGRAM_BOT_TOKEN &&
      process.env.TELEGRAM_CHAT_ID &&
      process.env.ALERT_DELIVERY_KEY,
  );
async function deliver(req) {
  if (!configured())
    throw Object.assign(new Error("Telegram не настроен на сервере"), {
      status: 503,
    });
  const key = Buffer.from(String(req.headers["x-delivery-key"] || "")),
    expected = Buffer.from(process.env.ALERT_DELIVERY_KEY);
  if (key.length !== expected.length || !timingSafeEqual(key, expected))
    throw Object.assign(new Error("Неверный ключ доставки"), { status: 403 });
  if (req.method !== "POST")
    throw Object.assign(new Error("Требуется POST"), { status: 405 });
  let text = "";
  for await (const chunk of req) {
    text += chunk;
    if (Buffer.byteLength(text) > 4096)
      throw Object.assign(new Error("Слишком большой запрос"), { status: 413 });
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw Object.assign(new Error("Некорректный JSON"), { status: 400 });
  }
  if (typeof data.text !== "string" || !data.text.trim())
    throw Object.assign(new Error("Нет текста"), { status: 400 });
  if (Date.now() - lastDelivery < 60000)
    throw Object.assign(new Error("Лимит доставки 1/мин"), { status: 429 });
  lastDelivery = Date.now();
  try {
    const r = await fetch(
      `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: process.env.TELEGRAM_CHAT_ID,
          text: data.text.slice(0, 2000),
        }),
        signal: AbortSignal.timeout(10000),
      },
    );
    const d = await r.json();
    if (!r.ok || !d.ok) throw new Error();
    return { sent: true };
  } catch {
    throw Object.assign(new Error("Telegram: доставка не выполнена"), {
      status: 502,
    });
  }
}
module.exports = { configured, deliver };
