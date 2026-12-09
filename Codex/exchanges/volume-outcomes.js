"use strict";
const { minute } = require("./volume-bridge-core");
const retention = 30 * minute;
const durations = [1, 5, 15];
const catchup = 60_000; // one rotation of the bounded bridge scanner
function marketOutcome(symbol, observation, start, now) {
  const asOf = observation?.asOf ?? null;
  const horizons = durations.map(minutes => {
    const end = start + minutes * minute;
    const result = {minutes, end, change:null};
    if (!symbol) return {...result, status:"not-listed"};
    if (end > now || ((asOf === null || end > asOf) && now - end <= catchup))
      return {...result, status:"pending"};
    if (asOf === null || end > asOf)
      return {...result, status:"unavailable"};
    const bars = observation.bars;
    // Require a continuous run of observed closes, not merely two endpoints.
    for (let t = start; t < end; t += minute)
      if (!bars.has(t)) return {...result, status:"unavailable"};
    const first=bars.get(start), last=bars.get(end-minute);
    const change = 100 * (last.close / first.open - 1);
    return Number.isFinite(change)
      ? {...result, status:"ok", change}
      : {...result, status:"unavailable"};
  });
  return {symbol:symbol ?? null, asOf, horizons};
}
function evaluate(record, now, read) {
  const {base, flow:{time}, firstSeen} = record;
  const signal = {base, minute:time, firstSeen};
  if (now - time > retention) return {status:"expired", signal};
  if (!Number.isSafeInteger(firstSeen) || firstSeen < time || firstSeen > now)
    return {status:"unavailable", signal};
  // Always wait until the first *new* candle opens after the signal was seen.
  const start = (Math.floor(firstSeen / minute) + 1) * minute;
  const markets = {};
  for (const type of ["spot","perp"]) {
    const symbol = record[type];
    markets[type] = marketOutcome(symbol,symbol ? read(type,symbol) : null,start,now);
  }
  const states = Object.values(markets).flatMap(m=>m.horizons.map(h=>h.status));
  return {
    status:states.includes("ok")?"ok":states.includes("pending")?"pending":"unavailable",
    signal, start, markets,
  };
}
function outcome(query, find, read, now = Date.now()) {
  const base=query.get("base"), raw=query.get("minute"), time=Number(raw);
  if (!/^[A-Z0-9]{2,22}$/.test(base || "") || !/^\d{1,16}$/.test(raw || "") ||
      !Number.isSafeInteger(time) || time<=0 || time%minute!==0 || time>now)
    return {status:"invalid"};
  const record=find(base+"@"+time);
  if (!record || record.base!==base || record.flow?.time!==time || !record.flow.spike)
    return {status:"not-found"};
  return evaluate(record,now,read);
}
module.exports = {outcome,retention,marketOutcome};
