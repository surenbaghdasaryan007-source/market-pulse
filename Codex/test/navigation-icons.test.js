"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const model = require("../public/navigation");
const source = fs.readFileSync(path.join(__dirname, "../public/restored-nav.js"), "utf8");

test("each sidebar section has a distinct decorative glyph, including static market links", () => {
  const items = model.items.map(([id, , href]) => ({id, href}));
  items.push(
    {id:"crypto",href:"/?market=Криптовалюты#screenerSection"},
    {id:"indices",href:"/?market=Индексы#screenerSection"},
    {id:"forex",href:"/?market=Forex#screenerSection"},
  );
  const markers = new Map();
  const nav = {
    querySelectorAll(selector) {
      assert.equal(selector,".nav-item");
      return items.map(({id,href})=>({
        tagName:"A", href:new URL(href,"http://localhost").href, dataset:{},
        querySelector:()=>({remove(){}}),
        insertAdjacentHTML(position,html) {
          assert.equal(position,"afterbegin");
          assert.match(html,/aria-hidden="true" focusable="false"/);
          assert.ok(html.includes(`data-nav-icon="${id}"`));
          const glyph = html.match(/<path d="([^"]+)"/)?.[1];
          assert.ok(glyph && glyph!=="undefined", id);
          markers.set(id,glyph);
        },
      }));
    },
  };
  // Stop once the normalization on the existing sidebar nodes is complete.
  assert.throws(()=>vm.runInNewContext(source,{
    window:{MPNav:model},
    document:{querySelector:()=>nav},
    URL, URLSearchParams,
    location:{get search(){throw new Error("test-stop");}},
  }),/test-stop/);
  assert.equal(markers.size,items.length);
  assert.equal(new Set(markers.values()).size,markers.size);
});
