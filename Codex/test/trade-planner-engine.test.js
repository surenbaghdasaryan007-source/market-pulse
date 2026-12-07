"use strict";
const {test}=require("node:test"), assert=require("node:assert/strict");
const {PROFILES,analyze}=require("../exchanges/trade-planner-engine");
const now=1740000000000, steps={"1m":60,"5m":300,"15m":900,"1H":3600,"4H":14400,"1D":86400};
const baseMarket={venue:"fixture:perp",product:"BTCUSDT",type:"perp",tick:0.01,base:"BTC",quote:"USDT"};
function make({style="intraday",direction="long",withTarget=true,volume=260}={}) {
  const mirror=p=>direction==="long"?p:220-p;
  const valid=[...PROFILES[style]], input={};
  const synthetic=Array.from({length:100},(_,i)=>103+3*Math.sin(i*Math.PI/5)+i*.04+(withTarget&&i===40?11:0));
  synthetic[98]=109;synthetic[99]=110;
  const lower=Array.from({length:100},(_,i)=>108+Math.sin(i*Math.PI/5)*.1);lower[99]=109;
  for(const tf of valid){
    const smallest=tf===valid.at(-1), step=steps[tf], recent=Math.floor(now/(step*1000))*step-step;
    input[tf]=(smallest?lower:synthetic).map((close,i)=>{
      const isTrigger=smallest&&i===99, high=mirror(isTrigger?109.2:close+.20), low=mirror(isTrigger?108.17:close-.20);
      return {time:recent-(99-i)*step,open:mirror(isTrigger?108.25:close-.05),low:Math.min(low,high),
        high:Math.max(low,high),close:mirror(close),volume:isTrigger?volume:100};
    });
  }
  return input;
}
test("supported profiles all produce conditional closed breakouts only against known levels",()=>{
  for(const style of Object.keys(PROFILES)){
    const result=analyze({frames:make({style}),style,market:baseMarket,now});
    assert.equal(result.status,"setup",style);
    assert.equal(result.frames.length,PROFILES[style].length);
    assert.equal(result.scenarios.length,1);
    const r=result.scenarios[0], span=steps[PROFILES[style].at(-1)];
    assert.equal(r.timeframe,PROFILES[style].at(-1));
    assert.equal(r.direction,"long");
    assert.equal(r.createdAt,Math.floor(now/(span*1000))*span);
    assert.equal(r.expiresAt-r.createdAt,3*span);
    assert.equal(r.outcomesUntil-r.createdAt,15*span);
    assert.equal(r.rules.confirmation.level,r.entryHigh);
    assert.equal(r.rules.confirmation.requiresNoStopTouch,true);
    assert.ok(r.targets[0]>r.entryHigh && r.stop<r.entryLow && r.rr>=2);
    assert.equal(r.status,"awaiting-confirmation");
  }
});
test("exact mirror yields a possible perp short, never a spot short",()=>{
  const frames=make({direction:"short"});
  const perp=analyze({frames,now,market:baseMarket,advanced:true});
  assert.equal(perp.status,"setup");
  const r=perp.scenarios[0];
  assert.equal(r.direction,"short");
  assert.ok(r.targets[0]<r.entryLow && r.stop>r.entryHigh);
  assert.equal(r.rules.confirmation.kind,"closeBelow");
  assert.equal(analyze({frames,now,market:{...baseMarket,type:"spot"}}).status,"no-setup");
});
test("unmapped target or low volume yields no invented setup",()=>{
  assert.equal(analyze({frames:make({withTarget:false}),now,market:baseMarket}).status,"no-setup");
  assert.equal(analyze({frames:make({volume:120}),now,market:baseMarket}).status,"no-setup");
});
test("ignores future and forming updates without altering observations; guards gaps and clocks",()=>{
  const frames=make();
  const before=analyze({frames,now,market:baseMarket});
  const forged={...frames["5m"].at(-1),time:frames["5m"].at(-1).time+300,close:99999};
  assert.deepEqual(analyze({frames:{...frames,"5m":[...frames["5m"],forged,forged]},now,market:baseMarket}),before);
  assert.equal(analyze({frames,now:now+300000,market:baseMarket}).status,"no-data");
  const duplicate=frames["5m"].at(-1);
  assert.equal(analyze({frames:{...frames,"5m":[...frames["5m"],duplicate]},now,market:baseMarket}).status,"no-data");
  assert.equal(analyze({frames:{...frames,"5m":frames["5m"].filter((_,i)=>i!==90)},now,market:baseMarket}).status,"no-data");
});
test("disagreeing higher structure is not treated as a consensus; context is never a hidden trade rule",()=>{
  const frames=make(), short=make({direction:"short"});
  const mixed=analyze({frames:{...frames,"4H":short["4H"]},now,market:baseMarket,advanced:true,
    context:{depth:{imbalance:.9},flow:{buyBase:30,sellBase:1}}});
  assert.equal(mixed.status,"no-setup");
  assert.equal(mixed.scores.bias,null);
  assert.deepEqual(mixed.coverage.book,{status:"observed",usedForScenario:false,usedInQuality:false});
  assert.deepEqual(mixed.coverage.flow,{status:"observed",usedForScenario:false,usedInQuality:false});
  assert.deepEqual(mixed.coverage.liquidations,{status:"unavailable",usedForScenario:false,usedInQuality:false});
});

test("advanced BOS is executable only as a later retest; same-level range case is not duplicated",()=>{
  const frames=make();
  frames["5m"]=frames["5m"].map((c,i)=>{
    if(i===99)return c;
    const close=108+Math.sin(i*2*Math.PI/9)*.1;
    return {...c,open:close-.05,close,high:close+.2,low:close-.2};
  });
  const result=analyze({frames,now,market:baseMarket,advanced:true});
  assert.equal(result.status,"setup");
  const bos=result.scenarios.find(s=>s.strategy==="BOS · ретест");
  assert.ok(bos);
  assert.equal(bos.backtestable,true);
  assert.equal(bos.confirmation,"retest-close");
  assert.ok(!result.scenarios.some(s=>s.strategy==="Пробой диапазона"&&s.entryLow===bos.entryLow&&s.entryHigh===bos.entryHigh&&s.stop===bos.stop));
});
test("a stricter minimum RR suppresses the case rather than replacing the structural target",()=>{
  const frames=make();
  frames["5m"].at(-1).low=105.7;
  const loose=analyze({frames,now,market:baseMarket,minRR:2});
  assert.equal(loose.status,"setup");
  assert.ok(loose.scenarios[0].rr<4);
  assert.equal(analyze({frames,now,market:baseMarket,minRR:4}).status,"no-setup");
});

test("fresh concrete context can add fixed Flow and Algo points, never changing eligibility",()=>{
  const frames=make();
  const flow={rows:32,aggregated:3,from:now-29_000,to:now-2_000,buyQuote:800,sellQuote:200};
  const algo={observed:true,events:[{side:"buy",score:90,type:"TWAP",last:now-4_000}]};
  const full=analyze({frames,now,market:baseMarket,advanced:true,context:{flow,algo,derivatives:{fundingRate:.005}}});
  const plain=analyze({frames,now,market:baseMarket,advanced:true});
  const a=full.scenarios[0],b=plain.scenarios[0];
  assert.equal(a.strategy,b.strategy);
  assert.equal(a.rr,b.rr);
  assert.equal(a.quality,b.quality+20);
  assert.equal(a.qualityBreakdown.flow,10);
  assert.equal(a.qualityBreakdown.algo,10);
  assert.equal(a.qualityBreakdown.derivatives,0);
  assert.equal(Object.values(a.qualityWeights).reduce((sum,v)=>sum+v,0),100);
  assert.equal(full.coverage.flow.usedInQuality,true);
  assert.equal(full.coverage.algo.usedInQuality,true);
  assert.equal(full.coverage.flow.usedForScenario,false);
  const future={...flow,to:now+1000};
  const mixed={...algo,events:[...algo.events,{side:"sell",score:88,type:"TWAP",last:now-3000}]};
  const guarded=analyze({frames,now,market:baseMarket,advanced:true,context:{flow:future,algo:mixed}});
  assert.equal(guarded.scenarios[0].quality,b.quality);
  const free=analyze({frames,now,market:baseMarket,context:{flow,algo}});
  assert.equal(free.scenarios[0].qualityBreakdown.flow,0);
  assert.equal(free.scenarios[0].qualityBreakdown.algo,0);
});

function oscillatingEntry(frames) {
  frames["5m"]=frames["5m"].map((c,i)=>{
    const p=108+Math.sin(i*2*Math.PI/9)*.1;
    return {...c,open:p-.05,close:p,high:p+.2,low:p-.2};
  });
  return frames["5m"];
}
test("free planner finds a prior breakout pullback when newest close did not break the range",()=>{
  const frames=make(), entry=oscillatingEntry(frames);
  Object.assign(entry.at(-2),{open:108.10,low:108.05,high:109.4,close:109.1,volume:170});
  Object.assign(entry.at(-1),{open:108.31,low:108.25,high:108.8,close:108.65,volume:172});
  const result=analyze({frames,now,market:baseMarket});
  assert.equal(result.status,"setup");
  assert.equal(result.scenarios[0].strategy,"Откат к пробитому уровню");
  assert.equal(result.diagnostics.find(d=>d.id==="pullback").status,"setup");
  assert.equal(result.diagnostics.find(d=>d.id==="range-breakout").code,"NO_PATTERN");
});
test("free planner can recognize a strong sweep and reclaim despite mixed senior trend",()=>{
  const frames=make(), entry=oscillatingEntry(frames);
  frames["4H"]=make({direction:"short"})["4H"];
  Object.assign(entry.at(-1),{open:107.73,low:107.62,high:108.34,close:108.12,volume:190});
  const result=analyze({frames,now,market:baseMarket});
  assert.equal(result.status,"setup");
  assert.equal(result.scores.bias,null);
  assert.equal(result.scenarios[0].strategy,"Снятие ликвидности · возврат");
  assert.equal(result.diagnostics.find(d=>d.id==="sweep-reclaim").code,"CONFIRMED");
  assert.equal(result.diagnostics.find(d=>d.id==="range-breakout").code,"NO_PATTERN");
  entry.at(-1).volume=145;
  const blocked=analyze({frames,now,market:baseMarket});
  assert.equal(blocked.status,"no-setup");
  assert.equal(blocked.scenarios.length,0);
  assert.deepEqual(blocked.diagnostics.filter(d=>d.status==="watch").map(d=>[d.id,d.code]),
    [["sweep-reclaim","VOLUME"]]);
});
