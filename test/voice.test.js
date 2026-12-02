const test = require('node:test');
const assert = require('node:assert');
const V = require('../src/voice.js');

test('audio is silent when off (the default)', () => {
  assert.equal(V.say({ type: 'rep', n: 1, status: 'good' }, {}, 'off'), null);
  assert.equal(V.effective(null, null), 'off');
  assert.equal(V.effective(null, { liveAudio: 'choice' }), 'off');
});

test('team policy: off wins, count is a default the athlete can change', () => {
  assert.equal(V.effective({ level: 'full' }, { liveAudio: 'off' }), 'off');
  assert.equal(V.effective(null, { liveAudio: 'count' }), 'count');
  assert.equal(V.effective({ level: 'off' }, { liveAudio: 'count' }), 'off');
  assert.equal(V.effective({ level: 'beeps' }, { liveAudio: 'choice' }), 'beeps');
});

test('rep count says the number; beeps are two tones for a fault', () => {
  assert.deepEqual(V.say({ type: 'rep', n: 4, status: 'warn', cue: 'Knees out' }, {}, 'count'), { speak: '4' });
  assert.deepEqual(V.say({ type: 'rep', n: 4, status: 'warn' }, {}, 'beeps'), { beep: 'fault' });
  assert.deepEqual(V.say({ type: 'rep', n: 4, status: 'good' }, {}, 'beeps'), { beep: 'good' });
});

test('count + cues: one short cue per rep, not repeated back to back', () => {
  const memo = {};
  assert.deepEqual(V.say({ type: 'rep', n: 1, status: 'warn', spoken: 'Sit deeper', cue: 'Sit deeper: aim for thighs parallel' }, memo, 'full'), { speak: '1. Sit deeper' });
  assert.deepEqual(V.say({ type: 'rep', n: 2, status: 'warn', spoken: 'Sit deeper' }, memo, 'full'), { speak: '2' });
  assert.deepEqual(V.say({ type: 'rep', n: 3, status: 'good' }, memo, 'full'), { speak: '3, good' });
  assert.deepEqual(V.say({ type: 'rep', n: 4, status: 'warn', spoken: 'Sit deeper' }, memo, 'full'), { speak: '4. Sit deeper' });
  assert.ok(V.spoken('Keep your chest up and your knees tracking over your toes the whole way down').split(' ').length <= 8);
});

test('set done and speed-drop calls', () => {
  assert.deepEqual(V.say({ type: 'done', n: 6 }, {}, 'count'), { speak: 'Set done. 6 reps.' });
  assert.deepEqual(V.say({ type: 'stop', n: 5, loss: 0.21 }, {}, 'full'), { speak: 'Stop. Speed dropped 21 percent.' });
  assert.deepEqual(V.say({ type: 'stop', n: 5, loss: 0.21 }, {}, 'beeps'), { beep: 'stop' });
  assert.equal(V.say({ type: 'lost' }, {}, 'count'), null);
});

test('filmed form checks stay silent: voice is only loaded by the live coach', () => {
  const fs = require('node:fs');
  const users = fs.readdirSync(__dirname + '/../src').filter((f) => /\.js$/.test(f) && f !== 'voice.js' && /Voice\(\)|window\.Voice|root\.Voice/.test(fs.readFileSync(__dirname + '/../src/' + f, 'utf8')));
  assert.deepEqual(users.sort(), ['app.js', 'live-coach.js']);
});
