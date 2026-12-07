# AI Trade Planner · Telegram

## User flow

Open AI Trade Planner → **PRO · Telegram**. If a PRO preview code is needed, redeem it on the site first. Select **Подключить Telegram**, open the bot, and tap **Start** in its private chat. No Telegram username/ID, trading-account key, pair or filter has to be entered by the subscriber. Disconnect on the site or with `/stop` in the bot. Telegram deliveries are limited to the signed PRO grant duration; browser login cannot extend that date. Reconnect after renewal. Do not forward a one-time link.

The shared monitor rotates through a bounded set of supported markets, not the entire exchange catalog. It uses public candle data and visible order-book quality and only reports a fresh, observed confirmation of a conditional setup. It does not execute orders, send an expiry history/backlog or guarantee the quoted prices. Risk/reward is structural and before expenses. A personal margin is not guessed; the message links to Position & Risk with prices filled in, where the user chooses risk, balance and leverage.

## Dedicated bot setup

Create a **separate** Telegram bot with [@BotFather](https://t.me/BotFather). Do not reuse a bot with a webhook for a different app or a poller. In the Market Pulse web service's **Environment** page on Render, use these runtime settings:

| Key | Value |
| --- | --- |
| `MP_PLANNER_TELEGRAM_TOKEN` | Dedicated bot token, kept secret |
| `MP_PLANNER_TELEGRAM_BOT` | Exact Telegram username without the `@` |
| `MP_PLANNER_TELEGRAM_WEBHOOK_SECRET` | Independent cryptographically random secret (letters, digits, underscore, hyphen) |
| `MP_PLANNER_TELEGRAM_PUBLIC_URL` | Public HTTPS origin only, e.g. `https://market-pulse-o3i2.onrender.com` |
| `MP_PLANNER_TELEGRAM_DB` | Optional SQLite file on storage that persists across process/container restarts; use the full file path |

Use **Save and deploy**. The service verifies the bot username and registers `POST /api/planner-telegram/webhook` with Telegram's secret-token header. It refuses to replace an existing webhook on another URL. Report unconfigured or unreachable honestly. No credentials belong in a GitHub commit or in chat. The existing legacy bot/settings are not read by this feature.

Without an explicit durable database path, subscriber links and dedup history are a preview in process memory and are lost on restart. A SQLite file on ephemeral storage does not survive a Render redeploy. Render Free can sleep and miss time-sensitive signals, so this deployment must not be sold as always available. A continuously running host and persistent storage are required for an always-on launch. Do not enable artificial uptime pings as a substitute.

## Verification

Run the Node suite for signed PRO expiry, isolated private linking and opt-out, replay/duplicate protection, webhook authorization, and fresh-confirmation-only dispatch. Test the interface and market feed without contacting users. For a real opt-in verification, start the dedicated bot from a controlled private chat and confirm connected status. Verify real delivery only on an actual fresh monitored event; absence of an event is not a failed enqueue. Independent strategy profitability has not been established.
