const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/core.js');
const P = require('../src/program.js');
const W = require('../src/warmup.js');
require('../src/prevention.js');

const plan = (sport, position = '') => P.generateProgram({ sport, position, goal: 'power', experience: 'intermediate', daysPerWeek: 3, age: 16 }).sessions[0].plan;
const names = (p) => p.blocks.find((b) => b.type === 'warmup').items.map((i) => i.name);

test('quick is shortest, full is longest, and quick keeps prevention items', () => {
  for (const [sport, pos] of [['baseball', 'pitcher'], ['soccer', ''], ['basketball', ''], ['run', '']]) {
    const p = plan(sport, pos);
    const q = W.apply(p, 'quick', { sport, position: pos });
    const s = W.apply(p, 'standard', { sport, position: pos });
    const f = W.apply(p, 'full', { sport, position: pos });
    assert.ok(q.minutes <= s.minutes && s.minutes <= f.minutes, `${sport}: ${q.minutes} ${s.minutes} ${f.minutes}`);
    assert.ok(f.minutes >= 15, `${sport} full ${f.minutes}`);
    assert.ok(f.prevention, `${sport} full counts as prevention`);
    const prep = p.blocks.find((b) => b.type === 'warmup').items.filter((i) => !W.isGeneral(i)).slice(0, 4).map((i) => i.name);
    for (const n of prep) assert.ok(names(q.plan).includes(n), `${sport}: quick keeps ${n}`);
    // Every item is a library exercise and the rest of the session is untouched.
    for (const r of [q, s, f]) {
      assert.ok(names(r.plan).every((n) => C.libraryEntry(n)));
      assert.equal(r.plan.blocks.filter((b) => b.type !== 'warmup').flatMap((b) => b.items).length, p.blocks.filter((b) => b.type !== 'warmup').flatMap((b) => b.items).length);
    }
  }
});

test('switching lengths always starts from the original warm-up', () => {
  const p = plan('baseball', 'hitter');
  const orig = p.blocks.find((b) => b.type === 'warmup');
  const f = W.apply(p, 'full', { sport: 'baseball', original: orig });
  const back = W.apply(f.plan, 'standard', { sport: 'baseball', original: orig });
  assert.ok(back.minutes < f.minutes);
});

test('coach minimum and weekly prevention count', () => {
  assert.equal(W.effective('quick', { warmupMin: 'standard' }), 'standard');
  assert.equal(W.effective('full', { warmupMin: 'standard' }), 'full');
  const a = { warmupLog: [{ date: '2026-11-30', prevention: true }, { date: '2026-12-01', prevention: false }, { date: '2026-11-20', prevention: true }] };
  assert.deepEqual(W.weekPrevention(a, '2026-12-02', { preventionPerWeek: 2 }), { done: 1, target: 2 });
});

test('warm-up only plans suit the sport', () => {
  const b = W.standalone('baseball', 'standard');
  const n = b.blocks[0].items.map((i) => i.name);
  assert.ok(n.includes('Band external rotation'));
  assert.ok(W.standalone('swim', 'quick').blocks[0].items.every((i) => !/sprint|strides|skips/i.test(i.name)));
  assert.ok(W.standalone('soccer', 'full').blocks[0].items.length > W.standalone('soccer', 'quick').blocks[0].items.length);
});
