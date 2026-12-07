"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const os=require("node:os");
const {createPlannerTelegram,WEBHOOK}=require("../planner-telegram");

const OP="https://market-pulse.example", SECRET="A_telegram_webhook_secret_01234";
const TG={
  MP_PLANNER_TELEGRAM_TOKEN:"123456789:abcdefghijabcdefghijabcdefghijabcdefghij",
  MP_PLANNER_TELEGRAM_BOT:"ExamplePlannerBot",
  MP_PLANNER_TELEGRAM_WEBHOOK_SECRET:SECRET,
  MP_PLANNER_TELEGRAM_PUBLIC_URL:OP,
};
const HDR={"x-telegram-bot-api-secret-token":SECRET};
const fake=(calls,info="",name=TG.MP_PLANNER_TELEGRAM_BOT,id=123456789)=>async(method,body)=>{
  calls.push([method,body]);
  if(method==="getMe")return {is_bot:true,username:name,id};
  if(method==="getWebhookInfo")return {url:info};
  if(method==="setWebhook")return true;
  if(method==="sendMessage")return {message_id:210};
  assert.fail(method);
};
const payload=(text,id=17,type="private",from=id)=>({message:{text,chat:{id,type},from:{id:from,is_bot:false}}});
const start=reply=>new URL(reply.url).searchParams.get("start");

test("planner never borrows legacy bot credentials; configured and ready are separate",async()=>{
 const a=createPlannerTelegram({env:{TELEGRAM_BOT_TOKEN:TG.MP_PLANNER_TELEGRAM_TOKEN,TELEGRAM_CHAT_ID:"17"}});
 assert.equal(a.status("alex").configured,false);
 assert.equal(a.authorized(HDR),false);
 assert.equal(await a.ensureWebhook(OP),false);
 assert.throws(()=>a.connect("alex",2_000_000_000),{status:503});
 const calls=[];
 const b=createPlannerTelegram({env:{...TG,MP_PLANNER_TELEGRAM_PUBLIC_URL:""},telegram:fake(calls)});
 assert.equal(b.status("alex").configured,true);
 assert.equal(b.status("alex").ready,false);
 assert.equal(await b.ensureWebhook(OP),false);
 assert.deepEqual(calls,[]);
});

test("automatic registration checks exact bot ID and never overwrites a different destination",async()=>{
 const calls=[];
 const a=createPlannerTelegram({env:TG,telegram:fake(calls,"https://other.example"+WEBHOOK)});
 assert.equal(await a.ensureWebhook(OP),false);
 assert.deepEqual(calls.map(c=>c[0]),["getMe","getWebhookInfo"]);
 assert.equal(a.status("alex").reason,"У бота уже установлен другой webhook");
 const wrong=[];
 assert.equal(await createPlannerTelegram({env:TG,telegram:fake(wrong,"","WrongPlannerBot")}).ensureWebhook(OP),false);
 assert.deepEqual(wrong.map(c=>c[0]),["getMe"]);
 const same=[];
 const b=createPlannerTelegram({env:TG,telegram:fake(same,OP+WEBHOOK)});
 assert.equal(await b.ensureWebhook("https://other.example"),false);
 const [x,y]=await Promise.all([b.ensureWebhook(OP),b.ensureWebhook(OP)]);
 assert.equal(x,true);assert.equal(y,true);
 assert.deepEqual(same.map(c=>c[0]),["getMe","getWebhookInfo","setWebhook"]);
 assert.deepEqual(same[2][1],{url:OP+WEBHOOK,secret_token:SECRET,allowed_updates:["message"],drop_pending_updates:false});
 assert.equal(b.status("alex").ready,true);
 assert.equal(JSON.stringify(b.status("alex")).includes(SECRET),false);
});

test("manual registration verifies the endpoint without changing it and requires pinned public origin",async()=>{
 const calls=[];
 const a=createPlannerTelegram({env:{...TG,MP_PLANNER_TELEGRAM_PUBLIC_URL:"",MP_PLANNER_TELEGRAM_MANUAL_WEBHOOK:"1"},
  telegram:fake(calls,OP+WEBHOOK)});
 assert.equal(await a.ensureWebhook(),false);
 assert.equal(await a.ensureWebhook("https://other.example"),false);
 assert.equal(await a.ensureWebhook(OP),true);
 assert.deepEqual(calls.map(c=>c[0]),["getMe","getWebhookInfo","getMe","getWebhookInfo"]);
});

test("one-use private links reject obsolete, wrong sender, group messages and secret mismatches",async()=>{
 const calls=[];
 let at=10_000;
 const a=createPlannerTelegram({env:TG,now:()=>at,telegram:fake(calls)});
 await a.ensureWebhook(OP);
 const stale=start(a.connect("alex",at+1200));
 const invite=a.connect("alex",at+180);
 const good=start(invite);
 assert.notEqual(good,stale);
 assert.equal(invite.linkExpiresAt,at+180);
 assert.equal(invite.ready,true);
 assert.equal(invite.connected,false);
 assert.equal(invite.pending,true);
 assert.equal(JSON.stringify(a.status("alex")).includes(good),false);
 assert.equal(a.authorized({...HDR,"x-telegram-bot-api-secret-token":[SECRET]}),false);
 assert.throws(()=>a.webhook({},payload("/start "+good)),{status:403});
 a.webhook(HDR,payload("/start "+stale));
 a.webhook(HDR,payload("/start "+good,17,"group"));
 a.webhook(HDR,payload("/start "+good,17,"private",18));
 assert.equal(a.status("alex").connected,false);
 assert.deepEqual(a.webhook(HDR,payload("/start@ExamplePlannerBot "+good)),{ok:true});
 assert.equal(a.status("alex").connected,true);
 assert.deepEqual(a.recipients(),[{subject:"alex",chatId:"17",linkedAt:at}]);
 assert.equal(JSON.stringify(a.status("alex")).includes("chatId"),false);
 a.webhook(HDR,payload("/start "+good,18));
 assert.deepEqual(a.recipients(),[{subject:"alex",chatId:"17",linkedAt:at}]);
 const clash=start(a.connect("sam",at+1800));
 a.webhook(HDR,payload("/start "+clash,17));
 a.webhook(HDR,payload("/start "+clash,18));
 assert.equal(a.status("sam").connected,false);
 assert.equal(a.connect("alex",at+60).expiresAt,at+60);
 at+=60;
 assert.deepEqual(a.recipients(),[]);
 assert.equal(a.claim("alex","foo"),false);
});

test("expired links, webhook /stop and account disconnect block sends and do not re-use a token",async()=>{
 let at=20_000;
 const calls=[];
 const a=createPlannerTelegram({env:TG,now:()=>at,telegram:fake(calls)});
 await a.ensureWebhook(OP);
 const early=start(a.connect("alex",at+500));
 at+=301;
 a.webhook(HDR,payload("/start "+early));
 assert.equal(a.status("alex").connected,false);
 a.webhook(HDR,payload("/start "+start(a.connect("alex",at+100))));
 assert.equal(a.claim("alex","signal"),true);
 assert.equal(a.claim("alex","signal"),false);
 await assert.rejects(a.send(17,"signal",{subject:"other-subject",linkedAt:at}),{status:403});
 assert.deepEqual(await a.send(17,"<plaintext>&",{subject:"alex",linkedAt:at}),{sent:true});
 assert.deepEqual(calls.at(-1),["sendMessage",{chat_id:"17",text:"<plaintext>&"}]);
 a.webhook(HDR,payload("/stop",17,"private",18));
 assert.equal(a.status("alex").connected,true);
 a.webhook(HDR,payload("/stop"));
 assert.equal(a.status("alex").connected,false);
 await assert.rejects(a.send(17,"test"),{status:403});
 const id=start(a.connect("alex",at+50));
 a.disconnect("alex");
 a.webhook(HDR,payload("/start "+id));
 assert.deepEqual(a.recipients(),[]);
});

test("SQLite persists links and claims across restart; reopening with a different bot fails closed",async (t)=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"mp-planner-telegram-"));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const env={...TG,MP_PLANNER_TELEGRAM_DB:path.join(dir,"telegram.db")}, now=()=>30000;
 let a=createPlannerTelegram({env,now,telegram:fake([])});
 assert.equal(await a.ensureWebhook(OP),true);
 a.webhook(HDR,payload("/start "+start(a.connect("owner",31500))));
 assert.equal(a.claim("owner","persisted"),true);
 a.close();
 a=createPlannerTelegram({env:{...env,MP_PLANNER_TELEGRAM_TOKEN:env.MP_PLANNER_TELEGRAM_TOKEN+"a"},now,telegram:fake([])});
 assert.equal(a.status("owner").ready,false);
 assert.equal(await a.ensureWebhook(OP),true);
 assert.equal(a.status("owner").storage,"sqlite");
 assert.equal(a.status("owner").linked,true);
 assert.equal(a.claim("owner","persisted"),false);
 assert.deepEqual(a.recipients(),[{subject:"owner",chatId:"17",linkedAt:30000}]);
 assert.equal(fs.statSync(env.MP_PLANNER_TELEGRAM_DB).mode&0o777,0o600);
 const other=createPlannerTelegram({env:{...env,MP_PLANNER_TELEGRAM_BOT:"OtherPlannerBot"},now,telegram:fake([])});
 assert.equal(await other.ensureWebhook(OP),false);
 assert.equal(other.status("owner").ready,false);
 assert.equal(other.status("owner").reason,"Хранилище Telegram недоступно");
 assert.deepEqual(other.recipients(),[]);
 a.close();
});

test("uncertain Telegram errors reveal no token or raw provider response and keep claims",async()=>{
 const fallback=fake([]);
 const a=createPlannerTelegram({env:TG,now:()=>30000,telegram:async(method,body)=>{
   if(method==="sendMessage")throw Error(TG.MP_PLANNER_TELEGRAM_TOKEN);
   return fallback(method,body);
 }});
 await a.ensureWebhook(OP);
 a.webhook(HDR,payload("/start "+start(a.connect("owner",30200))));
 assert.equal(a.claim("owner","questionable"),true);
 await assert.rejects(a.send(17,"text"),e=>e.status===502 && !e.message.includes(TG.MP_PLANNER_TELEGRAM_TOKEN));
 assert.equal(a.claim("owner","questionable"),false);
});

test("signals cannot claim or send using a previous recipient binding after unlink/relink",async()=>{
 let at=4e4;
 const calls=[];
 const a=createPlannerTelegram({env:TG,now:()=>at,telegram:fake(calls)});
 await a.ensureWebhook(OP);
 a.webhook(HDR,payload("/start "+start(a.connect("owner",at+9000))));
 const old=a.recipients()[0];
 a.disconnect(old.subject);
 at++;
 a.webhook(HDR,payload("/start "+start(a.connect("owner",at+9000))));
 const active=a.recipients()[0];
 assert.ok(active.linkedAt>old.linkedAt);
 assert.equal(a.claim(old.subject,"relink",at,old),false);
 assert.equal(a.claim(active.subject,"relink",at,active),true);
 await assert.rejects(a.send(old.chatId,"stale alert",old),{status:403});
 assert.deepEqual(await a.send(active.chatId,"live alert",active),{sent:true});
 assert.equal(calls.filter(c=>c[0]==="sendMessage").length,1);
});

test("recipient limit agrees with monitor; capacity checked at link issuance and redemption",async()=>{
 const a=createPlannerTelegram({env:TG,now:()=>4e4,telegram:fake([])});
 await a.ensureWebhook(OP);
 const delayed=start(a.connect("delayed",41000));
 for(let i=1;i<=80;i++)a.webhook(HDR,payload("/start "+start(a.connect("active"+i,41000)),i));
 assert.equal(a.recipients().length,80);
 assert.throws(()=>a.connect("overflow",41000),{status:429});
 a.webhook(HDR,payload("/start "+delayed,250));
 assert.equal(a.status("delayed").pending,true);
 a.disconnect("active80");
 a.webhook(HDR,payload("/start "+delayed,250));
 assert.equal(a.recipients().length,80);
 assert.equal(a.status("delayed").connected,true);
});

test("bot setup normalizes harmless clipboard wrappers and reports only safe field diagnostics",async()=>{
 const calls=[];
 const a=createPlannerTelegram({env:{...TG,MP_PLANNER_TELEGRAM_TOKEN:'  "bot'+TG.MP_PLANNER_TELEGRAM_TOKEN+'"\n',
  MP_PLANNER_TELEGRAM_BOT:" @"+TG.MP_PLANNER_TELEGRAM_BOT+"  "},telegram:fake(calls)});
 assert.equal(await a.ensureWebhook(OP),true);
 const bad="secret_ending_without_bot_id_should_not_be_repeated";
 const b=createPlannerTelegram({env:{...TG,MP_PLANNER_TELEGRAM_TOKEN:bad},telegram:fake([])});
 const status=b.status("alex");
 assert.equal(status.ready,false);
 assert.match(status.reason,/MP_PLANNER_TELEGRAM_TOKEN/);
 assert.doesNotMatch(JSON.stringify(status),new RegExp(bad));
});
