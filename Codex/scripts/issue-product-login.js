"use strict";
const {createAccess}=require("../planner-access");
try{
  const material=process.argv[4]==="preview-invite"?require("../market-products").material:undefined;
  const token=createAccess(process.env.MP_PLANNER_PRO_SECRET).issue(process.argv[2],Number(process.argv[3]||24),"login",material);
  process.stdout.write("https://market-pulse-o3i2.onrender.com/"+(process.argv[4]==="markets"?"my-markets":"spike-review")+"#invite="+token+"\n");
}catch(e){console.error(e.message);process.exitCode=1;}
