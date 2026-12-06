"use strict";

const positiveId = value => Number.isSafeInteger(value) && value > 0;
const numeric = value => typeof value === "number" || (typeof value === "string" && value.trim()) ? Number(value) : NaN;
function levels(rows, limit, zero = false, dir = 0) {
  if (!Array.isArray(rows) || rows.length > limit || (!zero && !rows.length)) return null;
  const out = [];
  for (const raw of rows) {
    if (!Array.isArray(raw) || raw.length !== 2) return null;
    const price = numeric(raw[0]), size = numeric(raw[1]);
    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(size) || size < 0 ||
        (!zero && size === 0) || (dir && out.length && dir * (price - out.at(-1)[0]) <= 0)) return null;
    out.push([price, size]);
  }
  return out;
}

function parseDiff(packet) {
  const stream = typeof packet?.stream === "string" && /^([^@]+)@depth@100ms$/.exec(packet.stream);
  const d = packet?.data;
  if (!stream || d?.e !== "depthUpdate" || typeof d.s !== "string" ||
      d.s !== stream[1].toUpperCase()) return null;
  return d;
}

const seedLimit = 100, topCount = 20, maxRows = 1200, queueLimit = 96;
async function fetchSeed(symbol, signal) {
  const query = new URLSearchParams({ symbol, limit: String(seedLimit) });
  const response = await fetch("https://data-api.binance.vision/api/v3/depth?" + query, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]), cache: "no-store",
  });
  if (!response.ok) throw Error("Binance depth seed HTTP " + response.status);
  return response.json();
}

// Native delta packets are buffered BEFORE the snapshot request. A REST seed
// alone is never published as a native book. Public Spot provides E (exchange
// event time), not the matching-engine microtime of each aggregated level update.
function createBinanceSpotBook({ symbol, publish, gap, load = fetchSeed, now = Date.now } = {}) {
  let state, queue = [], queueRows = 0, controller, closed = false, synced = false, nextAttempt = 0, failures = 0;
  const cost = d => d.a.length + d.b.length;
  function enqueue(event) {
    queue.push(event);
    queueRows += cost(event);
    while (queue.length > queueLimit || queueRows > 6000) queueRows -= cost(queue.shift());
  }
  function backoff() {
    nextAttempt = now() + 400 * 2 ** Math.min(6, failures++);
  }
  function invalidate() {
    const notify = synced;
    state = undefined;
    synced = false;
    queue = []; queueRows = 0;
    if (notify) gap?.();
  }
  function build(raw) {
    const b = levels(raw?.bids, seedLimit, false, -1), a = levels(raw?.asks, seedLimit, false, 1);
    if (!positiveId(raw?.lastUpdateId) || !b || !a || b[0][0] >= a[0][0]) return null;
    return {
      seq: raw.lastUpdateId, time: 0, bids: new Map(b), asks: new Map(a),
      // Outside a full seed's price range we do not know unchanged levels.
      bidFloor: b.length === seedLimit ? b.at(-1)[0] : 0,
      askCeil: a.length === seedLimit ? a.at(-1)[0] : Infinity,
    };
  }
  function apply(d) {
    if (d.u <= state.seq) return true;
    if (d.U > state.seq + 1 || d.E < state.time) return false;
    for (const [map, updates, keep] of [
      [state.bids, d.b, p => p >= state.bidFloor],
      [state.asks, d.a, p => p <= state.askCeil],
    ]) {
      for (const [price, size] of updates) if (keep(price)) {
        if (size === 0) map.delete(price);
        else map.set(price, size);
      }
      if (map.size > maxRows) return false;
    }
    if ((state.bidFloor && state.bids.size < topCount) ||
        (Number.isFinite(state.askCeil) && state.asks.size < topCount)) return false;
    const bids = [...state.bids].sort((a,b)=>b[0]-a[0]).slice(0,topCount);
    const asks = [...state.asks].sort((a,b)=>a[0]-b[0]).slice(0,topCount);
    if (!bids.length || !asks.length || bids[0][0] >= asks[0][0]) return false;
    state.seq = d.u;
    state.time = d.E;
    synced = true;
    failures = 0;
    return { bids, asks, time: d.E, sequence: d.u };
  }
  function ensureSeed() {
    if (controller || state || !queue.length || closed || now() < nextAttempt) return;
    const current = controller = new AbortController();
    (async () => {
      try {
        const raw = await load(symbol, current.signal);
        if (closed || current !== controller) return;
        const seed = build(raw);
        if (!seed || seed.seq + 1 < queue[0]?.U) { backoff(); return; }
        state = seed;
        const events = queue;
        queue = []; queueRows = 0;
        let last;
        // Replay internally; publish only if we validated the entire buffered chain.
        for (const d of events) {
          const result = apply(d);
          if (!result) {
            state = undefined; synced = false;
            enqueue(events.at(-1));
            backoff(); return;
          }
          if (result !== true) last = result;
        }
        if (last) publish(last);
      } catch {
        if (!closed) { state = undefined; synced = false; backoff(); }
      } finally {
        if (current === controller) controller = undefined;
      }
    })();
  }
  function receive(d) {
    if (closed) return;
    const b = levels(d?.b, 1500, true), a = levels(d?.a, 1500, true);
    if (!positiveId(d?.U) || !positiveId(d?.u) || d.u < d.U || !positiveId(d?.E) || !b || !a) {
      if (state) { invalidate(); backoff(); }
      return;
    }
    const event = { U:d.U, u:d.u, E:d.E, b, a };
    if (state) {
      const result = apply(event);
      if (result === true) return;
      if (result) { publish(result); return; }
      invalidate();
    }
    enqueue(event);
    ensureSeed();
  }
  return { receive, ready: () => synced, close() {
    closed = true;
    controller?.abort();
    controller = state = undefined;
    queue = []; queueRows = 0;
    synced = false;
  } };
}

module.exports = { parseDiff, createBinanceSpotBook };
