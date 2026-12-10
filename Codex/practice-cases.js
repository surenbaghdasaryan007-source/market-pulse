"use strict";
const {createHash, randomInt} = require("node:crypto");
const HOUR = 3600, VISIBLE = 72, CONTINUATION = 24;
const cases = new Map();
for (const {symbol, start, rows} of require("./data/practice-hourly.json")) {
  for (let offset = 0; offset + VISIBLE + CONTINUATION <= rows.length; offset += VISIBLE + CONTINUATION) {
    const id = createHash("sha256").update(symbol + ":" + (start + offset * HOUR)).digest("hex").slice(0, 16);
    cases.set(id, rows.slice(offset, offset + VISIBLE + CONTINUATION));
  }
}
function bars(id, from, to) {
  const rows = cases.get(id);
  const scale = 100 / rows[0][0], volScale = 100 / rows[0][4];
  return rows.slice(from, to).map(([o,h,l,c,v],i) => ({
    time:(from+i+1)*HOUR, open:o*scale, high:h*scale, low:l*scale, close:c*scale, volume:v*volScale,
  }));
}
function practice(query) {
  if (query.has("id")) {
    const id = query.get("id"), offset = Number(query.get("offset"));
    if (!cases.has(id) || !query.has("offset") || !Number.isInteger(offset) || offset < 0 || offset >= CONTINUATION)
      throw Object.assign(Error("Неизвестный пример или шаг истории."), {status:400});
    const count = query.get("rest") === "1" ? CONTINUATION-offset : 1;
    return {id, bars:bars(id,VISIBLE+offset,VISIBLE+offset+count)};
  }
  const seen = new Set((query.get("seen") || "").split(",").slice(-cases.size));
  const ids = [...cases.keys()];
  let pool = ids.filter(id => !seen.has(id));
  if (!pool.length) pool = ids.filter(id => id !== [...seen].at(-1));
  const id = pool[randomInt(pool.length)];
  return {id, total:ids.length, continuation:CONTINUATION, bars:bars(id,0,VISIBLE)};
}
module.exports = {practice};
