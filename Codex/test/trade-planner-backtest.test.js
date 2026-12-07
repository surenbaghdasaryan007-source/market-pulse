"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {run}=require("../exchanges/trade-planner-backtest");
const epoch=1_770_000_000, dt=300, count=80;
const row=(i,o=101,h=102,l=100.5,c=101)=>({time:epoch+i*dt,open:o,high:h,low:l,close:c,volume:100});
const fixture=(n=count)=>Array.from({length:n},(_,i)=>row(i));
const until=count=>(epoch+count*dt)*1000;
const setup=(i,extra={})=>({
  strategy:"Пробой диапазона", direction:"long", entryLow:99,entryHigh:100,stop:97,targets:[106],
  timeframe:"5m", createdAt:epoch+(i+1)*dt,expiresAt:epoch+(i+4)*dt,
  confirmation:"retest-close",backtestable:true,...extra,
});
const iAt=now=>(now/1000-epoch)/dt-1;
const market={type:"perp",venue:"kraken:perp"};

test("backtest chronology excludes in-progress bars in all timeframes and no fills before confirmation",()=>{
  const bars=fixture();
  // Trigger candle itself touches stop and target, but cannot be entered.
  bars[56]=row(56,101,108,96,101);
  // Valid closed retest; the corresponding target still cannot count.
  bars[57]=row(57,101,107,99.7,101);
  // Limit touched and both stop and target reached after retest; stop-first.
  bars[58]=row(58,101,108,96,101);
  bars.push(row(80,100,1000,20,100));
  const higher=Array.from({length:20},(_,i)=>({ ...row(i),time:epoch+i*3600 }));
  const r=run({frames:{"5m":bars,"1H":higher},market,now:until(80),feePct:0,slippagePct:0},{
    analyze:({frames,now,advanced,context})=>{
      assert.ok(frames["5m"].every(b => b.time+dt<=now/1000));
      assert.ok(frames["1H"].every(b => b.time+3600<=now/1000));
      assert.equal(advanced,false);assert.equal(context,null);
      return {scenarios:iAt(now)===56?[setup(56)]:[]};
    },
  });
  assert.equal(r.coverage.evaluatedBars,24);
  assert.equal(r.coverage.evaluationFrom,epoch+56*dt);
  assert.equal(r.status,"ok");
  const [s]=r.strategies;
  assert.equal(s.completed,1);
  assert.equal(s.ambiguousExitStops,1);
  assert.equal(s.takeProfitHitRate,0);
  assert.equal(s.netR,-1);
  assert.equal(s.maxDrawdownR,1);
  assert.equal(s.profitFactor,0);
});

test("target touched in fill candle isn't counted and unclosed positions do not create results",()=>{
  const bars=fixture();
  bars[57]=row(57,101,102,99.5,101);
  bars[58]=row(58,101,108,99.5,101);
  const output=run({frames:{"5m":bars},market,now:until(80)},{
    analyze:({now})=>({scenarios:iAt(now)===56?[setup(56)]:[]}),
  });
  assert.equal(output.status,"no_executed_trades");
  const [s]=output.strategies;
  assert.equal(s.completed,0);
  assert.equal(s.unclosed,1);
  assert.equal(s.takeProfitHitRate,null);
  assert.equal(s.expectancyR,null);
  assert.equal(s.sameBarTargetsSkipped,1);
});

test("round-trip fees/slippage and sample counts are explicit; duplicate signals are not re-entered",()=>{
  const bars=fixture();
  bars[57]=row(57,101,102,99.5,101);
  bars[58]=row(58,101,102,99.5,101);
  bars[59]=row(59,105,107,104,106);
  const r=run({frames:{"5m":bars},market,now:until(80),feePct:.1,slippagePct:.05},{
    analyze:({now})=>({scenarios:[setup(iAt(now))]}),
  });
  const [s]=r.strategies;
  assert.equal(s.signals,1);
  assert.equal(s.confirmed,1);
  assert.equal(s.completed,1);
  assert.equal(s.takeProfitHitRate,1);
  assert.equal(s.profitFactor,null);
  assert.equal(s.sampleStatus,"small_sample");
  const entry=100*1.0005,exit=106*.9995;
  assert.ok(Math.abs(s.expectancyR-(exit-entry-(entry+exit)*.001)/3)<1e-6);
});
test("skips unresolved paths across a history gap, unactionable setups, and unconfirmed spot shorts",()=>{
  const bars=fixture();
  bars[57]=row(57,101,102,99.6,101);
  bars[58]=row(58,101,102,99.6,101);
  bars.splice(59,1);bars.push(row(80));
  const r=run({frames:{"5m":bars},market:{type:"spot"},now:until(81)},{
    analyze:({now})=>({scenarios:iAt(now)===56?[
      setup(56),setup(56,{strategy:"Short",direction:"short",stop:106,targets:[90]}),
      setup(56,{strategy:"Algo CVD",backtestable:false}),
    ]:[]}),
  });
  assert.equal(r.coverage.gaps,1);
  assert.equal(r.strategies.length,1);
  assert.equal(r.strategies[0].gapSkipped,1);
  assert.equal(r.status,"no_executed_trades");
  assert.match(r.unsupported.join(" "),/Algo CVD/);
});
test("no stats without a sufficient chronological holdout or with invalid parameters",()=>{
  const r=run({frames:{"5m":fixture(24)},now:until(24)},{analyze(){throw Error("must not run");}});
  assert.equal(r.status,"insufficient_history");
  assert.deepEqual(r.strategies,[]);
  assert.throws(()=>run({frames:{},now:until(80),feePct:-1}),{status:400});
  assert.throws(()=>run({frames:{},now:until(80),style:"__proto__"}),{status:400});
});

test("the actual planner engine emits a compatible setup replayed only after its confirmation",()=>{
  const {analyze,PROFILES}=require("../exchanges/trade-planner-engine");
  const t=1740000000000, steps={"5m":300,"15m":900,"1H":3600,"4H":14400};
  const exact={venue:"fixture:perp",product:"BTCUSDT",type:"perp",tick:.01,base:"BTC",quote:"USDT"};
  const frames={};
  for(const tf of PROFILES.intraday){
    const step=steps[tf], newest=Math.floor(t/(step*1000))*step-step;
    frames[tf]=Array.from({length:100},(_,i)=>{
      const trigger = tf==="5m" && i===99;
      const close = tf==="5m" ? (trigger?109:108+Math.sin(i*Math.PI/5)*.1)
        : (i===98?109:i===99?110:103+3*Math.sin(i*Math.PI/5)+i*.04+(i===40?11:0));
      return {time:newest-(99-i)*step,open:trigger?108.25:close-.05,
        low:trigger?108.17:close-.20,high:trigger?109.2:close+.20,close,volume:trigger?260:100};
    });
  }
  const initial=analyze({frames,now:t,market:exact});
  const signal=initial.scenarios[0];
  assert.ok(signal?.backtestable,initial.reasons.join("; "));
  const {entryLow:l,entryHigh:h,stop:s,targets:[tp],createdAt}=signal;
  assert.equal(signal.confirmation,"retest-close");
  frames["5m"].push(
    {time:createdAt,open:h+.1,low:Math.max(l,(s+h)/2),high:h+.2,close:h+.1,volume:100},
    {time:createdAt+300,open:h+.1,low:h,high:h+.2,close:h+.1,volume:100},
    {time:createdAt+600,open:h+.1,low:h,high:tp+.1,close:tp,volume:100},
  );
  const r=run({frames,market:exact,now:(createdAt+900)*1000,feePct:0,slippagePct:0});
  const result=r.strategies.find(s=>s.id===signal.strategy);
  assert.equal(result?.completed,1);
  assert.equal(result?.takeProfitHitRate,1);
});
