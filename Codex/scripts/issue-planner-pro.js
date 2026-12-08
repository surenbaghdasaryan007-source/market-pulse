"use strict";
const {createAccess}=require("../planner-access");
try {
  const token=createAccess(process.env.MP_PLANNER_PRO_SECRET).issue(process.argv[2],Number(process.argv[3]||24));
  const result=process.argv[4]==="--link"
    ? "https://market-pulse-o3i2.onrender.com/trade-planner?mode=pro#invite="+token
    : token;
  process.stdout.write(result+"\n");
} catch(e) {
  process.stderr.write(e.message+"\n");
  process.exitCode=1;
}
