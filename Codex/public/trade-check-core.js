(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.TradeCheckCore = factory();
})(globalThis, () => {
  const MAX_AGE_MS = 30000;
  const finitePositive = value => Number.isFinite(value) && value > 0;
  const bad = (code, extra) => ({ok:false,code,...extra});
  const timeMs = stamp => finitePositive(stamp) ? (stamp >= 1e12 ? stamp : stamp*1000) : null;

  function inspectBook(book, pair, now = Date.now()) {
    if (!book || !pair || book.key!==pair.venue || book.raw!==pair.product ||
        typeof book.base!=="string" || !book.base || typeof book.quote!=="string" || !book.quote)
      return bad("BOOK");
    if (book.partial || book.status==="Partial" || book.status==="STALE" || book.status==="OFFLINE")
      return bad("BOOK");
    if (!finitePositive(now) || !finitePositive(book.at) || book.at>now+2000 || now-book.at>MAX_AGE_MS)
      return bad("STALE");
    const providerTime=timeMs(book.time);
    if (book.time != null && (!providerTime || providerTime>now+2000 || now-providerTime>MAX_AGE_MS))
      return bad("STALE");
    const valid = (rows,dir) => Array.isArray(rows) && rows.length>0 && rows.length<=100 &&
      rows.every((v,i)=>v && finitePositive(v.price) && finitePositive(v.size) &&
        finitePositive(v.price*v.size) && (!i || dir*(v.price-rows[i-1].price)>0));
    if (!valid(book.bids,-1) || !valid(book.asks,1) || book.bids[0].price>=book.asks[0].price)
      return bad("BOOK");
    return {ok:true, stamp:Math.min(book.at,providerTime??book.at), source:providerTime===null?"receipt":"exchange"};
  }

  // The opening amount is quote notional, excluding fee; close the same base quantity.
  function sweep(levels, amount, byQuote) {
    let remaining=amount, base=0, quote=0, used=0;
    for(const level of levels) {
      const weight=byQuote?level.price:1, take=Math.min(level.size,remaining/weight);
      if (!(take>0)) break;
      const value=take*level.price;
      base+=take; quote+=value; used++;
      if(take>=remaining/weight)return {base,quote,average:quote/base,levels:used};
      remaining-=byQuote?value:take;
    }
    // Tolerance only for representational noise, not an actually partial fill.
    return remaining<=amount*8*Number.EPSILON && finitePositive(base) ?
      {base,quote,average:quote/base,levels:used} : null;
  }

  function estimate(book, {pair,side,notional,feePct=null,now=Date.now()}={}) {
    if (!["long","short"].includes(side) || !finitePositive(notional) || notional>1e14 ||
        (feePct!==null && (!Number.isFinite(feePct)||feePct<0||feePct>=100)))return bad("INPUT");
    if (side==="short" && !pair?.venue?.endsWith(":perp"))return bad("SIDE");
    const checked=inspectBook(book,pair,now);
    if (!checked.ok)return checked;
    const isLong=side==="long", openLevels=isLong?book.asks:book.bids, closeLevels=isLong?book.bids:book.asks;
    const open=sweep(openLevels,notional,true);
    if(!open)return bad("OPEN_DEPTH");
    const close=sweep(closeLevels,open.base,false);
    if(!close)return bad("CLOSE_DEPTH");
    if (![open.quote,open.average,open.base,close.quote,close.average].every(finitePositive))return bad("BOOK");
    const bid=book.bids[0].price, ask=book.asks[0].price, spread=ask-bid, mid=bid+spread/2;
    const entrySlipPct=Math.abs(open.average/openLevels[0].price-1)*100;
    const exitSlipPct=Math.abs(close.average/closeLevels[0].price-1)*100;
    const grossCost=Math.max(0,isLong?open.quote-close.quote:close.quote-open.quote);
    const fee=feePct===null?null:feePct/100;
    const fees=fee===null?null:(open.quote+close.quote)*fee;
    const netCost=fees===null?null:grossCost+fees;
    const breakeven=fee===null?null:isLong ? open.average*(1+fee)/(1-fee) : open.average*(1-fee)/(1+fee);
    const spreadPct=spread/mid*100;
    if (![entrySlipPct,exitSlipPct,grossCost,fees??0,netCost??0,breakeven??0,
      spreadPct,grossCost/notional*100,(netCost??0)/notional*100].every(Number.isFinite))
      return bad("BOOK");
    return {ok:true,stamp:checked.stamp,source:checked.source,bid,ask,spread,spreadPct,open,close,
      entrySlipPct,exitSlipPct,grossCost,grossPct:grossCost/notional*100,fees,netCost,
      netPct:netCost===null?null:netCost/notional*100,breakeven};
  }
  return {estimate,inspectBook,MAX_AGE_MS};
});
