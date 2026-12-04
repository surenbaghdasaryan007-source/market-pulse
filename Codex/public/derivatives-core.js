(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DerivativesCore = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const numeric = value => value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);
  function parseHyperliquid(data) {
    if (!Array.isArray(data) || !Array.isArray(data[0]?.universe) || !Array.isArray(data[1]) || data[0].universe.length !== data[1].length) throw new Error('Некорректный ответ Hyperliquid');
    return data[0].universe.flatMap((asset, index) => {
      const context = data[1][index];
      if (!asset || asset.isDelisted || typeof asset.name !== 'string' || !context) return [];
      const mark = numeric(context.markPx), openInterest = numeric(context.openInterest), funding = numeric(context.funding), previous = numeric(context.prevDayPx), volume = numeric(context.dayNtlVlm);
      if (mark === null || mark <= 0) return [];
      return [{symbol:asset.name, mark, funding:funding === null ? null : funding * 100,
        openInterest:openInterest !== null && openInterest >= 0 ? openInterest : null,
        openInterestValue:openInterest !== null && openInterest >= 0 ? openInterest * mark : null,
        volume:volume !== null && volume >= 0 ? volume : null,
        change:previous !== null && previous > 0 ? (mark / previous - 1) * 100 : null}];
    });
  }
  return {parseHyperliquid};
});
