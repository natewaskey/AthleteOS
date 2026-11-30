'use strict';
const test = require('node:test');
const assert = require('node:assert');
const M = require('../src/movement.js');
const V = require('../src/vision.js');
const CP = require('../src/camera-plus.js');
const BT = require('../src/bartrack.js');

// World points from the 2D picture (side-on, depth 0): good enough to check the 3D maths.
const withWorld = (frames, aspect = 16 / 9) => frames.map((f) => ({ ...f, w: f.lm.map((p) => [p[0] * aspect, p[1], p[2] || 0]) }));

test('3D knee and hip angles match the 2D ones when the camera is square on', () => {
  const frames = withWorld(M.simulate('squat', {}).frames);
  const res = V.run(frames, { exercise: 'squat', aspect: 16 / 9 });
  const s = CP.summary3D(res, frames);
  assert.ok(s && s.n === res.reps.length);
  assert.ok(s.knee > 90 && s.knee < 150, `knee ${s.knee}`);
  assert.ok(s.hip > 60, `hip ${s.hip}`);
});

test('3D knee-in angle is positive when the knee moves towards the other leg', () => {
  // Standing pose in world points: left hip at x=-0.1, right hip at +0.1, y down.
  const lm = Array.from({ length: 33 }, () => [0.5, 0.5, 0, 1]);
  const w = Array.from({ length: 33 }, () => [0, 0, 0]);
  const set = (i, p) => (w[i] = p);
  set(11, [-0.15, -0.5, 0]); set(12, [0.15, -0.5, 0]);
  set(23, [-0.1, 0, 0]); set(24, [0.1, 0, 0]);
  set(27, [-0.1, 0.85, 0]); set(28, [0.1, 0.85, 0]);
  set(25, [-0.02, 0.42, 0.05]); // left knee pushed in towards the right leg
  set(26, [0.1, 0.42, 0]);
  const a = CP.angles3D({ lm, w }, 'L');
  assert.ok(a.kneeIn > 10, `kneeIn ${a.kneeIn}`);
  set(25, [-0.18, 0.42, 0.05]);
  assert.ok(CP.angles3D({ lm, w }, 'L').kneeIn < -5);
});

test('heel lift shows up in hand and foot detail', () => {
  const flat = M.simulate('squat', {}).frames;
  const up = M.simulate('squat', { heelLift: 0.03 }).frames;
  const a = CP.extremities(flat, 'L');
  const b = CP.extremities(up, 'L');
  assert.ok(b.heelLift > a.heelLift, `${b.heelLift} vs ${a.heelLift}`);
});

test('timing finds dropped frames and the real frame rate', () => {
  const t = [];
  for (let i = 0; i < 60; i++) if (i !== 20 && i !== 21) t.push(i / 60);
  const r = CP.timing(t);
  assert.strictEqual(Math.round(r.fps), 60);
  assert.strictEqual(r.dropped, 2);
});

test('sharpness is lower for a blurred image, and blur() flags soft frames', () => {
  const w = 40, h = 40;
  const sharp = new Uint8Array(w * h).map((_, i) => ((i % w) >> 2) % 2 ? 255 : 0);
  const soft = new Uint8Array(w * h).map((_, i) => 128 + 20 * Math.sin((i % w) / 6));
  assert.ok(CP.sharpness(sharp, w, h) > CP.sharpness(soft, w, h) * 10);
  const frames = Array.from({ length: 10 }, (_, i) => ({ b: i === 4 ? 10 : 100 }));
  assert.deepStrictEqual(CP.blur(frames).idx, [4]);
});

test('checks whose joint was hidden are "Not measured" and leave the score', () => {
  // The shoulder drops out in 2 of every 3 frames; tracking fills the gaps, but the camera never really saw it.
  const frames = M.simulate('squat', {}).frames.map((f, k) => ({ ...f, lm: f.lm.map((p, i) => (i === 11 && k % 3 ? [p[0], p[1], p[2], 0.1] : p)) }));
  const res = V.run(frames, { exercise: 'squat', aspect: 16 / 9 });
  const before = res.score;
  CP.gate(res, frames);
  const lean = res.checks.find((c) => c.id === 'lean');
  assert.ok(lean && lean.notMeasured, 'lean not measured');
  assert.strictEqual(lean.status, null);
  assert.strictEqual(lean.display, 'Not measured');
  assert.ok(res.coverage < 0.5);
  const depth = res.checks.find((c) => c.id === 'depth');
  assert.ok(!depth.notMeasured, 'depth still measured');
  assert.ok(res.score != null && before != null);
});

test('two phones are synced by the movement itself', () => {
  const a = M.simulate('squat', { fps: 30 }).frames;
  const shift = 1.37;
  const b = M.simulate('squat', { fps: 30, view: 'front' }).frames.map((f) => ({ ...f, t: +(f.t + shift).toFixed(3) }));
  const s = CP.syncOffset(a, b);
  assert.ok(s.ok, `r ${s.r}`);
  assert.ok(Math.abs(s.offset - shift) < 0.08, `offset ${s.offset}`);
});

test('fused world points come from both phones', () => {
  const a = withWorld(M.simulate('squat', { fps: 15 }).frames);
  const b = a.map((f) => ({ ...f, t: f.t + 0.5, lm: f.lm.map((p) => [p[0], p[1], p[2], 0.9]) }));
  const fused = CP.fuseWorld(a, b, 0.5);
  assert.strictEqual(fused.length, a.length);
  assert.ok(fused.every((f) => f.fused));
});

test('baseball tests: stride and hand speed from a simulated throw', () => {
  // A side-on stick figure that strides out and whips the hand forward.
  const frames = [];
  for (let i = 0; i < 40; i++) {
    const t = i / 60;
    const lm = Array.from({ length: 33 }, () => [0.5, 0.5, 0, 1]);
    const k = Math.min(1, i / 25);
    lm[0] = [0.5, 0.1, 0, 1];
    lm[27] = [0.5, 0.9, 0, 1];
    lm[29] = [0.5, 0.92, 0, 1];
    lm[28] = [0.5 + 0.25 * k, 0.9, 0, 1];
    lm[30] = [0.5 + 0.25 * k, 0.92, 0, 1];
    lm[15] = [0.4 + (i > 25 ? (i - 25) * 0.04 : 0), 0.35, 0, 1];
    lm[16] = [0.45, 0.4, 0, 1];
    frames.push({ t, lm });
  }
  const st = CP.stride(frames, 16 / 9, 180);
  assert.ok(st.value > 40 && st.value < 120, `stride ${st.value}`);
  const sp = CP.throwSpeed(frames, 16 / 9, 180);
  assert.ok(sp.value > 3, `speed ${sp.value}`);
  assert.strictEqual(CP.throwSpeed(frames, 16 / 9, null).value, null);
});

// ---------- bar tracking ----------

function plateFrame(w, h, cx, cy, r) {
  const g = new Uint8Array(w * h).fill(200);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const d = Math.hypot(x - cx, y - cy);
    if (d <= r) g[y * w + x] = d < r * 0.2 ? 160 : 30 + ((Math.atan2(y - cy, x - cx) * 3) | 0) * 8 + 40;
  }
  return g;
}

test('finds the plate edge and its size from one tap', () => {
  const w = 160, h = 120;
  const g = plateFrame(w, h, 80, 60, 20);
  const p = BT.findPlate(g, w, h, 82, 58);
  assert.ok(Math.abs(p.r - 20) <= 2, `r ${p.r}`);
  assert.ok(Math.abs(BT.cmPerPxFrom(p.r) - 45 / 40) < 0.15);
});

test('follows the plate through two reps and measures bar speed', () => {
  const w = 160, h = 160, r = 14, fps = 30;
  const frames = [];
  // Down 1 s, up 1 s, twice; 60 px of travel = 60 * 45/28 ≈ 96 cm.
  for (let i = 0; i <= 4 * fps; i++) {
    const t = i / fps;
    const ph = (t % 2) / 2;
    const y = 40 + 60 * (ph < 0.5 ? ph * 2 : 2 - ph * 2);
    frames.push({ t, gray: plateFrame(w, h, 80, y, r), w, h });
  }
  const path = BT.track(frames, { x: 80, y: 40, r });
  assert.strictEqual(path.filter((p) => p.lost).length, 0);
  const a = BT.analyze(path, { cmPerPx: BT.cmPerPxFrom(r) });
  assert.strictEqual(a.reps.length, 2);
  for (const rep of a.reps) {
    assert.ok(rep.rom > 80 && rep.rom < 105, `rom ${rep.rom}`);
    assert.ok(rep.mcv > 0.7 && rep.mcv < 1.2, `mcv ${rep.mcv}`);
    assert.ok(rep.drift <= 2);
  }
});
