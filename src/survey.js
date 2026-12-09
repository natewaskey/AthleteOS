/*
 * Quick plan survey (Motiq 1.8, ideas 21-26). About eight taps build a plan with the built-in generator.
 *   21 QUESTIONS / toSpec()   who it's for, sport, season or big date, goals (up to 3), days, minutes, equipment,
 *                             experience, sore or injured areas
 *   22 MINI                   three questions each athlete answers for a team plan (teamplan.js scales their copy)
 *   23 options()              three versions side by side: Balanced, More <top goal>, Shorter sessions
 *   24 why()                  each answer next to what it changed in the plan
 *   25 retake                 the same answers, changed, rebuild the plan from today (team plans keep logged work)
 *   26 saved answers          stored as the team's or athlete's plan profile, so the next plan is one tap
 * Browser: window.Survey. Node: require('./survey.js').
 */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const C = node ? require('./core.js') : root.Core;
  const L = node ? require('./planlib.js') : root.PlanLib;

  const GOALS = ['speed', 'acceleration', 'agility', 'strength', 'power', 'jumping', 'muscle', 'conditioning', 'mobility', 'prevention', 'core', 'return'];
  const AREAS = ['shoulder-r', 'shoulder-l', 'forearm-r', 'forearm-l', 'lower-back', 'hips', 'hamstring-r', 'hamstring-l', 'quad-r', 'quad-l', 'knee-r', 'knee-l', 'shin-r', 'shin-l', 'ankle-r', 'ankle-l'];

  // Questions in order. "who" only shows for coaches.
  const QUESTIONS = [
    { id: 'who', q: 'Who is it for?', coachOnly: true, options: { team: 'The whole team', group: 'A group', me: 'One athlete' } },
    { id: 'sport', q: 'What sport?' },
    { id: 'phase', q: 'Where are you in the season?', options: { off: 'Off-season', pre: 'Pre-season', in: 'In-season', post: 'Season just ended', rehab: 'Coming back from injury' } },
    { id: 'date', q: 'Big date to peak for? (optional)', hint: 'A testing day, tryout or first game. Leave empty if none.' },
    { id: 'goals', q: 'Main goals (pick up to 3, most important first)', multi: 3 },
    { id: 'days', q: 'Days a week?', options: { 2: '2', 3: '3', 4: '4', 5: '5' } },
    { id: 'minutes', q: 'Minutes a session?', options: { 30: '30', 45: '45', 60: '60', 75: '75', 90: '90' } },
    { id: 'kit', q: 'Equipment?', options: { gym: 'Full gym', school: 'School weight room', home: 'Dumbbells and bands', hotel: 'Bands only', none: 'Nothing' } },
    { id: 'experience', q: 'Lifting experience?', options: { beginner: 'New to it', intermediate: '1-2 years', advanced: '3+ years' } },
    { id: 'areas', q: 'Anything sore or injured? (optional)', multi: 6 },
  ];

  // Mini-survey for athletes on a team plan (idea 22).
  const MINI = [
    { id: 'experience', q: 'How long have you been lifting?', options: { beginner: 'New to it', intermediate: '1-2 years', advanced: '3+ years' } },
    { id: 'equipment', q: 'Where will you train most?', options: { gym: 'Full gym', school: 'School weight room', home: 'Home: dumbbells and bands', hotel: 'Bands only', none: 'No equipment' } },
    { id: 'areas', q: 'Anything sore or injured right now?', multi: 6 },
  ];

  const isoRe = /^\d{4}-\d{2}-\d{2}$/;

  function normalizeAnswers(a = {}) {
    const goals = (Array.isArray(a.goals) ? a.goals : []).filter((g) => GOALS.includes(g)).slice(0, 3);
    return {
      who: ['team', 'group', 'me'].includes(a.who) ? a.who : 'me',
      group: String(a.group || '').slice(0, 40),
      athleteId: String(a.athleteId || '').slice(0, 60),
      sport: C.SPORT_INFO[a.sport] ? a.sport : 'other',
      position: String(a.position || '').slice(0, 40),
      phase: ['off', 'pre', 'in', 'post', 'rehab'].includes(a.phase) ? a.phase : 'off',
      date: isoRe.test(a.date || '') ? a.date : '',
      goals: goals.length ? goals : ['strength'],
      days: Math.max(2, Math.min(5, Math.round(Number(a.days) || 3))),
      minutes: [30, 45, 60, 75, 90].includes(Number(a.minutes)) ? Number(a.minutes) : 60,
      kit: L.KIT[a.kit] ? a.kit : 'school',
      experience: ['beginner', 'intermediate', 'advanced'].includes(a.experience) ? a.experience : 'intermediate',
      areas: (Array.isArray(a.areas) ? a.areas : []).filter((x) => C.BODY_AREA_LABEL[x]).slice(0, 6),
    };
  }

  // Weeks from the season phase, or up to the big date (4-16).
  function weeksFor(a, today) {
    if (a.date && a.date > today) return Math.max(2, Math.min(16, Math.floor(C.daysBetween(today, a.date) / 7)));
    return { off: 8, pre: 6, in: 8, post: 4, rehab: 4 }[a.phase] || 6;
  }

  // Default shares for 1-3 goals, most important first.
  const SHARES = { 1: [100], 2: [60, 40], 3: [50, 30, 20] };

  /*
   * toSpec(answers, today, { shares, minutes }) -> library-style entry for PlanLib.build
   */
  function toSpec(raw, today, over = {}) {
    const a = normalizeAnswers(raw);
    let goals = [...a.goals];
    // Coming back from injury always leads with return-to-play work.
    if (a.phase === 'rehab' && !goals.includes('return')) goals = ['return', ...goals].slice(0, 3);
    const shares = over.shares || SHARES[goals.length];
    const peakGoal = a.date && !goals.includes('return');
    return L.normalizeEntry({
      id: 'survey',
      name: over.name || nameFor(goals, a),
      emphases: goals.map((k, i) => ({ key: peakGoal && i === 0 && ['speed', 'acceleration', 'power', 'jumping'].includes(k) ? 'testing' : k, share: shares[i] })),
      phase: a.phase === 'rehab' ? 'any' : a.phase,
      days: a.days,
      minutes: over.minutes || a.minutes,
      weeks: weeksFor(a, today),
      level: a.experience,
      kit: a.kit,
      audience: a.who === 'me' ? 'individual' : 'team',
    });
  }

  function nameFor(goals, a) {
    const label = goals.slice(0, 2).map((k) => L.EMPHASES[k].label).join(' + ');
    const ph = { off: 'Off-season', pre: 'Pre-season', in: 'In-season', post: 'Post-season', rehab: 'Comeback' }[a.phase];
    return `${ph}: ${label}`.slice(0, 80);
  }

  /*
   * options(answers, today) -> [{ id, label, blurb, spec }] — three versions (idea 23).
   */
  function options(raw, today) {
    const a = normalizeAnswers(raw);
    const n = a.goals.length;
    const out = [{ id: 'balanced', label: 'Balanced', blurb: n > 1 ? `Your goals in order of importance (${SHARES[n].join('/')}).` : 'Exactly what you asked for.', spec: toSpec(a, today) }];
    const top = L.EMPHASES[a.goals[0]].label;
    if (n > 1) {
      const sh = n === 2 ? [80, 20] : [70, 20, 10];
      out.push({ id: 'more', label: `More ${top.toLowerCase()}`, blurb: `Leans harder into ${top.toLowerCase()} (${sh.join('/')}).`, spec: toSpec(a, today, { shares: sh, name: `${nameFor(a.goals, a)} (more ${top.toLowerCase()})` }) });
    } else {
      // One goal: offer it with the most common partner, so there's still a choice.
      const partner = { speed: 'strength', acceleration: 'strength', agility: 'speed', strength: 'power', power: 'speed', jumping: 'strength', muscle: 'strength', conditioning: 'speed', mobility: 'core', prevention: 'strength', core: 'mobility', return: 'mobility' }[a.goals[0]] || 'mobility';
      const b = { ...a, goals: [a.goals[0], partner] };
      out.push({ id: 'more', label: `Add ${L.EMPHASES[partner].label.toLowerCase()}`, blurb: `${top} first, with some ${L.EMPHASES[partner].label.toLowerCase()} (70/30).`, spec: toSpec(b, today, { shares: [70, 30] }) });
    }
    const shorter = Math.max(30, a.minutes - 15);
    out.push({ id: 'short', label: 'Shorter sessions', blurb: `${shorter} minutes instead of ${a.minutes}. Same goals, less of the extras.`, spec: toSpec(a, today, { minutes: shorter, name: `${nameFor(a.goals, a)} (short)` }) });
    return out;
  }

  /*
   * why(answers, program, today) -> [{ answer, effect }] (idea 24)
   */
  function why(raw, program, today) {
    const a = normalizeAnswers(raw);
    const out = [];
    const sport = (C.SPORT_INFO[a.sport] || {}).label || 'your sport';
    out.push({ answer: sport, effect: `Exercises, sprint distances and conditioning follow the ${sport.toLowerCase()} profile${a.position ? ` and the ${a.position} position` : ''}.` });
    const PH = {
      off: 'Off-season: the most volume of the year, building strength and muscle first.',
      pre: 'Pre-season: strength turns into power and speed, conditioning comes up to game level.',
      in: 'In-season: short sessions, lower jump counts and no heavy lifting the day before games.',
      post: 'Post-season: easy, varied weeks before the next build.',
      rehab: 'Coming back from injury: return-to-play work leads, with gentle loads. Check with your trainer.',
    };
    out.push({ answer: { off: 'Off-season', pre: 'Pre-season', in: 'In-season', post: 'Season just ended', rehab: 'Injury comeback' }[a.phase], effect: PH[a.phase] });
    if (a.date && a.date > today) out.push({ answer: `Peak for ${a.date}`, effect: `${program.weeks} weeks long, with the hardest work early and a lighter last week so you are fresh on the day.` });
    else out.push({ answer: `${program.weeks} weeks`, effect: 'Length set by the season phase.' });
    const ems = program.emphases || [];
    if (ems.length) out.push({ answer: a.goals.map((g) => L.EMPHASES[g].label).join(', '), effect: ems.length > 1 ? `Time is split ${ems.map((x) => `${x.share}% ${L.EMPHASES[x.key].label.toLowerCase()}`).join(', ')}.` : `Every session is built around ${L.EMPHASES[ems[0].key].label.toLowerCase()}.` });
    out.push({ answer: `${a.days} days, ${a.minutes} min`, effect: `${program.sessions.length} sessions a week, each trimmed to fit about ${a.minutes} minutes.` });
    out.push({ answer: L.KIT[a.kit], effect: a.kit === 'none' ? 'Bodyweight, sprints and drills only.' : 'Only exercises you can do with that equipment.' });
    out.push({ answer: { beginner: 'New to lifting', intermediate: '1-2 years lifting', advanced: '3+ years lifting' }[a.experience], effect: a.experience === 'beginner' ? 'Simpler exercises, fewer sets and safe loads while you learn.' : a.experience === 'advanced' ? 'Harder variations and more volume.' : 'Standard volume and exercise choices.' });
    if (a.areas.length) out.push({ answer: a.areas.map((x) => C.BODY_AREA_LABEL[x]).join(', '), effect: 'Exercises that load those areas are swapped for ones that don’t.' });
    return out;
  }

  /*
   * buildOption(option, answers, today, ctx) -> program. ctx: { sport, position, ageGroup, ownerId }
   */
  function buildOption(opt, raw, today, ctx = {}) {
    const a = normalizeAnswers(raw);
    const p = L.build(opt.spec, { sport: ctx.sport || a.sport, position: ctx.position || a.position, experience: a.experience, ageGroup: ctx.ageGroup, avoidAreas: a.areas, peakDate: a.date && a.date > today ? a.date : '', ownerId: ctx.ownerId || null });
    p.survey = { answers: a, option: opt.id, at: Date.now() };
    p.peakDate = a.date && a.date > today ? a.date : null;
    return p;
  }

  const Survey = { GOALS, AREAS, QUESTIONS, MINI, SHARES, normalizeAnswers, weeksFor, toSpec, options, why, buildOption, nameFor };
  if (node) module.exports = Survey;
  else root.Survey = Survey;
})(typeof window !== 'undefined' ? window : globalThis);
