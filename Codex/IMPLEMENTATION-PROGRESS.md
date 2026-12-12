# Professional Terminal Upgrade — progress

Baseline: a423cf8. Existing design, main page, fonts and palette are protected. No paid APIs or real order execution. Status: TODO / IN PROGRESS / DONE / LIMITED (with explanation).

| Priority | Task | Status | Dependencies / limits |
|---|---|---|---|
| P0 | Audit routes/buttons, requests, cleanup, mobile and preservation screenshots | LIMITED | Existing 41-test suite and browser QA |
| P0 | Data Health Center and source freshness | LIMITED | Shared data-hub; distinguish connection vs event timestamps |
| P0 | Liquidation Monitor: Bybit + Binance sampled, investigate OKX | LIMITED | Official streams; partial windows, RAM retention |
| P1 | Custom Workspace: presets, DnD, size, hide/add, fullscreen, CRUD, portable backup | LIMITED | Reuse existing chart/data modules; local persistence |
| P1 | Smart Watchlist: lists, notes, levels, tags, chart, alert links, import/export | LIMITED | Real source snapshots; no fabricated missing metrics |
| P1 | Command Center: actions, context, history, safe shortcuts | LIMITED | Extend current MP.palette, preserve native Ctrl/Cmd+K |
| P1 | Position & Risk Calculator, Risk Dashboard | LIMITED | Linear/inverse formulas and paper account |
| P1 | Advanced Radar and signal history | LIMITED | Shared structure/order-flow/risk math |
| P1 | Multi-timeframe matrix and chart improvements | LIMITED | Closed HTF candles, bounded concurrency |
| P1/31 | SMC lifecycle, documented detection, canvas renderer, controls, HTF overlays, alerts | LIMITED | Reuse structure-core; causal prefix invariance; no duplicated IMB/FVG |
| P2 | Correlation Matrix, synchronized return series, comparison | LIMITED | Real OHLCV, sufficient common observations |
| P2 | Relative Strength, normalized returns and ranks | LIMITED | Same-source synchronized data; cap unavailable remains unknown |
| P2 | Sessions/DST and chart boundaries | LIMITED | IANA zones and explicit analytic intervals |
| P2 | Funding/OI heatmaps with actual periods/history coverage | LIMITED | Public providers and bounded observed history |
| P2 | Volatility Scanner: ATR/HV/ranges/volume/compression | LIMITED | Closed OHLCV |
| P3 | Replay with step/speed/seek/date/indicators/drawings/structures | LIMITED | Real history; prefix-only rendering |
| P3 | Backtest AND/OR, next-bar fills, costs, stops, metrics and equity | LIMITED | Pure simulation engine; ambiguous bars conservative |
| P3 | Paper Trading: orders, leverage, partial close, balance/journal | LIMITED | Explicit Simulation; isolated local account |
| P4 | Token Unlocks | LIMITED | Only verifiable free data; otherwise Unavailable, no invented events |
| P4 | CEX Netflow | LIMITED | Verified address labels required; restricted coverage only |
| P4 | PWA/offline/static cache/update/local backup | LIMITED | Never cache API market data as live |
| P4 | Portable settings, density, sound, localization, UX cleanup | LIMITED | No unsafe unauthenticated cloud storage |
| Final | Unit/browser/real API/performance/screenshots, commits, GitHub/Render, report | IN PROGRESS | Measure and report actual results |

## Tests / changed files / limitations

Initial audit: existing shared OHLCV pool, 24 capped upstream streams, 50 SSE clients, 900 L2 snapshots and 12000 events. Existing SMC uses infinite price lines and lacks zone mitigation. Settings contains inactive homepage-widget preferences. Only five liquid assets are in the analytical universe. These will be extended without replacing the site shell.

Stage log will be appended per completed stage. All unimplemented or externally blocked requirements stay visible here rather than being labelled complete.

### P0.1 — shared source health and liquidation coverage

Added bounded live-source diagnostics, memory/consumer counts, reconnect/gap fields, Binance forceOrder normalization and explicit sampled coverage. Existing Bybit bankruptcy price semantics retained. Data Health is a real route over the shared hub, not a second collector. OKX documentation returned 403 and its liquidation stream remains Unavailable; no inferred events. Official Bybit and LWC 4.2 references retrieved; Render Free confirms 15-minute idle spin-down and ephemeral filesystem. Existing mathematical/browser regression checks are retained.

### P0.2 / P1 foundation — source diagnostics, risk, workspace and watchlists

Added real HTTP source health (bounded 32 endpoint records, success/error/latency without wallet addresses), fixed Binance exchange labels in the liquidation tape, and deduplicated simultaneous script loading. Added linear/inverse risk sizing including two-sided fees/slippage, approximate isolated liquidation and saved risk limits. Workspace supports eight named presets, multiple local layouts, drag/drop plus keyboard ordering, widget resizing/width, hide/restore/add/remove, fullscreen and validated JSON backup. Presets are starting layouts over chart/volatility/derivatives widgets, not complete copies of every analytical section. Watchlists support multiple lists, notes, levels, tags, sorting, mini-charts, favorite import and validated portable backups (five-asset coverage).

Validation: 44 baseline + risk/correlation/DST tests passed; headless Chromium visited risk, workspace, watchlists and seven analytics/chart routes with no page errors. Workspace hide/restore and asset changes passed. 390px mobile workspace has no horizontal overflow. Source-health changes require final server restart verification. Screenshots: `/workspace/shared/market-pulse-pro/`.

Risk limitations: model lot step, MMR 0.5%, no exchange margin tiers/cross-margin. Open risk dashboard reads the local paper account; its planned full risk compliance history is not complete. Workspace does not embed full Order Flow/Smart Money pages: it links to them and can show SMC chart overlay. Watchlist liquidation sorting is deliberately absent without adequate historical coverage. Cloud sync/auth are not implemented; private records remain local.

### P1/31 — causal Smart Money chart layer

Replaced infinite SMC price lines with a bounded canvas overlay tied to LWC time/price coordinates. Exact zone rectangles, finite BOS/CHoCH/MSS endpoints, fill percentage, retests, invalidation/expiry and tooltips now share the existing detector. OB requires displacement context; equal levels use max(ATR tolerance, tick size); FVG has an ATR noise floor. BPR uses exact overlap of opposite confirmed gaps. Added six presets, per-type toggles, hide-filled, saved opacity/OB color, one on-demand higher-timeframe overlay using closed candles only, PNG export and chart-click entry/stop/take transfer to calculator. Renderer caps objects at 40, avoids overlapping labels, renders at most once per animation frame and releases observers/RAF.

Validation: 49 tests passed including exact controlled bullish FVG boundaries, partial/full fill, inversion, immutable prefix timestamps, closed candles and displaced OB rules; headless chart/SMC controls passed without JS errors. Additional requested SMC concepts (external/internal hierarchy, mitigation blocks, OTE, killzones, trendline liquidity), per-lifecycle Telegram alerts and multiple simultaneous HTF selection remain TODO. Compression currently uses bounded rectangles rather than fitted trendlines. No claim of a completed full ICT engine.

### P2 — real-data analytics

Added correlation (aligned log returns, gap rejection, six periods), common-window relative-strength ranks (not RSI), ATR/HV/relative-volume scanner, DST-aware session OHLCV and breakout/sweep tables, nine-interval closed-candle structure/RSI/ATR matrix, and Hyperliquid funding/OI tables with normalized funding and observed history. The five-asset universe remains intentionally bounded. Manual refresh is used for expensive scans; derivatives refresh every 30s only in visible tabs.

Validation: real Kraken and Hyperliquid responses displayed in Chromium. Correlation BTC/ETH matrix populated from 167 closed hourly observations in the 7D request; pages and mobile workspace had no JS errors. No cap/market-wide benchmark weighting, rolling correlation history, exchange-wide funding comparison or funding/OI history backfill is claimed. OI horizon changes remain unknown until a sufficiently close real historical observation exists.

### P1 — Radar integration

Radar now reuses StructureCore for recent BOS/CHoCH/MSS/FVG/OB/sweep/compression events instead of inventing another algorithm. Added transparent structural score components, local bounded 300-event history and chart links that enable the selected structure type. Scan remains cached and bounded to five instruments. Existing radar unit tests passed. CVD divergence, order-book anomalies, rolling relative-strength signal alerts and all section31 lifecycle alerts remain unimplemented.

### P3 — limited, causal simulation tools

Replay reveals only a real OHLCV prefix, supports date/step/seek/1–20x/pause, existing indicators/drawings/structure, and isolated next-open virtual trades. Backtesting supports up to six AND/OR conditions per entry/exit, EMA/SMA/RSI/MACD/VWAP/SMC/volume rules, SL/TP/trailing, fees/slippage, next-open fills, conservative ambiguous candles, trade/equity/monthly results and JSON export. Calculations run in a dedicated Web Worker. Paper Trading uses shared real public trade ticks, market/limit/stop orders, SL/TP, leverage/margin approximation, partial close, fees, order/trade history, local balance/equity and idempotent transfer to the private journal. No exchange trading credentials or real orders.

Validation: 51 unit/integration tests passed before final route test expansion. Chromium verified real-tick fill → 50% close → full close → journal, Replay step/next-open/backward account reset, and real-history backtest. The browser test also verified shortcut safety in text inputs, palette navigation, workspace persistence, service-worker installation, offline fallback and seven mobile routes with no overflow or JS errors.

Limits: maximum 600 recent source candles; no older paginated history. Replay account is separate from foreground paper, has no SL/TP editor and no saved replay drawings/configurations. No order queue/depth/funding simulation. Backtest equity/DD is closed-trade based, open ending positions excluded, fixed quantity, not a perpetual/tier-accurate model. Paper works only while this section is open, cannot reconstruct disconnected ticks, and account is anchored to one exchange to avoid mixing quote units. No server sync.

### P1/P4 — chart tools, Command Center and portable application

Added verticals, rays, rectangles, Fibonacci, endpoint editing, magnet OHLC, Undo/Redo, existing drawing autosave and PNG overlay export. Fast two-anchor clicks use native pointer-up to avoid coalesced double-clicks. Fixed a tooltip scope error found by browser hover testing. Command Center extends the native palette with sections, five assets, intervals, exchanges, indicators and workspaces. Custom single-key shortcuts skip input fields and open dialogs. Replaced ineffective homepage-widget settings with actual workspace links, table density, shortcuts, validated setting backup and command history. Added manifest, original-brand PNG icons, opt-in update activation and offline fallback. No API/market-data response is cached as Live. Main `styles.css`, `ui.js`, `app.js`, `index.html`, `news.js` and `liquidity.js` are byte-identical to baseline.

Validation: browser verified new drawing tools, Undo/Redo, magnet, persistence, HTF closed-candle overlay, risk-level picking and PNG download without page errors. Primary-chart endpoint editing is two clicks (select an existing anchor within 16px, then a new location); it does not yet have draggable handles or individual delete menus. Long/Short position drawing, chart templates, session/liquidation overlays and configurable indicator periods remain TODO. PWA's offline capability is intentionally an informative fallback, not an offline trading terminal. Full RU/EN localization, sound controls and safe cloud sync remain TODO.

### Release validation checkpoint

Final expanded Node suite: **52 passed / 0 failed**, 4.94s in Cloud. Backtest of 600 real Kraken candles: **37ms in Web Worker** in Chromium. Existing regression passed desktop light/dark Radar, live own chart + RSI, **8 charts sharing one pooled feed**, journal CRUD, alert/pause and preserved original liquidity venue controls with observed real L2 history. The first full mobile pass timed out on a page load at Whale Tracker; the test is being rerun with DOM-ready navigation so optional external loading does not block route verification. New simulation/command/persistence/offline suite passed seven mobile routes, no horizontal viewport overflow and no page errors. No long-duration memory soak or full financial-model certification is claimed.

Not shipped as empty navigation: Token Unlocks and CEX Netflow. Verified unlock schedules / reliable free exchange-address labels and history have not been implemented. Remaining advanced requirements are listed explicitly above (600-candle history, partial SMC concepts/alerts, multi-exchange historical derivatives, daily risk-rule history, complete indicator templates/periods, localization/sound/cloud sync). This release is a functional expansion with these limits, not completion of all 31 specification sections.

### P0 final regression fix — multiplexed SSE

The repeated mobile test exposed a real HTTP/1 connection starvation bug: 10 liquidation SSE requests exceeded the browser's per-origin connection limit and blocked the next page navigation. Fixed with one validated multiplexed SSE per page, reference-counted logical channels, bounded/deduplicated 24h/12000-event client history, full retained initial snapshots, visible-tab pause and pagehide cleanup. Legacy single-stream endpoint remains compatible. Restoring a workbench page from bfcache reloads its released subscriptions instead of leaving a stale tool.

Validation: **53 tests passed / 0 failed (2.75s)**. Real Chromium test opened ten liquidation channels and navigated to Whale Tracker three times: **645 / 490 / 335ms**, no JS errors. Server snapshot: **73MB RSS, 1 SSE client, 12 retained upstream records, 10 consumers**; this is a measured snapshot, not a memory-soak guarantee. Mobile regression now passed **all 15 existing routes**, plus drawer/palette and no viewport overflow. Earlier navigation timeout is resolved, not waived. New simulation/mobile checks are rerun against the multiplexed transport before merging PR #9.

## Changed files against baseline a423cf8

```text
Codex/IMPLEMENTATION-PROGRESS.md
Codex/UPGRADE-REPORT.md
Codex/chart-data.js
Codex/data-hub.js
Codex/public/app-icon-192.png
Codex/public/app-icon-512.png
Codex/public/backtest-worker.js
Codex/public/chart-engine.js
Codex/public/charts.js
Codex/public/data-client.js
Codex/public/manifest.webmanifest
Codex/public/modules/backtest.js
Codex/public/modules/correlation.js
Codex/public/modules/data-health.js
Codex/public/modules/derivative-map.js
Codex/public/modules/funding.js
Codex/public/modules/liquidations.js
Codex/public/modules/multi-timeframe.js
Codex/public/modules/open-interest.js
Codex/public/modules/paper.js
Codex/public/modules/pro-shared.js
Codex/public/modules/radar.js
Codex/public/modules/replay.js
Codex/public/modules/risk.js
Codex/public/modules/sessions.js
Codex/public/modules/settings.js
Codex/public/modules/strength.js
Codex/public/modules/volatility.js
Codex/public/modules/watchlists.js
Codex/public/modules/workspace.js
Codex/public/navigation.js
Codex/public/offline.html
Codex/public/pro-core.js
Codex/public/pro-runtime.js
Codex/public/restored-nav.js
Codex/public/restored-tools.css
Codex/public/simulation-core.js
Codex/public/structure-core.js
Codex/public/sw.js
Codex/public/workbench.js
Codex/qa/chart-tools.cjs
Codex/qa/pro-upgrade.cjs
Codex/qa/restore-design.cjs
Codex/qa/simulation-check.cjs
Codex/qa/stream-navigation.cjs
Codex/radar-service.js
Codex/server.js
Codex/source-health.js
Codex/test/data-client.test.js
Codex/test/pro.test.js
Codex/test/restoration.test.js
Codex/test/simulation.test.js
Codex/test/structure.test.js
```

Transport rerun: Replay/paper/journal/backtest, shortcut/persistence/offline and seven new mobile routes also passed against multiplexed SSE without JS errors.

## Follow-up release — remaining functions, 2026-12-05

Baseline for this continuation: `9314ea6` (PR #9, already online). Current design and original homepage files remain protected.

### Historical data, Token Unlocks and CEX Netflow

Implemented bounded backwards pagination for Binance/Bybit spot OHLCV: up to 5000 closed candles, deduplication, explicit gaps/limits/partial coverage, shared caches and fixed exchange endpoints. Replay and Backtesting accept UTC date ranges; backtests remain in a Worker. Main native chart can prepend 600 older candles at a time and retain up to 5000 while live bars continue. Kraken's actual limited recent OHLC window is explicitly retained, without fake backfill.

Added two functional navigation sections. **Token Unlocks** verifies the official Aptos Foundation allocation/vesting document and derives a monthly scheduled model for APT, including historical years and future months through 2032, recipient filters and CSV. Exact dates are explicitly unknown; it is not a report of actual on-chain releases. Optional current CoinGecko price/circulating supply remains unknown when unavailable. The generic emissions API returned 402 (paid), and was not connected.

**CEX Netflow** resolves BTC addresses dynamically from Binance's official PoR API and loads actual Bitcoin transactions from mempool.space. It displays observed in/out/net flow, history, fees, pending state and CSV for one selected address. Internal transfers within the known set are separated; mixed inputs and pre-label ownership are unknown/excluded, not zero-filled. Counterparties outside the known set can still be other unpublished exchange wallets. This is explicitly partial address monitoring, not total exchange netflow.

Validation: real public API requests returned 5000 historical candles across nine pages with zero timestamp gaps, 24 planned APT category rows for 2027 with current market fields, and 50 observed Bitcoin transaction records. Browser verified date-range Replay/Backtesting, main-chart backfill, both new sections, filters/CSV controls and mobile layout. Unit tests cover pagination/no fabrication, future-date rejection, limited Kraken coverage, vesting conservation/source-change guard and internal/ambiguous flow classification.

### SMC, sessions, lifecycle alerts and sound

Expanded the existing detector with BSL/SSL, OTE (62–79%), Equilibrium, displacement and fully observed previous UTC day/week high/low. Previous-period levels are only created after the complete period is available; old level sets expire when the next period replaces them. Liquidity violations are observations of price, not claims about executed orders.

Compression now requires converging fitted upper/lower boundaries enclosing closed candles, range bounded by prior ATR, and a documented contraction threshold. Chart renders both fitted lines; a later closed-bar escape produces a separate Compression Breakout. Added silent-baseline, deduplicated lifecycle evaluation for new MSS/OB, FVG return/fill, OB return, zone fill, structure invalidation and compression breakouts, routed through existing site/browser/Telegram delivery. Telegram credentials are still not configured or published.

Chart supports multiple manually loaded higher-timeframe overlays in the same window, closed candles only. Added optional session overlays on ≤1H charts with IANA/DST and partial-window labels. Session calculations now support intraday candle granularity correctly and reject candles too coarse to attribute to a session. Added opt-in Web Audio notification sound, volume and an actual sound test in Settings.

Validation: 61 tests passed before the added session-granularity case; exact previous-day boundaries, lifecycle silence/deduplication, converging boundaries, source-change guards, flow ambiguity and historical causality have targeted tests. Chromium passed APT/BTC pages, real 5000-candle backfill, 1500-candle historical backtest (21ms Worker in that run), replay, native chart prepend, two HTFs, SMC alert controls, sound opt-in and four mobile routes without page errors. Main authored style/UI/homepage files remain unchanged.

Still outstanding: the complete ICT taxonomy (internal/external hierarchy, mitigation/inducement/etc.), full RU/EN localization, authenticated cloud sync, full exchange-wide netflow, multi-project verified unlock coverage, exchange-wide historical funding/OI aggregation and full replay/paper unification. These are not declared completed by this follow-up release. Kraken old history and region-blocked exchange APIs remain external limits, not fabricated fallbacks.

### Follow-up validation checkpoint

Expanded suite: **62 passed / 0 failed (5.1s)**. Authored main/style/UI files remain byte-identical to prior published baseline. Browser rerun includes CSV downloads and actual running Web Audio state, not just visible buttons. Verified-model calendar and restricted Bitcoin flow have explicit coverage limitations. This continuation's summary is in `FOLLOW-UP-REPORT.md`.

### Production source recovery

PR #10 deployed successfully (`f2441c9`), but production verification found Aptos Foundation HTTP 429 from Render. Binance PoR + Bitcoin explorer returned HTTP 200. Added an auditable official-document fact snapshot (captured 2026-12-05 10:53 UTC, SHA-256 retained) for temporary fetch failures only. The calendar displays **STALE**, original verification time and the HTTP error. No market quote is fabricated; market fields keep separate freshness. A successful response with changed allocation/vesting rules still blocks the model; snapshot older than 30 days is rejected. Source checks and market fields are cached separately across year filters to reduce requests.

Validation: **63 tests pass**, including blocked source, changed document and expired snapshot. Chromium with only the official-document HTTP429 simulated verified STALE text, year switching, CSV and mobile without mocking market/explorer values. Remaining production flow and native historical chart checks are repeated after the recovery deploy.

### Active altcoins in the homepage screener · 2026-12-05

Added ZEC, ALGO, XMR, STRK and VVV to the existing Kraken USD ticker batch, favorites, market map and screener search. The shareable Active Altcoins filter sorts by current USD turnover and opens each market on its native Kraken chart. Selection metrics are dated separately from live prices. Compared 336 aligned hourly log returns ending at 12:00 UTC against BTC. Required absolute Pearson correlation ≤0.55, sample volatility ≥1.5× BTC and rolling 24-hour USD turnover ≥$5M among additional Kraken spot crypto pairs. Selection is a fixed cohort. Local validation passed 63 tests and qa/active-alts.cjs at 1440px and 390px, including actual quotes, OHLC, filters, persistence and chart navigation.

### Algo Radar P0 — instrument catalog
Added exchange-qualified spot and perpetual instrument adapters. Markets cache separately from quotes (15 minutes / 60 seconds), errors have retry backoff, missing quotes remain null. Bybit linear products paginate. No deduplication across venues on the basis of ticker spelling. Both zadescoxp repositories advertise Apache-2.0. Reviewed their CVD/footprint and microstructure descriptions; the detectors here are independent implementations. Depth Radar is optional and no external service credentials are used.

### Algo Radar P1–P2 — shared monitoring
Added on-demand venue-wide ticker ranking and an activity shortlist of up to 100 products per requested market. Deep collectors share one upstream WebSocket per venue/market, up to three groups of eight instruments. Rank-band hysteresis, pin priority, retry backoff, idle cleanup and reduced depth at high RSS bound the workload. Detectors process exchange timestamps and aggressor-side executions, suppress duplicate/aggregated cadence evidence, and reset after reconnect. Kraken book deltas reuse the existing checksum-validated builder. Other supported books are complete top-of-book snapshots; there is no queue-level attribution.

### Algo Radar P3 — terminal entry points
The catalog links exact exchange/product identifiers to the native chart, SMC, Order Flow, MTF, Sessions, Replay and Backtesting. Replay/backtest use the actual available recent window. The main chart loads the selected market's OHLCV, has per-pattern visibility controls, and overlays observed zones and execution points. Order Flow labels REST tape windows explicitly and reads the same product's public depth separately. A separate, address-scoped Hyperliquid viewer reads TWAP states and confirmed slices.

### Algo Radar P3 — qualified charts, indicators and routing

The catalog opens the exchange's native product on Charts, Market Structure, Multi-Timeframe, Session Analytics, Order Flow, Multichart, Replay, Backtesting and Risk. An event link focuses its time window on the native chart. Algo overlays have independent visibility controls. Alert rules persist exact product, direction, type, cooldown and severity. Browser and Telegram delivery reuse the existing transport. Alert evaluation needs an open tab. Hyperliquid wallet TWAP states and slice fills use separate address-scoped subscriptions.

### Algo Radar P4 — measured coverage and remaining work, 2026-12-05

| Venue | Spot products | Perpetual products | Executions over public WS | WS book used by detector |
| --- | ---: | ---: | --- | --- |
| Binance | 1388 | 522 | Both; perpetual is aggregated | — |
| Bybit | 493 | 843 | Both | Top of book |
| BingX | 593 | 873 | Both | — |
| OKX | 1258 | 544 | Both; aggregated messages excluded from cadence | Top 5 |
| Gate.io | 2135 | 1038 | Both | — |
| MEXC | 1551 | 1102 | Both; cadence excluded for aggregate channels | — |
| Bitget | 3648 | 914 | Both | Top 5 |
| Kraken | 1351 | — | Spot | Checksum-validated top 10 |
| Hyperliquid | — | 179 | Primary perp DEX | L2 snapshots |

Development probes retrieved instrument lists, tickers, BTC OHLCV, a trade sample and a depth snapshot across all 16 venue/market combinations using public endpoints without credentials. The catalog snapshot contained 18,432 market listings and 7,539 distinct base symbol strings. Wrapped tokens, venue aliases and symbol collisions prevent establishing unique on-chain asset count from these strings. The MEXC spot protobuf adapter received 112 BTCUSDT reports in an additional 18-second observation. Regional access and listings can change.

The activity ranking computes 5m/15m/1h/4h/24h change, ATR%, realized volatility, relative volume, compression breakouts and relative strength to a time-aligned BTC benchmark on a rotating selection of up to 100 instruments. Three active venues can have up to eight shared deep subscriptions each. Rankings and feeds are demand driven. Filters count nominal dollar-quoted turnover. Fresh, contiguous closed candles are required for candle metrics. The OKX perpetual shortlist may estimate turnover for scheduling from base volume times price.

Validation covered 71 node tests, including replayed controlled positive patterns, reconnects, duplicates, aggregate trades, gaps, contract multipliers, protobuf decoding and synchronized closed returns. Zero of 100 seeded irregular negative sequences triggered TWAP or Slicing. Live-market precision, recall, and false positive rates for other event families have not been established. Browser checks at 1440px and 390px exercised pagination, persisted filters, favorites, export, real chart, Time & Sales, DOM, tracker, alert creation, wallet panel, ranking and the qualified multichart slot.

Local synthetic benchmark, one Node process with 1/8/16/24 instruments: 39.7k/46.4k/45.0k/41.8k executions per second. At 24 instruments, 384,000 executions took 9.19s wall time and 2.78s process CPU with 224 MiB RSS. Catalog-only process after loading all venues used 161 MiB RSS. These are separate workloads; production capacity depends on actual flow.

Remaining coverage: verified cross-venue asset identities beyond the five explicit native mappings, issuer/category metadata, complete adoption by legacy watchlists/arbitrage/AI and liquidation collectors, native WebSocket depth on every venue, normalized historical funding/OI and full pressure attribution, continuous storage, independent labeled historical validation and production sustained-load profiling. Deep analysis cannot infer parent size or participant intent. Bybit liquidation corroboration uses reported bankruptcy notional. Paused or inactive sequences are never called completed merely because trades ceased. Historical bars, rank coverage and REST/WS permissions vary by product and region. Chart replay on an exact venue product uses the recent available snapshot. Optional Telegram delivery requires server credentials and user configuration.

Code is in exchanges/, server.js, public/catalog-feed.js, public/charts*, public/chart-engine.js, public/navigation.js, public/workbench.js, public/index.html, public/alerts-runtime.js, public/modules/{algo-radar,algo-wallet,alerts,backtest,data-health,multichart,orderflow,pro-shared,replay,risk,structure}. Tests and benchmark are in test/algo.test.js and qa/algo*.cjs.

### Follow-up — subscription lifecycle

After PR #15, obsolete deep subscriptions are released when their instruments disappear from a refreshed catalog, even during the selection cooldown. Missing pins are discarded. An empty eligible selection clears detectors and disconnects the old pool instead of retaining it. Source refresh failures still retain the last catalog; this change does not treat outages as delistings. Code review only; runtime regression verification pending.

### Follow-up — production trade coverage

Production Kraken monitor received six accepted STRK executions, but the initial high-range shortlist was dominated by sparse markets. Reserve one highest-turnover eligible dollar-quoted reference instrument within the existing deep cap, after user pins. Keep the volatility shortlist for remaining slots. Surface catalog errors in monitor responses and flag unknown exact product IDs. Production Bybit REST returned HTTP 403 from Render; no proxy or substitute quotes introduced. Kraken BTC/USD exact native product ID is XXBTZUSD. Binance and OKX spot catalogs responded successfully during the check. Added a regression test for reference selection; test execution pending at commit time.

### Follow-up — deep-monitor capacity on source failures

Production recheck exposed that an empty Bybit pool (HTTP 403) consumed one of three group slots, causing Binance to be refused while Kraken and OKX were monitored. Empty pools are now released immediately, while the response retains its source error. Products without a known positive contract multiplier are excluded from deep selection and pins, not from the general catalog. Added offline-capacity and contract eligibility regression cases. Runtime and suite verification pending at commit time.

### Follow-up — L2 data integrity

Production PR #18 verified simultaneous Kraken, Binance and OKX spot deep monitoring (24 selected, 110 observed executions, zero drops/gaps in the sample); Bybit 403 no longer consumes a pool. Added numeric sequence ordering, strict finite/sorted/non-crossed book validation, book update/rejection counters and last valid book timestamp. Invalid books reset L2 evidence to avoid false refill patterns; stale snapshots are ignored. New regression cases added, not yet executed. This does not add L2 support to venues without validated book feeds.

### Follow-up — Kraken timestamp precision

PR #19 production verified 287 accepted Kraken and 135 OKX L2 updates, with 139 Kraken rejections and zero OKX rejections in the sample. Date.parse truncates submillisecond precision, a plausible contributor to repeated timestamps; exact cause distribution not yet measured. Preserve RFC3339 fractional milliseconds in Kraken trades and books. Classify rejected snapshots as invalid, repeated timestamp or out-of-order. Added regression coverage. Full suite and post-deploy counts pending. Initial production 503 cleared after application startup.

Isolated execution of the actual detector and timestamp functions passed: two 0.8 ms-separated updates accepted; one repeated, one reversed and one crossed snapshot correctly classified. Full Node suite unavailable in current runtime because GitHub DNS fails for local cloning.

### Follow-up — BingX spot L2

Added public top-10 spot snapshots to the existing multiplexed trade connection, using the documented exchange timestamp and exact product identifier. The existing L2 validator remains in force. This is sampled depth, not a reconstructed full book. Swap depth is not enabled by this change because its limited-depth payload has different timestamp semantics. Added compressed-message integration regression coverage. CI and live venue verification pending.

### Follow-up — actual BingX spot and perpetual depth messages

The live BTC-USDT spot payload differs from the documented example: some responses carry top-level `timestamp` and `lastUpdateId` instead of `data.T`, and asks arrived in descending order. Normalize the order, validate exact product and topic, and distinguish publication-time samples from snapshots with a documented book timestamp. Add public perpetual top-10 depth at 500 ms to the existing trade socket. Its top-level `ts` measures message construction, not matching time. Both publication-time variants are reported separately in Algo Radar and excluded from Iceberg evidence; no claim of a full or synchronized book. See [BingX market WebSocket reference](https://github.com/BingX-API/api-ai-skills/blob/main/skills/swap-ws-market/api-reference.md).

### Shared native pair catalog

The curated dashboard counters are not the size of the crypto market. The full list now uses the same paginated venue catalog on the overview, in chart selection and in a shared sidebar dialog. The exchange and market type are part of every instrument identity; selecting a pair does not request candles for the rest of the catalog. Counts come from current venue data. The main overview keeps its curated market indicators and macro data separately.

Exact instrument links persist across supported sections (including chart cells, individual Radar, volatility, same-venue comparisons, alerts, current L2 snapshots and perpetual funding/OI snapshots). Watchlist adds native pairs without modifying legacy saves. Unsupported analytics retain their own coverage instead of claiming exchange-wide histories or silently changing a selected market. A shared picker remains accessible there and clearly opens the native chart. Full-history L2, venue-wide historical funding/OI, and source-limited liquidation/whale analytics have not been expanded by this change.

### Full catalog selection for Liquidations and Historical Liquidity Heatmap

Both routes preserve the exact venue and product reachable from the common catalog. Qualified liquidation views validate the instrument against its venue and show Marketlight's reported USDT-derivatives statistics by base ticker, not spot-pair liquidations. Coverage is reported per window and derived from actual provider breakdown; unavailable or unreported values stay null. The legacy direct liquidation stream remains separate.

Qualified heatmaps collect validated native L2 REST snapshots on demand, up to 15 levels per side and 180 samples for each retained instrument, with a ten-second minimum sample interval, a one-hour TTL, a bounded 20-instrument cache and eight simultaneous fetches. No historic backfill or 24/7 subscription for the whole catalog is claimed. The existing streaming heatmap for its legacy inputs remains unchanged.

### Lightweight heatmap and six-hour depth archive

The heatmap coalesces drawing requests, caps drawable snapshots and pixel density, avoids resetting the canvas on every data message and reuses number formatters. Live book DOM updates are throttled. The archive is isolated from live mode, uses actual depth samples independent of browser/Render uptime, and never interpolates missing snapshots. It targets 13 initial instruments: Kraken BTC/USD, ETH/USD, SOL/USD, XRP/USD, DOGE/USD, STRK/EUR, ALGO/USD, VVV/USD; and five corresponding core Hyperliquid perps. The full catalog is still selectable, but unarchived instruments show live history only. Scheduled GitHub Actions sampling is best effort (approximately 10 minutes); coverage is labeled and only the latest six hours are read. No paid plans or exchange keys are required. A dedicated data branch receives only public order-book snapshots, not app deployments. Disable the Collect liquidity depth archive workflow to stop collection.

### Sequence-checked Gate Futures L2

Gate USDT perpetual Algo Radar now uses the public 50-level futures.obu feed alongside futures.trades on the same socket. It keeps all contiguous absolute-quantity deltas, starts only at a full snapshot, drops duplicates and resets on a missing sequence, malformed levels or a crossed book. Contract sizes are converted through the market's published multiplier; the decimal-size header avoids rounding and the microsecond timestamp header is requested. Emission to the detector is capped to one snapshot per instrument per 160 ms (12 levels per side) without dropping updates from the locally maintained book. Spot is unchanged. No claim that detected Iceberg hypotheses identify a specific trader or hidden order.

### Follow-up — terminal DOM and public live feeds

The Liquidity page now has a single ladder with exact venue/pair selection, price grouping, base/quote units, pause and recent trades. The desktop navigation entry is «Стакан». Fonts and numeral styling follow the main screener. Historical L2 remains separate; the browser requests only new samples after the first history response.

Public L2-capable adapters may push the latest valid book and tape over one shared server-to-browser stream per requested market, gated to 500 ms. It is not a zero-network-latency guarantee and not a promise of fresh exchange activity every half-second. This has independent limits of 12 instrument streams and 48 subscribers, separate from Radar's three pools and up to 24 deep subscriptions. The DOM uses labeled REST snapshots when native depth is missing, the group cap is reached, or the stream disconnects. Exchange observations are not interpolated. Local Gate Futures BTC_USDT trial: 13 live frames, median 500 ms between emissions, 12 levels each side and 28 recent trades.

### Follow-up — Gate Spot and evidence for absorption

Gate Spot uses the sequence-validated public `spot.obu` depth feed alongside trades, with a snapshot before accepting deltas and resubscription on a gap or invalid book. A short direct Gate trial with eight instrument subscriptions observed 313 book emissions and 102 trades without reconnects. The detector now requires several sequential depth observations across a defended interval and several unique individual fills at the defended price for Absorption. Sampled snapshots and aggregate fills cannot substitute; Iceberg also rejects stale and aggregate evidence. Controlled positive and negative replay is not a measurement of market-wide precision or false-positive rate.

### Follow-up — exact futures history

Qualified Funding and Open Interest views use native history where supported, limited to recent history through public APIs. Gate and Bybit support funding and OI adapters; Hyperliquid supports funding history. Gate OI applies the contract multiplier to express base units; missing public series remain unavailable. Live checks from the working environment verified Gate BTC funding/OI and Hyperliquid BTC funding. Bybit's primary host returned HTTP 403; the documented alternative global-mainnet host returned real BTC funding and OI in the development probe. The full Bybit production catalog is independently incomplete, so chart access from a full catalog is not implied.


### Follow-up — exact Arbitrage context

Selecting an exact instrument no longer redirects to Chart from Arbitrage or silently reuses BTC. It displays the native selected order book and compares only same-quote contracts from the explicit asset identity mappings, anchored to the selection. An unmapped listing can still display its native bid and ask, without pretending symbol spelling establishes cross-venue identity. The existing fees and synthetic execution estimates are not executable arbitrage.

Qualified funding alerts now use the latest public settlement, and qualified OI alerts require two contiguous hourly public observations for the selected product. Missing or outdated data do not count as zero. Existing browser-visible scheduling, local storage, cooldown, and Telegram delivery authorization are unchanged. These alerts are not a server-side 24/7 notifier.

### Follow-up — Binance Spot sampled depth

The public combined trade and top-20 depth stream delivers native Binance Spot snapshots. The exact symbol is taken from the subscription envelope, updates with duplicate or reversed sequence IDs are discarded, and missing exchange event timestamps are treated as publication-time estimates. The sample is usable for the order-book display, not for sequenced absorption/refill evidence. A direct BTC/ETH/SOL trial produced 165 checked depth snapshots and 204 trades in 9 seconds. The Binance perpetual catalog still returned HTTP 451 from the deployed region; no unofficial relay is inserted.

### Follow-up — Bybit official public catalog and qualified REST

When the primary Bybit API hostname returns HTTP 403, the documented alternative global-mainnet hostname is suitable for the same public metadata. The exact catalog, candles, current REST depth and recent-tape adapters now use that hostname. Linear instruments follow the native cursor to include later pages, deduplicate exact symbols, and fail closed on malformed or cyclic pagination. Spot does not use cursor pagination. No inference of missing instruments, provider proxy or paid API is introduced.

The same exact history view and Funding alert now support settled OKX and Bitget funding. OKX uses realized rates, not predictions; both sources must match the requested instrument. These are free recent observations, not a claim of complete all-time histories.

### Second pass — P0 sources and native adapter coverage
- Audited the supplied third-party sources and their licenses in [SOURCE-AND-LICENSE-AUDIT.md](SOURCE-AND-LICENSE-AUDIT.md). No third-party engine was copied, no paid runtime dependency added. Depth Radar is not used as a generic fallback: its checked unsupported SOL query returned BTC data.
- Data Health exposes a venue capability matrix, distinguishing implemented REST/WS methods, live-cache observations, stale/blocked data and unchecked markets without opening connections merely to paint the table.
- Binance Spot now builds a local L2 book from its public REST seed and buffered native WS diffs, validates sequence continuity and resets after a gap. Sampled top-20 remains a labeled fallback, not Iceberg evidence. Tested over three public Spot market feeds. MEXC public WS failed the connectivity checks on both official hosts; qualified REST remains separate. Binance Futures and Bybit production regional limits are not masked.

### Second pass — P1 measured categories
The shared catalog can filter by verified listing date (30 days), 24-hour high–low range (8% or more for non-BTC), 24-hour move (absolute 5% or more), 24-hour nominal USD/USDT/USDC turnover, and measured wide spread (25 basis points or more). Presets of 100k/500k/1m/5m apply only to those quote units; no conversion or stablecoin parity assumption is used to compare trades. Stale quotes cannot satisfy measured filters. With filters off there is no artificial reduction in catalog count. Industry labels (AI, DeFi, gaming, RWA, and chain tiers) still require verified asset identities; they are not inferred by ticker.

### Second pass — P2 cadence evidence
TWAP and Order Slicing now reject markedly repeating residual cadence bursts when enough direct fills are observed, handle small natural jitter, constrain the estimated average interval to 1 second–5 minutes, and avoid linking same-lane batches, exchange aggregates and missing trade IDs into consistent child-order chains. New controlled negatives and positives pass. The original 100 irregular control sets still produced zero TWAP/Slicing detections; live-market precision and recall remain unmeasured.

### Second pass — P3 exact instrument context
AI Intelligence uses native closed candles and available order-book observations from the selected venue/product, with separate freshness and coverage notes. It does not fall back to BTC, copy another venue's OI or imply a trade recommendation. Whale Tracker displays anonymous executed trades from the exact market; public address lookup is available only for verified Hyperliquid contracts and uses sampled recent executions. Centralized market trades are never attributed to named wallets.

### Second pass — P4 validation
- Public tape replay (`node qa/algo-native-replay.cjs`): Kraken 200/200, Gate Futures 100/100, Binance Spot 200/200 accepted public executions. These short samples had no detected events, no ground-truth labels and cannot establish false-positive rate or missed events.
- Native Binance Spot parity: 373 reconstructed books matched Binance's separate partial-depth stream on identical final sequence IDs (BTC/ETH/SOL, all 20 prices and quantities on both sides, short direct test). This checks book reconstruction, not detector precision.
- Local controlled CPU test with 1/8/16/24 simultaneous detectors, no sockets: at 24, 384,000 synthetic executions in 2.67 s wall / 2.78 s process CPU, 227 MiB RSS. Existing deep production cap remains 24; this is not a server-wide throughput or uptime guarantee. Remaining: independently labeled market events, sustained production-load trial, full per-pair histories and industry metadata.

### Algo Radar pair selection and missing-source explanation
The Events and Active Algorithms search offers exact catalog contracts for explicit monitoring. For example, BingX Futures lists ZEC-USDT, not ZECUSD; the latter query offers the USDT contract and does not substitute a quote without a click. Selecting the contract requests its exact priority subscription. The interface distinguishes trade activity, missing/stale subscriptions, no detected events and BingX Futures L2 snapshots that cannot substantiate Iceberg/Absorption evidence.

### Live tape in Algo Radar
- The exact subscribed instrument exposes a bounded last-12 public WebSocket tape, using only detector-accepted trades from the same pooled stream. No extra upstream connection, backfill, or persistent storage.
- The tape remains visible when an event filter finds no signal. Empty states explain what was filtered; resetting event filters keeps the target pair. Pattern links preserve the selected filter on reload.

### Межбиржевой объём: Binance Spot → BingX
- A separate scanner shows Binance Spot one-minute executed quote turnover (USDT), relative to the preceding 20 full minutes, aggressor buy share, and same-minute closing returns on BingX Spot and USDT Perpetuals when available. Forming volume is observed, never extrapolated. Comparison does not infer causation, future returns or capital inflow.
- Dynamic exact-symbol USDT catalogue, 12 by liquidity plus 6 by 24h absolute movement, up to four additional shared pins, at most five pairs read every eight seconds. Public REST only, no credentials, cached catalogue, shared lease and temporary source backoff. Scan runs on demand, not as a 24/7 alert service.
- Search, pinned pair, spike filter, direct native charts, session alert and 30-minute bounded in-memory event log. The intended paid differentiators are watchlist-specific persistent alerts and longer replay with an honest measured outcome timeline; billing is not enabled.
- BingX Spot recent one-minute candles use the documented v2 public path; the historic path intermittently returned older or empty data for present windows. Scanner-pair requests are staggered at least 1.1 seconds per source, following the [BingX spot API reference](https://github.com/BingX-API/api-ai-skills/blob/main/skills/spot-market/api-reference.md).

### Market Pulse Pro public preview
- Added a guided path with the current site components: find a volume spike, check the estimated cost of opening and immediately unwinding a position on the visible book, then review how BingX moved after the actual detection. No order submission, premium access claims or checkout.
- Trade check uses the exact public quote- or USDT perpetual-market book, sweeps both sides for the same base quantity, uses the user's explicit fee and declines unsafe or incomplete estimates. This is separate from the existing manual Position & Risk model.
- Volume spike review computes +1/+5/+15-minute changes from the first new minute after first observation, only on exact BingX instruments and continuous closed bars. Reuses the scanner, shows pending or unavailable windows, is not a trade result, and is limited to the on-demand in-memory journal.
- Research and pilot criteria are in PRO-PRODUCT-RESEARCH.md. The product hypothesis remains untested with paying users.

### Choose any integrated exchange on either side of the volume bridge
- Two independent source/reaction selectors cover Binance, Bybit, BingX, OKX, Gate.io, MEXC, Bitget, Kraken and Hyperliquid (16 integrated market types). Spot and perpetual contracts are distinct. The selected direction survives refresh and can be shared in a URL.
- Each row uses two exact venue symbols from current catalogues. Same stable quote is preferred; if matched on USD/USDT/USDC, both quote currencies stay visible and volumes are never pooled or compared as absolute values across currencies. Missing, unclosed, stale and unavailable data display different states.
- Compare the target's movement and its own relative volume, independent of the source ratio; aggressor data is shown only where reported. Click through to the originating trade tape (not pending orders), both charts, and the exact target's cost check.
- Observed events and review windows are scoped to the chosen direction; a prior journal is never treated as evidence for a different exchange pair. The bounded shared sampler replaces none of the other terminal streams. Not every venue exposes all candle fields or grants public access in every environment.

### Simpler Market Pulse, quiet SMC overlays and educational scenario preview
- Market picker groups Spot/Futures by exchange. Mobile defaults to pair and price, with change/turnover one toggle away and resettable category filters. Recent identical, successful catalogue requests are reused for 12 seconds on the same page; failed results are not cached. Each result page is painted as one batch. Overview requests quotes first, giving them a head start before news and derivatives.
- Smart Money overlays keep existing settings and detections. Lower-opacity zones, thin strokes and less crowded labels are shared by the main chart and Smart Money Scanner, with detailed names still available on hover.
- Trade Scenarios uses public exact-market 15m/1H OHLCV and analyzes only the latest closed candle plus 20 contiguous previous ones: directional prior-range breakout, directional trend and at least 1.5× median volume. It abstains on data gaps, stale data, unsupported declines on Spot and already-extended moves. Levels describe a hypothetical retest, invalidation, and illustrative 2R before costs; not an order, probability or forecast.
- BingX Spot 15m and 1H now use the verified public recent candle endpoint. Free preview linked from Market Pulse Pro; no checkout, account credentials or third-party paid API. There is no verified historical edge or profit guarantee.

### AI Trade Planner delivery checkpoints
- **P0:** Audited existing Smart Money scanner, exact-market candle adapters, public tape/depth, passive Algo Radar, risk calculator and Backtesting. No new paid API or private exchange credentials.
- **P1:** Deterministic conditional entries/invalidations with multi-timeframe checks, close-only evidence, structural targets and minimum R/R. Initial rules cover range, structure/retest, zone rejection, compression and sweep/MSS when exact evidence exists. Missing data is explicit.
- **P2:** Free beginner and server-authorized technical views; exact handoff to Market Pulse Chart, Order Flow, Algo Radar, Smart Money and Position & Risk. Chart uses snapshot marks on real candles without replacing SMC preferences.
- **P3:** PRO provenance for direct public tape, L2, relative BTC, funding/OI and passive Algo events. Fresh exact Flow/Algo may influence the evidence score; no CVD or liquidation series assumed. Score is not probability.
- **P4:** Bounded PRO shortlist and deduplicated, immutable session tracker; browser notices are opt-in and page-visible only. Explicit freshness, specs and liquidity gates; no always-on alert claim.
- **P5:** Protected historical check with chronological holdout, conservative ambiguity policy, after-cost statistics where data suffices and an isolated bounded worker. Signed PRO codes; no checkout, fake win rate or automatic orders. See AI-TRADE-PLANNER.md for operating details and remaining limitations.

### Multi-strategy Trade Planner and simpler position sizing
- The legacy one-rule page now forwards exact market links to the unified planner. Five strategy families run in free and PRO; separate diagnostics distinguish absent patterns, missing input, and observed patterns that still fail confirmation or structural R/R. No fabricated signals.
- Position sizing uses balance, maximum risk, entry, stop and optional target, plus leverage only for linear futures. Rounds down when the native lot size is confirmed, shows gross estimates, and does not invent commission, slippage or a liquidation price.
- PRO historical checks show gross results and keep the conservative replay assumptions. No rate overrides are required in the UI; the exact-market scanner shows confirmed data coverage and setup levels.
- Exact Gate perpetual contract statistics now add fresh open interest and 5-minute observed liquidations with units from the exchange. Missing or stale readings on other venues remain distinct from a measured zero.
- One of the three input jobs is reserved for direct analysis; scanner jobs queue briefly and share requests with matching direct analysis.

### PRO first: opt-in Telegram monitoring
- PRO opens on Telegram linking; manual analysis, scanner and historical tools remain available in a collapsed section. A dedicated bot receives only one-time private chat links and supports disconnect.
- Shared bounded monitoring sends only after an independently closed confirmation, not on candidate detection. Optional durable dedup. No automatic orders, invented margin or delivery promise while free hosting sleeps. See PLANNER-TELEGRAM.md.

### Lightweight first load, catalogue rankings and more liquidity observations
- Lower overview widgets wait until the visitor approaches the derivatives or calendar/news panels. Their automatic refresh also pauses offscreen. Same controlled 390px run: 4 overview API requests before scrolling on the prior release, 1 on this release. Scrolling still loads all three panels.
- Public static files share bounded in-process reads and gzip output; asset-only ETags allow 304 responses with no repeated body. No change to API cache or market-data freshness. Verified repeated app.js returned 304 with 0 body bytes instead of the gzip response (~15.6 kB).
- Market ranking adds pagination across exact native instruments, minimum verified 24h turnover presets, ticker-only sort and shared bounded candle metrics including relative volume/BTC comparison where data supports it. Missing observations are not zero.
- The six-hour depth view combines retained GitHub batches with validated live-server samples while the process is awake. It labels coverage and missing intervals, does not synthesize history, and does not claim that temporary observations survive restart.

### Cloudflare depth archive pilot
- Code: Workers Cron + D1 for exact Hyperliquid BTC perpetual and Kraken STRK/EUR
  spot, minute sampling and bounded retention. Render merges optional Cloudflare
  history with the existing GitHub/runtime sources, with source labels in the UI
  and CSV and no fabricated points.
- Deployment gate: owner's Cloudflare Free account, remote D1 migration and read
  token. No production cadence claimed until both markets have been observed.

### Exact catalog depth rotation (phase 2)
- Refreshes a distinct manifest for each venue/market from the same public
  catalog adapters as the screener. Manifests contain exact native IDs; an
  unavailable catalog preserves its last verified manifest, never an empty list.
- The optional Cloudflare rotation processes bounded batches, resumes from a
  persistent cursor, and stores fresh real order books only. The BTC Hyperliquid
  and Kraken STRK/EUR minute pilots retain their schedule; the previous GitHub
  and runtime archives remain fallback sources.
- The rotating archive can expose up to 48 hours of sparse observations; it
  does not imply minute history or continuous replay. Full coverage depends on
  both public catalog and book availability. Measure attempts, samples, maximum
  gaps and D1 quotas before increasing the batch size.

### Volume Bridge — two-way volatile-altcoin lens
The connector ranks common stable-quote listings using bulk ticker ranges and short observed price changes relative to BTC where available. Both markets must have at least 100k 24h quote turnover (estimated only when an adapter explicitly provides base turnover); reported spreads above 40 bps are excluded. BTC, ETH, XRP, DOGE and TRX are omitted from automatic picks but remain searchable. Up to 12 rotating shortlist members plus two pinned pairs get exact native minute bars. A rising impulse needs +0.8% on the minute, 3× the prior 20 closed minutes and at least 25k quote turnover or indicative equivalent. The opposite side is aligned to the same closed minute; unavailable volume is not a quiet market. No inference of account, position, transfers, intent or same-minute first mover. The old directed API remains compatible; UI uses two-way mode.

### Market Pulse Pro — проверка стоимости сделки на двух биржах
На той же паре из межбиржевого объёма теперь можно сравнить спред, проскальзывание и модель издержек входа и немедленного выхода по публичным стаканам двух бирж. Номинал одинаковый, комиссии задаются отдельно; разные валюты или типы рынков, отсутствующие, старые, неполные и существенно разнесённые во времени снимки не ранжируются. Реальные сделки и оплата подписки не подключались.

### Закрытая бета · декабрь 2026
- Стартовая версия f9c607e. Рисунки и разметка — PR #54, путь от главной до точных стаканов — #53, серверный вход и выход — #52. Рисунки хранятся на устройстве. Серверные коды подписываются для отдельных участников. Бета без списаний.
- Chromium, сенсорная эмуляция 390 px и десктоп 1440 px: перенос конца и объекта, стили, блокировка, удаление, отмена/повтор, восстановление после перезагрузки. Старый рисунок остался на месте после смены интервала, панорамирования и возврата на рынок. Сценарий ZEC открыл Binance Spot ZECUSDT и BingX Spot ZEC-USDT и завершил расчёт по обоим стаканам.
- Медиана пяти локальных холодных браузерных загрузок при 390 px, DOMContentLoaded: главная 138 → 140 мс, график 85 → 101 мс, межбиржевой сканер 78 → 90 мс. Это время готовности документа, без ожидания площадок. Сорок движений указателя вызвали 80 → 0 записей размеров canvas разметки. Маршрут Pro → поиск ZEC → расчёт по живым стаканам: один прогон 5,2 → 5,1 с. Реальный телефон и пробуждение спящего Render отдельно не измерены.
- Два тестовых приглашения сохранили доступ после перезапуска процесса с прежним секретом. Проверены анонимный отказ, выход, три состояния сканера и автоматическое восстановление после возврата сети. Платёжный провайдер не выбран. Набор участников не начат; протокол в qa/beta-cohort.md.

### Исполнения за время перерыва
Whale Tracker, Time & Sales, стакан и лента выбранного инструмента Algo Radar показывают интервал между последней подтверждённой работой сервера и запуском/возобновлением процесса. Фильтр суммы применяется ко всем восстановленным строкам точного рынка. Заявки стакана, ликвидации, сигналы и позиции кошельков по сделкам задним числом не строятся.

Kraken, Binance и MEXC Spot (агрегированные исполнения), Gate, OKX и Bitget используют страницы публичной истории. BingX Swap проверяет перекрытие страниц; при отсутствии продолжения показывает неполное покрытие. Остальные подключения берут доступный хвост публичной ленты. Ошибка источника, лимит диска или неполный ответ не означают, что сделок не было.

Зафиксированные страницы и курсор записываются одной транзакцией SQLite (Node 22.13+). Путь можно задать через MP_TRADE_RECOVERY_DB. Временный диск Render может быть очищен. В уже существующем четырёхчасовом сборе публичного каталога на ветке depth-universe-data дополнительно сохраняются только время старта и отметка работы сервера. При потере локальной базы последняя доступная внешняя отметка даёт более широкий интервал; восстановление снова зависит от биржи. При запуске сервер ставит в очередь основные рынки и последние известные локально инструменты. Остальные точные пары добавляются при открытии существующей ленты. Сторонние аккаунты, аккаунты бирж и платные ресурсы не требуются.

### «Мои рынки» и отдельный разбор

Главная → «Найти объём» проверяет выбранную пару за час и передаёт точные инструменты в Trade Check. Расширенный поиск остаётся в межбиржевом скринере. Поддерживаемые в быстром маршруте пары к USDT — ZEC, BTC и ETH на Binance Spot и BingX Spot. Архив за сутки загружается при открытии «Моих рынков». Порог применяется только к подтверждённым минутам с полными 20 предыдущими свечами. Для реакции используется непрерывный ряд на второй бирже. Время и наличие снимков стакана проверяются отдельно для каждой площадки.

В /pro размещён единый каталог без цен и списаний. /spike-review показывает реальное событие ZEC 9 декабря в 07:08 UTC; полная страница доступна через серверную проверку права на материал. Два ряда минутных закрытий сохранены из публичных API. Это ретроспективный разбор; в исходной записи нет стаканов.

Для беты действуют прежние подписанные приглашения Pro. Оператор с существующим MP_PLANNER_PRO_SECRET может выдать отдельный временный доступ к образцу командой `node scripts/issue-product-login.js SUBJECT 48 preview-invite`. Для постоянного права на материал или подписки до даты используется закрытая серверная переменная MP_PRODUCT_ACCOUNTS, объект по идентификатору аккаунта с массивом materials (идентификатор разбора zec-20261209) и/или proUntil в Unix-секундах. Для входа без выдачи дополнительных прав — тот же скрипт без preview-invite. При повторном выпуске ссылки указывать прежний SUBJECT. Для межустройственного сохранения связок предусмотрены MP_MARKETS_KV_URL и MP_MARKETS_KV_TOKEN для закрытого Redis REST с GET/SET. Без этих параметров связка сохраняется в cookie текущего браузера для конкретной учётной записи. Временный диск Render нигде не служит источником прав. Новый платный ресурс не требуется для режима приглашений.

При ширине 390 px в Chromium проверены доступность превью, два графика по приглашению, отсутствие полного разбора у гостя, сохранение связки, выход и повторный вход, бесплатное сравнение двух точных стаканов. Это сенсорная эмуляция. Для физических телефонов есть добровольный замер от открытия /?measure=1 до расчёта. Критерий двух независимых трейдеров пока открыт. До согласования цены и провайдера биллинг не подключён.

Из Trade Check можно перенести точную сравниваемую пару и направление в «Мои рынки». Вход сохраняет выбранные параметры. Новая связка записывается после нажатия «Сохранить». Для того же направления ранее выбранные монеты остаются в списке.

Сенсорная эмуляция 390 px, публичный Render, от перехода на главную до расчёта по обоим стаканам ZEC/USDT для 1 000 USDT: исходная версия 13,9 с, сразу после первого релиза продуктов 14,6 с; после простоя и подтверждённого запуска процесса 31,9 с, следующий прогон 11,6 с. Это отдельные прогоны с реальными API. На холодном прогоне сервер стартовал через 20,8 с после первого перехода. Заставка Render открывает новый документ, поэтому счётчик внутри страницы тогда показал только 7,9 с. В qa/mobile-volume.cjs внешний секундомер измеряет весь путь и выводит время запуска процесса относительно начала. По умолчанию используется эмуляция; для подключённого через CDP телефона предусмотрен QA_ANDROID_CDP. Проверка с физическими устройствами двух трейдеров остаётся открытой.

### Тестирование стратегий · слепой график

В разделе «Тестирование стратегий» первой открывается вкладка /practice. Market Replay по выбранной паре и тест по правилам остаются соседними вкладками. Архив — 30 непересекающихся участков Binance Spot по шести инструментам. Для каждого ряда сохранён адрес источника. Первые 72 реальные часовые свечи пересчитаны относительно открытия первой (100), объём — относительно объёма первой. На оси времени отображаются номера свечей. В исходном ответе отсутствуют тикер, дата и следующие 24 свечи. При открытии нового случая или перезагрузке подбор учитывает ранее показанные участки в этом браузере.

На свечах можно разметить лонг или шорт с ценами входа, цели, стопа и отношением потенциального движения к риску. Это графическая разметка. Вход и уровни можно передвинуть независимо. За середину трендовой линии перемещается весь объект, за любой конец — только выбранный конец, включая перенос через другую точку. Позиции доступны и на основном графике; там они сохраняются вместе с рисунками точного рынка.

В Chromium при ширине 390 px с сенсорным вводом и 1440 px с мышью проверены создание, перетаскивание, открытие продолжения и смена случая. В локальном сравнении на одинаковых свечах 40 движений конца линии привели к добавлению 240 SVG-узлов в прежней версии и 0 в новой. Свечи продолжения добавляются в существующие серии; фонового опроса биржи в этом режиме нет.

### Market Pulse Chart · читаемость и возврат к последним свечам

В основном графике ослаблена сетка, а показания свечи разделены на компактные поля. На телефоне таймфреймы занимают всю ширину, кнопки увеличены, стартовый масштаб учитывает ширину графика. «К последним» возвращает к свежей части загруженного ряда и восстанавливает автоматический масштаб цены; на странице исторического события кнопка остаётся в историческом ряду. Источники свечей, торговая логика, TradingView и сохранённые рисунки не менялись.

Проверка: 273 автоматических теста и сенсорная эмуляция Chromium на 320/390 px, мышь на 1440 px. Проверены стартовый масштаб, возврат к последним свечам, автоскейл цены, вся загруженная история, значения OHLCV и переключение таймфрейма. Для браузерной проверки использован фиксированный тестовый ряд; биржевые потоки не менялись.
