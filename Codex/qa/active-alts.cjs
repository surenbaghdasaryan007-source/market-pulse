const assert = require('node:assert/strict');
const { chromium } = require('playwright');

(async () => {
  const base = process.env.QA_BASE_URL || 'http://localhost:3038';
  const symbols = ['ALGO', 'STRK', 'VVV', 'XMR', 'ZEC'];
  const browser = await chromium.launch({executablePath:'/usr/bin/chromium', args:['--no-sandbox']});
  try {
    const context = await browser.newContext({
      ignoreHTTPSErrors:true, reducedMotion:'reduce',
      proxy:base.startsWith('https:') && process.env.HTTPS_PROXY ? {server:process.env.HTTPS_PROXY} : undefined
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const result = await context.request.get(base + '/api/markets');
    assert(result.ok());
    const {rows} = await result.json();
    const selected = rows.filter(row => row.altSelection);
    assert.deepEqual(selected.map(row => row.symbol).sort(), symbols);
    for (const row of selected) {
      assert.equal(row.source, 'Kraken');
      assert(row.price > 0 && row.volume > 0);
      const response = await context.request.get(base + '/api/chart?' + new URLSearchParams({
        exchange:'kraken', symbol:row.symbol+'USD', timeframe:'1H'
      }));
      assert(response.ok(), row.symbol);
      assert((await response.json()).candles.length > 336, row.symbol);
    }
    for (const width of [1440, 390]) {
      await page.setViewportSize({width, height:900});
      await page.goto(base, {waitUntil:'domcontentloaded'});
      await page.locator('[data-preset=alts]').click();
      const buttons = page.locator('#rows [data-open-pair]');
      await buttons.first().waitFor();
      assert.deepEqual((await buttons.allTextContents()).sort(), symbols);
      assert(await page.locator('#altMethod').isVisible());
      await page.locator('#sort').selectOption('name');
      await page.reload({waitUntil:'domcontentloaded'});
      await buttons.first().waitFor();
      assert.equal(await buttons.count(), symbols.length);
      await page.locator('#search').fill('XMR');
      assert.deepEqual(await buttons.allTextContents(), ['XMR']);
      await buttons.first().click();
      await page.waitForURL('**/charts?exchange=kraken&symbol=XMRUSD');
      await page.waitForFunction(() => document.querySelector('#terminalCanvas')?.getAttribute('aria-busy') === 'false');
      assert.equal(await page.locator('#terminalPair').inputValue(), 'XMRUSD');
      console.log('PASS', width, 'px · actual quotes and OHLC, filter, sort, reload, search and Kraken chart');
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
