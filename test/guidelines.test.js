// Guideline audit: every generated program meets the published limits; a bad program is caught.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/core.js');
const P = require('../src/program.js');
const G = require('../src/guidelines.js');
const E = require('../src/evidence.js');

test('every guideline check names a rule in the evidence library', () => {
  const p = P.generateProgram({ sport: 'baseball', goal: 'strength', experience: 'advanced', daysPerWeek: 4, weeks: 8, age: 24 });
  const r = G.audit(p);
  assert.ok(r.checked.length >= 8);
  for (const k of r.checked) assert.ok(E.forRule(k), k);
});

test('generated programs pass every guideline: sport × goal × level × age', () => {
  let n = 0;
  const bad = [];
  for (const sport of C.SPORTS) for (const goal of Object.keys(P.GOALS)) for (const experience of ['beginner', 'intermediate', 'advanced']) for (const age of [11, 16, 24]) {
    const days = (n % 5) + 2;
    n++;
    const phase = ['general', 'off', 'pre', 'in', 'post'][n % 5];
    const p = P.generateProgram({ sport, goal, experience, daysPerWeek: days, minutes: 60, weeks: n % 3 ? 4 : 8, age, phase, signals: n % 7 ? {} : { gird: 22, hipIRDiff: 12, rotLow: true } });
    for (const i of G.audit(p, { age }).issues) bad.push(`${sport}/${goal}/${experience}/${age}/${days}d ${i.rule}: ${i.text}`);
  }
  assert.ok(n > 4000);
  assert.deepEqual(bad.slice(0, 10), []);
});

test('a program that breaks the guidelines is caught', () => {
  const p = P.generateProgram({ sport: 'soccer', goal: 'strength', experience: 'intermediate', daysPerWeek: 3, weeks: 8, age: 11 });
  const it = p.sessions[0].plan.blocks.find((b) => b.type === 'strength').items[0];
  Object.assign(it, { amount: 3, loadType: 'pct', loadValue: 90 });
  p.progression = { ...p.progression, pctPerWeek: 10, deloadEvery: 0 };
  p.cycle = null;
  const r = G.audit(p, { age: 11, ageGroup: 'youth' });
  const rules = new Set(r.issues.map((i) => i.rule));
  assert.ok(rules.has('prog.youth'));
  assert.ok(rules.has('prog.progression'));
  assert.ok(r.issues.some((i) => i.level === 'fail'));
});
