const assert = require("node:assert/strict");
const { chromium } = require("playwright");

// Local interaction fixture only. Never served by the application.
const start = Math.floor(Date.now()/3600000)*3600-3600*160;
const candles = Array.from({length:160},(_,i)=>{
  const open=100+Math.sin(i/9)*3;
  return {time:start+3600*i,open,high:open+2,low:open-2,close:open+1,volume:100+i};
});
async function check(browser,width) {
  const page=await browser.newPage({viewport:{width,height:920},isMobile:width===390,hasTouch:width===390});
  const errors=[];
  page.on("pageerror",error=>errors.push(error.message));
  await page.route("**/api/chart?*",route=>route.fulfill({json:{candles,source:"kraken",fetchedAt:new Date().toISOString()}}));
  await page.goto((process.env.QA_BASE_URL || "http://localhost:3002")+"/charts");
  const host=page.locator("#terminalCanvas"), plot=host.locator(".mp-plot");
  await page.waitForFunction(()=>document.querySelector("#terminalCanvas")?.dataset.drawingCount==="0");
  await page.locator("#chartToolsDetails > summary").click();
  await page.locator("[data-tool=trend]").click();
  await plot.scrollIntoViewIfNeeded();
  const box=await plot.boundingBox();
  for(const [x,y] of [[.25,.4],[.7,.6]]) {
    const position={x:(box.width-80)*x,y:(box.height-30)*y};
    if(width===390) await plot.tap({position}); else await plot.click({position});
  }
  const key='mp-draw:v2:["kraken:spot","BTCUSD"]';
  const read=()=>page.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
  const old=await read();
  assert.equal(old.length,1);
  const point=await plot.locator('svg [data-anchor="1"]').boundingBox();
  const x=point.x+point.width/2,y=point.y+point.height/2;
  if(width===390) {
    const cdp=await page.context().newCDPSession(page);
    for(const [type,touchPoints] of [["touchStart",[{x,y}]],["touchMove",[{x:x-22,y:y+23}]],["touchEnd",[]]]) {
      await cdp.send("Input.dispatchTouchEvent",{type,touchPoints});
    }
    await cdp.detach();
  } else {
    await page.mouse.move(x,y); await page.mouse.down(); await page.mouse.move(x-22,y+23); await page.mouse.up();
  }
  assert.notDeepEqual((await read())[0].points[1],old[0].points[1]);
  await page.locator("#drawingUndo").click();
  assert.deepEqual(await read(),old);
  await page.locator("#drawingRedo").click();
  const saved=await read();
  await page.reload();
  await plot.locator('svg [data-index="0"]').first().waitFor({state:"attached"});
  assert.deepEqual(await read(),saved);

  if(!await page.locator("#chartToolsDetails").evaluate(d=>d.open))await page.locator("#chartToolsDetails > summary").click();
  await page.locator("[data-tool=short]").click();
  await plot.scrollIntoViewIfNeeded();
  await plot.click({position:{x:(box.width-72)*.45,y:(box.height-24)*.52}});
  const position=(await read()).find(d=>d.type==="short");
  assert.equal(position.points.length,3);
  assert.ok(position.points[1].price<position.points[0].price && position.points[2].price>position.points[0].price);
  await page.reload();await plot.locator('svg text').filter({hasText:'Шорт'}).first().waitFor();
  assert.deepEqual((await read()).find(d=>d.type==="short"),position);
  assert.deepEqual(errors,[]);
  await page.close();
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM || "/usr/bin/chromium",args:["--no-sandbox","--disable-gpu"]});
  try { for(const width of [390,1440]) await check(browser,width); }
  finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
