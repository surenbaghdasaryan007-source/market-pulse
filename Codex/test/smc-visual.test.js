const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { runInNewContext } = require("node:vm");

const engineSource = readFileSync(join(__dirname, "../public/chart-engine.js"), "utf8");
const noOp = () => {};
function renderer() {
  const operations = [];
  let nextFrame;
  const g = {};
  for (const op of ["scale", "clearRect", "save", "restore", "beginPath", "rect", "clip",
    "moveTo", "lineTo", "setLineDash", "fillRect", "strokeRect", "stroke", "strokeText", "fillText",
    "arc", "fill"]) {
    g[op] = (...args) => operations.push({ op, args, alpha: g.globalAlpha, width: g.lineWidth,
      fill: g.fillStyle, stroke: g.strokeStyle });
  }
  g.measureText = (s) => ({ width: s.length * 6 });
  function element() {
    return { append: noOp, setAttribute: noOp, addEventListener: noOp, style: {}, dataset: {},
      classList: { add: noOp }, replaceChildren: noOp, clientWidth: 600, clientHeight: 300,
      getContext: () => g };
  }
  const scale = { timeToCoordinate: (t) => t, subscribeVisibleTimeRangeChange: noOp,
    subscribeVisibleLogicalRangeChange: noOp };
  const series = () => ({ applyOptions: noOp, priceToCoordinate: (p) => 240 - p });
  const chart = {
    addCandlestickSeries: series, addAreaSeries: series, addHistogramSeries: series,
    priceScale: series, timeScale: () => scale, subscribeCrosshairMove: noOp,
  };
  const window = { addEventListener: noOp };
  runInNewContext(engineSource, {
    window, LightweightCharts: { createChart: () => chart },
    document: { createElement: element, documentElement: {} },
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    ResizeObserver: class { observe() {} }, devicePixelRatio: 1,
    requestAnimationFrame(fn) { nextFrame = fn; return 1; },
  });
  return { engine: window.MPChart.create(element()), draw(events) {
    operations.length = 0;
    this.engine.setStructures(events);
    nextFrame();
    return operations;
  } };
}

const zone = { type: "Order Block", status: "active", originTime: 35, endTime: 160,
  low: 60, high: 120, direction: "bull", time: 50 };
const level = { ...zone, type: "BOS", originTime: 145, time: 225, high: 180, low: 180 };

test("SMC zones use transparent fills, fine outlines and readable compact labels", () => {
  const r = renderer();
  const ops = r.draw([zone, level]);
  const fill = ops.find((x) => x.op === "fillRect");
  const edge = ops.find((x) => x.op === "strokeRect");
  const line = ops.find((x) => x.op === "stroke");
  assert.equal(fill.alpha, 0.07);
  assert.equal(edge.width, 1);
  assert.equal(edge.alpha, 0.38);
  assert.equal(line.width, 1);
  assert.equal(line.alpha, 0.58);
  assert.equal(ops.find((x) => x.op === "fillText" && x.args[0] === "OB").alpha, 0.85);
  assert.ok(ops.findIndex((x) => x.op === "strokeText") > ops.indexOf(line));
  assert.ok(ops.some((x) => x.op === "fillText" && x.args[0] === "BOS"));
});

test("colliding labels never hide geometry and prefer newer active annotations", () => {
  const r = renderer();
  const ops = r.draw([zone, { ...zone, type: "FVG", originTime: 37, time: 55 },
    { ...zone, type: "BPR", originTime: 36, time: 60, status: "inactive" }]);
  assert.equal(ops.filter((x) => x.op === "strokeRect").length, 3);
  assert.deepEqual(ops.filter((x) => x.op === "fillText").map((x) => x.args[0]), ["FVG"]);
});

test("custom fill and OB color work without restyling Algo Radar or session marks", () => {
  const r = renderer();
  r.engine.structureStyle({ opacity: 0.04, colors: { "Order Block": "#123456" } });
  const ops = r.draw([zone, { ...zone, type: "TWAP BUY", algo: true },
    { ...zone, type: "London Session" }]);
  const fills = ops.filter((x) => x.op === "fillRect");
  assert.equal(fills[0].fill, "#123456");
  assert.deepEqual(fills.map((x) => x.alpha), [0.04, 0.11, 0.11]);
});
