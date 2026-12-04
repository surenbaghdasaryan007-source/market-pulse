/* Pure calculations; omit warm-up values rather than inventing indicator history. */
(function (root) {
  const sma = (v, n) =>
    v.map((_, i) =>
      i < n - 1
        ? null
        : v.slice(i - n + 1, i + 1).reduce((a, b) => a + b, 0) / n,
    );
  function ema(values, n) {
    let sum = 0,
      prev = null;
    const k = 2 / (n + 1);
    return values.map((v, i) => {
      if (i < n) {
        sum += v;
        if (i === n - 1) return (prev = sum / n);
        return null;
      }
      return (prev = v * k + prev * (1 - k));
    });
  }
  function rsi(values, n = 14) {
    let gain = 0,
      loss = 0;
    return values.map((v, i) => {
      if (!i) return null;
      const d = v - values[i - 1];
      if (i <= n) {
        gain += Math.max(d, 0) / n;
        loss += Math.max(-d, 0) / n;
        if (i < n) return null;
      } else {
        gain = (gain * (n - 1) + Math.max(d, 0)) / n;
        loss = (loss * (n - 1) + Math.max(-d, 0)) / n;
      }
      return loss === 0
        ? gain === 0
          ? 50
          : 100
        : 100 - 100 / (1 + gain / loss);
    });
  }
  function vwap(candles) {
    let day = null,
      sum = 0,
      volume = 0;
    return candles.map((c) => {
      const bucket = Math.floor(c.time / 86400);
      if (day !== bucket) {
        day = bucket;
        sum = 0;
        volume = 0;
      }
      sum += ((c.high + c.low + c.close) / 3) * c.volume;
      volume += c.volume;
      return volume ? sum / volume : null;
    });
  }
  function macd(values) {
    const fast = ema(values, 12),
      slow = ema(values, 26),
      line = values.map((_, i) =>
        slow[i] === null ? null : fast[i] - slow[i],
      );
    const start = line.findIndex((v) => v !== null),
      sig = start < 0 ? [] : ema(line.slice(start), 9),
      signal = line.map((_, i) =>
        i < start ? null : (sig[i - start] ?? null),
      );
    return {
      line,
      signal,
      histogram: line.map((v, i) =>
        signal[i] === null ? null : v - signal[i],
      ),
    };
  }
  const points = (candles, values) =>
    candles.flatMap((c, i) =>
      Number.isFinite(values[i]) ? [{ time: c.time, value: values[i] }] : [],
    );
  const api = { sma, ema, rsi, vwap, macd, points };
  if (typeof module !== "undefined") module.exports = api;
  else root.MPIndicators = api;
})(typeof window === "undefined" ? globalThis : window);
