((root, factory) => {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.OrderBookStream = factory();
})(typeof window === 'undefined' ? globalThis : window, () => {
  const table = Array.from({length:256}, (_, n) => {
    let value = n;
    for (let i = 0; i < 8; i++) value = value & 1 ? (0xedb88320 ^ (value >>> 1)) : (value >>> 1);
    return value >>> 0;
  });
  function checksum(text) {
    let value = 0xffffffff;
    for (let i = 0; i < text.length; i++) value = (value >>> 8) ^ table[(value ^ text.charCodeAt(i)) & 0xff];
    return (value ^ 0xffffffff) >>> 0;
  }
  // Keep the exact decimal spelling, including trailing zeros, for Kraken's CRC32.
  function parseKraken(raw) {
    return JSON.parse(raw.replace(/("(?:price|qty)"\s*:\s*)(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g, '$1"$2"'));
  }
  function createKrakenBook(depth = 25) {
    let bids = new Map(), asks = new Map(), hasSnapshot = false;
    function updateSide(map, levels) {
      for (const item of levels || []) {
        const priceRaw = String(item.price), qtyRaw = String(item.qty);
        if (!/^\d+(?:\.\d+)?$/.test(priceRaw) || !/^\d+(?:\.\d+)?$/.test(qtyRaw)) throw new Error('Invalid book precision');
        const price = Number(priceRaw), size = Number(qtyRaw);
        if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(size) || size < 0) throw new Error('Invalid book level');
        const key = String(price);
        if (size === 0) map.delete(key);
        else map.set(key, {price, size, priceRaw, qtyRaw});
      }
    }
    function sorted(map, side) {
      return [...map.values()].sort((a,b) => side === 'bids' ? b.price - a.price : a.price - b.price);
    }
    function trim(map, side) {
      const keep = sorted(map, side).slice(0, depth);
      return new Map(keep.map(level => [String(level.price), level]));
    }
    function digits(value) { return value.replace('.', '').replace(/^0+/, '') || '0'; }
    function apply(packet) {
      if (packet.channel !== 'book' || !Array.isArray(packet.data)) return null;
      if (packet.type === 'snapshot') { bids = new Map(); asks = new Map(); hasSnapshot = true; }
      if (!hasSnapshot) return null;
      for (const update of packet.data) {
        updateSide(bids, update.bids); updateSide(asks, update.asks);
        bids = trim(bids, 'bids'); asks = trim(asks, 'asks');
        const askLevels = sorted(asks, 'asks'), bidLevels = sorted(bids, 'bids');
        if (Number.isInteger(update.checksum)) {
          const input = [...askLevels.slice(0,10), ...bidLevels.slice(0,10)].map(level => digits(level.priceRaw) + digits(level.qtyRaw)).join('');
          if (checksum(input) !== (update.checksum >>> 0)) throw new Error('Kraken checksum mismatch');
        }
      }
      return {bids:sorted(bids, 'bids').map(({price,size}) => ({price,size})),
        asks:sorted(asks, 'asks').map(({price,size}) => ({price,size})), updatedAt:new Date().toISOString()};
    }
    return { apply };
  }
  return { checksum, parseKraken, createKrakenBook };
});
