const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/core.js');
const P = require('../src/program.js');
const E = require('../src/evidence.js');
const SR = require('../src/science-review.js');

test('review status: draft by default, stale after a year or when the claim changes', () => {
  const st = C.migrate(C.emptyState());
  const claim = E.claims().find((c) => c.id === 'rule.prog.strength');
  assert.equal(SR.statusOf(st, claim, '2026-12-01').status, 'draft');
  SR.setReview(st, claim.id, { status: 'approved', by: 'Nate', cred: 'CSCS' }, '2026-12-01');
  const s = SR.statusOf(st, claim, '2026-12-02');
  assert.equal(s.status, 'approved');
  assert.equal(s.stale, false);
  assert.equal(SR.statusOf(st, claim, '2027-12-05').stale, true);
  assert.equal(SR.statusOf(st, { ...claim, updated: '2027-01-01' }, '2027-01-02').stale, true);
  // Survives a save/load round trip.
  const back = C.migrate(JSON.parse(JSON.stringify(st)));
  assert.equal(back.science.reviews[claim.id].by, 'Nate');
  const sum = SR.summary(back, '2026-12-02');
  assert.equal(sum.approved, 1);
  assert.equal(sum.total, E.claims().length);
  assert.match(SR.csv(back, '2026-12-02').split('\n')[0], /Claim id/);
});

test('golden programs: the same program scores 100, a different one lists differences', () => {
  const input = { sport: 'baseball', goal: 'strength', experience: 'intermediate', daysPerWeek: 3, weeks: 4, age: 16 };
  const p = P.generateProgram(input);
  const g = SR.goldenFrom(p, { name: 'HS hitter off-season', by: 'Nate', age: 16 });
  assert.equal(g.input.sport, 'baseball');
  assert.ok(SR.compare(g).score >= 90);
  const other = SR.goldenFrom(P.generateProgram({ ...input, goal: 'endurance', daysPerWeek: 5 }), { age: 16 });
  other.input = g.input;
  const r = SR.compare(other);
  assert.ok(r.score < 90);
  assert.ok(r.diffs.length);
});

test('data progress lists the four things a coach can add', () => {
  const d = SR.dataProgress(C.migrate(C.emptyState()));
  assert.deepEqual(d.map((x) => x.id), ['golden', 'tests', 'labels', 'reference']);
});
