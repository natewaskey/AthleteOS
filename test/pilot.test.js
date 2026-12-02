const test = require('node:test');
const assert = require('node:assert');
const C = require('../src/core.js');
const Pi = require('../src/pilot.js');
const QR = require('../src/qr.js');
const T = '2026-12-01';
const S = () => C.migrate(JSON.parse(JSON.stringify(C.sampleState(T))));

test('stricter defaults for minors are applied once', () => {
  const a = C.normalizeAthlete({ name: 'Kid One', birthdate: '2011-01-01', privacy: { shareNotes: true, autoShareForm: true } });
  assert.ok(Pi.minorDefaults(a, T));
  assert.equal(a.privacy.shareNotes, false);
  assert.equal(a.privacy.autoShareForm, false);
  assert.equal(a.profile.show.contact, false);
  a.privacy.shareNotes = true; // the athlete changes it back
  assert.ok(!Pi.minorDefaults(a, T));
  assert.equal(a.privacy.shareNotes, true);
  const adult = C.normalizeAthlete({ name: 'Adult', birthdate: '2000-01-01' });
  assert.ok(!Pi.minorDefaults(adult, T));
  assert.equal(C.normalizeAthlete(JSON.parse(JSON.stringify(a))).minorDefaultsAt, a.minorDefaultsAt, 'survives sync');
});

test('teammates see minors as first name and initial', () => {
  const a = C.normalizeAthlete({ name: 'Jordan Lee Smith', birthdate: '2011-01-01' });
  assert.equal(Pi.displayName(a, { today: T }), 'Jordan S.');
  assert.equal(Pi.displayName(a, { coach: true, today: T }), 'Jordan Lee Smith');
});

test('coach consent override: 13-17 only', () => {
  assert.ok(Pi.canAttest({ birthdate: '2011-01-01' }, T).ok);
  assert.ok(!Pi.canAttest({ birthdate: '2015-01-01' }, T).ok, 'under 13');
  assert.ok(!Pi.canAttest({ birthdate: '2000-01-01' }, T).ok, 'adult');
  assert.ok(!Pi.canAttest({ birthdate: '' }, T).ok, 'unknown');
});

test('consent dashboard lists minors and server-linked athletes', () => {
  const s = S();
  s.athletes[0].birthdate = '2011-01-01';
  s.athletes[0].guardian.consentAt = null;
  const rows = Pi.consentRows(s, { [s.athletes[1].id]: { at: Date.now(), name: 'Consent form on file', method: 'coach' } }, T);
  const r0 = rows.find((r) => r.athlete.id === s.athletes[0].id);
  const r1 = rows.find((r) => r.athlete.id === s.athletes[1].id);
  assert.equal(r0.status, 'no-code');
  assert.equal(r1.status, 'attested');
  assert.equal(rows[0].status, 'no-code', 'to-do first');
});

test('invite sheet has a QR and code per athlete and parent letters for minors', () => {
  const html = Pi.inviteSheetHTML({ teamName: 'Wolves', coachName: 'Coach N', rows: [{ name: 'A B', code: 'AB12CD34', parentCode: 'PC123456', minor: true }, { name: 'C D', code: 'XY98ZW76', minor: false }], qr: QR.svg });
  assert.equal((html.match(/<svg/g) || []).length, 2);
  assert.ok(html.includes('AB12CD34') && html.includes('PC123456'));
  assert.equal((html.match(/class="letter"/g) || []).length, 1);
  assert.ok(!/<script/i.test(Pi.inviteSheetHTML({ rows: [{ name: '<script>x</script>', code: 'C1' }] })));
  assert.deepEqual(Pi.parseNames('Ann Lee\n\nBob,  Cy  Dee;Ann Lee'), ['Ann Lee', 'Bob', 'Cy Dee']);
});

test('QR codes: right size and finder patterns', () => {
  const m = QR.matrix('https://getmotiq.app/?code=AB12CD34');
  assert.equal(m.length, 29); // version 3
  for (const [x, y] of [[0, 0], [22, 0], [0, 22]]) {
    assert.ok(m[y][x] && m[y + 6][x + 6] && m[y + 3][x + 3] && !m[y + 1][x + 1]);
  }
});

test('team quick start works for any sport and matches positions', () => {
  for (const sport of ['soccer', 'basketball', 'baseball', 'swim', 'volleyball']) {
    const s = S();
    const r = Pi.quickStart(s, { sport, setSport: 'all', today: T });
    assert.equal(s.team.sport, sport);
    assert.ok(r.programs.length >= 1, sport);
    assert.ok(r.assignments.length > 0);
    assert.ok(r.assignments.every((x) => x.date >= r.start));
    assert.ok(s.athletes.every((a) => a.sport === sport));
    assert.ok(r.event && r.event.title === 'Testing day');
  }
  const s = S();
  s.athletes.forEach((a, i) => (a.position = ['Goalkeeper', 'Forward'][i % 2]));
  const r = Pi.quickStart(s, { sport: 'soccer', setSport: 'all', today: T });
  assert.ok(r.programs.length >= 2, 'goalkeepers and forwards get different programs');
  const kid = S();
  kid.athletes[0].birthdate = '2012-05-01';
  assert.equal(Pi.quickStart(kid, { sport: 'soccer', setSport: 'all', today: T }).battery, 'youth');
});

test('weekly feedback: due once a week in test group mode', () => {
  const s = S();
  const a = s.athletes[0];
  assert.ok(!Pi.feedbackDue(s, a, T));
  s.team.pilot = { on: true, start: '2026-11-20', end: '2027-01-31' };
  assert.ok(Pi.feedbackDue(s, a, T));
  Pi.addFeedback(a, { useful: 4, confusing: 'x', wish: 'y' }, T);
  assert.ok(!Pi.feedbackDue(s, a, T));
  assert.ok(Pi.feedbackDue(s, a, C.addDays(T, 7)));
  const st = Pi.stats(s, T);
  assert.equal(st.feedback.avgUseful, 4);
  assert.equal(st.feedback.thisWeek, 1);
  const again = C.migrate(JSON.parse(JSON.stringify(s)));
  assert.equal(again.athletes[0].pilotFeedback.length, 1);
  assert.equal(again.team.pilot.on, true);
});
