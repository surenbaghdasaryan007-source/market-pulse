importScripts(
  "/chart-math.js",
  "/pro-core.js",
  "/structure-core.js",
  "/simulation-core.js",
);
self.onmessage = (e) => {
  const started = performance.now();
  try {
    const { rows, options } = e.data;
    if (!Array.isArray(rows) || rows.length > 5000)
      throw new Error("Лимит 5000 свечей");
    self.postMessage({
      result: SimCore.backtest(rows, options),
      durationMs: Math.round(performance.now() - started),
    });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
