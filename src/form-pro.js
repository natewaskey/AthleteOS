/*
 * Form checker, pro layer (Motiq 1.7). Pure logic behind the form checker's newer parts, kept apart
 * from the UI so it runs in Node for tests:
 *   - best settings for a clip (idea 10)
 *   - standards that fit the athlete's age and goal, plus the coach's (ideas 17, 22)
 *   - "film again" instead of a shaky score (idea 21)
 *   - fault history and the "fixed" badge (idea 23)
 *   - long clips: which part to analyse (idea 24)
 *   - re-check reminders and before/after (idea 25)
 *   - how often the camera agreed with a person, per check (idea 27)
 *   - the coach's team form board (idea 29)
 */
(function (root) {
  'use strict';

  const DAY = 86400000;
  const FAULT = (s) => s === 'bad' || s === 'warn';

  // ---------- best settings automatically (idea 10) ----------

  // Fast movements need every frame; slow lifts read fine at the normal rate.
  const FAST = ['landing', 'lateralbound', 'clean', 'kbswing', 'pushpress', 'jumpsquat', 'snatch', 'throw', 'cut', 'sprintstart', 'running'];
  function autoSettings({ exercise = null, fps = null, heavyOk = false } = {}) {
    const precise = (exercise && FAST.includes(exercise)) || (fps != null && fps >= 50);
    return { precise: !!precise, accurate: !!heavyOk, why: precise ? (fps >= 50 ? `${Math.round(fps)} fps clip: every frame is read` : 'Fast movement: every frame is read') : 'Steady lift: normal frame rate' };
  }

  // ---------- standards that fit the athlete (ideas 17, 22) ----------

  // Checks that protect joints, checks about range, and checks about speed.
  const SAFETY = ['valgus', 'symmetry', 'hipdrop', 'back', 'soft', 'kneetoe'];
  const RANGE = ['depth', 'range', 'lean', 'torso', 'hinge'];
  const SPEED = ['tempo', 'velocity'];
  const LEVELS = ['strict', 'standard', 'loose'];

  /*
   * personalStandards({ age, focus }) -> { standards: { checkId: level }, why: [text] }
   * Younger athletes get more room on depth, lean and speed while they learn, and stricter safety
   * checks; older athletes get more room on range; coming back from injury tightens safety checks.
   */
  function personalStandards({ age = null, focus = null } = {}) {
    const st = {};
    const why = [];
    const set = (ids, level) => ids.forEach((id) => (st[id] = level));
    if (age != null && age < 14) {
      set(RANGE, 'loose');
      set(SPEED, 'loose');
      set(SAFETY, 'strict');
      why.push(`Age ${age}: more room on depth, lean and speed while you learn, stricter on knees and landings`);
    } else if (age != null && age < 18) {
      set(SAFETY, 'strict');
      why.push(`Age ${age}: stricter on knees and landings while you’re growing`);
    } else if (age != null && age >= 50) {
      set(['depth', 'range'], 'loose');
      why.push(`Age ${age}: more room on depth and range of motion`);
    }
    if (focus === 'comeback' || focus === 'injuryfree') {
      set(SAFETY, 'strict');
      why.push(focus === 'comeback' ? 'Coming back from injury: stricter on knees, back and landings' : 'Injury-free goal: stricter on knees, back and landings');
    }
    return { standards: st, why };
  }

  const clean = (o) => Object.fromEntries(Object.entries(o || {}).filter(([, v]) => LEVELS.includes(v) && v !== 'standard'));

  /*
   * standardsFor(state, athlete, exercise, { age }) -> { standards, sources }
   * Order: fits-you defaults, then the coach's team standard, then the coach's setting for this athlete.
   * 'standard' from the coach clears a default (the coach wants the normal range).
   */
  function standardsFor(state, athlete, exercise, { age = null } = {}) {
    const p = personalStandards({ age, focus: athlete && athlete.focus });
    const team = ((state.coach && state.coach.formStandards) || {})[exercise] || {};
    const mine = ((athlete && athlete.formStandards) || {})[exercise] || {};
    const merged = { ...p.standards, ...team, ...mine };
    const sources = [];
    if (p.why.length) sources.push({ who: 'you', text: p.why.join('. ') });
    if (Object.keys(clean(team)).length) sources.push({ who: 'team', text: 'Your coach’s team standard' });
    if (Object.keys(clean(mine)).length) sources.push({ who: 'athlete', text: 'Your coach’s setting for you' });
    return { standards: clean(merged), sources };
  }

  // ---------- film again (idea 21) ----------

  /*
   * filmAgain(result) -> { reasons: [text], tips: [text] } | null
   * When the camera didn't see enough, a number would mislead: say so and how to fix the clip.
   */
  function filmAgain(result) {
    if (!result || result.error) return null;
    const reasons = [];
    const tips = new Set();
    const checks = (result.checks || []).filter((c) => !c.info);
    if (result.coverage != null && result.coverage < 0.6) {
      reasons.push(`Your whole body was only in view for ${Math.round(result.coverage * 100)}% of the clip.`);
      tips.add('Step back until head to feet fit, with some space above and below.');
    }
    const nm = checks.filter((c) => c.notMeasured).length;
    if (checks.length && nm / checks.length >= 0.5) {
      reasons.push(`${nm} of ${checks.length} checks couldn’t be measured.`);
      tips.add('Film from the angle shown in the guide, with the joints in clear view.');
    }
    const low = checks.filter((c) => !c.notMeasured && c.confidenceLevel === 'low').length;
    if (result.confidenceLevel === 'low' || (checks.length >= 3 && low / checks.length >= 0.6)) {
      reasons.push('The camera wasn’t sure about most checks.');
      tips.add('Use more light, a plain background, and fitted clothes.');
    }
    if (result.blurShare != null && result.blurShare > 0.4) {
      reasons.push(`${Math.round(result.blurShare * 100)}% of frames were blurry.`);
      tips.add('Add light, or film in slow motion so fast parts stay sharp.');
    }
    if (!reasons.length) return null;
    tips.add('Keep the phone still: lean it on something or use a tripod.');
    return { reasons, tips: [...tips] };
  }

  // ---------- fault history (idea 23) ----------

  const real = (an) => an && !an.demo && an.score != null;
  const sameLift = (list, athleteId, exercise) => list.filter((a) => real(a) && a.athleteId === athleteId && a.exercise === exercise).sort((a, b) => a.createdAt - b.createdAt);

  /*
   * faultHistory(analyses, athleteId, exercise) -> [{ id, label, history: [{ analysisId, status, at }], fault, open, fixed }]
   * Every check that has ever been off for this lift. "fixed" once it has passed twice in a row since.
   */
  function faultHistory(analyses, athleteId, exercise) {
    const by = new Map();
    for (const an of sameLift(analyses, athleteId, exercise)) {
      for (const c of an.checks || []) {
        if (!by.has(c.id)) by.set(c.id, { id: c.id, label: c.label, history: [] });
        by.get(c.id).history.push({ analysisId: an.id, status: c.status, at: an.createdAt });
      }
    }
    const out = [];
    for (const h of by.values()) {
      const firstFault = h.history.findIndex((x) => FAULT(x.status));
      if (firstFault < 0) continue;
      const after = h.history.slice(firstFault + 1);
      const last = h.history[h.history.length - 1];
      const tail = h.history.slice(-2);
      const fixed = after.length >= 2 && tail.every((x) => x.status === 'good');
      out.push({ ...h, fault: h.history[firstFault].status, open: FAULT(last.status), fixed });
    }
    return out.sort((a, b) => b.open - a.open || a.label.localeCompare(b.label));
  }

  // Every lift's faults for one athlete: { exercise: [fault] } (only lifts with something to show).
  function faultsByLift(analyses, athleteId) {
    const lifts = [...new Set(analyses.filter((a) => real(a) && a.athleteId === athleteId).map((a) => a.exercise))];
    const out = {};
    for (const ex of lifts) {
      const f = faultHistory(analyses, athleteId, ex);
      if (f.length) out[ex] = f;
    }
    return out;
  }

  // ---------- long clips (idea 24) ----------

  // The part of a long clip to analyse: start where asked, no longer than max seconds.
  function clipWindow(duration, start = 0, max = 90) {
    const d = Math.max(0, Number(duration) || 0);
    if (d <= max) return { start: 0, end: d, long: false };
    const s = Math.max(0, Math.min(d - max, Number(start) || 0));
    return { start: +s.toFixed(2), end: +(s + max).toFixed(2), long: true };
  }

  // ---------- re-checks (idea 25) ----------

  /*
   * rechecksDue(analyses, athleteId, now) -> [{ analysisId, exercise, label, days, check }]
   * The latest check of a lift that flagged something, 7+ days old, with no newer check since.
   * Older than 45 days, or dismissed, and it drops off.
   */
  function rechecksDue(analyses, athleteId, now = Date.now(), { after = 7, until = 45 } = {}) {
    const lifts = new Map();
    for (const an of analyses) if (real(an) && an.athleteId === athleteId) {
      const cur = lifts.get(an.exercise);
      if (!cur || an.createdAt > cur.createdAt) lifts.set(an.exercise, an);
    }
    const out = [];
    for (const an of lifts.values()) {
      if (an.recheckOff) continue;
      const c = (an.checks || []).find((x) => x.status === 'bad') || (an.checks || []).find((x) => x.status === 'warn');
      if (!c) continue;
      const days = Math.floor((now - an.createdAt) / DAY);
      if (days < after || days > until) continue;
      out.push({ analysisId: an.id, exercise: an.exercise, days, check: c.label, status: c.status });
    }
    return out.sort((a, b) => b.days - a.days);
  }

  /*
   * beforeAfter(analyses, an) -> { prev, scoreDiff, changes: [{ id, label, before, after }] } | null
   * This check against the one before it for the same lift.
   */
  function beforeAfter(analyses, an) {
    const prev = sameLift(analyses, an.athleteId, an.exercise).filter((x) => x.id !== an.id && x.createdAt < an.createdAt).pop();
    if (!prev || an.score == null) return null;
    const before = Object.fromEntries((prev.checks || []).map((c) => [c.id, c]));
    const changes = (an.checks || []).filter((c) => before[c.id] && before[c.id].status !== c.status).map((c) => ({ id: c.id, label: c.label, before: before[c.id].status, after: c.status, from: before[c.id].display, to: c.display }));
    return { prev, scoreDiff: an.score - prev.score, changes, days: Math.round((an.createdAt - prev.createdAt) / DAY) };
  }

  // ---------- agreement per check (idea 27) ----------

  /*
   * agreement(analyses, exercise) -> { checkId: { n, right, pct } }
   * From the Yes/No taps on each check: how often a person watching agreed with the camera.
   */
  function agreement(analyses, exercise) {
    const out = {};
    for (const an of analyses) {
      if (an.exercise !== exercise) continue;
      for (const [id, v] of Object.entries(an.labels || {})) {
        const c = (out[id] = out[id] || { n: 0, right: 0, pct: null });
        c.n++;
        if (v === 'right') c.right++;
        c.pct = Math.round((c.right / c.n) * 100);
      }
    }
    return out;
  }

  // ---------- team form board (idea 29) ----------

  /*
   * teamBoard(analyses, athletes, now) -> { lifts: [exercise], rows: [{ athlete, cells: { exercise: { score, analysisId, open } }, open, due, last }] }
   * Latest shared check of each lift for each athlete, open faults, and re-checks due.
   */
  function teamBoard(analyses, athletes, now = Date.now()) {
    // Sample (demo) checks count here so a new coach sees how the board works.
    const shared = analyses.filter((a) => a && a.score != null && a.sharedWithCoach);
    const count = {};
    for (const a of shared) count[a.exercise] = (count[a.exercise] || 0) + 1;
    const lifts = Object.keys(count).sort((a, b) => count[b] - count[a]).slice(0, 8);
    const rows = athletes.map((ath) => {
      const mine = shared.filter((a) => a.athleteId === ath.id);
      const asReal = mine.map((a) => (a.demo ? { ...a, demo: null } : a));
      const cells = {};
      let open = 0;
      for (const ex of lifts) {
        const latest = mine.filter((a) => a.exercise === ex).sort((a, b) => b.createdAt - a.createdAt)[0];
        if (!latest) continue;
        const f = faultHistory(asReal, ath.id, ex);
        const o = f.filter((x) => x.open).length;
        open += o;
        cells[ex] = { score: latest.score, analysisId: latest.id, open: o, fixed: f.filter((x) => x.fixed).length };
      }
      const last = mine.reduce((m, a) => Math.max(m, a.createdAt), 0) || null;
      return { athlete: ath, cells, open, due: rechecksDue(mine, ath.id, now).length, last, checks: mine.length };
    });
    rows.sort((a, b) => b.open - a.open || (b.last || 0) - (a.last || 0));
    return { lifts, rows };
  }

  const FormPro = { FAST, SAFETY, RANGE, SPEED, LEVELS, autoSettings, personalStandards, standardsFor, filmAgain, faultHistory, faultsByLift, clipWindow, rechecksDue, beforeAfter, agreement, teamBoard };
  if (typeof module !== 'undefined' && module.exports) module.exports = FormPro;
  else root.FormPro = FormPro;
})(typeof window !== 'undefined' ? window : globalThis);
