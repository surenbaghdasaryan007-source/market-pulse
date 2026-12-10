# Market Pulse · independent depth archive

Free Workers + D1 pilot, with no requests to wake Render. A scheduled task polls
the public order books for Hyperliquid BTC perpetual and Kraken STRK/EUR spot
once per minute, up to ten levels per side. One row per exact market and minute;
no guessed or interpolated rows. The read route returns up to six hours.
Storage is pruned hourly to about 24 hours. SQLite timestamps are UTC milliseconds.
Kraken's timestamp is the fetch observation time, not a timestamp for the full
exchange book. The bounded Worker is not a continuously streamed replay.

## Deployment

1. On the owner's Cloudflare Free account, create D1 `market-pulse-depth`:
   `npx wrangler d1 create market-pulse-depth`. Use the assigned ID in the
   Wrangler config. Do not use the all-zero local ID remotely.
2. From this directory, run
   `npx wrangler d1 migrations apply market-pulse-depth --remote`,
   then `npx wrangler secret put ARCHIVE_READ_TOKEN` with a new random value
   and `npx wrangler deploy`. Do not commit the token or put it in the browser.
3. In Render add `MP_DEPTH_CLOUD_URL` (the exact HTTPS `workers.dev` origin),
   and `MP_DEPTH_CLOUD_TOKEN` (the same read token). Keep the older collectors on
   until the pilot results establish coverage. Other markets keep their existing
   sources. Remove these two variables to roll back the reader without deleting data.
4. Check authenticated Worker reads for both markets and the production
   `/api/lab/depth-archive?venue=kraken%3Aspot&product=STRKEUR` response.
   Confirm cron-generated records in successive minute slots, and after six
   hours check the count (up to 360 per pair), latest time and maximum gap.
   Empty early windows are expected; do not claim past coverage.

## Catalog-wide rotation

The catalog refresh publishes venue-specific files on `depth-universe-data`.
It uses exchange catalogs first and the same exact production screener catalog
as a fallback. The collection Worker does not rely on Render being awake.
Apply `0002_universe.sql` to the existing D1 database before deploying.
Set `ROTATION_ENABLED=1` on the Worker and, only after verifying real rotation
writes, `MP_DEPTH_ROTATION=1` on Render. Optional `ROTATION_BATCH` controls
samples attempted per minute (default 12, bounded 36). Leave the existing
minute collection and legacy archive intact.

Pairs are visited in venue rounds, skipping completed venues until the next
round. Retention for rotating pairs uses at most eight six-hour buckets per
instrument, overwritten only by newer valid snapshots. The archive shows only
snapshots actually collected in the last 48 hours, not a 48-hour replay.
It does not imply each pair already has a sample: exchanges may deny requests,
publish no usable order book, or be temporarily offline.

### Targeted ZEC/USDT collection

With rotation enabled, Binance Spot ZECUSDT and BingX Spot ZEC-USDT use
minute slots in the existing depth table. At the default budget, two of the
twelve rotating requests are reserved for ZEC. Lower budgets of one or two
retain catalog turns. The two control markets keep their original cadence.
The Render reader accepts both the prior sparse response and the new priority
response, so the services can roll out independently. The Worker uses the same
D1 binding, cron and read token. A Render deployment alone updates only the reader.

Run `node qa/depth-six-hours.cjs` from Codex to check confirmed Cloudflare rows
for all four instruments. The maximum interval includes each edge of the window.
An unavailable archive yields an unknown count. An empty successful response
has a six-hour gap. GitHub and runtime samples are excluded.
