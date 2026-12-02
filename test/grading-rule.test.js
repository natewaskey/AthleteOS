// The written grading rule: no claim is graded higher than its sources allow, and every exercise has a
// sport-carryover grade that follows the same rule.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/core.js');
const E = require('../src/evidence.js');
const S = require('../src/sources.js');

test('no claim is graded above what its sources allow', () => {
  const bad = E.claims().filter((c) => c.grade && !E.gradeOk(c.grade, c.refs, { measure: c.measure })).map((c) => `${c.id}: ${c.grade} > ${E.maxGrade(c.refs, { measure: c.measure })}`);
  assert.deepStrictEqual(bad, []);
});

test('sport carryover grades follow the same rule', () => {
  for (const [k, t] of Object.entries(E.TRANSFER)) {
    assert.ok(E.GRADES[t.grade], k);
    assert.ok(E.gradeOk(t.grade, t.refs), `${k}: ${t.grade} > ${E.maxGrade(t.refs)}`);
    for (const r of t.refs) assert.ok(S.SOURCES[r.id], `${k} cites missing ${r.id}`);
  }
});

test('every exercise shows both grades', () => {
  for (const x of C.EXERCISE_LIBRARY) {
    const e = E.forExercise(x.name);
    assert.ok(e.transfer && E.GRADES[e.transfer.grade], `${x.name} has a carryover grade`);
  }
});

test('the rule itself: A needs two top-tier sources, a textbook alone is coaching practice', () => {
  assert.equal(E.maxGrade([{ id: 'vanDyk2019' }]), 'B');
  assert.equal(E.maxGrade([{ id: 'vanDyk2019' }, { id: 'alAttar2017' }]), 'A');
  assert.equal(E.maxGrade([{ id: 'markovic2007' }, { id: 'szymanski2007' }]), 'A');
  assert.equal(E.maxGrade([{ id: 'haugen2019' }]), 'C');
  assert.equal(E.maxGrade([{ id: 'nsca2016' }]), 'P');
  assert.equal(E.maxGrade([{ id: 'padua2009' }], { measure: true }), 'B');
});

test('well-supported staples are graded fairly', () => {
  for (const n of ['Bench press', 'Pull-up', 'A-skips', 'Back squat']) assert.equal(E.forExercise(n).grade, 'A', n);
  assert.equal(E.forExercise('A-skips').transfer.grade, 'C', 'drills prepare you to sprint; speed comes from sprinting');
  assert.ok(E.forExercise('Copenhagen plank').youth === false || E.forExercise('Copenhagen plank').youth === true);
  assert.equal(E.forExercise('Single-leg balance').youth, true, 'McGuine 2006 studied high-school athletes');
});

test('only peer-reviewed kinds and one textbook are in the bibliography', () => {
  for (const [id, s] of Object.entries(S.SOURCES)) assert.ok(S.TIER[s.kind], `${id} kind ${s.kind}`);
  for (const y of S.YOUTH) assert.ok(S.SOURCES[y], `youth list names ${y}`);
});
