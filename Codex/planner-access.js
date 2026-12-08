"use strict";
const {createHmac,timingSafeEqual}=require("node:crypto");
const TTL=7*86400, sessionTTL=12*3600, COOKIE="mp_planner_session";
const subOk=sub=>typeof sub==="string"&&/^[A-Za-z0-9_-]{3,64}$/.test(sub);
function createAccess(secret,{clock=()=>Math.floor(Date.now()/1000)}={}) {
  const enabled=typeof secret==="string"&&Buffer.byteLength(secret)>=32;
  const mac=body=>createHmac("sha256",secret).update("market-pulse:planner:v1:"+body).digest();
  function encode(kind,sub,exp,grantExp) {
    if(!enabled||!subOk(sub)||!Number.isSafeInteger(exp))throw Error("Подпись PRO не настроена или неверный идентификатор.");
    const body=Buffer.from(JSON.stringify({v:1,kind,sub,exp,...(grantExp===undefined?{}:{grantExp})})).toString("base64url");
    return body+"."+mac(body).toString("base64url");
  }
  function verify(token,kind) {
    if(!enabled||typeof token!=="string"||token.length>400||!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(token))return null;
    const [body,signature]=token.split(".");
    try {
      const bytes=Buffer.from(signature,"base64url"), expected=mac(body);
      if(bytes.length!==expected.length||bytes.toString("base64url")!==signature||!timingSafeEqual(bytes,expected))return null;
      const payload=JSON.parse(Buffer.from(body,"base64url").toString("utf8"));
      const now=clock();
      return payload?.v===1&&payload.kind===kind&&subOk(payload.sub)&&Number.isSafeInteger(payload.exp)&&
        payload.exp>now&&payload.exp<=now+(kind==="session"?sessionTTL:TTL) &&
        (payload.grantExp===undefined || (kind==="session"&&Number.isSafeInteger(payload.grantExp)&&
        payload.grantExp>=payload.exp&&payload.grantExp<=now+TTL))?payload:null;
    }catch{return null;}
  }
  function issue(sub,hours=24) {
    if(!Number.isInteger(hours)||hours<1||hours>168)throw Error("Срок кода: целое число часов от 1 до 168.");
    return encode("grant",sub,clock()+hours*3600);
  }
  function exchange(token) {
    const grant=verify(token,"grant");
    if(!grant)return null;
    const now=clock(),exp=Math.min(grant.exp,now+sessionTTL);
    return COOKIE+"="+encode("session",grant.sub,exp,grant.exp)+"; Max-Age="+(exp-now)+
      "; Path=/api/lab/trade-planner; HttpOnly; Secure; SameSite=Strict";
  }
  function entitlement(req) {
    const cookies=typeof req.headers.cookie==="string"?req.headers.cookie:"";
    if(cookies.length>8192)return null;
    const named=cookies.split(";").map(x=>x.trim()).filter(x=>x.startsWith(COOKIE+"="));
    if(named.length!==1)return null;
    const claim=verify(named[0].slice(COOKIE.length+1),"session");
    return claim ? {subject:claim.sub,expiresAt:claim.grantExp??claim.exp} : null;
  }
  function session(req) {return entitlement(req)?.subject??null;}
  const logout=()=>COOKIE+"=; Max-Age=0; Path=/api/lab/trade-planner; HttpOnly; Secure; SameSite=Strict";
  return {enabled,issue,exchange,session,entitlement,logout};
}
function sameOrigin(req) {
  if(["cross-site","same-site"].includes(req.headers["sec-fetch-site"]))return false;
  if(!req.headers.origin)return !req.headers["sec-fetch-site"]||["none","same-origin"].includes(req.headers["sec-fetch-site"]);
  try {
    const origin=new URL(req.headers.origin);
    return ["https:","http:"].includes(origin.protocol)&&origin.host===req.headers.host;
  }catch{return false;}
}
module.exports={createAccess,sameOrigin};
