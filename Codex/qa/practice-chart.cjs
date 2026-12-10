const {chromium}=require("playwright");
const assert=require("node:assert/strict");
const base=process.env.QA_BASE_URL||"http://localhost:3013";
async function check(browser,width){
  const mobile=width===390;
  const page=await browser.newPage({viewport:{width,height:900},isMobile:mobile,hasTouch:mobile});
  page.setDefaultTimeout(18000);
  const errors=[],requests=[];
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",r=>{if(r.url().includes("/api/lab/practice?"))requests.push(r.url());});
  const start=Date.now();
  await page.goto(base+"/practice",{waitUntil:"domcontentloaded"});
  await page.getByText("Продолжение скрыто.",{exact:false}).waitFor();
  const ready=Date.now()-start;
  const host=page.locator("#practiceChart"),plot=host.locator(".mp-plot"),svg=plot.locator(":scope > svg");
  const first=await page.evaluate(()=>JSON.parse(localStorage.getItem("mp-practice-seen")).at(-1));
  const button=name=>page.locator('[data-practice-tool="'+name+'"]');
  async function place(x,y){
    await plot.scrollIntoViewIfNeeded();
    const b=await plot.boundingBox(),position={x:(b.width-72)*x,y:(b.height-24)*y};
    if(mobile)await plot.tap({position});else await plot.click({position});
  }
  async function drag(locator,dx,dy){
    await plot.scrollIntoViewIfNeeded();const b=await locator.boundingBox(),x=b.x+b.width/2,y=b.y+b.height/2;
    if(mobile){
      const session=await page.context().newCDPSession(page);
      for(const [type,touchPoints] of [["touchStart",[{x,y}]],["touchMove",[{x:x+dx,y:y+dy}]],["touchEnd",[]]])
        await session.send("Input.dispatchTouchEvent",{type,touchPoints});
      await session.detach();
    }else{await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+dx,y+dy,{steps:7});await page.mouse.up();}
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  }
  const anchor=(id,n)=>svg.locator('[data-index="'+id+'"][data-anchor="'+n+'"]').last();
  const point=el=>el.evaluate(n=>[+n.getAttribute("cx"),+n.getAttribute("cy")]);
  await button("trend").click();await place(.2,.4);await place(.58,.48);
  const a=anchor(0,0),b=anchor(0,1);await a.waitFor({state:"attached"});
  const before=await point(a),other=await point(b);
  await drag(a,16,-17);assert.notDeepEqual(await point(a),before);assert.deepEqual(await point(b),other);
  await drag(b,-11,21);assert.notDeepEqual(await point(b),other);
  const line=svg.locator('line[data-index="0"]'),preA=await point(a),preB=await point(b);
  await drag(line,9,25);assert.notDeepEqual(await point(a),preA);assert.notDeepEqual(await point(b),preB);
  // Cross the other end, without changing the fixed anchor or rotating the chart.
  const fixed=await point(a),moving=await point(b);
  await drag(b,fixed[0]-moving[0]-20,0);
  assert.deepEqual(await point(a),fixed);assert.ok((await point(b))[0]<fixed[0]);
  for(const [i,side] of ["long","short"].entries()){
    await button(side).click();await place(.42,.55);
    const target=anchor(i+1,1),stop=anchor(i+1,2),entry=anchor(i+1,0);
    const sign=side==="long"?1:-1;
    await target.waitFor({state:"attached"});
    const startTarget=await point(target),startStop=await point(stop),startEntry=await point(entry);
    await page.evaluate(()=>{window.__edits={add:0};window.__observer=new MutationObserver(rs=>{for(const r of rs)window.__edits.add+=r.addedNodes.length;});window.__observer.observe(document.querySelector("#practiceChart .mp-plot > svg"),{childList:true});});
    await drag(target,-4,-sign*12);
    assert.notEqual((await point(target))[1],startTarget[1]);assert.equal((await point(stop))[1],startStop[1]);
    await drag(stop,2,sign*14);assert.notEqual((await point(stop))[1],startStop[1]);
    assert.deepEqual(await point(entry),startEntry);
    await drag(entry,-5,sign*6);assert.notDeepEqual(await point(entry),startEntry);
    assert.equal(await page.evaluate(()=>{window.__observer.disconnect();return window.__edits.add;}),0);
  }
  assert.equal(requests.length,1);
  await page.locator("#practiceNext").click();await page.getByText("1 из 24.",{exact:false}).waitFor();
  await page.locator("#practiceRest").click();await page.getByText("24 из 24.",{exact:false}).waitFor();
  assert.equal(await host.getAttribute("data-drawing-count"),"3");assert.equal(await page.locator("#practiceNext").isDisabled(),true);
  await page.locator("#practiceNew").click();await page.getByText("Продолжение скрыто.",{exact:false}).waitFor();
  assert.equal(await host.getAttribute("data-drawing-count"),"0");
  assert.notEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem("mp-practice-seen")).at(-1)),first);
  const current=await page.evaluate(()=>JSON.parse(localStorage.getItem("mp-practice-seen")).at(-1));
  await page.reload();await page.getByText("Продолжение скрыто.",{exact:false}).waitFor();
  assert.notEqual(await page.evaluate(()=>JSON.parse(localStorage.getItem("mp-practice-seen")).at(-1)),current);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  assert.deepEqual(errors,[]);console.log(width+"px · ready "+ready+"ms · direct manipulation, retained SVG, reveal, rotation OK");
  await page.close();
}
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM||"/usr/bin/chromium",args:["--no-sandbox","--disable-gpu"]});
 try{for(const w of [1440,390])await check(browser,w);}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
