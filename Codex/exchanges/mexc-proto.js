"use strict";
// Wire fields of the public MEXC PushDataV3ApiWrapper.publicAggreDeals message.
// Schema: github.com/mexcdevelop/websocket-proto. Unknown fields are skipped.
function readFields(bytes, visit) {
  let offset = 0;
  function varint() {
    let value = 0;
    for (
      let power = 1;
      offset < bytes.length && power <= 2 ** 49;
      power *= 128
    ) {
      const byte = bytes[offset++];
      value += (byte & 127) * power;
      if (!(byte & 128) && Number.isSafeInteger(value)) return value;
    }
    throw Error("Invalid protobuf integer");
  }
  while (offset < bytes.length) {
    const tag = varint(),
      field = Math.floor(tag / 8),
      wire = tag % 8;
    if (!field) throw Error("Invalid protobuf field");
    if (wire === 0) {
      visit(field, varint());
      continue;
    }
    const length = wire === 2 ? varint() : wire === 1 ? 8 : wire === 5 ? 4 : -1;
    if (length < 0 || length > bytes.length - offset)
      throw Error("Invalid protobuf length");
    if (wire === 2) visit(field, bytes.subarray(offset, offset + length));
    offset += length;
  }
}
function decode(frame) {
  const bytes = Buffer.from(frame);
  if (bytes.length > 1048576) throw Error("Oversized public feed frame");
  let symbol, body;
  readFields(bytes, (n, v) => {
    if (n === 3) symbol = v.toString();
    if (n === 314) body = v;
  });
  const deals = [];
  if (symbol && body)
    readFields(body, (n, v) => {
      if (n !== 1) return;
      const t = {};
      readFields(v, (k, x) => {
        if (k === 1) t.price = x.toString();
        if (k === 2) t.size = x.toString();
        if (k === 3) t.side = x === 1 ? "buy" : x === 2 ? "sell" : null;
        if (k === 4) t.time = x;
        if (k === 5) t.id = x.toString();
      });
      if (t.id && t.side) deals.push(t);
    });
  return { symbol, deals };
}
module.exports = { decode };
