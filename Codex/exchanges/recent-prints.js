"use strict";

// Bounded per-instrument display buffer; the detector remains the source of
// truth for which live prints were accepted. This is not historical storage.
function recentPrints(capacity = 12) {
  const rows = new Array(capacity);
  let head = 0, size = 0;
  return {
    push({ id, time, side, price, size: quantity, aggregated }) {
      rows[head] = { id, time, side, price, size: quantity, aggregated: !!aggregated };
      head = (head + 1) % capacity;
      size = Math.min(size + 1, capacity);
    },
    newest() {
      return Array.from({ length: size }, (_, i) => rows[(head + capacity - 1 - i) % capacity]);
    },
  };
}
module.exports = { recentPrints };
