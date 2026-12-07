"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const {createAccess}=require("../planner-access");
const secret="test-only-planner-signing-secret-no-network";
process.env.MP_PLANNER_PRO_SECRET=secret;
for(const suffix of ["TOKEN","BOT","WEBHOOK_SECRET","PUBLIC_URL","DB"])
  delete process.env["MP_PLANNER_TELEGRAM_"+suffix];
const {route}=require("../planner-http");
const {server}=require("../server");
const path="/api/lab/trade-planner/telegram";
const url=new URL("http://127.0.0.1"+path);
const proof=createAccess(secret).exchange(createAccess(secret).issue("test_subject",2)).split(";")[0];
const body=value=>async()=>JSON.stringify(value);
test("Telegram setup is server-gated and unauthenticated calls cannot see linking status",async()=>{
  await assert.rejects(route({method:"GET",headers:{}},url,body({})),{status:403});
  const got=await route({method:"GET",headers:{cookie:proof}},url,body({}));
  assert.equal(got.data.configured,false);
  assert.equal(got.data.linked,false);
  assert.equal(got.data.url,undefined);
  assert.equal(got.data.chatId,undefined);
});
test("link-changing requests require same origin and recognized intent",async()=>{
  const headers={cookie:proof,host:"127.0.0.1","content-type":"application/json"};
  await assert.rejects(route({method:"POST",headers:{...headers,origin:"https://evil.example"}},url,body({action:"connect"})),{status:403});
  await assert.rejects(route({method:"POST",headers},url,body({action:"setChatId"})),{status:400});
});
test("production webhook route rejects unauthenticated delivery even with a valid payload",async()=>{
  await new Promise((resolve,reject)=>server.once("error",reject).listen(0,"127.0.0.1",resolve));
  try{
    const base="http://127.0.0.1:"+server.address().port+"/api/planner-telegram/webhook";
    const response=await fetch(base,{method:"POST",headers:{"content-type":"application/json",
      "x-telegram-bot-api-secret-token":"fake-secret"},body:JSON.stringify({message:{text:"/start anything"}})});
    assert.equal(response.status,403);
    assert.deepEqual(await response.json(),{ok:false});
  }finally{await new Promise(resolve=>server.close(resolve));}
});
