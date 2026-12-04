(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FlowCore = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  function analyze(trades, count = 20) {
    if (!Array.isArray(trades)) return null;
    const valid = trades.filter(t => Number.isFinite(t.price) && t.price > 0 && Number.isFinite(t.size) && t.size > 0 && Number.isFinite(Date.parse(t.timestamp)));
    if (!valid.length) return null;
    const prices = valid.map(t => t.price), min = Math.min(...prices), max = Math.max(...prices);
    const n = min === max ? 1 : Math.max(1, Math.min(100, Math.floor(count) || 20));
    const width = n === 1 ? 0 : (max - min) / n;
    const bins = Array.from({length:n}, () => 0);
    let buy = 0, sell = 0, unknown = 0;
    let earliest = Infinity, latest = -Infinity;
    for (const trade of valid) {
      const i = width ? Math.min(n - 1, Math.floor((trade.price - min) / width)) : 0;
      bins[i] += trade.size;
      if (trade.side === 'buy') buy += trade.size;
      else if (trade.side === 'sell') sell += trade.size;
      else unknown += trade.size;
      const time = Date.parse(trade.timestamp);
      earliest = Math.min(earliest, time); latest = Math.max(latest, time);
    }
    const total = buy + sell + unknown;
    const poc = bins.indexOf(Math.max(...bins));
    let low = poc, high = poc, included = bins[poc];
    while (included < total * .7 && (low > 0 || high < n - 1)) {
      const below = low > 0 ? bins[low - 1] : -1;
      const above = high < n - 1 ? bins[high + 1] : -1;
      if (above > below) included += bins[++high]; else included += bins[--low];
    }
    return {count:valid.length, buy, sell, unknown, delta:buy - sell, total, earliest, latest,
      pocLow:min + poc * width, pocHigh:width ? min + (poc + 1) * width : min,
      val:min + low * width, vah:width ? min + (high + 1) * width : max, valueAreaShare:included / total};
  }
  return {analyze};
});
