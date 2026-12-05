# Professional Terminal Upgrade — progress

Baseline: a423cf8. Existing design, main page, fonts and palette are protected. No paid APIs or real order execution. Status: TODO / IN PROGRESS / DONE / LIMITED (with explanation).

| Priority | Task | Status | Dependencies / limits |
|---|---|---|---|
| P0 | Audit routes/buttons, requests, cleanup, mobile and preservation screenshots | IN PROGRESS | Existing 41-test suite and browser QA |
| P0 | Data Health Center and source freshness | TODO | Shared data-hub; distinguish connection vs event timestamps |
| P0 | Liquidation Monitor: Bybit + Binance sampled, investigate OKX | TODO | Official streams; partial windows, RAM retention |
| P1 | Custom Workspace: presets, DnD, size, hide/add, fullscreen, CRUD, portable backup | TODO | Reuse existing chart/data modules; local persistence |
| P1 | Smart Watchlist: lists, notes, levels, tags, chart, alert links, import/export | TODO | Real source snapshots; no fabricated missing metrics |
| P1 | Command Center: actions, context, history, safe shortcuts | TODO | Extend current MP.palette, preserve native Ctrl/Cmd+K |
| P1 | Position & Risk Calculator, Risk Dashboard | TODO | Linear/inverse formulas and paper account |
| P1 | Advanced Radar and signal history | TODO | Shared structure/order-flow/risk math |
| P1 | Multi-timeframe matrix and chart improvements | TODO | Closed HTF candles, bounded concurrency |
| P1/31 | SMC lifecycle, documented detection, canvas renderer, controls, HTF overlays, alerts | TODO | Reuse structure-core; causal prefix invariance; no duplicated IMB/FVG |
| P2 | Correlation Matrix, synchronized return series, comparison | TODO | Real OHLCV, sufficient common observations |
| P2 | Relative Strength, normalized returns and ranks | TODO | Same-source synchronized data; cap unavailable remains unknown |
| P2 | Sessions/DST and chart boundaries | TODO | IANA zones and explicit analytic intervals |
| P2 | Funding/OI heatmaps with actual periods/history coverage | TODO | Public providers and bounded observed history |
| P2 | Volatility Scanner: ATR/HV/ranges/volume/compression | TODO | Closed OHLCV |
| P3 | Replay with step/speed/seek/date/indicators/drawings/structures | TODO | Real history; prefix-only rendering |
| P3 | Backtest AND/OR, next-bar fills, costs, stops, metrics and equity | TODO | Pure simulation engine; ambiguous bars conservative |
| P3 | Paper Trading: orders, leverage, partial close, balance/journal | TODO | Explicit Simulation; isolated local account |
| P4 | Token Unlocks | TODO | Only verifiable free data; otherwise Unavailable, no invented events |
| P4 | CEX Netflow | TODO | Verified address labels required; restricted coverage only |
| P4 | PWA/offline/static cache/update/local backup | TODO | Never cache API market data as live |
| P4 | Portable settings, density, sound, localization, UX cleanup | TODO | No unsafe unauthenticated cloud storage |
| Final | Unit/browser/real API/performance/screenshots, commits, GitHub/Render, report | TODO | Measure and report actual results |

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
