/*
 * Guideline audit: holds a program's numbers to published limits. Pure, no DOM.
 * Each check names the Evidence rule it comes from, so a coach can see the source and the test suite
 * (test/guidelines.test.js) runs every check across every sport × goal × level × age combination.
 *
 *   audit(program, ctx?) -> { passed: [ruleKey], issues: [{ rule, level: 'fail' | 'warn', text, session? }], checked }
 *   ctx: { goal, experience, age, ageGroup, phase } (defaults from program.builtFor)
 * Levels: 'fail' breaks a guideline outright (the generator must never do this); 'warn' is outside the usual range
 * and worth a look (coach-built programs often are, for good reasons).
 * Browser: window.Guidelines (needs Program, Sports, Core). Node: require('./guidelines.js').
 */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const C = node ? require('./core.js') : root.Core;
  const P = () => (node ? require('./program.js') : root.Program);
  const S = node ? require('./sports.js') : root.Sports;

  const LOWER = ['squat', 'hinge', 'lunge'];
  const PATTERN_GROUP = { squat: 'Squat', hinge: 'Hinge', lunge: 'Single-leg', 'push-h': 'Push', 'push-v': 'Push', 'pull-h': 'Pull', 'pull-v': 'Pull' };
  // Usual weekly hard-set range per movement group (Schoenfeld 2017, Ralston 2017), wider for beginners and youth.
  const WEEKLY_SETS = { beginner: [2, 16], intermediate: [3, 22], advanced: [3, 26] };
  const isMain = (i) => (i.group || '') === 'A1';
  const order = { warmup: 0, speed: 1, plyo: 2, power: 3, strength: 4, core: 5, conditioning: 6, mobility: 7, cooldown: 8 };

  function audit(program, ctx = {}) {
    const issues = [];
    const passed = [];
    const checked = [];
    if (!program || !Array.isArray(program.sessions)) return { passed, issues, checked };
    const Pr = P();
    const b = program.builtFor || {};
    const goal = ctx.goal || b.goal || 'general';
    const experience = ctx.experience || b.experience || 'intermediate';
    const ageGroup = ctx.ageGroup || b.ageGroup || S.ageGroup(ctx.age) || 'adult';
    const youth = ageGroup === 'youth';
    const gentle = youth || experience === 'beginner' || goal === 'return';
    const phase = ctx.phase || program.phase || 'general';
    const lim = S.limits({ ageGroup, experience, phase, goal });
    const lifting = program.sessions.filter((s) => !/recovery/i.test(s.plan.name || ''));
    const run = (rule, fn) => {
      checked.push(rule);
      const before = issues.length;
      fn((level, text, session) => issues.push({ rule, level, text, ...(session ? { session } : {}) }));
      if (issues.length === before) passed.push(rule);
    };
    const strengthItems = (s) => (s.plan.blocks || []).filter((x) => x.type === 'strength').flatMap((x) => x.items || []);
    const pct = (i) => (i.loadType === 'pct' ? Number(i.loadValue) : null);

    // Strength goal: main lifts at 3-6 reps and about 75%+ (or RPE 8+).
    if (goal === 'strength' && !gentle && phase !== 'post') run('prog.strength', (add) => {
      for (const s of lifting) for (const i of strengthItems(s).filter(isMain)) {
        if (i.measure === 'reps' && (i.amount > 6 || i.amount < 1)) add('warn', `${i.name}: ${i.amount} reps; strength work is usually 3–6.`, s.plan.name);
        if (pct(i) != null && pct(i) < 72) add('warn', `${i.name}: ${pct(i)}%; strength work is usually 75% or more.`, s.plan.name);
      }
    });
    // Muscle: 6-15 reps.
    if (goal === 'hypertrophy') run('prog.hypertrophy', (add) => {
      for (const s of lifting) for (const i of strengthItems(s)) if (i.measure === 'reps' && Pr.meta(i.name).pattern in PATTERN_GROUP && (i.amount < 5 || i.amount > 20)) add('warn', `${i.name}: ${i.amount} reps; muscle work is usually 6–15.`, s.plan.name);
    });
    // Rest on main lifts.
    if (['strength', 'power'].includes(goal) && !gentle && phase !== 'post') run('prog.rest', (add) => {
      for (const s of lifting) for (const i of strengthItems(s).filter(isMain)) if (i.restSec && i.restSec < 120) add('warn', `${i.name}: ${i.restSec} s rest; main lifts need 2–3 minutes.`, s.plan.name);
    });
    // Youth: never heavy low-rep lifting.
    if (youth) run('prog.youth', (add) => {
      for (const s of program.sessions) for (const i of strengthItems(s)) {
        if (pct(i) != null && pct(i) >= 80) add('fail', `${i.name} at ${pct(i)}% is too heavy for a youth athlete.`, s.plan.name);
        if (i.measure === 'reps' && i.amount < 6 && Pr.meta(i.name).pattern in PATTERN_GROUP) add('fail', `${i.name}: ${i.amount} reps; youth lifting stays at 6+ clean reps.`, s.plan.name);
        if (C.libraryEntry(i.name) && Pr.level(i.name) > lim.maxLevel) add('fail', `${i.name} is too advanced for a youth athlete.`, s.plan.name);
      }
    });
    // Jump contacts per session and week.
    run(youth ? 'prog.youthPlyo' : 'prog.plyoContacts', (add) => {
      const counts = program.sessions.map((s) => S.counts(s.plan, Pr.meta));
      counts.forEach((c, k) => c.jumps > lim.jumpsPerSession && add('fail', `${c.jumps} jump contacts; the limit is ${lim.jumpsPerSession} a session.`, program.sessions[k].plan.name));
      const wk = counts.reduce((t, c) => t + c.jumps, 0);
      if (wk > lim.jumpsPerWeek) add('fail', `${wk} jump contacts a week; the limit is ${lim.jumpsPerWeek}.`);
    });
    // Sprint volume.
    run('prog.sprintVolume', (add) => {
      const counts = program.sessions.map((s) => S.counts(s.plan, Pr.meta));
      counts.forEach((c, k) => c.sprint > lim.sprintPerSession && add('fail', `${c.sprint} m of max sprinting; the limit is ${lim.sprintPerSession} m a session.`, program.sessions[k].plan.name));
    });
    // Weekly sets per movement group.
    run('prog.volume', (add) => {
      const sets = {};
      for (const s of lifting) for (const i of strengthItems(s)) {
        const g = PATTERN_GROUP[Pr.meta(i.name).pattern];
        if (g) sets[g] = (sets[g] || 0) + (Number(i.sets) || 0) * (i.eachSide ? 1 : 1);
      }
      const [, hi] = WEEKLY_SETS[gentle ? 'beginner' : experience] || WEEKLY_SETS.intermediate;
      for (const [g, n] of Object.entries(sets)) if (n > hi) add('warn', `${n} hard sets a week of ${g.toLowerCase()} work; the usual top end for this level is ${hi}.`);
    });
    // Order inside a session: speed, jumps and power before strength; conditioning after.
    run('prog.order', (add) => {
      for (const s of lifting) {
        const types = (s.plan.blocks || []).map((x) => x.type).filter((t) => t in order && t !== 'warmup' && t !== 'cooldown' && t !== 'mobility');
        for (let k = 1; k < types.length; k++) {
          const a = types[k - 1];
          const t = types[k];
          if (['speed', 'plyo'].includes(t) && ['strength', 'conditioning'].includes(a)) { add('warn', `${t === 'speed' ? 'Sprints' : 'Jumps'} come after ${a} work; do them first while fresh.`, s.plan.name); break; }
        }
      }
    });
    // Long static holds in the warm-up before power work.
    run('prog.staticStretch', (add) => {
      for (const s of lifting) {
        const wu = (s.plan.blocks || []).filter((x) => x.type === 'warmup').flatMap((x) => x.items || []);
        const power = (s.plan.blocks || []).some((x) => ['speed', 'plyo', 'power'].includes(x.type));
        for (const i of wu) {
          const lib = C.libraryEntry(i.name);
          if (power && lib && ['mobility', 'cooldown'].includes(lib.block) && /stretch|hold|pose/i.test(i.name) && i.measure === 'sec' && i.amount > 60) add('warn', `${i.name}: ${i.amount} s static hold before power work; keep holds under 60 s.`, s.plan.name);
        }
      }
    });
    // Progression and planned lighter weeks.
    run('prog.progression', (add) => {
      const pr = program.progression || {};
      if (pr.pctPerWeek > 5) add('warn', `Loads rise ${pr.pctPerWeek}% a week; 2.5% or less is typical for trained athletes.`);
      if (pr.rpePerWeek > 1) add('warn', `Effort rises ${pr.rpePerWeek} RPE a week; half a point is typical.`);
    });
    if ((program.weeks || 0) >= 6 && !['in-season', 'return'].includes(goal)) run('prog.periodization', (add) => {
      const pr = program.progression || {};
      const hasLight = (program.cycle && program.cycle.length) || pr.deloadEvery > 0;
      if (!hasLight) add('warn', `${program.weeks} weeks with no lighter week planned.`);
    });
    // In season: short, few lifts.
    if (goal === 'in-season' || phase === 'in') run('prog.inSeason', (add) => {
      const prof = S.profile(b.sport || 'other', b.position);
      const max = (prof.inSeason && prof.inSeason.maxLift) || 2;
      const heavy = lifting.filter((s) => strengthItems(s).length).length;
      if (heavy > max + 1) add('warn', `${heavy} lifting sessions a week in season; ${max} is usually enough to keep strength.`);
    });
    // No max-speed day straight after a heavy lower-body day.
    run('prog.recoveryDays', (add) => {
      for (const s of program.sessions) {
        if (!/speed/i.test(s.plan.name || '')) continue;
        const prev = program.sessions.find((x) => x.day === (s.day + 6) % 7);
        if (prev && /lower/i.test(prev.plan.name || '')) add('warn', 'Sprint day straight after a heavy lower-body day; legs are still tired.', s.plan.name);
      }
    });
    return { passed, issues, checked };
  }

  const api = { audit, WEEKLY_SETS };
  if (node) module.exports = api;
  else root.Guidelines = api;
})(typeof window !== 'undefined' ? window : globalThis);
