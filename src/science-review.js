/*
 * Science review workflow and reference ("golden") programs. Pure logic, no DOM.
 *
 * Review: each claim in Evidence.claims() has a status in state.science.reviews[id]:
 *   draft (default) -> reviewed (checked by someone qualified) -> approved (head coach signs it off), or disputed.
 *   A review goes stale when the claim changed after it (claim.updated > review.date) or a year has passed.
 *   statusOf(state, claim, today) -> { status, label, stale, due, review }
 *   summary(state, today) -> { total, draft, reviewed, approved, disputed, stale, byKind }
 *   setReview(state, id, { status, by, cred, note }, today) -> state (mutated)
 *   csv(state, today) -> spreadsheet text for a sports scientist, PT or athletic trainer
 *   changelog() -> every recorded rule change, newest first
 *
 * Golden programs: a coach saves their own program for a sport, goal and level as the reference. compare() builds
 * what the generator would make for the same athlete and lists the differences.
 *   goldenFrom(program, meta) -> golden record    compare(golden) -> { score, diffs: [...], built }
 *
 * Data from the coach that makes the app more accurate: dataProgress(state) -> [{ id, label, have, want, done }]
 * Browser: window.ScienceReview. Node: require('./science-review.js').
 */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const C = node ? require('./core.js') : root.Core;
  const E = node ? require('./evidence.js') : root.Evidence;
  const P = () => (node ? require('./program.js') : root.Program);

  const STATUS = {
    draft: { label: 'Not yet reviewed', short: 'Draft' },
    reviewed: { label: 'Reviewed', short: 'Reviewed' },
    approved: { label: 'Approved', short: 'Approved' },
    disputed: { label: 'Disputed', short: 'Disputed' },
  };
  const REVIEW_DAYS = 365;
  const KIND_LABEL = { exercise: 'Exercises', family: 'Exercise families', program: 'Programming rules', warmup: 'Warm-ups', sport: 'Sport rules', camera: 'Camera measures', scores: 'Scores', health: 'Health', claim: 'Number claims' };

  const sci = (state) => (state && state.science) || { reviews: {}, golden: [], refSessions: [] };

  function statusOf(state, claim, today = C.toISODate(new Date())) {
    const r = sci(state).reviews[claim.id] || null;
    const status = r ? r.status : 'draft';
    const changed = !!(r && claim.updated && r.date && claim.updated > r.date);
    const due = r && r.date ? C.addDays(r.date, REVIEW_DAYS) : null;
    const old = !!(due && due < today);
    const stale = status !== 'draft' && (changed || old);
    return { status, label: STATUS[status].label, stale, changed, due, review: r };
  }

  function summary(state, today) {
    const out = { total: 0, draft: 0, reviewed: 0, approved: 0, disputed: 0, stale: 0, byKind: {} };
    for (const c of E.claims()) {
      const s = statusOf(state, c, today);
      out.total++;
      out[s.status]++;
      if (s.stale) out.stale++;
      const k = (out.byKind[c.kind] = out.byKind[c.kind] || { total: 0, done: 0 });
      k.total++;
      if (['reviewed', 'approved'].includes(s.status) && !s.stale) k.done++;
    }
    return out;
  }

  function setReview(state, id, { status, by = '', cred = '', note = '' } = {}, today = C.toISODate(new Date())) {
    state.science = state.science || C.normalizeScience();
    if (!STATUS[status]) throw new Error('bad status');
    if (status === 'draft') delete state.science.reviews[id];
    else state.science.reviews[id] = { status, by: String(by).slice(0, 80), cred: String(cred).slice(0, 80), date: today, note: String(note).slice(0, 1000), version: E.LIBRARY_UPDATED };
    return state;
  }

  const q = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  function csv(state, today) {
    const rows = [['Claim id', 'Type', 'Claim', 'Grade', 'Sources (DOI / PubMed)', 'What the sources found', 'Status', 'Reviewer', 'Credential', 'Review date', 'Re-review due', 'Notes']];
    const S = node ? require('./sources.js') : root.Sources;
    for (const c of E.claims()) {
      const s = statusOf(state, c, today);
      const refs = c.refs.map((r) => `${S.short(r.id)} ${S.link(r.id)}`).join(' ; ');
      const finds = c.refs.map((r) => r.finding).filter(Boolean).join(' ; ');
      rows.push([c.id, KIND_LABEL[c.kind] || c.kind, c.label, c.grade || '', refs, finds, s.stale ? `${s.label} (needs re-review)` : s.label, s.review ? s.review.by : '', s.review ? s.review.cred : '', s.review ? s.review.date : '', s.due || '', s.review ? s.review.note : '']);
    }
    return rows.map((r) => r.map(q).join(',')).join('\n');
  }

  function changelog() {
    const out = [];
    for (const [k, r] of Object.entries(E.RULES)) for (const ch of r.changes || []) out.push({ rule: k, label: r.label, ...ch });
    return out.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  }

  // ---------- golden programs ----------

  const patternsOf = (program) => {
    const Pr = P();
    const out = {};
    for (const s of program.sessions || []) for (const b of s.plan.blocks || []) for (const i of b.items || []) {
      const pat = Pr.meta(i.name).pattern || b.type;
      out[pat] = (out[pat] || 0) + (Number(i.sets) || 1);
    }
    return out;
  };
  const namesOf = (program) => new Set((program.sessions || []).flatMap((s) => (s.plan.blocks || []).flatMap((b) => (b.items || []).map((i) => i.name))));

  function goldenFrom(program, meta = {}) {
    const b = program.builtFor || {};
    return {
      id: C.uid ? C.uid() : String(Date.now()),
      name: String(meta.name || program.name || 'Reference program').slice(0, 80),
      by: String(meta.by || '').slice(0, 80),
      date: C.toISODate(new Date()),
      input: { sport: meta.sport || b.sport || 'other', position: meta.position ?? b.position ?? '', goal: meta.goal || b.goal || 'general', experience: meta.experience || b.experience || 'intermediate', age: Number(meta.age) || (b.ageGroup === 'youth' ? 11 : b.ageGroup === 'teen' ? 16 : 20), daysPerWeek: (program.sessions || []).filter((s) => !/recovery/i.test(s.plan.name || '')).length || 3, weeks: program.weeks || 4, phase: meta.phase || program.phase || 'general' },
      program: JSON.parse(JSON.stringify({ name: program.name, weeks: program.weeks, sessions: program.sessions, progression: program.progression })),
    };
  }

  /*
   * compare(golden) -> { score (0-100), diffs: [{ kind, text }], built }
   * score: how close the generator's program is to the coach's, by exercise overlap and sets per movement pattern.
   */
  function compare(golden) {
    const Pr = P();
    const built = Pr.generateProgram({ ...golden.input });
    const G = golden.program;
    const diffs = [];
    const gl = G.sessions.filter((s) => !/recovery/i.test(s.plan.name || '')).length;
    const bl = built.sessions.filter((s) => !/recovery/i.test(s.plan.name || '')).length;
    if (gl !== bl) diffs.push({ kind: 'sessions', text: `You train ${gl} days a week; the builder made ${bl}.` });
    const gp = patternsOf(G);
    const bp = patternsOf(built);
    const keys = [...new Set([...Object.keys(gp), ...Object.keys(bp)])].filter((k) => k && k !== 'mobility' && k !== 'warmup' && k !== 'cooldown');
    let patScore = 0;
    for (const k of keys) {
      const a = gp[k] || 0;
      const b = bp[k] || 0;
      patScore += 1 - Math.abs(a - b) / Math.max(a, b, 1);
      if (a && !b) diffs.push({ kind: 'missing', text: `You program ${a} sets of ${k} work a week; the builder has none.` });
      else if (!a && b) diffs.push({ kind: 'extra', text: `The builder adds ${b} sets of ${k} work you don't use.` });
      else if (Math.abs(a - b) >= Math.max(3, a * 0.4)) diffs.push({ kind: 'volume', text: `${k}: you do ${a} sets a week, the builder ${b}.` });
    }
    const gn = namesOf(G);
    const bn = namesOf(built);
    const shared = [...gn].filter((n) => bn.has(n));
    const yours = [...gn].filter((n) => !bn.has(n) && C.libraryEntry(n));
    if (yours.length) diffs.push({ kind: 'exercises', text: `Exercises you use that the builder didn't pick: ${yours.slice(0, 8).join(', ')}${yours.length > 8 ? '…' : ''}.` });
    const overlap = shared.length / Math.max(1, Math.min(gn.size, bn.size));
    const score = Math.round(100 * (0.5 * (keys.length ? patScore / keys.length : 1) + 0.5 * overlap));
    return { score, diffs, built, overlap: Math.round(overlap * 100) };
  }

  // ---------- data from the coach ----------

  function dataProgress(state) {
    const s = sci(state);
    const athletes = (state && state.athletes) || [];
    const teamTests = athletes.reduce((n, a) => n + (a.tests || []).length, 0);
    const labelled = ((state && state.analyses) || []).reduce((n, an) => n + Object.keys(an.labels || {}).length, 0);
    return [
      { id: 'golden', label: 'Your reference programs', why: 'The builder is measured against how you program.', have: (s.golden || []).length, want: 10 },
      { id: 'tests', label: 'Your athletes\' test results', why: 'Builds team norms for your level and sport.', have: teamTests, want: 60 },
      { id: 'labels', label: 'Form checks you marked right or wrong', why: 'Scores the camera against your eye, check by check.', have: labelled, want: 100 },
      { id: 'reference', label: 'Reference-device sessions', why: 'Checks camera numbers against a goniometer, jump mat or bar-speed device.', have: (s.refSessions || []).length, want: 1 },
    ].map((x) => ({ ...x, done: x.have >= x.want }));
  }

  const api = { STATUS, KIND_LABEL, REVIEW_DAYS, statusOf, summary, setReview, csv, changelog, goldenFrom, compare, dataProgress };
  if (node) module.exports = api;
  else root.ScienceReview = api;
})(typeof window !== 'undefined' ? window : globalThis);
