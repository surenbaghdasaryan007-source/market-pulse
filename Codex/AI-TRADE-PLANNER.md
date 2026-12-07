# AI Trade Planner

## Analysis and dependencies

Use a native venue product from the shared catalogue. No ticker-substitution fallback. Basic analysis returns fresh, contiguous closed public candles, near-price structures, and at most one conditional range breakout. Advanced mode adds market context, more distinct Smart Money rules, a bounded shortlist, session-scoped scenario tracking, and historical unit-risk replay. Current profiles: 15m/5m/1m, 4H/1H/15m/5m, and 1D/4H/1H.

Text is deterministic, not LLM output. Active structures and prior, unvisited opposing levels supply prices; no target is created just to achieve the requested R/R. Price/timeframes can disagree or yield no setup. A setup requires closed confirmation, then a later touch; nothing here is an actual order or guaranteed execution. The confidence score measures evidence, not the probability of profit, with unavailable sources never increasing the score. A directed tape sample is not continuous CVD, and an Algo Radar event is an observation, not proof of a robot. Free sources can be unavailable by venue or region.

## PRO entitlement and hosting

Server verifies a signed, expiring entitlement before fetching advanced data, returning backtests, scanning or accessing the private tracker namespace. Use `MP_PLANNER_PRO_SECRET` on the server (32+ random bytes) and issue a short-lived preview code with `node scripts/issue-planner-pro.js subject hours` on a trusted environment with the same secret. Do not commit the secret or issue code in URLs. Codes can be reused until expiry; cookie sessions are Secure/HttpOnly/SameSite-Strict and last at most 12 hours. Billing, accounts, account-level revocation and managed subscription provisioning are not included in this release. Replacing the secret invalidates all codes/sessions.

Tracker stores immutable scenario levels in bounded RAM. Tracking refuses missing lot/tick/multiplier or insufficient/stale visible L2. No portfolio, automatic order execution, liquidation or real fills. Browser notices require explicit opt-in, only while the page is visible; no new Telegram delivery is enabled. Do not promise 24/7 alerts or durable history on a sleeping/free instance.

## Historical evaluation

PRO replay uses chronological holdout, closed original frames, shared machine confirmation, a later hypothetical entry touch, bounded lifecycle and conservative ambiguous outcomes. Fees/slippage are explicit inputs; if the sample is empty, properties remain null. This is bounded and exploratory, not evidence of an edge or calibrated probability. No historical L2/Algo/liquidation series was fabricated, and the test does not simulate actual spread, funding, leverage or fills. See [Bailey et al., *The Probability of Backtest Overfitting*](https://escholarship.org/uc/item/4w1110bb).

## Deferred or partial

No separately validated Absorption Reversal, algorithmic Accumulation/Distribution, Squeeze or independent trend continuation strategy; available verified context may explain quality only. No independent evidence for a predictive derivatives weight, 24/7 worker, long-history replay/walk-forward optimization, full paid plans or CVD/venue liquidations coverage. Existing SMC supports more structures than the planner can prioritize; do not treat unavailable or ignored structures as not occurring.
