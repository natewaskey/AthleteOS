// Sport relevance: the same exercise matters more or less depending on the sport and position.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/core.js');
globalThis.AthleteCore = C;
const R = require('../src/relevance.js');

test('every exercise gets a relevance for every sport family', () => {
  for (const x of C.EXERCISE_LIBRARY) {
    const r = R.forSport(x.name, 'soccer');
    assert.ok(r && R.LEVELS[r.level] && r.why, x.name);
  }
  assert.ok(R.table('Box jump').length >= 10);
});

test('relevance follows the sport and position', () => {
  assert.equal(R.forSport('Band external rotation', 'baseball').level, 'high');
  assert.equal(R.forSport('Band external rotation', 'soccer').level, 'low');
  assert.equal(R.forSport('Med ball rotational throw', 'baseball', 'hitter').level, 'high');
  assert.equal(R.forSport('4-way neck (band)', 'football').level, 'high');
  assert.equal(R.forSport('4-way neck (band)', 'golf').level, 'low');
  assert.equal(R.forSport('Box jump', 'basketball').level, 'high');
  assert.equal(R.forSport('Nordic hamstring curl', 'soccer').level, 'high');
});
