const {test}=require('node:test');
const assert=require('node:assert/strict');
const {ladder}=require('../public/terminal-orderbook');

test('DOM sorts both sides and accumulates volume outward from the true spread',()=>{
  const book={bids:[{price:99,size:2},{price:100,size:1}],asks:[{price:102,size:2},{price:101,size:3}]};
  const d=ladder(book);
  assert.deepEqual([d.bid,d.ask,d.mid,d.spread],[100,101,100.5,1]);
  assert.deepEqual(d.bids.map(row=>[row.price,row.totalSize,row.totalValue]),[[100,1,100],[99,3,298]]);
  assert.deepEqual(d.asks.map(row=>[row.price,row.totalSize,row.totalValue]),[[101,3,303],[102,5,507]]);
  assert.equal(book.bids[0].price,99);
});

test('grouping rounds away from the spread and preserves true notionals',()=>{
  const book={bids:[{price:99.97,size:2},{price:99.96,size:1}],asks:[{price:100.01,size:2},{price:100.02,size:1}]};
  const d=ladder(book,.001);
  assert.equal(d.step,.1);
  assert.deepEqual(d.bids.map(row=>[row.price,row.size]),[[99.9,3]]);
  assert.deepEqual(d.asks.map(row=>[row.price,row.size]),[[100.1,3]]);
  assert.ok(Math.abs(d.bids[0].value-299.9)<1e-9);
  assert.ok(Math.abs(d.asks[0].value-300.04)<1e-9);
  assert.equal(d.ask,100.01);
  assert.equal(d.bid,99.97);
});

test('grouping handles binary decimal boundaries and empty or crossed books',()=>{
  const book={bids:[{price:.3,size:1},{price:.29,size:1}],asks:[{price:.4,size:1}]};
  const d=ladder(book,.3,1);
  assert.equal(d.step,.1);
  assert.equal(d.bids[0].price,.3);
  assert.equal(d.asks[0].price,.4);
  assert.equal(d.bids.length,1);
  assert.equal(ladder({bids:book.asks,asks:book.bids}),null);
  assert.equal(ladder({bids:[],asks:book.bids}),null);
});
