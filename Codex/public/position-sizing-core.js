(function(root,factory){
  if(typeof module==="object"&&module.exports)module.exports=factory();
  else root.PositionSizingCore=factory();
})(globalThis,()=>{
  const positive=n=>typeof n==="number"&&Number.isFinite(n)&&n>0;
  const fail=message=>({ok:false,message});
  function floorTo(value,step){
    const count=value/step;
    if(!Number.isFinite(count)||count>Number.MAX_SAFE_INTEGER)return null;
    // Normalize only float representation noise, not a real fraction of a lot.
    const near=Math.round(count);
    const actual=Math.abs(count-near)<=Number.EPSILON*3*Math.max(1,count) ? near : Math.floor(count);
    const result=actual*step;
    return Number(result.toPrecision(15));
  }
  function size({balance,riskPct,entry,stop,target=null,leverage=1,side="long",market="spot",lot=null,multiplier=null}={}){
    if(!["spot","perp"].includes(market)||!["long","short"].includes(side)||
       market==="spot"&&side==="short")return fail("На споте шорт не рассчитывается.");
    if(![balance,riskPct,entry,stop].every(positive)||riskPct>100)
      return fail("Заполни баланс, риск (от 0 до 100%), цену входа и стоп.");
    if(market==="perp"&&(!Number.isFinite(leverage)||leverage<1))return fail("Введи плечо не меньше 1.");
    if(market==="spot")leverage=1;
    const sign=side==="long"?1:-1;
    const priceRisk=sign*(entry-stop);
    if(!(priceRisk>0))return fail(side==="long"?"Для лонга стоп должен быть ниже входа.":"Для шорта стоп должен быть выше входа.");
    if(target!==null&&(!positive(target)||!(sign*(target-entry)>0)))
      return fail(side==="long"?"Для лонга цель должна быть выше входа.":"Для шорта цель должна быть ниже входа.");
    const riskBudget=balance*riskPct/100, byRisk=riskBudget/priceRisk,
      byFunds=(balance/entry)*leverage;
    const theoretical=Math.min(byRisk,byFunds);
    if(![riskBudget,byRisk,byFunds,theoretical].every(positive))
      return fail("Введённые числа вне диапазона расчёта.");
    const hasMultiplier=positive(multiplier), hasLot=positive(lot)&&hasMultiplier,
      baseStep=hasLot?lot*multiplier:null;
    if(hasLot&&!positive(baseStep))return fail("Некорректный шаг количества.");
    const quantity=hasLot?floorTo(theoretical,baseStep):theoretical;
    if(quantity===null)return fail("Размер слишком велик для точного округления по шагу биржи.");
    if(!positive(quantity))return fail("Размер меньше одного биржевого шага.");
    const notional=quantity*entry, margin=notional/leverage, loss=quantity*priceRisk,
      profit=target===null?null:quantity*sign*(target-entry);
    const orderQuantity=hasMultiplier?quantity/multiplier:null;
    const rr=target===null?null:sign*(target-entry)/priceRisk;
    if(![notional,margin,loss,profit??0,orderQuantity??0,rr??0].every(Number.isFinite))
      return fail("Введённые числа вне диапазона расчёта.");
    return {ok:true,quantity,orderQuantity,notional,margin,loss,profit,rr,riskBudget,
      riskUsed:loss/balance*100,baseStep,bound:byFunds<byRisk?"funds":"risk"};
  }
  return {size};
});
