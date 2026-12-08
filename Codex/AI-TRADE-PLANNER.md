# AI Trade Planner

## Analysis and dependencies

Use a native venue product from the shared catalogue. No ticker-substitution fallback. Basic analysis returns fresh, contiguous closed public candles, near-price structures, per-family diagnostics, and at most one of the best conditional scenarios from five rule families: range breakout, structure breakout, compression, pullback to a prior structure, and liquidity sweep/reclaim. Pullbacks and sweep/reclaim need no new range breakout. Advanced mode adds market context, up to four distinct scenarios, a bounded shortlist, session-scoped scenario tracking, and historical unit-risk replay. Current profiles: 15m/5m/1m, 4H/1H/15m/5m, and 1D/4H/1H.

Text is deterministic, not LLM output. Active structures and prior, unvisited opposing levels supply prices; no target is created just to achieve the requested R/R. Price/timeframes can disagree or yield no setup. A setup requires closed confirmation, then a later touch; nothing here is an actual order or guaranteed execution. The confidence score measures evidence, not the probability of profit, with unavailable sources never increasing the score. A directed tape sample is not continuous CVD, and an Algo Radar event is an observation, not proof of a robot. Free sources can be unavailable by venue or region.

## PRO entitlement and hosting

Server verifies a signed, expiring entitlement before fetching advanced data, returning backtests, scanning or accessing the private tracker namespace. Use `MP_PLANNER_PRO_SECRET` on the server (32+ random bytes) and issue a short-lived preview code with `node scripts/issue-planner-pro.js subject hours` on a trusted environment with the same secret. Do not commit the secret or issue code in URLs. Codes can be reused until expiry; cookie sessions are Secure/HttpOnly/SameSite-Strict and last at most 12 hours. Billing, accounts, account-level revocation and managed subscription provisioning are not included in this release. Replacing the secret invalidates all codes/sessions.

Tracker stores immutable scenario levels in bounded RAM. Tracking refuses missing lot/tick/multiplier or insufficient/stale visible L2. No portfolio, automatic order execution, liquidation or real fills. Browser notices require explicit opt-in, only while the page is visible; no new Telegram delivery is enabled. Do not promise 24/7 alerts or durable history on a sleeping/free instance.

## Historical evaluation

PRO replay uses chronological holdout, closed original frames, shared machine confirmation, a later hypothetical entry touch, bounded lifecycle and conservative ambiguous outcomes. The planner UI shows gross results before expenses and asks for no fee or slippage guesses. Historical replay can evaluate up to four candle-only setups per bar. If the sample is empty, properties remain null. This is bounded and exploratory, not evidence of an edge or calibrated probability. No historical L2/Algo/liquidation series was fabricated, and the test does not simulate actual spread, funding, leverage or fills. See [Bailey et al., *The Probability of Backtest Overfitting*](https://escholarship.org/uc/item/4w1110bb).

## Position sizing and routing

The old one-rule `/trade-scenarios` links open the same instrument in AI Trade Planner; a previous 1H selection maps to Swing (1H entry frame), otherwise the old link opens Intraday. The basic planner can show an observed pattern as waiting without pretending its stop, target or confirmation is valid.

Position & Risk uses balance, maximum risk, entry, stop, an optional target, and leverage only for linear perpetuals. It caps quantity by position risk and available funds/margin; verified exact lot and multiplier are applied when available. All displayed estimates are gross before costs. No synthetic liquidation price. Use the exchange for actual margin requirements, personalized fees and execution.

## Deferred or partial

No separately validated Absorption Reversal, algorithmic Accumulation/Distribution, Squeeze or independent trend continuation strategy; available verified context may explain quality only. No independent evidence for a predictive derivatives weight, 24/7 worker, long-history replay/walk-forward optimization, full paid plans or CVD/venue liquidations coverage. Existing SMC supports more structures than the planner can prioritize; do not treat unavailable or ignored structures as not occurring.

### Приглашение в закрытую бету
При настроенном серверном MP_PLANNER_PRO_SECRET команда `node scripts/issue-planner-pro.js tester_id 168 --link` выдаёт личную ссылку на семь дней. Назначайте отдельный постоянный идентификатор каждому участнику. Ссылка является секретом: передавайте её лично, не публикуйте в задачах и чатах группы. Участник открывает ссылку и нажимает «Активировать PRO». Она подходит для повторного входа до истечения срока. После истечения оператор может выдать новое приглашение для того же идентификатора. Изменение серверного секрета прекращает действие всех старых ссылок и сессий. Списаний нет.
