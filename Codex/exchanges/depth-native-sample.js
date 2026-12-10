"use strict";
const {snapshot,sample,ZEC_MARKETS}=require("./depth-sample");
const VENUES=["binance:spot","binance:perp","bybit:spot","bybit:perp","bingx:spot","bingx:perp",
  "okx:spot","okx:perp","gate:spot","gate:perp","mexc:spot","mexc:perp","bitget:spot","bitget:perp",
  "kraken:spot","hyperliquid:perp"];
const validProduct = raw => typeof raw==="string" && raw.length<=120 && raw!=="." && raw!==".." && /^[\p{L}\p{M}\p{N}\p{S}@._:()-]+$/u.test(raw);
function source(venue,product) {
  if(!VENUES.includes(venue)||!validProduct(product))throw Error("Unsupported instrument");
  const [ex,type]=venue.split(":"), spot=type==="spot",id=encodeURIComponent(product);
  if(ex==="binance")return (spot?"https://data-api.binance.vision/api/v3/":"https://fapi.binance.com/fapi/v1/")+"depth?limit=10&symbol="+id;
  if(ex==="bybit")return "https://api.bytick.com/v5/market/orderbook?limit=25&category="+(spot?"spot":"linear")+"&symbol="+id;
  if(ex==="bingx")return "https://open-api.bingx.com/openApi/"+(spot?"spot/v1/market":"swap/v2/quote")+"/depth?limit=20&symbol="+id;
  if(ex==="okx")return "https://www.okx.com/api/v5/market/books?sz=10&instId="+id;
  if(ex==="gate")return "https://api.gateio.ws/api/v4/"+(spot?"spot/order_book?currency_pair=":"futures/usdt/order_book?contract=")+id+"&limit=10";
  if(ex==="mexc")return spot?"https://api.mexc.com/api/v3/depth?limit=10&symbol="+id:"https://api.mexc.com/api/v1/contract/depth/"+id+"?limit=10";
  if(ex==="bitget")return "https://api.bitget.com/api/v2/"+(spot?"spot/market/orderbook?limit=20":"mix/market/merge-depth?productType=USDT-FUTURES&precision=scale0&limit=15")+"&symbol="+id;
  return null;
}
function parse(venue,product,multiplier,p,receivedAt) {
  const [ex,type]=venue.split(":"), spot=type==="spot";
  let d=p,b,a,time;
  if(ex==="bybit"){
    if(p?.retCode!==0 || p.result?.s!==product)return null;
    d=p.result;b=d.b;a=d.a;time=d.ts;
  } else if(ex==="okx"){
    if(p?.code!=="0")return null;
    d=p.data?.[0];time=d?.ts;
  } else if(ex==="bingx"||ex==="bitget"){
    if(ex==="bingx"?String(p?.code)!=="0":p?.code!=="00000")return null;
    d=p.data;
    if(d?.symbol && d.symbol!==product)return null;
    time=d?.ts??d?.T;
    if(ex==="bingx"&&Array.isArray(d?.bidsCoin)&&Array.isArray(d?.asksCoin)){
      b=d.bidsCoin;a=d.asksCoin;multiplier=1;
    }
  } else if(ex==="mexc"&&!spot){
    if(p?.success!==true)return null;
    d=p.data;time=d?.timestamp;
  } else if(ex==="binance"&&!spot)time=p?.T;
  if(!d||!Number.isFinite(multiplier)||multiplier<=0)return null;
  const norm=x=>Array.isArray(x)?x.map(r=>({price:Number(r?.[0]??r?.p),size:Number(r?.[1]??r?.s)*multiplier})):[];
  const ms=time==null?receivedAt:Number(time);
  if(ms<receivedAt-30000||ms>receivedAt+1000)return null;
  return snapshot(ms,norm(b??d.bids),norm(a??d.asks));
}
async function sampleMarket(venue,product,multiplier,{fetchImpl=fetch,now=Date.now}={}) {
  const url=source(venue,product);
  if(!url)return sample(venue,product,{fetchImpl,now});
  const tracked=ZEC_MARKETS.some(([v,p])=>venue===v&&product===p);
  const r=await fetchImpl(url,{signal:AbortSignal.timeout(5000),redirect:"error",...(tracked?{cache:"no-store"}:{}),headers:{accept:"application/json"}});
  if(!r.ok)throw Error("Source HTTP "+r.status);
  const d=await r.json(),received=now();
  const responseDate=Date.parse(r.headers?.get("date"));
  if(tracked&&(Number(r.headers?.get("age"))>30||responseDate<received-31000))throw Error("Stale HTTP response");
  if(venue==="bingx:spot"&&product==="ZEC-USDT"){
    const stamp=Number(d?.data?.ts);
    if(!Number.isSafeInteger(stamp)||stamp<received-30000||stamp>received+1000)
      throw Error("Missing or stale BingX snapshot timestamp");
  }
  const s=parse(venue,product,multiplier,d,received);
  if(!s)throw Error("Invalid or stale depth");
  return s;
}
module.exports={VENUES,validProduct,source,parse,sampleMarket};
