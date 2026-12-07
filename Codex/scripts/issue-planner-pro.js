"use strict";
const {createAccess}=require("../planner-access");
try {
  process.stdout.write(createAccess(process.env.MP_PLANNER_PRO_SECRET).issue(process.argv[2],Number(process.argv[3]||24))+"\n");
} catch(e) {
  process.stderr.write(e.message+"\n");
  process.exitCode=1;
}
