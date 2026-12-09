// An external monotonic clock includes the host wake screen and document reloads.
// Optional QA_ANDROID_CDP connects to an explicitly forwarded device Chrome.
const {chromium,devices} = require("playwright");
const {performance} = require("node:perf_hooks");
const assert = require("node:assert/strict");

(async()=>{
  const device=process.env.QA_ANDROID_CDP;
  const browser=device?await chromium.connectOverCDP(device):await chromium.launch({
    executablePath:process.env.CHROMIUM_PATH||"/usr/bin/chromium",
    args:["--no-sandbox",...(process.env.QA_BROWSER_PROXY?["--proxy-server="+process.env.QA_BROWSER_PROXY]:[])],
  });
  const context=device?browser.contexts()[0]:await browser.newContext({
    ...devices["Pixel 7"],viewport:{width:390,height:844},serviceWorkers:"block",
  });
  const page=await context.newPage();
  try{
    const url=new URL(process.env.QA_BASE_URL||"http://localhost:3013");
    url.searchParams.set("measure","1");
    page.setDefaultTimeout(120000);
    const wall=Date.now(),start=performance.now();
    await page.goto(url.href,{waitUntil:"domcontentloaded",timeout:120000});
    await page.getByRole("link",{name:"Найти объём",exact:true}).click();
    await page.locator('#quickForm select[name="base"]').selectOption("ZEC");
    await page.locator('#quickForm select[name="source"]').selectOption("binance:spot");
    await page.locator("#quickForm button").click();
    const link=page.getByRole("link",{name:"Сравнить стоимость входа",exact:true}).first();
    await link.waitFor();
    const bridgeMs=Math.round(performance.now()-start);
    await link.click();
    const exact=new URL(page.url()).searchParams;
    assert.deepEqual(["venue","product","compareVenue","compareProduct"].map(k=>exact.get(k)),
      ["binance:spot","ZECUSDT","bingx:spot","ZEC-USDT"]);
    await page.locator('#tradeCheckForm [name="notional"]').fill("1000");
    await page.locator("#tradeCheckForm button").click();
    await page.locator("#tradeCheckResult section").first().waitFor();
    const totalMs=Math.round(performance.now()-start);
    const status=await page.locator("#tradeCheckStatus").innerText();
    const boot=await page.evaluate(async()=>{
      const r=await fetch("/api/lab/trade-heartbeat",{cache:"no-store"});
      return (await r.json()).boot;
    });
    console.log(JSON.stringify({mode:device?"connected-device":"touch-emulation",bridgeMs,totalMs,
      serverBootRelativeToOpenMs:boot-wall,bothBooks:status.includes("Расчёт по снимкам стакана"),status},null,2));
  }finally{
    await page.close();
    if(!device)await context.close();
    await browser.close();
  }
})().catch(e=>{console.error(e.message);process.exitCode=1;});
