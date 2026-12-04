const test = require('node:test');
const assert = require('node:assert/strict');
const { checksum, parseKraken, createKrakenBook } = require('../public/orderbook-stream');

test('CRC32 and exact Kraken decimal precision', () => {
  assert.equal(checksum('123456789'), 0xcbf43926);
  const raw = '{"channel":"book","type":"snapshot","data":[{"bids":[{"price":99.90,"qty":1.2500}],"asks":[{"price":100.10,"qty":0.0100}],"checksum":2289882914}]}';
  const packet = parseKraken(raw);
  assert.equal(packet.data[0].asks[0].price, '100.10');
  assert.equal(packet.data[0].asks[0].qty, '0.0100');
  const book = createKrakenBook().apply(packet);
  assert.deepEqual(book.asks, [{price:100.1,size:0.01}]);
  assert.deepEqual(book.bids, [{price:99.9,size:1.25}]);
});

test('incremental updates are checked and zero quantities remove levels', () => {
  const book = createKrakenBook();
  book.apply(parseKraken('{"channel":"book","type":"snapshot","data":[{"bids":[{"price":99.90,"qty":1.2500}],"asks":[{"price":100.10,"qty":0.0100}],"checksum":2289882914}]}'));
  const updated = book.apply(parseKraken('{"channel":"book","type":"update","data":[{"asks":[{"price":100.10,"qty":0.0200}],"checksum":4293002706}]}'));
  assert.equal(updated.asks[0].size, 0.02);
  const removed = book.apply(parseKraken('{"channel":"book","type":"update","data":[{"asks":[{"price":100.10,"qty":0.0000}]}]}'));
  assert.equal(removed.asks.length, 0);
});

test('unverified updates are rejected', () => {
  const book = createKrakenBook();
  assert.equal(book.apply({channel:'book',type:'update',data:[]}), null);
  assert.throws(() => book.apply(parseKraken('{"channel":"book","type":"snapshot","data":[{"bids":[{"price":99.90,"qty":1.2500}],"asks":[{"price":100.10,"qty":0.0100}],"checksum":123}]}')), /checksum/);
});
