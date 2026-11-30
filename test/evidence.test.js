// Evidence library: every exercise and rule has a source, every source is complete, every claim is registered.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/core.js');
const E = require('../src/evidence.js');
const { SOURCES } = require('../src/sources.js');
const Claims = require('../tools/claims-audit.js');

test('every library exercise has graded evidence with at least one source', () => {
  for (const x of C.EXERCISE_LIBRARY) {
    const e = E.forExercise(x.name);
    assert.ok(e, x.name);
    assert.ok(E.GRADES[e.grade], `${x.name} grade`);
    assert.ok(e.refs.length && e.refs.every((r) => r.cite && r.finding), `${x.name} refs`);
  }
  const cov = E.coverage();
  assert.equal(cov.total, C.EXERCISE_LIBRARY.length);
});

test('every cited source exists and has a DOI, PubMed ID, ISBN or URL', () => {
  for (const id of E.sourceIds()) assert.ok(SOURCES[id], `missing source ${id}`);
  for (const [id, s] of Object.entries(SOURCES)) {
    assert.ok(s.author && s.year && s.title && s.journal && s.kind, id);
    assert.ok(s.doi || s.pmid || s.isbn || s.url, `${id} needs an identifier`);
    if (s.doi) assert.match(s.doi, /^10\.\d{4,9}\/\S+$/, id);
    if (s.pmid) assert.match(s.pmid, /^\d{5,9}$/, id);
  }
});

test('claims have unique ids and every rule has a label, grade and area', () => {
  const ids = E.claims().map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const [k, r] of Object.entries(E.RULES)) assert.ok(r.label && E.GRADES[r.grade] && r.area && r.refs.length, k);
});

test('every research-style number claim users read is registered with a source', () => {
  const missing = Claims.scan().filter((x) => !x.claim);
  assert.deepEqual(missing.map((x) => `${x.file}:${x.line} ${x.text}`), []);
});

test('landing page science numbers match the library', () => {
  const fs = require('node:fs');
  const html = fs.readFileSync(require('node:path').join(__dirname, '..', 'welcome.html'), 'utf8');
  const num = (k) => Number((html.match(new RegExp(`data-sci-count="${k}">(\\d+)<`)) || [])[1]);
  const S = require('../src/sources.js');
  const E = require('../src/evidence.js');
  assert.strictEqual(num('sources'), Object.keys(S.SOURCES).length, 'sources');
  assert.strictEqual(num('exercises'), E.coverage().total, 'exercises');
  assert.strictEqual(num('rules'), Object.keys(E.RULES).length, 'rules');
});
