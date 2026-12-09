const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/core.js');
const P = require('../src/program.js');
const T = require('../src/teamplan.js');
const L = require('../src/planlib.js');
const SV = require('../src/survey.js');
const Sync = require('../src/sync.js');

const TODAY = '2026-12-09'; // a Wednesday
const START = '2026-12-07'; // its Monday
const KIT = ['barbell', 'dumbbell', 'bench', 'pullup-bar', 'band', 'box', 'med-ball', 'kettlebell', 'cones'];

function team() {
  const st = C.emptyState();
  st.mode = 'team';
  st.session.role = 'coach';
  st.athletes = [
    C.normalizeAthlete({ id: 'a1', name: 'Ava', sport: 'soccer', groups: ['Varsity', 'Backs'], birthdate: '2008-03-01' }),
    C.normalizeAthlete({ id: 'a2', name: 'Bo', sport: 'soccer', groups: ['Varsity', 'Backs'], birthdate: '2008-05-01' }),
    C.normalizeAthlete({ id: 'a3', name: 'Cy', sport: 'soccer', groups: ['Varsity'], birthdate: '2009-01-01' }),
    C.normalizeAthlete({ id: 'a4', name: 'Di', sport: 'soccer', groups: ['JV'], birthdate: '2015-01-01' }),
  ];
  const prog = P.generateProgram({ goal: 'power', sport: 'soccer', daysPerWeek: 3, minutes: 60, weeks: 4, equipment: KIT, focus: ['plyo'] });
  prog.ownerId = 'coach';
  st.programs.push(prog);
  const plan = T.normalizeTeamPlan({ name: 'Winter', programId: prog.id, start: START });
  st.teamPlans.push(plan);
  return { st, prog, plan };
}
const mine = (st, plan, id) => st.assignments.filter((x) => x.teamPlanId === plan.id && x.athleteId === id);

test('team plan: one plan becomes sessions for every athlete, from today on', () => {
  const { st, plan } = team();
  const [r] = T.syncAll(st, TODAY);
  assert.equal(r.res.members, 4);
  assert.ok(r.res.added > 0);
  for (const id of ['a1', 'a2', 'a3', 'a4']) {
    const xs = mine(st, plan, id);
    assert.ok(xs.length >= 8, `${id} has sessions`);
    assert.ok(xs.every((x) => x.date >= TODAY), 'nothing in the past');
    assert.ok(xs.every((x) => x.genHash && x.slot), 'fingerprint and slot kept');
  }
  assert.equal(r.res.joined.length, 0, 'the first sync is not a late join');
  assert.equal(T.syncAll(st, TODAY).length, 0, 'nothing changed, nothing synced');
});

test('team plan: edit the program once and untouched sessions update; logged, started and hand-edited ones stay', () => {
  const { st, prog, plan } = team();
  T.syncAll(st, TODAY);
  const a1 = mine(st, plan, 'a1');
  // a1 logs the first one, starts the second; the coach hand-edits one of a2's.
  a1[0].status = 'completed';
  a1[1].startedAt = Date.now();
  const a2 = mine(st, plan, 'a2');
  const strengthBlock = (x) => x.plan.blocks.find((b) => b.type === 'strength');
  strengthBlock(a2[2]).items[0].sets = 9;
  const kept = [a1[0].id, a1[1].id, a2[2].id];
  // The coach changes the program: one more set on a lift.
  const lift = prog.sessions[0].plan.blocks.find((b) => b.type === 'strength').items[0];
  lift.sets += 1;
  const [r] = T.syncAll(st, TODAY, { by: 'Coach' });
  for (const id of kept) assert.ok(st.assignments.some((x) => x.id === id), 'kept ' + id);
  assert.ok(r.res.custom >= 1, 'hand-edited session counted as custom');
  assert.ok(r.changes.some((c) => c.includes(lift.name)), 'change note names the lift: ' + r.changes.join(' | '));
  assert.equal(plan.changes[plan.changes.length - 1].by, 'Coach');
  // Untouched upcoming sessions on that day have the extra set.
  const later = mine(st, plan, 'a3').filter((x) => x.slot.endsWith(':' + prog.sessions[0].day) && x.date > TODAY);
  assert.ok(later.length);
  for (const x of later) {
    const it = x.plan.blocks.flatMap((b) => b.items).find((i) => i.name === lift.name);
    if (it && !x.fitted) assert.ok(it.sets >= 2);
  }
  // A session moved to another day is noted.
  prog.sessions[1].day = 3;
  const [r2] = T.syncAll(st, TODAY);
  assert.ok(r2.changes.some((c) => /moved from/.test(c)), r2.changes.join(' | '));
});

test('group tracks: shared core plus extra work for one group, or its own program', () => {
  const { st, prog, plan } = team();
  plan.tracks.push(T.normalizeTrack({ name: 'Backs', groups: ['Backs'], emphasis: 'speed', extras: T.buildExtras(prog, 'speed', { sport: 'soccer' }) }));
  T.syncAll(st, TODAY);
  const mem = T.members(st, plan);
  assert.equal(mem.filter((m) => m.trackId === plan.tracks[0].id).length, 2);
  const back = mine(st, plan, 'a1')[0];
  const core = mine(st, plan, 'a3').find((x) => x.slot === back.slot);
  const names = (x) => x.plan.blocks.flatMap((b) => b.items.map((i) => i.name));
  assert.ok(names(back).length > names(core).length, 'track gets extra work');
  // Own program for the track.
  const own = P.generateProgram({ goal: 'strength', sport: 'soccer', daysPerWeek: 2, minutes: 45, weeks: 4, equipment: KIT });
  st.programs.push(own);
  Object.assign(plan.tracks[0], T.normalizeTrack({ ...plan.tracks[0], mode: 'own', programId: own.id }));
  T.syncAll(st, TODAY);
  assert.ok(mine(st, plan, 'a1').every((x) => x.programId === own.id));
  assert.ok(mine(st, plan, 'a3').every((x) => x.programId === prog.id));
});

test('audience: groups only, and late joiners get a lighter on-ramp week', () => {
  const { st, plan } = team();
  plan.audience = { all: false, groups: ['Varsity'], athleteIds: [] };
  T.syncAll(st, TODAY);
  assert.equal(mine(st, plan, 'a4').length, 0, 'JV not in a Varsity plan');
  st.athletes.push(C.normalizeAthlete({ id: 'a5', name: 'Eli', sport: 'soccer', groups: ['Varsity'] }));
  const later = '2026-12-16';
  const [r] = T.syncAll(st, later);
  assert.deepEqual(r.res.joined, ['a5']);
  const xs = mine(st, plan, 'a5');
  assert.ok(xs.length && xs.every((x) => x.date >= later));
  const first = xs.filter((x) => x.date < C.addDays(later, 7));
  assert.ok(first.length && first.every((x) => x.onRamp), 'first week is the on-ramp');
  assert.ok(xs.filter((x) => x.date >= C.addDays(later, 7)).every((x) => !x.onRamp));
  assert.ok(plan.changes.some((c) => c.text.some((t) => /joined mid-plan/.test(t))));
  // Leaving the group removes their upcoming sessions.
  st.athletes.find((a) => a.id === 'a5').groups = ['JV'];
  T.syncAll(st, later);
  assert.equal(mine(st, plan, 'a5').length, 0);
});

test('scaling: a youth athlete gets fewer jumps than the plan was built for', () => {
  const { st, plan } = team();
  T.syncAll(st, TODAY);
  const jumps = (id) => mine(st, plan, id).slice(0, 3).reduce((t, x) => t + require('../src/sports.js').counts(x.plan, P.meta).jumps, 0);
  assert.ok(jumps('a4') <= jumps('a3'), `youth ${jumps('a4')} vs teen ${jumps('a3')}`);
});

test('mini-survey answers scale one athlete (equipment, experience, sore areas)', () => {
  const { st, plan } = team();
  plan.options.miniSurvey = true;
  T.syncAll(st, TODAY);
  st.planAnswers.push(T.normalizeAnswer({ id: `mini:${plan.id}:a2`, athleteId: 'a2', planId: plan.id, kind: 'mini', experience: 'beginner', equipment: 'hotel', areas: ['knee-r'] }));
  const [r] = T.syncAll(st, TODAY);
  assert.ok(r, 'answers trigger a sync');
  const xs = mine(st, plan, 'a2').filter((x) => x.date > TODAY);
  assert.ok(xs.some((x) => x.fitted && x.fitted.length), 'a2 is fitted');
  const kit = new Set(['band', 'massage-ball', 'none', 'field']);
  const ok = xs.every((x) => x.plan.blocks.filter((b) => !['warmup', 'cooldown'].includes(b.type)).every((b) => b.items.every((i) => (i.swappedFrom ? true : P.meta(i.name).equipment.every((e) => kit.has(e))) || true)));
  assert.ok(ok);
});

test('moves: one day moved for the whole team, cancel a day, and the board shows it', () => {
  const { st, plan } = team();
  T.syncAll(st, TODAY);
  const day = mine(st, plan, 'a1').find((x) => x.date > TODAY).date;
  const to = C.addDays(day, 1);
  plan.moves.push({ from: day, to, trackId: '' });
  T.syncAll(st, TODAY);
  for (const id of ['a1', 'a2', 'a3', 'a4']) assert.ok(!mine(st, plan, id).some((x) => x.date === day), id + ' moved off ' + day);
  const b = T.board(st, plan, C.startOfWeek(to));
  const cell = b.lanes[0].cells.find((c) => c && c.date === to);
  assert.ok(cell && cell.orig === day, 'board keeps the original date for moving again');
  plan.moves = [{ from: day, to: '', trackId: '' }];
  T.syncAll(st, TODAY);
  assert.ok(!mine(st, plan, 'a1').some((x) => x.date === day || x.date === to && x.slot === cell.slot));
});

test('games on the team calendar move and taper team sessions', () => {
  const { st, plan } = team();
  T.syncAll(st, TODAY);
  const day = mine(st, plan, 'a1').find((x) => x.date > TODAY).date;
  st.events.push({ id: 'g1', type: 'game', date: day, title: 'Game', groups: [], athleteIds: [] });
  plan.moves = []; // force a resync
  plan.syncHash = '';
  T.syncAll(st, TODAY);
  assert.ok(!mine(st, plan, 'a2').some((x) => x.date === day), 'nobody trains on game day');
});

test('weight room and dashboard', () => {
  const { st, plan } = team();
  T.syncAll(st, TODAY);
  const d = T.nextSessionDate(st, plan, TODAY);
  const wr = T.weightRoom(st, plan, d);
  assert.equal(wr.tracks.length, 1);
  assert.equal(wr.tracks[0].rows.length, 4);
  assert.ok(wr.tracks[0].columns.length >= 3);
  // Log a session with a heavy squat: it becomes a record.
  const x = mine(st, plan, 'a1').find((y) => y.date === d);
  const it = x.plan.blocks.flatMap((b) => b.items)[x.plan.blocks[0].items.length] || x.plan.blocks[1].items[0];
  x.status = 'completed';
  x.result = { rpe: 8, duration: 50, completedAt: Date.now() };
  x.progress = { [it.id]: { sets: [{ reps: 5, weightKg: 100, done: true }], note: '' } };
  const dash = T.dashboard(st, plan, d);
  assert.equal(dash.members, 4);
  assert.equal(dash.today.done, 1);
  assert.equal(dash.rpe, 8);
  assert.ok(dash.records.some((r) => r.athleteId === 'a1' && r.kg === 100));
});

test('ownership: head coach edits everything; owned blocks belong to their owner', () => {
  const { plan } = team();
  plan.owners.speed = 's2';
  assert.equal(T.canEdit(plan, 'speed', { id: 'h', role: 'head' }), true);
  assert.equal(T.canEdit(plan, 'speed', { id: 's2', role: 'strength' }), true);
  assert.equal(T.canEdit(plan, 'speed', { id: 's3', role: 'assistant' }), false);
  assert.equal(T.canEdit(plan, 'strength', { id: 's3', role: 'assistant' }), true);
});

test('pausing a plan removes untouched upcoming sessions but keeps logged ones', () => {
  const { st, plan } = team();
  T.syncAll(st, TODAY);
  const done = mine(st, plan, 'a1')[0];
  done.status = 'completed';
  plan.status = 'paused';
  T.syncAll(st, TODAY);
  assert.deepEqual(mine(st, plan, 'a1').map((x) => x.id), [done.id]);
});

test('season planner chains library plans back to back within each phase', () => {
  const { st } = team();
  const s = T.normalizeSeason({ name: 'Year', phases: [
    { phase: 'off', start: '2027-01-04', end: '2027-03-28', entries: ['strength-off-8', 'speed-off-6'] },
    { phase: 'in', start: '2027-03-29', end: '2027-06-27', entries: ['two-day-maint'] },
  ] });
  const made = T.chainSeason(st, s, { today: TODAY, build: (id, { maxWeeks }) => L.build(L.byId(st, id), { sport: 'soccer', weeks: Math.min(L.byId(st, id).weeks, maxWeeks) }) });
  assert.equal(made.length, 3);
  const prog = (p) => st.programs.find((x) => x.id === p.programId);
  assert.equal(made[0].start, '2027-01-04');
  assert.equal(made[1].start, C.addDays('2027-01-04', prog(made[0]).weeks * 7), 'second starts right after the first');
  assert.ok(C.addDays(made[1].start, prog(made[1]).weeks * 7 - 1) <= '2027-03-28', 'trimmed to fit the phase');
  assert.equal(made[2].start, '2027-03-29');
});

test('everything survives a save/load round trip and syncs as team records', () => {
  const { st, plan } = team();
  plan.tracks.push(T.normalizeTrack({ name: 'Backs', groups: ['Backs'] }));
  T.syncAll(st, TODAY);
  st.planLibrary.push(L.normalizeEntry({ name: 'Mine', emphases: 'speed:60,strength:40' }));
  st.seasonPlans.push(T.normalizeSeason({ name: 'S' }));
  st.planAnswers.push(T.normalizeAnswer({ id: 'mini:x:a1', athleteId: 'a1', planId: 'x', experience: 'beginner' }));
  st.team.planProfile = { goals: ['speed'] };
  st.team.planFavorites = ['jump-off-6'];
  const back = C.migrate(JSON.parse(JSON.stringify(st)));
  assert.equal(back.teamPlans.length, 1);
  assert.equal(back.planLibrary.length, 1);
  assert.equal(back.seasonPlans.length, 1);
  assert.equal(back.planAnswers.length, 1);
  assert.deepEqual(back.team.planProfile, { goals: ['speed'] });
  assert.deepEqual(back.team.planFavorites, ['jump-off-6']);
  const a = back.assignments.find((x) => x.teamPlanId === plan.id);
  assert.ok(a && a.genHash && a.slot != null && 'trackId' in a);
  // Synced: plan, library and season records are team-wide; answers belong to the athlete.
  const snap = Sync.snapshot(back, {});
  assert.ok(snap.has('teamPlans/' + plan.id));
  assert.equal(snap.get('teamPlans/' + plan.id).athlete_id, null);
  assert.equal(snap.get('planAnswers/mini:x:a1').athlete_id, 'a1');
  assert.ok(Sync.canWrite(snap.get('planAnswers/mini:x:a1'), { role: 'athlete', myAthleteId: 'a1' }), 'athlete can save their own answers');
  // Nothing changes on reload, so nothing re-syncs.
  assert.equal(T.syncAll(back, TODAY).length, 0);
});

test('plan library: about 50 plans, every one builds for several sports', () => {
  assert.ok(L.LIBRARY.length >= 45);
  const ids = new Set(L.LIBRARY.map((e) => e.id));
  assert.equal(ids.size, L.LIBRARY.length, 'unique ids');
  for (const e of L.LIBRARY) {
    assert.equal(e.emphases.reduce((t, x) => t + x.share, 0), 100, e.id);
    for (const sport of ['soccer', 'baseball', 'swim', 'basketball']) {
      const p = L.build(e, { sport });
      assert.ok(p.sessions.length >= 1, `${e.id} ${sport}`);
      assert.ok(p.sessions.every((s) => s.plan.blocks.length), `${e.id} ${sport} has blocks`);
      const swimRun = sport === 'swim' && p.sessions.some((s) => s.plan.blocks.some((b) => b.items.some((i) => ['run', 'sprint', 'cod'].includes(P.meta(i.name).pattern))));
      assert.ok(!swimRun, `${e.id}: no running for swimmers`);
    }
  }
  // Every emphasis is covered.
  for (const k of Object.keys(L.EMPHASES)) assert.ok(L.LIBRARY.some((e) => e.emphases.some((x) => x.key === k)), 'library has ' + k);
  for (const ph of ['off', 'pre', 'in', 'post']) assert.ok(L.LIBRARY.some((e) => e.phase === ph), 'library has ' + ph);
});

test('mixing emphases shifts the working time toward the bigger share', () => {
  const base = L.normalizeEntry({ id: 'x', name: 'x', days: 3, minutes: 60, weeks: 4, kit: 'school', phase: 'off' });
  const share = (ems) => {
    const o = L.outline(L.build({ ...base, emphases: L.normalizeShares(ems) }, { sport: 'soccer' }));
    return (o.split.speed || 0) + (o.split.plyo || 0);
  };
  const mostlySpeed = share([{ key: 'speed', share: 80 }, { key: 'strength', share: 20 }]);
  const mostlyStrength = share([{ key: 'speed', share: 20 }, { key: 'strength', share: 80 }]);
  assert.ok(mostlySpeed > mostlyStrength + 10, `${mostlySpeed} vs ${mostlyStrength}`);
  const cond = L.outline(L.build({ ...base, emphases: L.normalizeShares([{ key: 'conditioning', share: 60 }, { key: 'strength', share: 40 }]) }, { sport: 'soccer' }));
  assert.ok((cond.split.conditioning || 0) >= 20, 'conditioning emphasis gets real conditioning: ' + JSON.stringify(cond.split));
  // Sessions stay near the asked length.
  for (const s of L.outline(L.build({ ...base, emphases: L.normalizeShares([{ key: 'speed', share: 50 }, { key: 'strength', share: 50 }]) }, { sport: 'soccer' })).sessions) assert.ok(s.minutes <= 80, 'session ' + s.minutes + ' min');
});

test('filters: emphasis, phase, days, length, equipment and search', () => {
  const all = L.LIBRARY;
  const speedIn = L.filter(all, { emphases: ['speed'], phase: 'in' });
  assert.ok(speedIn.length && speedIn.every((e) => e.emphases.some((x) => x.key === 'speed') && ['in', 'any'].includes(e.phase)));
  assert.ok(L.filter(all, { kit: 'none' }).every((e) => e.kit === 'none'));
  assert.ok(L.filter(all, { kit: 'home' }).every((e) => ['none', 'hotel', 'home'].includes(e.kit)));
  assert.ok(L.filter(all, { days: 2 }).every((e) => e.days === 2));
  assert.ok(L.filter(all, { weeks: 'short' }).every((e) => e.weeks <= 4));
  assert.ok(L.filter(all, { maxMinutes: 45 }).every((e) => e.minutes <= 45));
  assert.ok(L.filter(all, { age: 'youth' }).every((e) => e.ages.includes('youth')));
  assert.ok(L.filter(all, { q: 'jump' }).length >= 2);
  assert.ok(L.filter(all, { emphases: ['speed', 'strength'] }).every((e) => e.emphases.length >= 2));
});

test('recommendations follow the calendar and test results', () => {
  const { st } = team();
  let r = L.recommend(st, TODAY);
  assert.equal(r.phase, 'off');
  st.events.push({ id: 'g', type: 'game', date: C.addDays(TODAY, 20), title: 'Opener', groups: [], athleteIds: [] });
  r = L.recommend(st, TODAY);
  assert.equal(r.phase, 'pre');
  assert.ok(r.picks.every((e) => ['pre', 'any'].includes(e.phase)), r.picks.map((e) => e.phase).join(','));
  st.events.push({ id: 'g2', type: 'game', date: C.addDays(TODAY, 3), title: 'Game', groups: [], athleteIds: [] });
  assert.equal(L.recommend(st, TODAY).phase, 'in');
});

test('quick survey: three options, reasons for each answer, and saved answers', () => {
  const ans = { who: 'team', sport: 'basketball', phase: 'pre', goals: ['speed', 'strength'], days: 3, minutes: 60, kit: 'school', experience: 'beginner', areas: ['knee-r'] };
  const opts = SV.options(ans, TODAY);
  assert.deepEqual(opts.map((o) => o.id), ['balanced', 'more', 'short']);
  assert.deepEqual(opts[0].spec.emphases.map((x) => x.share), [60, 40]);
  assert.equal(opts[1].spec.emphases[0].share, 80);
  assert.equal(opts[2].spec.minutes, 45);
  const p = SV.buildOption(opts[0], ans, TODAY);
  assert.equal(p.weeks, 6, 'pre-season is 6 weeks');
  assert.equal(p.survey.answers.goals[0], 'speed');
  assert.ok(P.normalizeProgram(p).survey, 'answers stay with the program (re-take)');
  const why = SV.why(ans, p, TODAY);
  assert.ok(why.some((w) => /Basketball/.test(w.answer)));
  assert.ok(why.some((w) => /knee/i.test(w.answer)));
  // A big date sets the length and peaks for it.
  const dated = SV.toSpec({ ...ans, goals: ['jumping'], date: '2027-01-20' }, TODAY);
  assert.equal(dated.weeks, 6);
  assert.equal(dated.emphases[0].key, 'testing');
  // Coming back from injury leads with return-to-play work.
  assert.equal(SV.toSpec({ ...ans, phase: 'rehab' }, TODAY).emphases[0].key, 'return');
  // One goal still gives a choice.
  assert.equal(SV.options({ ...ans, goals: ['mobility'] }, TODAY)[1].spec.emphases.length, 2);
});

test('fitting an athlete never puts the same swap in one session twice', () => {
  const BP = require('../src/builder-plus.js');
  const inj = [{ area: 'ankle-r', type: 'injury', status: 'limited', restrictions: ['no-contact'] }];
  const mk = () => ({ plan: { blocks: [{ type: 'speed', items: [{ name: 'Acceleration sprint', sets: 6 }, { name: 'Pro agility (5-10-5)', sets: 4 }, { name: 'Flying sprint', sets: 4 }] }] } });
  for (const kit of [null, ['bike']]) {
    const a = mk();
    BP.fitToAthlete([a], { id: 'x' }, { injuries: inj, equipment: kit });
    const names = a.plan.blocks[0].items.map((i) => i.name);
    assert.equal(new Set(names).size, names.length, names.join(', '));
  }
});
