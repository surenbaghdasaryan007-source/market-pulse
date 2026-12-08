"use strict";

const { fill, milliseconds, load } = require("./tape");
const LIMIT = 100;
const HOUR = 3600000;

// Some exchanges return 64-bit trade IDs as JSON integers. Keep them exact.
async function read(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw Error("Биржа HTTP " + response.status);
  return JSON.parse(await response.text(), (_, value, context) =>
    typeof value === "number" && Number.isInteger(value) && !Number.isSafeInteger(value)
      ? context.source : value);
}
function endpoint(url, params) {
  return url + "?" + new URLSearchParams(params);
}
async function page(key, market, start, end, cursor = {}, get = read, recent = load) {
  const [exchange, type] = key.split(":"), spot = type === "spot", raw = market.raw;
  let rows, next = null, partial = "", sample = false;
  const row = (...args) => fill(market, ...args);
  if (exchange === "kraken") {
    const since = cursor.id || String(BigInt(start - 1) * 1000000n);
    const d = await get(endpoint("https://api.kraken.com/0/public/Trades", { pair: raw, since, count: 1000 }));
    if (d.error?.length || !d.result) throw Error("Kraken: история недоступна");
    const trades = Object.entries(d.result).find(([name]) => name !== "last")?.[1];
    if (!Array.isArray(trades)) throw Error("Kraken: нет страницы сделок");
    rows = trades.map(v => row(v[6], v[0], v[1], v[3] === "b" ? "buy" : "sell", +v[2] * 1000));
    if (trades.length === 1000 && rows.every(v => !v || v.time <= end)) next = { id: String(d.result.last) };
  } else if (exchange === "binance") {
    const lower = cursor.start || start;
    const upper = Math.min(end, lower + HOUR - 1);
    const params = {symbol:raw, limit:1000};
    if (cursor.id) params.fromId = cursor.id;
    else Object.assign(params, {startTime:lower,endTime:upper});
    const trades = await get(endpoint(spot ? "https://data-api.binance.vision/api/v3/aggTrades" :
      "https://fapi.binance.com/fapi/v1/aggTrades",params));
    rows = trades.map(v => row(v.a, v.p, v.q, v.m ? "sell" : "buy", +v.T, true));
    if (trades.length === 1000 && +trades.at(-1).T <= upper)
      next = {start:lower,id:String(BigInt(trades.at(-1).a)+1n)};
    else if (upper < end) next = {start:upper+1};
    rows=rows.filter(v=>!v || v.time>=lower && v.time<=upper);
  } else if (exchange === "mexc" && spot) {
    // MEXC can omit aggregate IDs. Split saturated time windows before storing
    // them, so adjacent pages never share a millisecond.
    const lower=cursor.start ?? start, upper=cursor.end ?? Math.min(end,lower+HOUR-1);
    const trades=await get(endpoint("https://api.mexc.com/api/v3/aggTrades",{
      symbol:raw,startTime:lower,endTime:upper,limit:1000
    }));
    if(!Array.isArray(trades) || trades.some(v=>!Number.isFinite(+v.T) || +v.T<lower || +v.T>upper))
      throw Error("MEXC не подтвердила запрошенный интервал");
    partial=cursor.partial||"";
    if(trades.length>=1000 && upper>lower){
      rows=[];
      next={start:lower,end:lower+Math.floor((upper-lower)/2),partial};
    }else{
      if(trades.length>=1000)partial="MEXC достигла лимита одной миллисекунды; покрытие неполное.";
      rows=trades.map((v,i)=>row(v.a??("window-"+lower+"-"+i),v.p,v.q,
        v.m===true?"sell":v.m===false?"buy":null,+v.T,true));
      if(upper<end)next={start:upper+1,partial};
    }
  } else if (exchange === "bingx" && !spot) {
    const params={symbol:raw,timestamp:Date.now(),limit:100};
    if(cursor.before)params.fromId=String(BigInt(cursor.before)>99n?BigInt(cursor.before)-99n:0n);
    const d=await get(endpoint("https://open-api.bingx.com/openApi/swap/v1/market/historicalTrades",params));
    if(Number(d.code)!==0 || !Array.isArray(d.data))throw Error("BingX: история недоступна");
    rows=d.data.map(v=>row(v.id,v.price,v.qty,v.isBuyerMaker?"sell":"buy",+v.time));
    const ordered=rows.filter(Boolean).sort((a,b)=>a.time-b.time);
    if(cursor.before && (!rows.some(v=>v?.id===cursor.before) || !ordered.some(v=>BigInt(v.id)<BigInt(cursor.before)))){
      partial="BingX не подтвердила продолжение истории до начала интервала.";
    }else if(ordered.length && ordered[0].time>start){
      const oldestId=ordered.reduce((min,v)=>BigInt(v.id)<min?BigInt(v.id):min,BigInt(ordered[0].id));
      next={before:String(oldestId)};
    }else if(!ordered.length)partial="BingX вернула пустую выборку; покрытие не подтверждено.";
  } else if (exchange === "bitget" || exchange === "okx" || exchange === "gate") {
    const upper = cursor.end || end, lower = Math.max(start, upper - HOUR + 1);
    let trades;
    if (exchange === "bitget") {
      const params = {symbol:raw,startTime:lower,endTime:upper,limit:LIMIT};
      if (!spot) params.productType = "USDT-FUTURES";
      if (cursor.id) params.idLessThan = cursor.id;
      const d = await get(endpoint("https://api.bitget.com/api/v2/" + (spot ? "spot" : "mix") + "/market/fills-history", params));
      if (d.code !== "00000") throw Error("Bitget: история недоступна");
      trades=d.data; rows=trades.map(v=>row(v.tradeId,v.price,v.size,String(v.side).toLowerCase(),+v.ts));
    } else if (exchange === "okx") {
      const params={instId:raw,limit:LIMIT};
      if(cursor.id) params.after=cursor.id;
      else {params.type="2";params.after=upper+1;}
      const d=await get(endpoint("https://www.okx.com/api/v5/market/history-trades",params));
      if(d.code!=="0")throw Error("OKX: история недоступна");
      trades=d.data;rows=trades.map(v=>row(v.tradeId,v.px,v.sz,v.side,+v.ts,Number(v.count)>1));
    } else {
      const params={limit:LIMIT};
      params[spot?"currency_pair":"contract"]=raw;
      if(cursor.id){params.last_id=cursor.id;if(spot)params.reverse="true";}
      else {params.from=Math.floor(lower/1000);params.to=Math.floor(upper/1000);}
      trades=await get(endpoint("https://api.gateio.ws/api/v4/"+(spot?"spot":"futures/usdt")+"/trades",params));
      rows=trades.map(v=>row(v.id,v.price,spot?v.amount:Math.abs(v.size),spot?v.side:v.size>0?"buy":"sell",milliseconds(v.create_time_ms??v.create_time)));
    }
    const last=rows.at(-1);
    if(cursor.id && last && /^\d+$/.test(last.id) && BigInt(last.id)>=BigInt(cursor.id) && trades.length===LIMIT)
      throw Error("Биржа не продвинула курсор в прошлое");
    const boundary=exchange==="okx"?start:lower;
    if(trades.length===LIMIT && last?.time>=boundary && last.id!=null) next={end:upper,id:last.id};
    else if(exchange!=="okx" && lower>start) next={end:lower};
    // Adjacent windows meet at the boundary. Native trade IDs deduplicate
    // the shared instant and preserve sub-millisecond Gate timestamps.
    if(exchange!=="okx") rows=rows.filter(v=>!v || (v.time>=lower && v.time<=upper));
  } else {
    rows=await recent(key,market);
    sample=true;
    partial="Биржа вернула только последние исполнения; полнота интервала не подтверждена.";
  }
  if(rows.some(v=>!v) || (next && JSON.stringify(next)===JSON.stringify(cursor)))
    throw Error("Биржа вернула некорректную страницу истории");
  return {rows:rows.filter(v=>v.time>=start && v.time<=end),next,partial,sample};
}
module.exports={page};
