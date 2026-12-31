// node --test tests/motion.cjs
const {test, after} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {execFileSync} = require("node:child_process");
const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "journey-"));
after(() => fs.rmSync(dir, {recursive:true, force:true}));
execFileSync(process.execPath, [require.resolve("typescript/bin/tsc"), "--outDir", dir,
  "--module", "commonjs", "--target", "es2020", "--skipLibCheck",
  "src/lib/engine/JourneyEngine.ts", "src/lib/journey/resample.ts", "src/lib/engine/quality.ts"]);
const {JourneyEngine} = require(path.join(dir,"engine/JourneyEngine.js"));
const {compileJourney} = require(path.join(dir,"journey/resample.js"));
const {PreviewQuality} = require(path.join(dir,"engine/quality.js"));

function setup(vehicle = "motorcycle") {
  const engine = new JourneyEngine();
  engine.map = {
    getContainer: () => ({clientWidth: 800, clientHeight: 650}),
    jumpTo: cam => { engine.camera = cam; },
  };
  engine.setFrameCallback(frame => { engine.pose = frame; });
  engine.load(compileJourney({title:"Corner", vehicle, points:[
    {lng:111.88,lat:-7.15},{lng:111.885,lat:-7.145},{lng:111.889,lat:-7.145},{lng:111.894,lat:-7.149}
  ]}));
  return engine;
}

test("orbit tracks the same clock at 30 and 60 fps", () => {
  function run(fps) {
    const e = setup();
    e.director.preset = "orbit";
    e.seek(0);
    for (let i = 1; i <= fps * 28; i++) e.renderAt(i / fps);
    return e;
  }
  const a = run(30), b = run(60);
  assert.ok(Math.abs(a.camera.bearing - b.camera.bearing) < 1);
  assert.equal(a.pose.sample.dist, b.pose.sample.dist);
  assert.ok(Math.abs(a.pose.bankDeg - b.pose.bankDeg) < 1);
});

test("intro, travel and finale share a continuous route and HUD", () => {
  const e = setup();
  const trip = e.journey;
  let dist = 0;
  for (let i = 0; i <= 60 * 30; i++) {
    e.renderAt(i / 30);
    const {sample, idx, fraction} = e.pose;
    assert.ok(sample.dist >= dist);
    assert.equal(e.getHud().index, idx);
    assert.equal(e.getHud().fraction, fraction);
    assert.equal(e.getHud().bearing, sample.bearing);
    if (i / 30 < trip.introDur) assert.equal(sample.dist, 0);
    if (i / 30 >= trip.durationPb - trip.finaleDur) assert.equal(sample.dist, trip.totalMeters);
    dist = sample.dist;
  }
  e.seek(0);
  assert.equal(e.getHud().progressPct, 0);
});

test("plane lifts off and touches down", () => {
  const e = setup("airplane");
  assert.equal(e.pose.lift, 0);
  e.seek(30);
  assert.ok(e.pose.lift > 0);
  e.seek(e.journey.durationPb);
  assert.equal(e.pose.lift, 0);
});

test("quality backs off on slow frames and recovers with hysteresis", () => {
  const q = new PreviewQuality();
  for (let i = 0; i < 60; i++) q.observe(40);
  assert.equal(q.level, 0);
  for (let i = 0; i < 75; i++) q.observe(33);
  assert.equal(q.level, 0);
  for (let i = 0; i < 225; i++) q.observe(33);
  assert.equal(q.level, 1);
});
