"use strict";
const {createHmac,timingSafeEqual}=require("node:crypto");
const TTL=7*86400, sessionTTL=12*3600, COOKIE="mp_planner_session";
const subOk=sub=>typeof sub==="string"&&/^[A-Za-z0-9_-]{3,64}$/.test(sub);
function createAccess(secret,{clock=()=>Math.floor(Date.now()/1000),accounts={}}={}) {
  const enabled=typeof secret==="string"&&Buffer.byteLength(secret)>=32;
  const mac=body=>createHmac("sha256",secret).update("market-pulse:planner:v1:"+body).digest();
  function encode(kind,sub,exp,grantExp,material) {
    if(!enabled||!subOk(sub)||!Number.isSafeInteger(exp))throw Error("Подпись PRO не настроена или неверный идентификатор.");
    const body=Buffer.from(JSON.stringify({v:1,kind,sub,exp,...(grantExp===undefined?{}:{grantExp}),...(material?{material}:{})})).toString("base64url");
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
        payload.exp>now&&payload.exp<=now+(kind.endsWith("session")?sessionTTL:TTL) &&
        (payload.grantExp===undefined || (kind.endsWith("session")&&Number.isSafeInteger(payload.grantExp)&&
        payload.grantExp>=payload.exp&&payload.grantExp<=now+TTL))?payload:null;
    }catch{return null;}
  }
  function issue(sub,hours=24,kind="grant",material) {
    if(!Number.isInteger(hours)||hours<1||hours>168)throw Error("Срок кода: целое число часов от 1 до 168.");
    if(!["grant","login"].includes(kind))throw Error("Неверный тип входа.");
    if(material!==undefined&&(kind!=="login"||typeof material!=="string"||!/^[a-z0-9-]{1,48}$/.test(material)))throw Error("Неверный материал.");
    return encode(kind,sub,clock()+hours*3600,undefined,material);
  }
  function exchange(token) {
    const grant=verify(token,"grant")||verify(token,"login");
    if(!grant)return null;
    const now=clock(),exp=Math.min(grant.exp,now+sessionTTL);
    return COOKIE+"="+encode(grant.kind==="grant"?"session":"login-session",grant.sub,exp,grant.exp,grant.material)+"; Max-Age="+(exp-now)+
      "; Path=/api/lab/trade-planner; HttpOnly; Secure; SameSite=Strict";
  }
  function identity(req) {
    const cookies=typeof req.headers.cookie==="string"?req.headers.cookie:"";
    if(cookies.length>8192)return null;
    const named=cookies.split(";").map(x=>x.trim()).filter(x=>x.startsWith(COOKIE+"="));
    if(named.length!==1)return null;
    const token=named[0].slice(COOKIE.length+1);
    return verify(token,"session")||verify(token,"login-session");
  }
  function account(sub){return Object.hasOwn(accounts,sub)?accounts[sub]:null;}
  function entitlement(req){
    const claim=identity(req);
    if(!claim)return null;
    const until=account(claim.sub)?.proUntil;
    const expiresAt=Math.max(claim.kind==="session"?(claim.grantExp??claim.exp):0,Number.isSafeInteger(until)?until:0);
    return expiresAt>clock()?{subject:claim.sub,expiresAt}:null;
  }
  function owns(req,id){
    const claim=identity(req), materials=claim&&account(claim.sub)?.materials;
    return !!claim&&((claim.kind==="login-session"&&claim.material===id)||(Array.isArray(materials)&&materials.includes(id)));
  }
  function session(req) {return entitlement(req)?.subject??null;}
  const logout=()=>COOKIE+"=; Max-Age=0; Path=/api/lab/trade-planner; HttpOnly; Secure; SameSite=Strict";
  return {enabled,issue,exchange,session,entitlement,identity,owns,logout};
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
