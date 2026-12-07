#!/usr/bin/env bash
# Build a compact deployment module for the Cloudflare dashboard. The seed is
# collected from the official catalog first; never accepts third-party URLs.
set -euo pipefail
cd "$(dirname "$0")"
manifest_dir="${1:?Usage: build-dashboard-bundle.sh <manifest dir> <output .mjs>}"
out="${2:?Specify output}"
seed="$(node - "$manifest_dir" <<'NODE'
const fs=require("fs"),path=require("path"),z=require("zlib"),dir=process.argv[2],seed={};
for(const entry of fs.readdirSync(dir).filter(x=>x.endsWith(".json"))){
  const raw=fs.readFileSync(path.join(dir,entry)),data=JSON.parse(raw);
  if(data.version!==1||!Array.isArray(data.rows)||data.rows.length===0)throw Error(entry+" invalid");
  seed[data.venue]=z.gzipSync(raw,{level:9}).toString("base64");
}
if(Object.keys(seed).length!==16)throw Error("Need 16 verified venue manifests");
console.log(JSON.stringify(seed));
NODE
)"
npm_config_cache="${npm_config_cache:-/tmp/market-pulse-esbuild}" npx --yes esbuild@0.27.2 worker.mjs \
  --bundle --format=esm --platform=browser --minify --target=es2022 \
  --define:__ARCHIVE_CATALOG_SEED__="$seed" --outfile="$out"
node --check "$out"
