const test = require('node:test');
const assert = require('node:assert');
const M = require('../src/membership.js');

const free = (used = 0) => ({ billing: true, tier: 'free', form_checks: used, limits: { form_checks: 3, programs: 1 } });

test('membership: nothing is limited while billing is off, for Pro, or for coaches', () => {
  assert.ok(M.canFormCheck({ billing: false, tier: 'full', form_checks: 99 }, 'athlete'));
  assert.ok(M.canFormCheck(null, 'athlete'), 'signed out or server unreachable never blocks');
  assert.ok(M.canFormCheck({ billing: true, tier: 'pro', form_checks: 99 }, 'athlete'));
  assert.ok(M.canFormCheck(free(99), 'coach'));
  assert.ok(M.canSaveProgram({ billing: true, tier: 'pro' }, 'athlete', ['a', 'b'], 'c'));
});

test('membership: Free gets 3 form checks a month and 1 program of their own', () => {
  assert.ok(M.canFormCheck(free(2), 'athlete'));
  assert.strictEqual(M.canFormCheck(free(3), 'athlete'), false);
  assert.strictEqual(M.formChecksLeft(free(1)), 2);
  assert.strictEqual(M.formChecksLeft(free(7)), 0);
  assert.ok(M.canSaveProgram(free(), 'athlete', [], 'new'));
  assert.ok(M.canSaveProgram(free(), 'athlete', ['p1'], 'p1'), 'editing the one they have is fine');
  assert.strictEqual(M.canSaveProgram(free(), 'athlete', ['p1'], 'p2'), false);
  assert.strictEqual(M.canSaveProgram(free(), 'athlete', ['p1'], null), false);
});

test('membership: names and founding prices match the landing page', () => {
  assert.strictEqual(M.tierName({ billing: false, tier: 'full' }), 'Everything included');
  assert.strictEqual(M.tierName(free()), 'Motiq Free');
  assert.strictEqual(M.tierName({ billing: true, tier: 'pro' }), 'Motiq Pro');
  const html = require('fs').readFileSync(require('path').join(__dirname, '..', 'welcome.html'), 'utf8');
  for (const p of Object.values(M.PRICES)) assert.ok(html.includes(p.label), `welcome.html shows ${p.label}`);
});
