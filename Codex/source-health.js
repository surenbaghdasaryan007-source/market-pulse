"use strict";
const sources = new Map();
async function monitored(url, load) {
  const u = new URL(url),
    key = u.origin + u.pathname,
    start = performance.now();
  try {
    const value = await load();
    sources.set(key, {
      source: key,
      status: "REST",
      updatedAt: Date.now(),
      attemptAt: Date.now(),
      latencyMs: Math.round(performance.now() - start),
      error: null,
    });
    return value;
  } catch (e) {
    const previous = sources.get(key);
    sources.set(key, {
      source: key,
      status: previous?.updatedAt ? "STALE" : "OFFLINE",
      updatedAt: previous?.updatedAt || null,
      attemptAt: Date.now(),
      latencyMs: Math.round(performance.now() - start),
      error: String(e.message).slice(0, 200),
    });
    throw e;
  } finally {
    if (sources.size > 32) sources.delete(sources.keys().next().value);
  }
}
function health() {
  return [...sources.values()].map((s) => ({
    ...s,
    status:
      s.status === "REST" && s.updatedAt && Date.now() - s.updatedAt > 60000
        ? "DELAYED"
        : s.status,
    ageMs: s.updatedAt ? Date.now() - s.updatedAt : null,
  }));
}
module.exports = { monitored, health };
