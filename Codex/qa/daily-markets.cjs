// Local account, touch Chromium, real public candles and depth. A past device
// visit is seeded explicitly; no production profiles or archive rows are written.
const assert=require("node:assert/strict");
const {randomBytes}=require("node:crypto");
const {chromium,devices}=require("playwright");
process.env.MP_PLANNER_PRO_SECRET=randomBytes(32).toString("hex");
const {server}=require("../server");
const {createAccess}=require("../planner-access");
async function tap(target){
  await target.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
  await target.tap();
}
(async()=>{
  await new Promise(r=>server.listen(0,"127.0.0.1",r));
  const origin="http://127.0.0.1:"+server.address().port;
  let browser;
  try{
    browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||"/usr/bin/chromium",args:["--no-sandbox"]});
    const context=await browser.newContext({...devices["Pixel 7"],viewport:{width:390,height:844},locale:"ru-RU",timezoneId:"Asia/Yerevan"});
    const page=await context.newPage();page.setDefaultTimeout(35000);
    const token=createAccess(process.env.MP_PLANNER_PRO_SECRET).issue("mobile_qa",1);
    await page.goto(origin+"/my-markets#invite="+token);
    await tap(page.locator("#marketsForm button"));
    await page.getByText("Начинаем наблюдение.",{exact:false}).waitFor();
    await page.evaluate(()=>{
      const key=Object.keys(localStorage).find(k=>k.startsWith("mp-visit/"));
      localStorage.setItem(key,JSON.stringify(Math.floor(Date.now()/60000)*60000-86400000));
    });
    await page.reload();
    await page.locator("#marketDigest button").waitFor();
    const cards=page.locator(".missed-event"),count=await cards.count();
    const box=await page.locator("#missedTitle").boundingBox();
    assert.ok(box.y>=0&&box.y+box.height<844);
    assert.ok(count<=3);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    const digest=await page.locator("#marketDigest").innerText();
    if(count){
      const first=cards.first(),href=new URL(await first.getAttribute("href"),origin);
      await tap(first);
      await page.waitForURL(href.href);
      await page.getByRole("link",{name:"К текущей цене"}).waitFor();
      assert.equal(await page.locator("#terminalCanvas canvas").count()>0,true);
    }
    console.log(JSON.stringify({mode:"touch-emulation",seededPreviousVisit:true,count,digest,headingY:box.y,chartOpened:count>0},null,2));
    const url=origin+"/trade-check?venue=binance%3Aspot&product=ZECUSDT&compareVenue=bingx%3Aspot&compareProduct=ZEC-USDT&measure=1";
    let lastSession;
    for(const visit of ["new-context","repeat"]){
      const session=visit==="new-context"?await browser.newContext({...devices["Pixel 7"],viewport:{width:390,height:844}}):lastSession;
      lastSession=session;
      const tab=await session.newPage();
      await tab.goto(url);
      await tab.locator('[name="notional"]').fill("1000");
      await tap(tab.locator("#tradeCheckForm button"));
      await tab.locator("#tradeCheckResult[data-compared]").waitFor({timeout:35000});
      console.log(JSON.stringify({visit,mode:"touch-emulation",metrics:await tab.locator("#tradeCheckStatus + p").innerText()}));
      await tab.close();
    }
    // Fault injection affects only one request. The available card must render
    // before the delayed peer finishes. Retrying only that peer must restore comparison.
    let release,attempts=0,binance=0;
    page.on("request",r=>{if(r.url().includes("/api/lab/depth?")&&r.url().includes("ZECUSDT"))binance++;});
    await page.route(/\/api\/lab\/depth\?.*ZEC-USDT/,async route=>{
      if(++attempts===1){await new Promise(r=>release=r);await route.fulfill({status:503,json:{error:"QA delayed source"}});}
      else await route.continue();
    });
    await page.goto(url);await page.locator('[name="notional"]').fill("1000");await tap(page.locator("#tradeCheckForm button"));
    await page.getByRole("button",{name:/Обновить · Binance/}).waitFor();
    assert.equal(await page.locator("#tradeCheckResult[data-compared]").count(),0);
    release();
    await tap(page.getByRole("button",{name:/Повторить · BingX/}));
    await page.locator("#tradeCheckResult[data-compared]").waitFor();
    assert.equal(attempts,2);assert.equal(binance,1);
    assert.equal(await page.locator('[name="notional"]').inputValue(),"1000");
    console.log("Delayed side, failure and individual retry passed.");
  }finally{await browser?.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
