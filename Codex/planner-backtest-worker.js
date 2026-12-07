"use strict";
const {parentPort,workerData}=require("node:worker_threads");
if(parentPort){
  try {parentPort.postMessage({data:require("./exchanges/trade-planner-backtest").run(workerData)});}
  catch {parentPort.postMessage({error:"Невозможно завершить проверку на доступной истории."});}
}
