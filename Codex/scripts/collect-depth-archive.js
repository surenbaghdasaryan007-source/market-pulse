"use strict";
const fs=require("node:fs/promises"),path=require("node:path");
const {MARKETS,id,trim}=require("../exchanges/depth-archive");

const {sample}=require("../exchanges/depth-sample");

async function run(dir) {
  await fs.mkdir(dir,{recursive:true});
  let saved=0;
  for(let i=0;i<MARKETS.length;i+=3) await Promise.all(MARKETS.slice(i,i+3).map(async ([venue,product])=>{
    const file=path.join(dir,id(venue,product)+".json");
    try{
      const row=await sample(venue,product);
      let existing=[];
      try{const d=JSON.parse(await fs.readFile(file,"utf8"));if(d.venue===venue&&d.product===product)existing=d.rows;}catch(e){if(e.code!=="ENOENT")throw e;}
      const rows=trim([...existing,row],Date.now());
      await fs.writeFile(file,JSON.stringify({version:1,venue,product,rows})+"\n");
      saved++;
      console.log(venue,product,rows.length+" snapshots");
    }catch(e){console.error(venue,product,e.message);}
  }));
  if(!saved)throw Error("No market samples collected");
}
if(require.main===module){
  if(!process.argv[2]) throw Error("Specify the output directory");
  run(process.argv[2]).catch(e=>{console.error(e.message);process.exitCode=1;});
}
module.exports={sample,run};
