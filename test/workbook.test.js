const test = require('node:test');
const assert = require('node:assert');
const C = require('../src/core.js');
const W = require('../src/workbook.js');
const T = '2026-12-01';
const S = () => C.migrate(JSON.parse(JSON.stringify(C.sampleState(T))));

test('workbook has a Summary tab first and one row per athlete', () => {
  const s = S();
  const tabs = W.sheets(s, { today: T });
  assert.equal(tabs[0].name, 'Summary');
  assert.equal(tabs[0].rows.length, s.athletes.length + 1);
  for (const n of ['Roster', 'Sets', 'Sessions', 'Form scores', 'Jumps', 'Sprints', 'All tests', 'PRs']) assert.ok(tabs.some((t) => t.name === n), n);
  assert.ok(!tabs.some((t) => t.name === 'Wellness'), 'no health data unless asked');
});

test('filters: dates, group, one athlete, units', () => {
  const s = S();
  const a = s.athletes[0];
  const one = W.sheets(s, { today: T, athleteIds: [a.id] });
  assert.equal(one[0].rows.length, 2);
  const g = a.groups[0];
  const grp = W.sheets(s, { today: T, group: g });
  assert.equal(grp[0].rows.length - 1, s.athletes.filter((x) => x.groups.includes(g)).length);
  const sets = W.sheets(s, { today: T, from: T, to: T }).find((t) => t.name === 'Sessions');
  assert.ok(sets.rows.slice(1).every((r) => r[1] === T));
  const imp = W.sheets(s, { today: T, units: 'imperial' }).find((t) => t.name === 'Jumps');
  const met = W.sheets(s, { today: T, units: 'metric' }).find((t) => t.name === 'Jumps');
  assert.equal(imp.rows[1][4], 'in');
  assert.equal(met.rows[1][4], 'cm');
  assert.ok(Math.abs(imp.rows[1][3] * 2.54 - met.rows[1][3]) < 0.2);
});

test('minor without parent consent: wellness left out even when asked', () => {
  const s = S();
  const kid = s.athletes[0];
  kid.birthdate = '2011-05-01';
  kid.guardian.consentAt = null;
  const well = W.sheets(s, { today: T, includeHealth: true }).find((t) => t.name === 'Wellness');
  assert.ok(!well.rows.some((r) => r[0] === kid.name));
  assert.ok(well.rows.some((r) => /left out/.test(r[0] || '')));
  kid.guardian.consentAt = Date.now();
  const ok = W.sheets(s, { today: T, includeHealth: true }).find((t) => t.name === 'Wellness');
  assert.ok(ok.rows.some((r) => r[0] === kid.name));
});

test('live Sheets CSV never has wellness or body weight and escapes formulas', () => {
  const s = S();
  s.athletes[0].name = '=HYPERLINK("x")';
  const csv = W.longCSV(s, {});
  assert.ok(!/Body weight|Sleep|Soreness/.test(csv));
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`));
});

test('xlsx is a valid zip with the right parts', () => {
  const bytes = W.xlsx(W.sheets(S(), { today: T }));
  assert.equal(String.fromCharCode(bytes[0], bytes[1]), 'PK');
  const text = Buffer.from(bytes).toString('latin1');
  for (const p of ['[Content_Types].xml', 'xl/workbook.xml', 'xl/styles.xml', 'xl/worksheets/sheet1.xml']) assert.ok(text.includes(p), p);
  assert.ok(text.includes('<sheet name="Summary"'));
  assert.equal(W.crc32(Buffer.from('123456789')), 0xcbf43926);
});
