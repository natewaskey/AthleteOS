const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../src/form-pro.js');

const DAY = 86400000;
const now = Date.UTC(2026, 11, 1);
const an = (id, days, checks, extra = {}) => ({ id, athleteId: 'a1', exercise: 'squat', createdAt: now - days * DAY, score: 80, checks: Object.entries(checks).map(([cid, status]) => ({ id: cid, label: cid, status, display: '' })), labels: {}, ...extra });

test('best settings: fast movements and high frame rates read every frame', () => {
  assert.equal(P.autoSettings({ exercise: 'squat', fps: 30 }).precise, false);
  assert.equal(P.autoSettings({ exercise: 'landing', fps: 30 }).precise, true);
  assert.equal(P.autoSettings({ exercise: 'squat', fps: 60 }).precise, true);
  assert.equal(P.autoSettings({ exercise: 'squat', heavyOk: true }).accurate, true);
});

test('standards fit age and goal, and the coach overrides them', () => {
  const kid = P.personalStandards({ age: 12 });
  assert.equal(kid.standards.depth, 'loose');
  assert.equal(kid.standards.valgus, 'strict');
  assert.ok(kid.why.length);
  assert.deepEqual(P.personalStandards({ age: 25 }).standards, {});
  assert.equal(P.personalStandards({ age: 25, focus: 'comeback' }).standards.valgus, 'strict');
  const state = { coach: { formStandards: { squat: { depth: 'strict' } } } };
  const ath = { focus: null, formStandards: { squat: { valgus: 'standard' } } };
  const s = P.standardsFor(state, ath, 'squat', { age: 12 });
  assert.equal(s.standards.depth, 'strict'); // team beats the age default
  assert.equal(s.standards.valgus, undefined); // the coach's "standard" clears the default
  assert.equal(s.standards.lean, 'loose');
  assert.deepEqual(s.sources.map((x) => x.who), ['you', 'team']);
});

test('film again when the camera did not see enough', () => {
  assert.equal(P.filmAgain({ coverage: 0.95, checks: [{ id: 'a', confidenceLevel: 'high' }] }), null);
  const r = P.filmAgain({ coverage: 0.4, checks: [{ id: 'a', notMeasured: true }, { id: 'b', notMeasured: true }, { id: 'c' }] });
  assert.equal(r.reasons.length, 2);
  assert.ok(r.tips.length >= 2);
  assert.equal(P.filmAgain({ error: 'x' }), null);
});

test('fault history: open faults and the fixed badge after passing twice', () => {
  const list = [an('1', 30, { depth: 'bad', lean: 'good' }), an('2', 20, { depth: 'good', lean: 'warn' }), an('3', 10, { depth: 'good', lean: 'warn' })];
  const h = P.faultHistory(list, 'a1', 'squat');
  const depth = h.find((x) => x.id === 'depth');
  const lean = h.find((x) => x.id === 'lean');
  assert.equal(depth.fixed, true);
  assert.equal(depth.open, false);
  assert.equal(lean.open, true);
  assert.equal(lean.fixed, false);
  // One pass isn't enough.
  assert.equal(P.faultHistory(list.slice(0, 2), 'a1', 'squat').find((x) => x.id === 'depth').fixed, false);
  assert.deepEqual(Object.keys(P.faultsByLift(list, 'a1')), ['squat']);
});

test('re-check reminders and before/after', () => {
  const list = [an('1', 30, { depth: 'good' }), an('2', 9, { depth: 'bad' })];
  const due = P.rechecksDue(list, 'a1', now);
  assert.equal(due.length, 1);
  assert.equal(due[0].analysisId, '2');
  assert.equal(P.rechecksDue([an('2', 3, { depth: 'bad' })], 'a1', now).length, 0); // too soon
  assert.equal(P.rechecksDue([an('2', 9, { depth: 'bad' }, { recheckOff: true })], 'a1', now).length, 0);
  assert.equal(P.rechecksDue([an('2', 9, { depth: 'good' })], 'a1', now).length, 0);
  const ba = P.beforeAfter(list, list[1]);
  assert.equal(ba.prev.id, '1');
  assert.deepEqual(ba.changes.map((c) => [c.id, c.before, c.after]), [['depth', 'good', 'bad']]);
  assert.equal(P.beforeAfter(list, list[0]), null);
});

test('long clips: pick the part to analyse', () => {
  assert.deepEqual(P.clipWindow(40, 10), { start: 0, end: 40, long: false });
  assert.deepEqual(P.clipWindow(200, 150), { start: 110, end: 200, long: true });
  assert.deepEqual(P.clipWindow(200, 30), { start: 30, end: 120, long: true });
});

test('agreement per check and the team board', () => {
  const list = [an('1', 10, { depth: 'bad' }, { labels: { depth: 'right' }, sharedWithCoach: true }), an('2', 5, { depth: 'good' }, { labels: { depth: 'wrong' }, sharedWithCoach: true })];
  assert.deepEqual(P.agreement(list, 'squat').depth, { n: 2, right: 1, pct: 50 });
  const b = P.teamBoard([...list, { ...an('3', 2, { depth: 'warn' }), athleteId: 'a2', sharedWithCoach: true }, { ...an('4', 1, { depth: 'bad' }), athleteId: 'a2' }], [{ id: 'a1' }, { id: 'a2' }], now);
  assert.deepEqual(b.lifts, ['squat']);
  assert.equal(b.rows[0].athlete.id, 'a2'); // open faults first
  assert.equal(b.rows[0].cells.squat.analysisId, '3'); // unshared checks stay private
  assert.equal(b.rows[1].cells.squat.score, 80);
});
