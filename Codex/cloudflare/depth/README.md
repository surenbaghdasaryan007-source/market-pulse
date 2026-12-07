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
