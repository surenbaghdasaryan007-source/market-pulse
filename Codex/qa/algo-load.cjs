const { createDetector } = require("../exchanges/detector");
const { performance } = require("node:perf_hooks");
// Controlled CPU benchmark, no sockets or network latency.
for (const n of [1, 8, 16, 24]) {
  const detectors = Array.from({ length: n }, (_, i) =>
    createDetector(
      {
        exchange: "benchmark",
        type: "spot",
        raw: String(i),
        base: "TEST",
        quote: "USD",
      },
      () => {},
    ),
  );
  global.gc?.();
  const cpu = process.cpuUsage(),
    start = performance.now();
  for (let i = 0; i < 16000; i++)
    for (const d of detectors) {
      const t = 1700000000000 + i * 73;
      if (i % 10 === 0)
        d.book({
          time: t,
          bids: [{ price: 99, size: 20 }],
          asks: [{ price: 101, size: 25 }],
        });
      d.trade({
        time: t,
        id: String(i),
        size: 1 + ((i * 53) % 93),
        price: 100 + (i % 8) * 0.001,
        side: i % 3 ? "buy" : "sell",
      });
    }
  const ms = performance.now() - start,
    usage = process.cpuUsage(cpu);
  console.log(
    JSON.stringify({
      instruments: n,
      trades: n * 16000,
      elapsedMs: Math.round(ms),
      cpuMs: Math.round((usage.user + usage.system) / 1000),
      tradesPerSecond: Math.round((n * 16000000) / ms),
      rssMiB: Math.round(process.memoryUsage().rss / 1048576),
    }),
  );
}
