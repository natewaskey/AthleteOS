'use strict';
const test = require('node:test');
const assert = require('node:assert');
const M = require('../src/movement.js');
const CC = require('../src/camcheck.js');
const CP = require('../src/camera-plus.js');
const Val = require('../src/validation.js');
const Trust = require('../src/trust.js');
const T = require('../src/camtests.js');
const C = require('../src/core.js');

const pose = (fn) => {
  const lm = Array.from({ length: 33 }, () => [0.5, 0.5, 0, 1]);
  fn(lm);
  return lm;
};

test('hands-free: both hands above the head', () => {
  const up = pose((lm) => {
    lm[0] = [0.5, 0.2, 0, 1];
    lm[11] = [0.45, 0.35, 0, 1];
    lm[12] = [0.55, 0.35, 0, 1];
    lm[15] = [0.44, 0.08, 0, 1];
    lm[16] = [0.56, 0.08, 0, 1];
  });
  assert.strictEqual(CC.handsUp(up), true);
  const one = up.map((p) => p.slice());
  one[16] = [0.56, 0.5, 0, 1];
  assert.strictEqual(CC.handsUp(one), false);
  assert.ok(CC.OVERHEAD.includes('ohp'));
});

test('auto-trim keeps the part of the clip where the athlete moved', () => {
  const sim = M.simulate('squat', { fps: 30, reps: 3 }).frames;
  const still = (t0, n) => Array.from({ length: n }, (_, i) => ({ t: t0 + i / 30, lm: sim[0].lm }));
  const lead = still(0, 120);
  const moving = sim.map((f) => ({ ...f, t: 4 + f.t }));
  const tail = still(4 + sim[sim.length - 1].t + 1 / 30, 150);
  const w = CC.activeWindow([...lead, ...moving, ...tail]);
  assert.ok(w, 'found a window');
  assert.ok(w.start > 2.5 && w.start < 4.6, `start ${w.start}`);
  assert.ok(w.end > 4 + sim[sim.length - 1].t - 1 && w.end < 4 + sim[sim.length - 1].t + 1.5, `end ${w.end}`);
  assert.ok(w.kept < 0.8);
  assert.strictEqual(CC.activeWindow(still(0, 60)), null);
});

test('frame-rate presets follow what the camera can do', () => {
  assert.deepStrictEqual(CC.fpsPresets({ max: 60 }).map((p) => p.ok), [true, true, false, false]);
  assert.deepStrictEqual(CC.fpsPresets({ max: 240 }).map((p) => p.ok), [true, true, true, true]);
  assert.deepStrictEqual(CC.fpsPresets(null).map((p) => p.ok), [true, true, false, false]);
});

test('live timing counts dropped camera frames', () => {
  const s = [];
  let n = 0;
  for (let i = 0; i < 60; i++) {
    n += i === 30 ? 3 : 1;
    s.push({ t: i / 60, n });
  }
  const r = CC.liveTiming(s);
  assert.strictEqual(r.dropped, 2);
  assert.ok(r.fps > 59 && r.fps < 63, `fps ${r.fps}`);
});

test('rep-synced compare maps the same point of two reps of different speed', () => {
  const times = Array.from({ length: 100 }, (_, i) => i / 10);
  const fast = { start: 10, key: 20, end: 30 };
  const slow = { start: 40, key: 70, end: 90 };
  assert.strictEqual(CP.phaseTime(fast, times, 0.5), 2);
  assert.strictEqual(CP.phaseTime(slow, times, 0.5), 7);
  assert.strictEqual(CP.phaseTime(slow, times, 0.75), 8);
  assert.strictEqual(CP.phaseTime(fast, times, 1), 3);
});

test('validation: Beta under 80% agreement, verdict only after enough ratings', () => {
  const an = (labels) => ({ exercise: 'squat', checks: [{ id: 'depth', label: 'Depth' }, { id: 'heels', label: 'Heels' }], labels });
  const state = {
    analyses: [
      ...Array.from({ length: 6 }, (_, i) => an({ depth: i < 3 ? 'right' : 'wrong', heels: 'right' })),
      an({ heels: 'right' }),
    ],
    science: { refSessions: [{ metric: 'jump', device: 'Mat', pairs: [[40, 41], [35, 36], [50, 50.5]] }] },
    athletes: [],
  };
  const s = Val.summary(state);
  assert.strictEqual(s.byExercise.squat.checks.depth.pct, 50);
  assert.strictEqual(Val.badge(s, 'squat', 'depth'), 'beta');
  assert.strictEqual(Val.badge(s, 'squat', 'heels'), 'validated');
  assert.strictEqual(s.beta.length, 1);
  assert.strictEqual(s.refs.jump.n, 3);
  assert.ok(s.refs.jump.bias < 0);
  assert.deepStrictEqual(Val.parsePairs('41.5, 40.2\n38 38.9\nbad'), [[41.5, 40.2], [38, 38.9]]);
});

test('trust labels', () => {
  assert.strictEqual(Trust.forCheck({ id: 'depth', confidenceLevel: 'high' }), 'measured');
  assert.strictEqual(Trust.forCheck({ id: 'velocity' }), 'estimated');
  assert.strictEqual(Trust.forCheck({ id: 'depth', confidenceLevel: 'low' }), 'estimated');
  assert.match(Trust.chip('rule'), /Rule of thumb/);
});

test('baseball camera tests are registered and save into athlete tests', () => {
  for (const id of ['hipShoulder', 'stride', 'throwSpeed']) assert.strictEqual(T.TESTS[id].kind, 'throw');
  const bad = T.score('throwSpeed', [], { aspect: 16 / 9, heightCm: 180 });
  assert.ok(bad.error);
  for (const id of ['hipSep', 'strideCam', 'mbSpeed']) assert.ok(C.TEST_INFO[id], id);
  assert.strictEqual(C.TEST_INFO.mbSpeed.unit, 'ms');
});

test('analysis keeps the new camera fields', () => {
  const an = C.normalizeAnalysis({ model: 'heavy', trim: { start: 1.2, end: 9.8 }, filmedBy: 'Coach K', pair: { id: 'x', offset: 0.42, r: 0.9 }, barTrack: { cmPerPx: 1.1, reps: [{ n: 1, mcv: 0.71, peak: 1.2, rom: 60, drift: 3 }] } });
  assert.strictEqual(an.model, 'heavy');
  assert.deepStrictEqual(an.trim, { start: 1.2, end: 9.8 });
  assert.strictEqual(an.filmedBy, 'Coach K');
  assert.strictEqual(an.pair.offset, 0.42);
  assert.strictEqual(an.barTrack.reps[0].mcv, 0.71);
  assert.strictEqual(C.normalizeAnalysis({ trim: { start: 5, end: 2 } }).trim, null);
});
