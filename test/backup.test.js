'use strict';
const test = require('node:test');
const assert = require('node:assert');
const B = require('../src/backup.js');
const A = require('../src/autosave.js');
const C = require('../src/core.js');

const T = 'team-1';
const base = () => ({
  athletes: [{ id: 'a1' }, { id: 'a2' }],
  videos: [
    { id: 'v1', athleteId: 'a1', type: 'video/mp4', size: 1000 },
    { id: 'v2', athleteId: 'a1', type: 'video/webm', size: 1000, workoutId: 'w1' },
    { id: 'v3', athleteId: 'a2', type: 'video/mp4', size: 1000 },
  ],
  analyses: [{ id: 'f1', athleteId: 'a1', videoId: 'v1', sharedWithCoach: false, cloud: { video: null, poses: null } }],
  messages: [],
});

test('every video and pose file is planned for backup, private when the form check is not shared', () => {
  const p = B.plan(base(), { team: T, role: 'athlete', myAthleteId: 'a1' });
  const byId = Object.fromEntries(p.map((x) => [x.kind + ':' + x.id, x.path]));
  assert.strictEqual(byId['video:v1'], 'team-1/a1/private/v1.mp4');
  assert.strictEqual(byId['poses:f1'], 'team-1/a1/private/f1.poses.json');
  assert.strictEqual(byId['video:v2'], 'team-1/a1/v2.webm'); // a workout video is for the coach
  assert.ok(!byId['video:v3'], 'an athlete never uploads a teammate’s files');
});

test('sharing a form check moves its files to the shared folder; done items drop out', () => {
  const s = base();
  s.videos[0].cloud = 'team-1/a1/private/v1.mp4';
  s.analyses[0].cloud.poses = 'team-1/a1/private/f1.poses.json';
  s.videos[1].cloud = 'team-1/a1/v2.webm';
  assert.deepStrictEqual(B.plan(s, { team: T, role: 'athlete', myAthleteId: 'a1' }), []);
  s.analyses[0].sharedWithCoach = true;
  const p = B.plan(s, { team: T, role: 'athlete', myAthleteId: 'a1' });
  assert.deepStrictEqual(p.map((x) => [x.path, x.current]), [
    ['team-1/a1/v1.mp4', 'team-1/a1/private/v1.mp4'],
    ['team-1/a1/f1.poses.json', 'team-1/a1/private/f1.poses.json'],
  ]);
});

test('coach uploads go to the shared folder; solo athletes never need a private folder', () => {
  const coach = B.plan(base(), { team: T, role: 'coach' });
  assert.ok(coach.every((x) => !x.path.includes('/private/')));
  assert.strictEqual(coach.filter((x) => x.kind === 'video').length, 3);
  const solo = B.plan(base(), { team: T, role: 'athlete', myAthleteId: 'a1', solo: true });
  assert.ok(solo.every((x) => !x.path.includes('/private/')));
});

test('deleting a video or form check removes its cloud copy, never on an empty or reset state', () => {
  const s = base();
  const known = { 'team-1/a1/v1.mp4': 'videos/v1', 'team-1/a1/f1.poses.json': 'analyses/f1', 'team-1/a1/gone.mp4': 'videos/gone' };
  assert.deepStrictEqual(B.orphans(s, known), ['team-1/a1/gone.mp4']);
  s.analyses = [];
  assert.deepStrictEqual(B.orphans(s, known).sort(), ['team-1/a1/f1.poses.json', 'team-1/a1/gone.mp4']);
  assert.deepStrictEqual(B.orphans({ athletes: [{ id: 'me' }], videos: [], analyses: [] }, known), []);
});

test('cloud paths survive a reload (they used to turn into true and break replay on other devices)', () => {
  const an = C.normalizeAnalysis({ athleteId: 'a1', cloud: { video: 'team-1/a1/v1.mp4', poses: 'team-1/a1/f1.poses.json' }, cloudShift: 2.5 });
  assert.strictEqual(an.cloud.poses, 'team-1/a1/f1.poses.json');
  assert.strictEqual(an.cloudShift, 2.5);
  const v = C.normalizeVideo({ athleteId: 'a1', cloud: 'team-1/a1/v1.mp4' });
  assert.strictEqual(v.cloud, 'team-1/a1/v1.mp4');
  // Older data that only said "uploaded" still finds its file.
  const s = { videos: [{ id: 'v1', athleteId: 'a1', type: 'video/mp4' }], analyses: [{ id: 'f1', athleteId: 'a1', videoId: 'v1', cloud: { video: true, poses: true } }] };
  assert.strictEqual(B.cloudPath(s, 'video', 'v1', T), 'team-1/a1/v1.mp4');
  assert.strictEqual(B.cloudPath(s, 'poses', 'f1', T), 'team-1/a1/f1.poses.json');
});

test('coach equipment setups and form standards are kept in the synced team data', () => {
  const s = C.migrate({ ...C.emptyState(), coach: { name: 'Sam', equipment: [{ id: 'eq-1', name: 'Gym', equipment: ['barbell'] }], formStandards: { squat: { depth: 'strict', lean: 'bogus' } } } });
  assert.deepStrictEqual(s.coach.equipment, [{ id: 'eq-1', name: 'Gym', equipment: ['barbell'] }]);
  assert.deepStrictEqual(s.coach.formStandards, { squat: { depth: 'strict' } });
});

test('drafts: typed values are collected and restored; passwords and files never are', () => {
  const f = (o) => ({ dataset: {}, tagName: 'INPUT', type: 'text', ...o });
  const fields = [f({ name: 'title', value: 'Leg day' }), f({ name: 'pw', type: 'password', value: 'x' }), f({ name: 'done', type: 'checkbox', checked: true, value: 'on' }), f({ name: 'note', tagName: 'TEXTAREA', type: 'textarea', value: 'felt good' })];
  const v = A.collect(fields);
  assert.deepStrictEqual(v, { title: 'Leg day', done: true, note: 'felt good' });
  const blank = [f({ name: 'title', value: '' }), f({ name: 'done', type: 'checkbox', checked: false, value: 'on' }), f({ name: 'note', tagName: 'TEXTAREA', type: 'textarea', value: '' })];
  assert.strictEqual(A.apply(blank, v), 3);
  assert.strictEqual(blank[0].value, 'Leg day');
  assert.ok(A.differs(v, { title: '', done: false, note: '' }));
  assert.ok(!A.differs(v, { ...v }));
  assert.strictEqual(A.keyFor({ id: 'workout-form', hash: '#today' }), null); // keeps its own draft
  assert.strictEqual(A.keyFor({ id: 'goal-form', hash: '#goals?x=1', record: 'g1' }), 'goals|goal-form|g1');
});
