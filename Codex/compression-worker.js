"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { homedir } = require("node:os");
const { randomUUID } = require("node:crypto");
const { setTimeout: sleep } = require("node:timers/promises");
const { history, normalize, TF } = require("./chart-data");
const { scan, defaults } = require("./public/structure-core");

const POLL_MS = 60_000;
const FRESH_MS = 15 * 60_000;
const MIN_BARS = defaults.atr + defaults.compressionBars + 1;

function config(env, dryRun = false) {
  const exchange = (env.MP_ALERT_EXCHANGE || "kraken").toLowerCase();
  const symbol = (env.MP_ALERT_SYMBOL || (exchange === "kraken" ? "BTCUSD" : "BTCUSDT")).toUpperCase();
  const timeframe = env.MP_ALERT_TIMEFRAME || "4H";
  const token = env.TELEGRAM_BOT_TOKEN;
  const chatId = env.TELEGRAM_CHAT_ID;
  if (!["kraken", "binance", "bybit"].includes(exchange) ||
      !/^[A-Z0-9]{2,16}(USD|USDT)$/.test(symbol) ||
      !symbol.endsWith(exchange === "kraken" ? "USD" : "USDT") ||
      !["15m", "30m", "1H", "4H"].includes(timeframe)) {
    throw new Error("Неподдерживаемая биржа, spot-пара или таймфрейм.");
  }
  if (!dryRun && (!/^\d+:[A-Za-z0-9_-]+$/.test(token || "") || !/^-?\d+$/.test(chatId || ""))) {
    throw new Error("Задайте TELEGRAM_BOT_TOKEN и числовой TELEGRAM_CHAT_ID в окружении воркера.");
  }
  return {
    exchange, symbol, timeframe, token, chatId,
    seconds: TF[timeframe] * 60,
    file: path.resolve(env.MP_ALERT_STATE_FILE || path.join(homedir(), ".market-pulse-alerts", "compression.json")),
  };
}

function latestCompression(candles, seconds, now) {
  const closed = normalize(candles).filter((c) => (c.time + seconds) * 1000 <= now);
  const latest = closed.at(-1);
  const period = seconds * 1000;
  const expectedClose = Math.floor(now / period) * period;
  if (!latest || (latest.time + seconds) * 1000 !== expectedClose) return { status: "stale" };
  if (now - expectedClose >= FRESH_MS) return { status: "outside-window" };
  // Never infer a squeeze across holes in the provider's OHLCV history.
  let first = closed.length - 1;
  while (first > 0 && closed[first].time - closed[first - 1].time === seconds) first--;
  if (closed.length - first < MIN_BARS) return { status: "insufficient-history" };
  const event = scan(closed.slice(first), { seconds, now }).events
    .find((e) => e.type === "Compression" && e.confirmedAt === latest.time);
  return { status: event ? "compression" : "no-signal", event, time: latest.time };
}

async function openState(file) {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  let saved = null;
  try {
    saved = JSON.parse(await fs.readFile(file, "utf8"));
    if (saved?.version !== 1 || typeof saved.rule !== "string" || !Number.isSafeInteger(saved.time)) {
      throw new Error("Неверное состояние.");
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw new Error("Файл состояния повреждён или недоступен; доставка остановлена.");
  }
  return {
    seen: (rule, time) => saved?.rule === rule && saved.time >= time,
    async mark(rule, time) {
      // Remember in memory immediately if disk goes offline after accepted delivery.
      saved = { version: 1, rule, time };
      const temp = file + "." + randomUUID() + ".tmp";
      try {
        await fs.writeFile(temp, JSON.stringify(saved) + "\n", { mode: 0o600, flag: "wx" });
        await fs.rename(temp, file);
      } catch {
        const error = new Error("Telegram принял сигнал, но отметку не удалось записать. Проверьте файл состояния.");
        error.fatal = true;
        throw error;
      } finally {
        await fs.rm(temp, { force: true }).catch(() => {});
      }
    },
  };
}

async function sendTelegram(settings, text, request = fetch) {
  try {
    const response = await request(`https://api.telegram.org/bot${settings.token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: settings.chatId, text }),
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
    });
    if (!response.ok || (await response.json()).ok !== true) throw new Error();
  } catch {
    // Fetch failures may include the URL and therefore the bot token.
    throw new Error("Telegram не подтвердил доставку.");
  }
}

async function tick(settings, { state, dryRun = false, load = history, now = Date.now, request = fetch } = {}) {
  const { exchange, symbol, timeframe, seconds } = settings;
  let data;
  try {
    data = await load(exchange, symbol, timeframe);
  } catch {
    throw new Error("Биржа не вернула свечи. Сигнал не отправлен.");
  }
  const { status, event, time } = latestCompression(data.candles, seconds, now());
  if (!event || dryRun) return { status, time };
  const rule = `${exchange}:${symbol}:${timeframe}:${settings.chatId}`;
  if (state.seen(rule, time)) return { status: "duplicate", time };
  const closesAt = new Date((time + seconds) * 1000).toISOString();
  await sendTelegram(settings, [
    `Market Pulse: компрессия · ${symbol} · ${timeframe} · ${exchange}`,
    `Диапазон: ${event.low} – ${event.high}`,
    `Закрытие свечи (UTC): ${closesAt}`,
  ].join("\n"), request);
  await state.mark(rule, time);
  return { status: "sent", time };
}

async function main(args = process.argv.slice(2), deps = {}) {
  const dryRun = args.includes("--check");
  const once = dryRun || args.includes("--once");
  if (args.some((arg) => !["--check", "--once"].includes(arg)) || new Set(args).size > 1) {
    throw new Error("Использование: node compression-worker.js [--check | --once]");
  }
  const settings = config(deps.env || process.env, dryRun);
  const state = dryRun ? null : await openState(settings.file);
  do {
    try {
      const result = await tick(settings, { ...deps, state, dryRun });
      if (once || result.status === "sent") console.log(`compression-worker: ${result.status}`);
    } catch (error) {
      if (once || error.fatal) throw error;
      console.error(`compression-worker: ${error.message}`);
    }
    if (!once) await sleep(POLL_MS);
  } while (!once);
}

if (require.main === module) main().catch((error) => {
  console.error(`compression-worker: ${error.message}`);
  process.exitCode = 1;
});

module.exports = { config, latestCompression, openState, tick, main };
