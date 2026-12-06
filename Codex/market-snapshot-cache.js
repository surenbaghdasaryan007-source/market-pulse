"use strict";

function createMarketCache({load,now=Date.now,freshMs=60000,staleMs=300000,retryMs=15000}) {
  let latest=null, pending=null, retryAt=0, failed=false;
  function start() {
    if(pending)return pending;
    pending=Promise.resolve().then(load).then(data=>{
      if(!Array.isArray(data?.rows)||!data.rows.length)throw Error("No quotes");
      latest={data,at:now()};
      failed=false;
      retryAt=0;
      return data;
    }).catch(error=>{
      failed=true;
      retryAt=now()+retryMs;
      throw error;
    }).finally(()=>{pending=null;});
    return pending;
  }
  return function get() {
    const age=latest ? now()-latest.at : Infinity;
    if(age<freshMs)return Promise.resolve(latest.data);
    if(age<=staleMs){
      if(now()>=retryAt)start().catch(()=>{});
      return Promise.resolve({...latest.data,stale:true,refreshing:!!pending&&!failed});
    }
    if(pending)return pending;
    if(now()<retryAt)return Promise.reject(Error("Quote source unavailable"));
    return start();
  };
}
module.exports={createMarketCache};
