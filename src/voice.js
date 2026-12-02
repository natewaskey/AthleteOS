/*
 * Live coach audio (ideas 1-5). OFF unless the athlete turns it on (or the coach makes rep count the team
 * default). Filmed form checks never talk; this is only for the live coach.
 *   Levels: off | beeps (a tone per rep, two for a fault) | count (says the rep number) | full (count + one cue)
 *   say(event, memo, level) -> { speak?: string, beep?: 'good' | 'fault' | 'stop' | 'done' } | null   (pure, tested)
 *   Rules: at most one cue per rep, only the biggest fault, and the same cue isn't repeated on back-to-back reps.
 * Uses the phone's built-in voice (speechSynthesis): free, offline, works through earbuds and Bluetooth.
 * Browser: window.Voice. Node: require('./voice.js').
 */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const LEVELS = [
    { id: 'off', label: 'Off' },
    { id: 'beeps', label: 'Beeps' },
    { id: 'count', label: 'Rep count' },
    { id: 'full', label: 'Count + cues' },
  ];
  const KEY = 'motiq:voice';

  // A cue short enough to say between reps: first clause, no trailing punctuation, at most ~8 words.
  function spoken(cue) {
    const first = String(cue || '').split(/[.;:!?(]/)[0].replace(/[“”"…]/g, '').trim();
    const words = first.split(/\s+/).filter(Boolean);
    return words.slice(0, 8).join(' ');
  }

  function say(e, memo = {}, level = 'off') {
    if (!e || level === 'off') return null;
    if (e.type === 'rep') {
      const fault = e.status !== 'good';
      if (level === 'beeps') return { beep: fault ? 'fault' : 'good' };
      if (level === 'count' || !fault) {
        memo.last = null;
        return { speak: level === 'full' && !fault && e.n % 3 === 0 ? `${e.n}, good` : String(e.n) };
      }
      const cue = spoken(e.spoken || e.cue || e.label);
      const repeat = cue && memo.last === cue;
      memo.last = cue;
      return { speak: repeat || !cue ? String(e.n) : `${e.n}. ${cue}` };
    }
    if (e.type === 'stop') return level === 'beeps' ? { beep: 'stop' } : { speak: `Stop. Speed dropped ${Math.round(e.loss * 100)} percent.` };
    if (e.type === 'done') return level === 'beeps' ? { beep: 'done' } : { speak: `Set done. ${e.n} rep${e.n === 1 ? '' : 's'}.` };
    if (e.type === 'lost' && level === 'full') return { speak: 'Step back into frame' };
    if (e.type === 'setup' && level === 'full' && !e.ok && !memo.setupSaid) {
      memo.setupSaid = true;
      return { speak: spoken(e.text) };
    }
    return null;
  }

  // The level that applies: the team's "off for everyone" wins, then the athlete's own pick, then the team default.
  function effective(saved, policy) {
    const team = (policy && policy.liveAudio) || 'choice';
    if (team === 'off') return 'off';
    if (saved && LEVELS.some((l) => l.id === saved.level)) return saved.level;
    return team === 'count' ? 'count' : 'off';
  }

  const api = { LEVELS, KEY, spoken, say, effective };

  if (!node && typeof window !== 'undefined') {
    const read = () => {
      try {
        return JSON.parse(localStorage.getItem(KEY) || 'null') || null;
      } catch {
        return null;
      }
    };
    const write = (v) => {
      try {
        localStorage.setItem(KEY, JSON.stringify(v));
      } catch {}
    };
    let policy = null;
    let memo = {};
    let audio = null;
    const synth = () => window.speechSynthesis || null;

    const settings = () => ({ level: 'off', volume: 1, voice: '', ...(read() || {}) });
    const level = () => effective(read(), policy);
    function setLevel(l) {
      write({ ...settings(), level: l });
    }
    function setVolume(v) {
      write({ ...settings(), volume: Math.max(0, Math.min(1, Number(v) || 0)) });
    }
    function setVoice(name) {
      write({ ...settings(), voice: name || '' });
    }
    function voices() {
      const s = synth();
      return s ? s.getVoices().filter((v) => /^en/i.test(v.lang)) : [];
    }

    // iOS only lets a page talk after a tap; call this from the Start button.
    function unlock() {
      memo = {};
      try {
        const s = synth();
        if (s && level() !== 'off' && level() !== 'beeps') {
          const u = new SpeechSynthesisUtterance(' ');
          u.volume = 0;
          s.speak(u);
        }
        if (!audio && (window.AudioContext || window.webkitAudioContext)) audio = new (window.AudioContext || window.webkitAudioContext)();
        if (audio && audio.state === 'suspended') audio.resume();
      } catch {}
    }

    function speak(text) {
      const s = synth();
      if (!s || !text) return;
      const st = settings();
      s.cancel(); // never talk over yourself: the newest rep wins
      const u = new SpeechSynthesisUtterance(text);
      u.rate = 1.1;
      u.volume = st.volume;
      const v = voices().find((x) => x.name === st.voice);
      if (v) u.voice = v;
      s.speak(u);
    }

    function beep(kind) {
      if (!audio) return;
      const st = settings();
      const tones = { good: [[880, 0.09]], fault: [[440, 0.09], [440, 0.09]], stop: [[330, 0.25]], done: [[660, 0.1], [880, 0.14]] }[kind] || [];
      let t = audio.currentTime;
      for (const [f, d] of tones) {
        const o = audio.createOscillator();
        const g = audio.createGain();
        o.frequency.value = f;
        g.gain.value = 0.15 * st.volume;
        o.connect(g).connect(audio.destination);
        o.start(t);
        o.stop(t + d);
        t += d + 0.06;
      }
    }

    function handle(e) {
      const out = say(e, memo, level());
      if (!out) return;
      if (out.speak) speak(out.speak);
      if (out.beep) beep(out.beep);
    }

    // Speaker control for the camera screens.
    function control(esc = (x) => x) {
      const team = (policy && policy.liveAudio) || 'choice';
      if (team === 'off') return '<span class="muted small" title="Your coach turned audio off for the team">🔇 Audio off (team)</span>';
      const cur = level();
      return `<label class="voice-pick"><span aria-hidden="true">${cur === 'off' ? '🔇' : '🔊'}</span><select data-voice="level" aria-label="Live coach audio">${LEVELS.map((l) => `<option value="${l.id}" ${l.id === cur ? 'selected' : ''}>${esc(l.label)}</option>`).join('')}</select></label>`;
    }

    // Full settings (Profile › Settings): level, volume, voice.
    function settingsHTML(esc = (x) => x) {
      const st = settings();
      const vs = voices();
      return `<fieldset class="voice-settings" style="grid-column:1/-1"><legend>Live coach audio</legend>
        <p class="muted small" style="margin:0 0 .4rem">Spoken rep counts and cues while the live coach watches you. Works with earbuds. Filmed form checks stay silent.</p>
        ${control(esc)}
        <label>Volume <input type="range" min="0" max="1" step="0.1" value="${st.volume}" data-voice="volume"/></label>
        ${vs.length ? `<label>Voice <select data-voice="voice"><option value="">Phone default</option>${vs.map((v) => `<option value="${esc(v.name)}" ${v.name === st.voice ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select></label>` : ''}
        <button type="button" class="btn btn-sm" data-voice="test">▶ Test</button></fieldset>`;
    }

    document.addEventListener('change', (e) => {
      const t = e.target;
      if (!t.dataset || !t.dataset.voice) return;
      if (t.dataset.voice === 'level') {
        setLevel(t.value);
        document.querySelectorAll('[data-voice=level]').forEach((x) => x !== t && (x.value = t.value));
        unlock();
      }
      if (t.dataset.voice === 'volume') setVolume(t.value);
      if (t.dataset.voice === 'voice') setVoice(t.value);
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('[data-voice=test]')) return;
      unlock();
      const l = level();
      if (l === 'beeps') beep('good');
      else speak(l === 'off' ? 'Audio is off. Pick rep count or count plus cues.' : '3. Knees out');
    });

    Object.assign(api, { setPolicy: (p) => (policy = p || null), level, setLevel, unlock, handle, control, settingsHTML, speak, beep });
  }

  if (node) module.exports = api;
  else root.Voice = api;
})(typeof window !== 'undefined' ? window : globalThis);
