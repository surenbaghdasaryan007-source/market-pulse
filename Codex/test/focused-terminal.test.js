"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const nav = require("../public/navigation");
const {marketRelevantNews} = require("../news-relevance");
test("consolidated menus keep all approved trading tools accessible", () => {
  const menu = nav.menuItems.map(x=>x[0]);
  for(const [parent,...children] of [["workspace","multichart"],["watchlists","favorites"],["funding","open-interest","derivatives"],["strength","correlation"],["structure","multi-timeframe"],["risk","trade-check"],["practice","replay","backtest","paper"],["settings","data-health"]]){
    assert(menu.includes(parent),parent);
    for(const child of children){assert(!menu.includes(child),child);assert(nav.familyFor(child).some(x=>x[0]===parent));assert(nav.items.some(x=>x[0]===child));}
  }
  assert(!nav.items.some(x=>x[0]==="netflow"));
  assert(menu.includes("unlocks"));
  assert(menu.includes("intelligence"));
});
test("market news excludes general world stories and keeps crypto and material macro topics",()=>{
  for(const title of ["Fed rate decision due Wednesday","US inflation cools","Bitcoin ETF inflows","Central banks change monetary policy","US jobs report surprises"])assert(marketRelevantNews({title,category:"Макроэкономика"}),title);
  for(const title of ["Actor wins award","Football team signs player","Local museum opens"])assert(!marketRelevantNews({title,category:"Макроэкономика"}),title);
  assert(marketRelevantNews({title:"Protocol upgrade",category:"Крипто"}));
});
