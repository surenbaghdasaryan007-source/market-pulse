"use strict";
const minute = 60_000;
const number = v => v == null || v === "" ? NaN : Number(v);
const pct = (first, last) => 100 * (last / first - 1);
function bar(t, o, c) {
  const time=number(t), open=number(o), close=number(c);
  return Number.isSafeInteger(time) && time>0 && time % minute===0
    && Number.isFinite(open) && open>0 && Number.isFinite(close) && close>0
    ? {time,open,close} : null;
}
function binanceBar(row) {
  if (!Array.isArray(row)) return null;
  const result=bar(row[0],row[1],row[4]);
  const volume=number(row[7]), trades=number(row[8]), taker=number(row[10]);
  if (!result || volume<0 || !Number.isFinite(volume) || !Number.isSafeInteger(trades) || trades<0) return null;
  return {...result, volume, trades, taker:Number.isFinite(taker) && taker>=0 && taker<=volume ? taker : null};
}
function bingxBar(row, type) {
  if (!row) return null;
  return type==="spot" ? bar(row[0],row[1],row[4]) : bar(row.time,row.open,row.close);
}
function indexBars(rows) {
  const result=new Map(), ambiguous=new Set();
  for (const r of rows) {
    if (!r || ambiguous.has(r.time)) continue;
    if (result.has(r.time)) { result.delete(r.time); ambiguous.add(r.time); }
    else result.set(r.time,r);
  }
  return result;
}
function summarize(rows, time, asOf) {
  const current=rows.get(time);
  if (!current || time>asOf) return null;
  const history=Array.from({length:20},(_,i)=>rows.get(time-(i+1)*minute));
  const complete=history.every(Boolean);
  const sorted=complete ? history.map(r=>r.volume).sort((a,b)=>a-b) : [];
  const baseline=complete ? (sorted[9]+sorted[10])/2 : null;
  const ratio=baseline>0 ? current.volume/baseline : null;
  const buyShare=current.volume>0 && current.taker!==null ? 100*current.taker/current.volume : null;
  return {
    time, forming:time+minute>asOf, change:pct(current.open,current.close), volume:current.volume,
    trades:current.trades, baseline, ratio, buyShare,
    pressure:buyShare===null ? null : buyShare>=60 ? "buy" : buyShare<=40 ? "sell" : "mixed",
    // Forming bar's real traded volume is compared to full baseline minutes.
    spike:ratio>=3 && current.volume>=25000 && current.trades>=20,
  };
}
function comparison(rows, time, asOf) {
  const current=rows.get(time);
  if (!current || time+minute>asOf) return null;
  return pct(current.open,current.close);
}
function bridgePairs(src, spot, perp) {
  const result=new Map();
  for (const m of src.values()) {
    if (m.quote!=="USDT" || !/^[A-Z0-9]{2,22}$/.test(m.base) || m.raw!==m.base+"USDT") continue;
    const id=m.base+"-USDT";
    const same = market => market?.base===m.base && market?.quote===m.quote && market.raw===id;
    const b=spot.get(id), p=perp.get(id);
    if (same(b) || same(p))
      result.set(m.base,{base:m.base,binance:m.raw,spot:same(b)?b.raw:null,perp:same(p)?p.raw:null});
  }
  return result;
}
module.exports = {minute,binanceBar,bingxBar,indexBars,summarize,comparison,bridgePairs};
