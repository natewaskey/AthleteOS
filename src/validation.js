/*
 * Validation of the camera (idea 24). Pure, no DOM.
 *   Labels: coaches tap "Right?" Yes / No on each form check. Agreement per exercise and per check; a check
 *     under 80% agreement (with at least MIN_N labels) is shown as Beta everywhere it appears.
 *   Reference-device sessions: the same reps measured by the camera and by a jump mat, goniometer, bar-speed
 *     device or timing gates. Agreement is reported as bias and 95% limits (Bland-Altman).
 *   Lab tests: simulated reps with known faults (Accuracy.SIM_CASES), run by the test suite.
 *
 *   summary(state) -> { labels: { n, pct }, byExercise: { ex: { n, pct, checks: { id: { n, right, pct, beta, label } } } }, beta: [...], refs: { metric: { ...agreement, sessions } } }
 *   badge(summary, exercise, checkId) -> 'beta' | 'validated' | null
 *   normalizeRefSession(input) -> stored session (state.science.refSessions)
 *   METRICS
 * Browser: window.Validation. Node: require('./validation.js').
 */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const R = node ? require('./reliability.js') : root.Reliability;
  const BETA_PCT = 80;
  const MIN_N = 5;
  const METRICS = {
    jump: { label: 'Jump height', unit: 'cm', devices: ['Jump mat', 'Force plate', 'Vertec'] },
    angle: { label: 'Joint angle', unit: '°', devices: ['Goniometer', 'Inclinometer', '3D motion capture'] },
    barSpeed: { label: 'Bar speed', unit: 'm/s', devices: ['Linear position transducer (GymAware, Tendo)', 'Accelerometer (Vmaxpro, Push)', 'Other'] },
    sprint: { label: 'Sprint time', unit: 's', devices: ['Timing gates', 'Laser'] },
  };

  function summary(state) {
    const out = { labels: { n: 0, right: 0, pct: null }, byExercise: {}, beta: [], refs: {} };
    for (const an of (state && state.analyses) || []) {
      const labels = an.labels || {};
      if (!Object.keys(labels).length) continue;
      const ex = (out.byExercise[an.exercise] = out.byExercise[an.exercise] || { n: 0, right: 0, pct: null, checks: {} });
      for (const [id, v] of Object.entries(labels)) {
        const c = (ex.checks[id] = ex.checks[id] || { n: 0, right: 0, pct: null, beta: false, label: ((an.checks || []).find((x) => x.id === id) || {}).label || id });
        c.n++;
        ex.n++;
        out.labels.n++;
        if (v === 'right') c.right++, ex.right++, out.labels.right++;
      }
    }
    const pct = (o) => (o.n ? Math.round((o.right / o.n) * 100) : null);
    out.labels.pct = pct(out.labels);
    for (const [exId, ex] of Object.entries(out.byExercise)) {
      ex.pct = pct(ex);
      for (const [id, c] of Object.entries(ex.checks)) {
        c.pct = pct(c);
        c.beta = c.n >= MIN_N && c.pct < BETA_PCT;
        if (c.beta) out.beta.push({ exercise: exId, check: id, label: c.label, pct: c.pct, n: c.n });
      }
    }
    const sessions = ((state && state.science && state.science.refSessions) || []).map(normalizeRefSession);
    // Jump tests where the athlete also typed the jump mat or force plate reading.
    const mat = ((state && state.athletes) || []).flatMap((a) => (a.metrics || []).filter((m) => m.key !== 'rsi' && m.extra && m.extra.ref != null).map((m) => [Number(m.value), Number(m.extra.ref)]));
    if (mat.length) sessions.push(normalizeRefSession({ id: 'jump-tests', metric: 'jump', device: 'Jump tests with a reference reading', pairs: mat }));
    for (const m of Object.keys(METRICS)) {
      const list = sessions.filter((s) => s.metric === m);
      if (!list.length) continue;
      const pairs = list.flatMap((s) => s.pairs.map(([app, ref]) => ({ app, ref })));
      out.refs[m] = { ...R.agreement(pairs), sessions: list.length };
    }
    return out;
  }

  function badge(sum, exercise, checkId) {
    const c = sum && sum.byExercise[exercise] && sum.byExercise[exercise].checks[checkId];
    if (!c || c.n < MIN_N) return null;
    return c.beta ? 'beta' : 'validated';
  }

  function normalizeRefSession(x = {}) {
    const metric = METRICS[x.metric] ? x.metric : 'jump';
    const pairs = (Array.isArray(x.pairs) ? x.pairs : [])
      .map((p) => (Array.isArray(p) ? p : [p && p.app, p && p.ref]).map(Number))
      .filter(([a, b]) => isFinite(a) && isFinite(b) && b !== 0)
      .slice(0, 100);
    return {
      id: String(x.id || Math.random().toString(36).slice(2, 10)),
      date: /^\d{4}-\d{2}-\d{2}$/.test(x.date || '') ? x.date : new Date().toISOString().slice(0, 10),
      metric,
      device: String(x.device || '').slice(0, 80),
      by: String(x.by || '').slice(0, 80),
      note: String(x.note || '').slice(0, 300),
      pairs,
    };
  }

  // "12, 41.5" lines -> pairs. Accepts commas, tabs or spaces.
  function parsePairs(text) {
    return String(text || '')
      .split(/\n+/)
      .map((l) => l.trim().split(/[\s,;\t]+/).map(Number))
      .filter((p) => p.length >= 2 && isFinite(p[0]) && isFinite(p[1]) && p[1] !== 0)
      .map((p) => [p[0], p[1]]);
  }

  const api = { BETA_PCT, MIN_N, METRICS, summary, badge, normalizeRefSession, parsePairs };
  if (node) module.exports = api;
  else root.Validation = api;
})(typeof window !== 'undefined' ? window : globalThis);
