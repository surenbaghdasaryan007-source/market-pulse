"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const {createAccess,sameOrigin}=require("../planner-access");
const key="test-only-not-a-live-secret".repeat(2);
test("PRO sessions require a configured signing secret and reject malformed claims",()=>{
  const open=createAccess("");
  assert.equal(open.enabled,false);
  assert.equal(open.exchange("fake"),null);
  assert.equal(open.session({headers:{cookie:"mp_planner_session=fake"}}),null);
  assert.throws(()=>open.issue("tester"));
  assert.throws(()=>createAccess(key).issue("sub with spaces"));
  assert.throws(()=>createAccess(key).issue("tester",169));
});
test("only signed login codes yield HTTP-only cookies, never accept raw codes as sessions",()=>{
  let now=1_800_000_000;
  const a=createAccess(key,{clock:()=>now});
  const grant=a.issue("private_tester",4);
  const cookie=a.exchange(grant);
  assert.match(cookie,/HttpOnly; Secure; SameSite=Strict/);
  const header=cookie.split(";")[0];
  assert.equal(a.session({headers:{cookie:header}}),"private_tester");
  assert.equal(a.session({headers:{cookie:"mp_planner_session="+grant}}),null);
  assert.equal(a.session({headers:{cookie:header+"; "+header}}),null);
  const [body,sig]=grant.split(".");
  assert.equal(a.exchange(body+"."+(sig.startsWith("A")?"B":"A")+sig.slice(1)),null);
  assert.equal(createAccess(key+"another").exchange(grant),null);
  now+=4*3600;
  assert.equal(a.session({headers:{cookie:header}}),null);
  assert.equal(a.exchange(grant),null);
});
test("rejects cross-site login and accepts exact public host",()=>{
  const r=headers=>sameOrigin({headers});
  assert.equal(r({host:"example.com",origin:"https://example.com","sec-fetch-site":"same-origin"}),true);
  assert.equal(r({host:"example.com",origin:"https://other.com","sec-fetch-site":"cross-site"}),false);
  assert.equal(r({host:"example.com",origin:"https://example.com.other.com"}),false);
  assert.equal(r({host:"example.com","sec-fetch-site":"same-site"}),false);
  assert.equal(r({host:"example.com","sec-fetch-site":"same-origin"}),true);
});

test("Telegram consent may use the signed grant lifetime, but never extends browser authentication",()=>{
  let now=1_800_000_000;
  const a=createAccess(key,{clock:()=>now});
  const proof=a.exchange(a.issue("watcher",48)).split(";")[0];
  const request={headers:{cookie:proof}};
  assert.deepEqual(a.entitlement(request),{subject:"watcher",expiresAt:now+48*3600});
  now+=12*3600;
  assert.equal(a.entitlement(request),null);
});

test("two invitations retain distinct identities across a server restart and support re-entry",()=>{
  const before=createAccess(key),after=createAccess(key);
  const codes=["pilot_alpha","pilot_beta"].map(id=>before.issue(id,168));
  const cookie=code=>before.exchange(code).split(";")[0];
  const subject=code=>after.session({headers:{cookie:cookie(code)}});
  assert.deepEqual(codes.map(subject),["pilot_alpha","pilot_beta"]);
  assert.equal(after.session({headers:{cookie:after.logout().split(";")[0]}}),null);
  assert.equal(after.session({headers:{cookie:after.exchange(codes[0]).split(";")[0]}}),"pilot_alpha");
});
