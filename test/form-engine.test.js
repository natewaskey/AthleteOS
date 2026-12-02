// Motiq 1.7 form checker engine: cleaning, slow motion, standards, borderline, new movements.
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../src/movement.js');

const status = (r, id) => (r.checks.find((c) => c.id === id) || {}).status;
function run(exercise, opts = {}) {
  const s = M.simulate(exercise, { fps: 30, ...opts });
  return M.analyze(s.frames, { exercise, aspect: s.aspect, view: opts.view || 'auto' });
}

test('new movements: clean form scores 100, faults are flagged', () => {
  const cases = [
    ['sldl', {}, null],
    ['sldl', { squat: true }, ['knees', 'bad']],
    ['sldl', { drop: 0.5 }, ['line', 'warn']],
    ['laterallunge', {}, null],
    ['laterallunge', { valgus: 0.08 }, ['valgus', 'warn']],
    ['laterallunge', { depth: 0.14 }, ['depth', 'bad']],
    ['pistol', {}, null],
    ['pistol', { view: 'front' }, null],
    ['pistol', { view: 'front', valgus: 0.06 }, ['valgus', 'bad']],
    ['pistol', { view: 'front', hipDrop: 0.05 }, ['hipdrop', 'bad']],
    ['jumpsquat', {}, null],
    ['jumpsquat', { stiff: true, short: true }, ['extension', 'bad']],
    ['snatch', {}, null],
    ['snatch', { bent: true, forward: 0.15 }, ['lockout', 'bad']],
    ['throw', {}, null],
    ['throw', { together: true, narrow: true }, ['separation', 'bad']],
  ];
  for (const [ex, o, fault] of cases) {
    const r = run(ex, o);
    assert.ok(!r.error, `${ex} ${JSON.stringify(o)}: ${r.error}`);
    if (!fault) assert.equal(r.score, 100, `${ex} ${JSON.stringify(o)} clean score ${r.score}`);
    else assert.equal(status(r, fault[0]), fault[1], `${ex} ${JSON.stringify(o)} ${fault[0]}`);
  }
});

test('good morning and carries', () => {
  assert.equal(run('goodmorning').score, 100);
  assert.equal(status(run('goodmorning', { torso: 30 }), 'hinge'), 'bad');
  const carry = run('carry');
  assert.ok(!carry.error && carry.score >= 90, `carry ${carry.score} ${carry.error}`);
});

test('every new movement is in the list with a target and tips', () => {
  for (const id of ['sldl', 'laterallunge', 'pistol', 'jumpsquat', 'snatch', 'goodmorning', 'carry', 'throw']) {
    const ex = M.EXERCISES[id];
    assert.ok(ex && ex.label && ex.tips, id);
  }
});

test('swap repair puts left and right legs back', () => {
  const s = M.simulate('squat', { fps: 30 });
  const frames = s.frames.map((f) => ({ ...f, lm: f.lm.map((p) => p.slice()) }));
  // Spread the legs apart so a swap is visible, then swap every 10th frame.
  for (const f of frames) for (const [a, b] of [[23, 24], [25, 26], [27, 28], [29, 30], [31, 32]]) (f.lm[a][0] -= 0.05), (f.lm[b][0] += 0.05);
  const truth = frames.map((f) => f.lm[25][0]);
  let n = 0;
  for (let i = 10; i < frames.length; i += 10) {
    const f = frames[i];
    for (const [a, b] of [[23, 24], [25, 26], [27, 28], [29, 30], [31, 32]]) [f.lm[a], f.lm[b]] = [f.lm[b], f.lm[a]];
    n++;
  }
  const fixed = M.repairSwaps(frames);
  assert.ok(fixed.swaps >= n, `swaps ${fixed.swaps} of ${n}`);
  const wrong = fixed.filter((f, i) => Math.abs(f.lm[25][0] - truth[i]) > 0.02).length;
  assert.equal(wrong, 0);
});

test('steady joints: smoothing removes jitter and keeps the movement', () => {
  const s = M.simulate('squat', { fps: 30 });
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.02;
  const noisy = s.frames.map((f) => ({ ...f, lm: f.lm.map((p) => [p[0] + rnd(), p[1] + rnd(), p[2], p[3]]) }));
  const sm = M.smoothFrames(noisy);
  const err = (fr) => fr.reduce((a, f, i) => a + Math.abs(f.lm[25][1] - s.frames[i].lm[25][1]), 0) / fr.length;
  assert.ok(err(sm) < err(noisy) * 0.6, `smoothed ${err(sm)} vs noisy ${err(noisy)}`);
  const range = (fr) => Math.max(...fr.map((f) => f.lm[23][1])) - Math.min(...fr.map((f) => f.lm[23][1]));
  assert.ok(range(sm) > range(s.frames) * 0.9, 'hip travel kept');
  // And the jittery squat still scores like the clean one.
  assert.ok(M.analyze(noisy, { exercise: 'squat', aspect: s.aspect }).score >= 90);
});

test('angled camera: 3D points turn the view side-on', () => {
  const s = M.simulate('squat', { fps: 30 });
  const yaw = (35 * Math.PI) / 180;
  // Build 3D points (metres, hips at origin) from the side-view sim, give the hips width, then turn by 35°.
  const frames = s.frames.map((f) => {
    const hx = (f.lm[23][0] + f.lm[24][0]) / 2, hy = (f.lm[23][1] + f.lm[24][1]) / 2;
    const w = f.lm.map((p, i) => {
      const x = (p[0] - hx) * s.aspect * 2, y = (p[1] - hy) * 2;
      const z = [23, 25, 27, 29, 31, 11, 13, 15].includes(i) ? -0.12 : [24, 26, 28, 30, 32, 12, 14, 16].includes(i) ? 0.12 : 0;
      return [x * Math.cos(yaw) - z * Math.sin(yaw), y, x * Math.sin(yaw) + z * Math.cos(yaw)];
    });
    const lm = f.lm.map((p, i) => [hx + (w[i][0] / 2) / s.aspect, p[1], 0, p[3]]);
    return { ...f, lm, w };
  });
  const c = M.sideCorrect(frames, s.aspect);
  assert.ok(c, 'correction applied');
  assert.ok(Math.abs(Math.abs(c.yaw) - 35) < 3, `yaw ${c.yaw}`);
  // Straight-on frames are left alone.
  assert.equal(M.sideCorrect(s.frames, s.aspect), null);
});

test('slow motion: running cadence and long reps', () => {
  const run1 = M.simulate('running', { fps: 30, seconds: 8 });
  const normal = M.analyze(run1.frames, { exercise: 'running', aspect: run1.aspect });
  assert.equal(M.slowMotionGuess(normal), null);
  // The same clip played 4× slower.
  const slow = run1.frames.map((f) => ({ ...f, t: f.t * 4 }));
  const r = M.analyze(slow, { exercise: 'running', aspect: run1.aspect });
  const g = M.slowMotionGuess(r);
  assert.ok(g && g.sure && g.scale === 4, JSON.stringify(g));
  const fixed = M.analyze(slow, { exercise: 'running', aspect: run1.aspect, timeScale: 4 });
  assert.ok(Math.abs(fixed.cadence - normal.cadence) < 5, `${fixed.cadence} vs ${normal.cadence}`);
  // Squat reps taking ~10 s each: ask, don't assume.
  const sq = M.simulate('squat', { fps: 30 });
  const slowSq = M.analyze(sq.frames.map((f) => ({ ...f, t: f.t * 4 })), { exercise: 'squat', aspect: sq.aspect });
  const q = M.slowMotionGuess(slowSq);
  assert.ok(q && !q.sure, JSON.stringify(q));
});

test('coach standards loosen or tighten a check', () => {
  assert.deepEqual(M.adjustBand([0, 10], [0, 20], 'loose'), [0, 15]);
  assert.deepEqual(M.adjustBand([0, 10], [0, 20], 'strict'), [0, 5]);
  assert.deepEqual(M.adjustBand([0, 10], [0, 20], 'standard'), [0, 10]);
  const s = M.simulate('laterallunge', { fps: 30, valgus: 0.08 });
  const plain = M.analyze(s.frames, { exercise: 'laterallunge', aspect: s.aspect });
  const loose = M.analyze(s.frames, { exercise: 'laterallunge', aspect: s.aspect, standards: { valgus: 'loose' } });
  assert.equal(status(plain, 'valgus'), 'warn');
  const lc = loose.checks.find((c) => c.id === 'valgus');
  assert.equal(lc.standard, 'loose');
  assert.notEqual(lc.status, 'bad');
  // Standards don't leak into the next analysis.
  assert.equal(M.analyze(s.frames, { exercise: 'laterallunge', aspect: s.aspect }).checks.find((c) => c.id === 'valgus').standard, undefined);
});

test('exercise auto-detect: each movement is in the top 3 guesses, even mirrored and jittery', () => {
  let seed = 3;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
  let top1 = 0, n = 0;
  for (const [id, ex] of Object.entries(M.EXERCISES)) {
    for (const view of ex.views || ['side']) {
      const s = M.simulate(id, { view, fps: 30, facing: -1, ...(ex.gait || ex.custom || id === 'landing' || id === 'lateralbound' ? {} : { reps: 4, repSeconds: 2.4 + rnd() }) });
      const fr = s.frames.map((f) => ({ ...f, lm: f.lm.map((p) => [p[0] + rnd() * 0.01, p[1] + rnd() * 0.01, p[2], p[3]]) }));
      const g = M.guessExercise(fr, s.aspect);
      n++;
      if (g[0].id === id) top1++;
      assert.ok(g.slice(0, 3).some((x) => x.id === id), `${id}/${view}: ${g.map((x) => x.id).join(', ')}`);
    }
  }
  assert.ok(top1 / n > 0.85, `top guess right ${top1}/${n}`);
});

test('exercise auto-detect still finds the movement when the form is off', () => {
  const cases = [['squat', { depth: -45 }], ['squat', { lean: 55 }], ['squat', { depth: -62, lean: 58 }], ['deadlift', { hipsFirst: true, barDrift: 0.12, torso: 80 }], ['pushup', { sag: -14 }], ['bench', { touch: -0.3 }], ['landing', { valgus: 0.55 }], ['lunge', { depth: 0.5 }]];
  for (const [id, o] of cases) {
    const s = M.simulate(id, { fps: 30, ...o });
    const g = M.guessExercise(s.frames, s.aspect).slice(0, 3).map((x) => x.id);
    assert.ok(g.includes(id), `${id} ${JSON.stringify(o)}: ${g.join(', ')}`);
  }
});
