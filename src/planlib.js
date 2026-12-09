/*
 * Plan library (Motiq 1.8, ideas 12-20). Pure logic, no DOM; the screens are in planlib-ui.js.
 *   12 LIBRARY            about 50 ready-made plans, tagged by emphasis and season phase
 *   13 build() / blend()  mix up to three emphases with a share for each; the built-in generator does the work
 *   14 filter()           emphasis, phase, days, minutes, weeks, level, age group, sport, equipment, team or individual
 *   15 outline()          week-by-week volume and session list for the preview; checks come from Program.checkProgram
 *   16/17 custom entries  "my version" of a plan and the team's own library (state.planLibrary)
 *   18 sportFit()         how a plan adapts to the sport (built with the sport and position profiles)
 *   19 recommend()        plans that suit the team now: season phase from the calendar, gaps from test results
 *   20 compareSpecs()     two plans side by side
 * Every plan is a generator input, not a fixed list of exercises, so it is rebuilt for each sport, level and gym.
 * Browser: window.PlanLib. Node: require('./planlib.js').
 */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const C = node ? require('./core.js') : root.Core;
  const P = node ? require('./program.js') : root.Program;
  const S = node ? require('./sports.js') : root.Sports;
  const BP = () => (node ? require('./builder-plus.js') : root.BuilderPlus);
  const TP = () => (node ? require('./team-plus.js') : root.TeamPlus);

  // ---------- emphases ----------

  // Each emphasis is a generator goal plus focus areas. "light" plans drop volume and intensity (deload, recovery).
  const EMPHASES = {
    speed: { label: 'Speed', icon: '⚡', goal: 'speed', focus: ['speed'], types: ['speed', 'plyo'] },
    acceleration: { label: 'Acceleration', icon: '🚀', goal: 'speed', focus: ['speed', 'plyo'], types: ['speed', 'plyo'] },
    agility: { label: 'Agility', icon: '🔀', goal: 'speed', focus: ['agility'], types: ['speed'] },
    strength: { label: 'Strength', icon: '🏋️', goal: 'strength', focus: [], types: ['strength'] },
    power: { label: 'Power', icon: '💥', goal: 'power', focus: [], types: ['power', 'plyo'] },
    jumping: { label: 'Jumping', icon: '🦘', goal: 'power', focus: ['plyo', 'lower'], types: ['plyo', 'power'] },
    muscle: { label: 'Muscle', icon: '💪', goal: 'hypertrophy', focus: [], types: ['strength'] },
    upper: { label: 'Upper body', icon: '🙌', goal: 'strength', focus: ['upper'], types: ['strength'] },
    core: { label: 'Core', icon: '🧱', goal: 'general', focus: ['core'], types: ['core'] },
    conditioning: { label: 'Conditioning', icon: '🫀', goal: 'endurance', focus: ['conditioning'], types: ['conditioning'] },
    mobility: { label: 'Mobility', icon: '🧘', goal: 'general', focus: ['mobility'], types: ['mobility', 'core'] },
    prevention: { label: 'Injury prevention', icon: '🛡️', goal: 'general', focus: ['mobility', 'core'], types: ['mobility', 'core'] },
    return: { label: 'Return to play', icon: '🩹', goal: 'return', focus: ['mobility'], types: ['strength', 'mobility'] },
    recovery: { label: 'Deload / recovery', icon: '🌙', goal: 'general', focus: ['mobility'], light: true, types: ['mobility'] },
    testing: { label: 'Testing prep', icon: '⏱️', goal: 'speed', focus: ['speed', 'plyo'], peak: true, types: ['speed', 'plyo', 'power'] },
    general: { label: 'All-round', icon: '🌱', goal: 'general', focus: [], types: ['strength', 'core'] },
  };
  const PHASES = { off: 'Off-season', pre: 'Pre-season', in: 'In-season', post: 'Post-season', any: 'Any time' };
  const LEVELS = { beginner: 'Beginner', intermediate: 'Intermediate', advanced: 'Advanced', any: 'Any level' };
  const AGES = { youth: 'Youth (under 13)', teen: 'Teen (13–17)', adult: 'Adult (18+)' };
  const KIT = { gym: 'Full gym', school: 'School weight room', home: 'Home (dumbbells, bands)', hotel: 'Hotel / travel', none: 'No equipment' };
  const KIT_RANK = { none: 0, hotel: 1, home: 2, school: 3, gym: 4 };

  // ---------- 12: the library ----------

  /*
   * Rows: [id, name, emphases "key:share,...", phase, days, minutes, weeks, level, kit, audience, ages, blurb]
   * ages: 'all' or a list ("teen,adult"). audience: team, individual or both.
   */
  const ROWS = [
    // Speed and agility
    ['speed-off-6', 'Off-season speed', 'speed:70,strength:30', 'off', 3, 60, 6, 'any', 'school', 'both', 'all', 'Sprint mechanics and top speed early in the week, strength to back it up.'],
    ['accel-off-6', 'First-step quickness', 'acceleration:70,power:30', 'off', 3, 60, 6, 'any', 'school', 'both', 'all', 'Short sprints, sled-style pushes and jumps for the first 10 yards.'],
    ['agility-pre-4', 'Pre-season agility', 'agility:60,speed:40', 'pre', 3, 45, 4, 'any', 'none', 'team', 'all', 'Cutting, deceleration and reaction drills that carry over to games.'],
    ['speed-strength-8', 'Fast and strong', 'speed:50,strength:50', 'off', 4, 75, 8, 'intermediate', 'gym', 'both', 'teen,adult', 'Two speed days and two lifting days, balanced half and half.'],
    ['speed-field-4', 'Speed with no gym', 'speed:70,agility:30', 'any', 3, 45, 4, 'any', 'none', 'both', 'all', 'Cones and open space only. Sprints, drills and bodyweight power.'],
    ['speed-in-8', 'In-season speed touch', 'speed:60,strength:40', 'in', 2, 40, 8, 'any', 'school', 'team', 'all', 'Short, sharp sprint work and a little lifting that will not leave legs heavy.'],
    ['youth-speed-6', 'Youth speed and coordination', 'speed:50,agility:30,core:20', 'any', 2, 45, 6, 'beginner', 'none', 'team', 'youth,teen', 'Games-style sprint, hop and balance work for younger athletes.'],
    // Strength
    ['strength-off-12', 'Off-season strength', 'strength:100', 'off', 4, 75, 12, 'intermediate', 'gym', 'both', 'teen,adult', 'Accumulation, intensification and peak blocks for bigger maxes.'],
    ['strength-off-8', 'Strength base', 'strength:80,core:20', 'off', 3, 60, 8, 'any', 'school', 'team', 'teen,adult', 'Squat, hinge, push and pull three days a week. Simple and proven.'],
    ['strength-power-8', 'Strength into power', 'strength:60,power:40', 'off', 4, 75, 8, 'intermediate', 'gym', 'both', 'teen,adult', 'Heavy lifts early in the week, fast lifts and jumps later.'],
    ['strength-beginner-6', 'First strength program', 'strength:70,mobility:30', 'any', 3, 45, 6, 'beginner', 'school', 'both', 'teen,adult', 'Learn the main lifts with safe loads and plenty of practice.'],
    ['strength-in-8', 'In-season strength', 'strength:80,prevention:20', 'in', 2, 45, 8, 'any', 'school', 'team', 'teen,adult', 'Two short, heavy-ish lifts a week to hold strength all season.'],
    ['upper-off-6', 'Upper-body strength', 'upper:70,core:30', 'off', 3, 60, 6, 'any', 'gym', 'both', 'teen,adult', 'Pressing, pulling and shoulder health for contact and throwing sports.'],
    ['strength-home-4', 'Strength at home', 'strength:70,core:30', 'any', 3, 45, 4, 'any', 'home', 'individual', 'all', 'Dumbbells and bands only.'],
    // Power and jumping
    ['jump-off-6', 'Jump higher', 'jumping:100', 'off', 3, 60, 6, 'any', 'school', 'both', 'teen,adult', 'Plyometrics plus heavy and fast lower-body lifts.'],
    ['power-pre-6', 'Pre-season power', 'power:60,speed:20,conditioning:20', 'pre', 3, 60, 6, 'any', 'gym', 'team', 'teen,adult', 'Power, speed and conditioning to get game-ready.'],
    ['power-in-8', 'In-season power', 'power:70,mobility:30', 'in', 2, 40, 8, 'any', 'school', 'team', 'teen,adult', 'Low-volume jumps and fast lifts to stay explosive.'],
    ['power-adv-8', 'Advanced power block', 'power:70,strength:30', 'pre', 4, 75, 8, 'advanced', 'gym', 'individual', 'adult', 'Olympic-lift variations, loaded jumps and contrast sets.'],
    ['jump-beginner-4', 'Jumping basics', 'jumping:60,mobility:40', 'any', 2, 40, 4, 'beginner', 'none', 'both', 'all', 'Landing skills first, then hops and bounds. Safe for first-timers.'],
    // Muscle
    ['muscle-off-8', 'Build muscle', 'muscle:100', 'off', 4, 60, 8, 'any', 'gym', 'both', 'teen,adult', 'Upper/lower split with higher reps and more volume.'],
    ['muscle-strength-10', 'Size and strength', 'muscle:50,strength:50', 'off', 4, 75, 10, 'intermediate', 'gym', 'both', 'teen,adult', 'Put on muscle and turn it into strength.'],
    ['muscle-post-4', 'Post-season rebuild', 'muscle:60,mobility:40', 'post', 3, 45, 4, 'any', 'school', 'team', 'teen,adult', 'Easy volume to rebuild what the season wore down.'],
    // Conditioning
    ['cond-pre-6', 'Get in game shape', 'conditioning:70,speed:30', 'pre', 3, 45, 6, 'any', 'none', 'team', 'all', 'Repeat sprints and intervals built for the energy demands of your sport.'],
    ['cond-off-8', 'Aerobic base', 'conditioning:80,mobility:20', 'off', 3, 45, 8, 'any', 'none', 'both', 'all', 'Build the engine that makes everything else recover faster.'],
    ['cond-strength-8', 'Conditioning and strength', 'conditioning:50,strength:50', 'pre', 4, 60, 8, 'any', 'school', 'both', 'teen,adult', 'Lift two days, condition two days.'],
    ['cond-hotel-2', 'Travel conditioning', 'conditioning:60,core:40', 'any', 3, 30, 2, 'any', 'hotel', 'individual', 'all', 'Short sessions with bands or nothing at all, for road trips.'],
    // Mobility, prevention, core
    ['mobility-any-4', 'Mobility reset', 'mobility:100', 'any', 3, 30, 4, 'any', 'none', 'both', 'all', 'Hips, ankles, T-spine and shoulders. Good alongside any other plan.'],
    ['prevention-pre-6', 'Injury-proofing', 'prevention:70,strength:30', 'pre', 3, 45, 6, 'any', 'school', 'team', 'all', 'Hamstring, groin, knee and shoulder work matched to your sport.'],
    ['prevention-in-8', 'In-season prevention', 'prevention:80,core:20', 'in', 2, 30, 8, 'any', 'none', 'team', 'all', 'Short routines that keep athletes on the field all season.'],
    ['core-any-4', 'Core and trunk', 'core:70,mobility:30', 'any', 3, 30, 4, 'any', 'none', 'both', 'all', 'Anti-rotation, bracing and rotational power.'],
    ['mobility-strength-6', 'Move well, lift well', 'mobility:40,strength:60', 'off', 3, 60, 6, 'beginner', 'school', 'both', 'all', 'Mobility built into every lift for athletes who feel stiff.'],
    // Return to play, recovery
    ['return-4', 'Return to play', 'return:100', 'any', 3, 45, 4, 'any', 'school', 'individual', 'all', 'Graded loading after an injury. Use with your trainer’s sign-off.'],
    ['return-speed-4', 'Return to running and sprinting', 'return:60,speed:40', 'any', 3, 45, 4, 'any', 'none', 'individual', 'all', 'Step back up from easy running to full sprints.'],
    ['deload-1', 'Deload week', 'recovery:100', 'any', 3, 30, 1, 'any', 'school', 'both', 'all', 'One easy week to let fitness show up. Drop it between blocks.'],
    ['recovery-post-3', 'Post-season recovery', 'recovery:60,mobility:40', 'post', 2, 30, 3, 'any', 'none', 'team', 'all', 'A few easy, varied weeks after the season before the next build.'],
    // Testing and peaking
    ['testing-8', 'Combine / testing prep', 'testing:70,strength:30', 'pre', 4, 75, 8, 'intermediate', 'gym', 'both', 'teen,adult', 'Sprint, jump and strength work that peaks for testing day.'],
    ['testing-4', 'Testing day tune-up', 'testing:100', 'pre', 3, 45, 4, 'any', 'school', 'team', 'all', 'A short peak before a testing day or showcase.'],
    // All-round and multi-emphasis
    ['general-beginner-6', 'First program', 'general:60,mobility:40', 'any', 3, 45, 6, 'beginner', 'school', 'both', 'all', 'Learn the basics with full-body days. Great for a new team.'],
    ['general-off-8', 'Complete athlete', 'strength:35,speed:35,mobility:30', 'off', 4, 60, 8, 'any', 'school', 'team', 'teen,adult', 'Strength, speed and mobility in one plan.'],
    ['general-home-4', 'Home: dumbbells and bands', 'general:60,conditioning:40', 'any', 3, 45, 4, 'any', 'home', 'individual', 'all', '4 weeks, 3 days, no gym needed.'],
    ['power-speed-in-8', 'In-season speed and power', 'power:50,speed:50', 'in', 2, 40, 8, 'any', 'school', 'team', 'teen,adult', 'Two short sessions that keep athletes fast without soreness.'],
    ['pre-complete-6', 'Pre-season complete', 'power:40,conditioning:30,agility:30', 'pre', 4, 60, 6, 'intermediate', 'school', 'team', 'teen,adult', 'Turn off-season strength into game speed and fitness.'],
    ['off-early-4', 'Off-season start', 'general:50,mobility:30,conditioning:20', 'off', 3, 45, 4, 'any', 'school', 'team', 'all', 'Ease back in for the first month after a break.'],
    ['muscle-upper-6', 'Upper-body size', 'muscle:60,upper:40', 'off', 4, 60, 6, 'intermediate', 'gym', 'individual', 'teen,adult', 'Extra upper-body volume for athletes who need more size up top.'],
    ['youth-all-8', 'Youth athletic development', 'general:40,agility:30,jumping:30', 'any', 2, 45, 8, 'beginner', 'none', 'team', 'youth', 'Fun, varied movement and basic strength for under-13s.'],
    ['teen-strength-8', 'High school strength and speed', 'strength:50,speed:30,prevention:20', 'off', 3, 60, 8, 'beginner', 'school', 'team', 'teen', 'A school weight room plan most high school teams can run.'],
    ['adv-strength-12', 'Advanced strength cycle', 'strength:80,power:20', 'off', 5, 75, 12, 'advanced', 'gym', 'individual', 'adult', 'Five days, higher volume, for experienced lifters.'],
    ['two-day-maint', 'Two-day maintenance', 'strength:50,power:30,mobility:20', 'in', 2, 30, 8, 'any', 'school', 'both', 'all', 'The least you can do to keep what you built.'],
    ['cond-agility-4', 'Conditioning through agility', 'agility:50,conditioning:50', 'pre', 3, 40, 4, 'any', 'none', 'team', 'all', 'Change-of-direction drills run as conditioning.'],
    ['post-active-4', 'Active rest', 'mobility:50,conditioning:30,core:20', 'post', 2, 30, 4, 'any', 'none', 'both', 'all', 'Stay moving, fix what hurts, have some fun.'],
  ];

  function parseEmphases(s) {
    const list = String(s || '')
      .split(',')
      .map((x) => x.split(':'))
      .filter(([k]) => EMPHASES[k])
      .map(([k, w]) => ({ key: k, share: Math.max(0, Number(w) || 0) }));
    return normalizeShares(list);
  }

  // Shares add up to 100 (rounded), at most three emphases, biggest first.
  function normalizeShares(list) {
    const seen = new Set();
    const xs = (list || []).filter((x) => x && EMPHASES[x.key] && !seen.has(x.key) && seen.add(x.key)).slice(0, 3);
    if (!xs.length) return [{ key: 'general', share: 100 }];
    const total = xs.reduce((t, x) => t + (Number(x.share) || 0), 0) || xs.length;
    const out = xs.map((x) => ({ key: x.key, share: Math.round(((Number(x.share) || (total === xs.length ? 1 : 0)) / total) * 100) }));
    const diff = 100 - out.reduce((t, x) => t + x.share, 0);
    out[0].share += diff;
    return out.filter((x) => x.share > 0).sort((a, b) => b.share - a.share);
  }

  const LIBRARY = ROWS.map(([id, name, em, phase, days, minutes, weeks, level, kit, audience, ages, blurb]) => ({
    id, name, emphases: parseEmphases(em), phase, days, minutes, weeks, level, kit, audience,
    ages: ages === 'all' ? ['youth', 'teen', 'adult'] : ages.split(','), blurb, builtIn: true,
  }));

  // A custom entry (a coach's own version, idea 16/17).
  function normalizeEntry(e = {}) {
    const str = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
    return {
      id: str(e.id, 60) || C.uid(),
      name: str(e.name, 80) || 'My plan',
      blurb: str(e.blurb, 300),
      emphases: normalizeShares(Array.isArray(e.emphases) ? e.emphases : parseEmphases(e.emphases)),
      phase: PHASES[e.phase] ? e.phase : 'any',
      days: Math.max(1, Math.min(6, Math.round(Number(e.days) || 3))),
      minutes: Math.max(20, Math.min(120, Math.round(Number(e.minutes) || 60))),
      weeks: Math.max(1, Math.min(16, Math.round(Number(e.weeks) || 6))),
      level: LEVELS[e.level] ? e.level : 'any',
      kit: KIT[e.kit] ? e.kit : 'school',
      audience: ['team', 'individual', 'both'].includes(e.audience) ? e.audience : 'both',
      ages: (Array.isArray(e.ages) ? e.ages : ['youth', 'teen', 'adult']).filter((a) => AGES[a]),
      // A finished program saved with the entry (when the coach edited exercises by hand), else rebuilt each time.
      programId: str(e.programId, 60),
      basedOn: str(e.basedOn, 60),
      folder: str(e.folder, 40),
      tags: (Array.isArray(e.tags) ? e.tags : []).map((t) => str(t, 30)).filter(Boolean).slice(0, 8),
      favorite: !!e.favorite,
      ownerId: e.ownerId ? str(e.ownerId, 60) : null,
      by: str(e.by, 60),
      builtIn: false,
      createdAt: Number(e.createdAt) || Date.now(),
    };
  }

  // Built-in plans plus the team's own (coaches) or the athlete's own (athletes).
  function all(state, { athleteId = null } = {}) {
    const mine = (state.planLibrary || []).map(normalizeEntry).filter((e) => (athleteId ? e.ownerId === athleteId : !e.ownerId));
    const fav = new Set(((state.team && state.team.planFavorites) || []).map(String));
    return [...mine, ...LIBRARY.map((e) => ({ ...e, favorite: fav.has(e.id) }))];
  }
  const byId = (state, id, opts) => all(state, opts).find((e) => e.id === id) || LIBRARY.find((e) => e.id === id) || null;

  // ---------- 13: build and blend ----------

  const kitList = (kit) => (kit === 'none' ? ['none'] : ((BP() && BP().PRESETS[kit]) || { equipment: null }).equipment);
  const phaseFor = (entry, key) => (EMPHASES[key].goal === 'return' ? 'rehab' : entry.phase === 'any' ? 'general' : entry.phase);

  /*
   * build(entry, ctx) -> program. ctx: { sport, position, experience, ageGroup, kit|equipment, peakDate, days, minutes, weeks }
   * ctx values override the entry (the coach's tweaks before using it).
   */
  function build(entry, ctx = {}) {
    const e = { ...entry, ...Object.fromEntries(Object.entries({ days: ctx.days, minutes: ctx.minutes, weeks: ctx.weeks, kit: ctx.kit, phase: ctx.phase }).filter(([, v]) => v != null && v !== '')) };
    const ems = normalizeShares(ctx.emphases || e.emphases);
    const exp = ctx.experience || (e.level !== 'any' ? e.level : 'intermediate');
    const equipment = ctx.equipment || kitList(e.kit);
    const base = { sport: ctx.sport || 'other', position: ctx.position || '', experience: exp, ageGroup: ctx.ageGroup || undefined, daysPerWeek: e.days, minutes: e.minutes, weeks: e.weeks, equipment, avoidAreas: ctx.avoidAreas || [], restrictions: ctx.restrictions || [] };
    const progs = ems.map((x) => {
      const E = EMPHASES[x.key];
      return P.generateProgram({ ...base, goal: E.goal === 'general' && e.phase === 'in' ? 'in-season' : E.goal, focus: E.focus, phase: phaseFor(e, x.key), peakDate: E.peak ? ctx.peakDate || '' : '' });
    });
    const p = progs.length > 1 ? blend(progs, ems.map((x) => x.share), ems.map((x) => x.key)) : progs[0];
    if (ems.some((x) => EMPHASES[x.key].light)) {
      for (const s of p.sessions) {
        for (const b of s.plan.blocks) {
          if (['warmup', 'cooldown', 'mobility'].includes(b.type)) continue;
          for (const i of b.items) {
            i.sets = Math.max(1, Math.round(i.sets * 0.6));
            if (i.loadType === 'pct' && i.loadValue) i.loadValue = Math.min(65, i.loadValue);
            if (i.loadType === 'rpe' && i.loadValue) i.loadValue = Math.min(6, i.loadValue);
          }
        }
      }
      p.progression = { ...p.progression, pctPerWeek: 0, kgPerWeek: 0, rpePerWeek: 0, deloadEvery: 0 };
    }
    p.name = e.name || p.name;
    p.libraryId = entry.id;
    p.emphases = ems;
    const mix = ems.map((x) => `${x.share}% ${EMPHASES[x.key].label.toLowerCase()}`).join(', ');
    p.description = `${ems.length > 1 ? `Mix: ${mix}. ` : ''}${p.description || ''}`.slice(0, 1000);
    p.ownerId = ctx.ownerId || null;
    return p;
  }

  const ORDER = ['speed', 'plyo', 'power', 'strength', 'core', 'conditioning', 'mobility'];
  // Seconds of work and rest for one exercise (same sums as Core.estimateMinutes).
  function cost(i) {
    const work = i.measure === 'sec' ? i.amount : i.measure === 'dist' ? Math.max(5, i.amount / 5) : Math.max(15, i.amount * 4);
    return Math.max(1, (i.sets || 1) * (work * (i.eachSide ? 2 : 1) + (i.restSec || 0)));
  }

  /*
   * blend(programs, shares) -> program
   * Sessions line up by position. Each session keeps the first program's warm-up and cool-down; the work in
   * between is shared out by the shares (counted in work sets), skipping repeats, then put back in the usual order
   * (fast work first, then lifts, then conditioning). Session length stays about the same.
   */
  function blend(progs, shares, keys = []) {
    const base = JSON.parse(JSON.stringify(progs[0]));
    const total = shares.reduce((t, x) => t + x, 0) || 1;
    const w = shares.map((x) => x / total);
    base.sessions.forEach((s, idx) => {
      const pools = progs.map((p, k) => {
        const itemsOf = (ss) => (ss ? ss.plan.blocks.filter((b) => ORDER.includes(b.type)).flatMap((b) => b.items.map((i) => ({ type: b.type, title: b.title, item: JSON.parse(JSON.stringify(i)) }))) : []);
        const xs = itemsOf(p.sessions[idx % p.sessions.length]);
        // The emphasis's own kind of work goes first, so its share is spent on it. If this day of that program has
        // little of it (an upper-body day in a speed plan), it borrows from the program's other days, rotating.
        const want = (EMPHASES[keys[k]] || {}).types || [];
        const own = xs.filter((x) => want.includes(x.type));
        const others = p.sessions.flatMap((ss, j) => (j === idx % p.sessions.length ? [] : itemsOf(ss))).filter((x) => want.includes(x.type));
        const rot = others.length ? [...others.slice(idx % others.length), ...others.slice(0, idx % others.length)] : [];
        // The generator keeps conditioning short to fit lifting days; a conditioning emphasis tops up from the
        // sport's own conditioning list (repeat sprints, tempo runs, intervals) at their usual volume.
        const fill = [];
        if (want.includes('conditioning')) {
          const sport = (p.builtFor && p.builtFor.sport) || 'other';
          const condList = ((S.profile(sport) || {}).cond || []).filter((n) => C.libraryEntry(n) && C.libraryEntry(n).block === 'conditioning' && (!p.equipment || P.meta(n).equipment.every((e) => e === 'none' || e === 'field' || p.equipment.includes(e))));
          const rotList = condList.length ? [...condList.slice(idx % condList.length), ...condList.slice(0, idx % condList.length)] : [];
          for (const n of rotList) fill.push({ type: 'conditioning', title: '', item: C.normalizePlanItem({ name: n, why: 'Conditioning emphasis: matched to the energy demands of the sport.' }, 'conditioning') });
        }
        const list = [...own, ...rot, ...fill, ...xs.filter((x) => !want.includes(x.type))];
        list.aligned = xs;
        return list;
      });
      // Share out by time (not exercise count), so "60% speed" is about 60% of the session's working time.
      const timeOf = (xs) => xs.reduce((t, x) => t + cost(x.item), 0);
      const target = pools.reduce((t, pool, k) => t + timeOf(pool.aligned) * w[k], 0);
      const picked = [];
      const names = new Set();
      pools.forEach((pool, k) => {
        const budget = target * w[k];
        let used = 0;
        for (const x of pool) {
          if (names.has(x.item.name)) continue;
          if (used > 0 && used + cost(x.item) > budget * 1.15) continue;
          if (budget <= 0) break;
          names.add(x.item.name);
          picked.push(x);
          used += cost(x.item);
          if (used >= budget) break;
        }
        // Short on this emphasis's own work? Add sets to the work picked for it (within sensible caps) rather than
        // letting other work fill its share.
        const want = (EMPHASES[keys[k]] || {}).types || [];
        const mine = picked.filter((x) => want.includes(x.type) && pool.includes(x));
        const cap = (x) => (x.type === 'speed' || x.type === 'conditioning' ? 10 : x.type === 'plyo' ? 6 : 5);
        // Work that was cut short to fit the other program's session gets its usual sets back first.
        for (const x of mine) {
          const lib = C.libraryEntry(x.item.name);
          if (lib && lib.defaults && lib.defaults.sets > x.item.sets) x.item.sets = Math.min(cap(x), lib.defaults.sets);
        }
        let own = mine.reduce((t, x) => t + cost(x.item), 0);
        for (let g = 0; g < 40 && mine.length && own < budget * 0.8; g++) {
          const x = mine.filter((y) => y.item.sets < cap(y)).sort((a, b) => a.item.sets - b.item.sets)[0];
          if (!x) break;
          const before = cost(x.item);
          x.item.sets += 1;
          own += cost(x.item) - before;
        }
      });
      const warm = s.plan.blocks.filter((b) => b.type === 'warmup');
      const cool = s.plan.blocks.filter((b) => b.type === 'cooldown');
      const work = ORDER.map((t) => {
        const xs = picked.filter((x) => x.type === t);
        return xs.length ? C.normalizePlanBlock({ type: t, title: xs[0].title || '', items: xs.map((x) => x.item) }) : null;
      }).filter(Boolean);
      s.plan.blocks = [...warm, ...work, ...cool];
      const other = progs.slice(1).map((p) => (p.sessions[idx % p.sessions.length] || {}).plan).filter(Boolean).map((pl) => pl.name);
      if (other.length && !other.every((nm) => nm === s.plan.name)) s.plan.name = `${s.plan.name} + ${other[0].split(' · ')[0]}`.slice(0, 80);
    });
    // Jumps and sprints stay within the limits the generator used for this athlete or team.
    const bf = base.builtFor || {};
    P.capVolume(base.sessions, S.limits({ ageGroup: bf.ageGroup || undefined, experience: bf.experience, phase: base.phase, goal: bf.goal }));
    base.source = 'generator';
    base.id = C.uid();
    return base;
  }

  // ---------- 14: filters ----------

  /*
   * filter(list, f) -> list. f: { q, emphases[], phase, days, maxMinutes, weeks: 'short'|'mid'|'long', level, age, sport, kit, audience, favorites, folder }
   * Emphases match when the plan has all of them. Kit matches plans that need that equipment or less.
   */
  function filter(list, f = {}) {
    const q = String(f.q || '').trim().toLowerCase();
    const fam = f.sport ? ((S.profile(f.sport) || {}).family || '') : '';
    return list.filter((e) => {
      if (q && !`${e.name} ${e.blurb} ${e.emphases.map((x) => EMPHASES[x.key].label).join(' ')} ${(e.tags || []).join(' ')}`.toLowerCase().includes(q)) return false;
      if (f.emphases && f.emphases.length && !f.emphases.every((k) => e.emphases.some((x) => x.key === k))) return false;
      if (f.phase && f.phase !== 'any' && e.phase !== f.phase && e.phase !== 'any') return false;
      if (f.days && Number(f.days) !== e.days) return false;
      if (f.maxMinutes && e.minutes > Number(f.maxMinutes)) return false;
      if (f.weeks === 'short' && e.weeks > 4) return false;
      if (f.weeks === 'mid' && (e.weeks < 5 || e.weeks > 8)) return false;
      if (f.weeks === 'long' && e.weeks < 9) return false;
      if (f.level && f.level !== 'any' && e.level !== 'any' && e.level !== f.level) return false;
      if (f.age && !e.ages.includes(f.age)) return false;
      if (f.kit && KIT_RANK[e.kit] > KIT_RANK[f.kit]) return false;
      if (f.audience && f.audience !== 'both' && e.audience !== 'both' && e.audience !== f.audience) return false;
      if (f.favorites && !e.favorite) return false;
      if (f.folder && e.folder !== f.folder) return false;
      if (fam === 'aquatic' && e.emphases[0] && ['speed', 'acceleration', 'agility'].includes(e.emphases[0].key) && !f.includePoorFit) return false;
      return true;
    });
  }

  // ---------- 15: preview outline ----------

  /*
   * outline(program) -> { weeks: [{ week, deload, sets: { type: n }, time: { type: sec }, total, minutes }], sessions: [{ day, name, minutes, blocks: [label] }], split: { type: % of working time } }
   */
  function outline(p) {
    const weeks = [];
    for (let w = 0; w < p.weeks; w++) {
      const sets = {};
      const time = {};
      let minutes = 0;
      for (const s of p.sessions) {
        const plan = P.progressPlan(s.plan, w, p.progression, p.cycle, { equipment: p.equipment });
        minutes += C.estimateMinutes(plan);
        for (const b of plan.blocks) {
          if (!ORDER.includes(b.type)) continue;
          sets[b.type] = (sets[b.type] || 0) + b.items.reduce((t, i) => t + i.sets, 0);
          time[b.type] = (time[b.type] || 0) + b.items.reduce((t, i) => t + cost(i), 0);
        }
      }
      weeks.push({ week: w + 1, deload: P.weekIsDeload(w, p.progression, p.cycle), sets, time, total: Object.values(sets).reduce((t, x) => t + x, 0), minutes });
    }
    // Share of working time by kind of work, from the first week.
    const first = weeks[0] ? weeks[0].time : {};
    const tot = Object.values(first).reduce((t, x) => t + x, 0) || 1;
    const split = Object.fromEntries(Object.entries(first).map(([k, v]) => [k, Math.round((v / tot) * 100)]));
    return {
      weeks,
      sessions: p.sessions.map((s) => ({ day: s.day, name: s.plan.name, minutes: C.estimateMinutes(s.plan), blocks: s.plan.blocks.filter((b) => ORDER.includes(b.type)).map((b) => `${C.BLOCK_TYPES[b.type].label}: ${b.items.map((i) => i.name).join(', ')}`) })),
      split,
    };
  }

  // ---------- 18: sport fit ----------

  // Which sports a plan suits best, and how it changes for the team's sport.
  function sportFit(entry, sport) {
    const lines = [];
    const prof = sport ? S.profile(sport) : null;
    const keys = entry.emphases.map((x) => x.key);
    if (prof) {
      const label = (C.SPORT_INFO[sport] || {}).label || sport;
      lines.push(`Built for ${label}: exercise choices, sprint distances and conditioning follow its profile${prof.qualities ? ` (${prof.qualities.slice(0, 3).join(', ').toLowerCase()})` : ''}.`);
      if (prof.family === 'aquatic' && keys.some((k) => ['speed', 'acceleration', 'agility'].includes(k))) lines.push('No running or cutting for swimmers: speed work becomes jumps and fast lifts.');
      if (prof.arm && keys.some((k) => ['upper', 'strength', 'power', 'muscle'].includes(k))) lines.push('Arm-care and shoulder work is added for an overhead or throwing sport.');
      if (prof.noPatterns && prof.noPatterns.includes('olympic') && keys.includes('power')) lines.push('Olympic lifts swapped for jumps and throws that suit this sport.');
    }
    const best = Object.entries(S.FAMILIES)
      .map(([id, f]) => ({ id, label: f.label, score: fitScore(keys, f) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3)
      .map((x) => x.label);
    return { lines, best };
  }

  function fitScore(keys, fam) {
    const q = (fam.qualities || []).join(' ').toLowerCase();
    let s = 0;
    for (const k of keys) {
      if (['speed', 'acceleration'].includes(k) && /(sprint|acceleration|speed)/.test(q)) s += 2;
      if (k === 'agility' && /(change of direction|cutting|agility|lateral)/.test(q)) s += 2;
      if (['strength', 'muscle', 'upper'].includes(k) && /(strength|contact|grip)/.test(q)) s += 2;
      if (['power', 'jumping'].includes(k) && /(power|jump|explosive|rotational)/.test(q)) s += 2;
      if (k === 'conditioning' && /(repeat|aerobic|endurance|engine)/.test(q)) s += 2;
      if (['mobility', 'prevention'].includes(k) && /(mobility|resilience|landing|shoulder)/.test(q)) s += 1;
    }
    return s;
  }

  // ---------- 19: recommended for the team ----------

  // Season phase from the season planner, else from the calendar's games.
  function phaseNow(state, today) {
    const TPl = node ? require('./teamplan.js') : root.TeamPlan;
    const s = TPl && TPl.seasonPhaseOn(state, today);
    if (s) return { phase: s.phase, why: `Your season plan says ${PHASES[s.phase].toLowerCase()}.` };
    const games = (state.events || []).filter((e) => ['game', 'meet'].includes(e.type)).map((e) => e.date).sort();
    const near = games.filter((d) => d >= C.addDays(today, -14) && d <= C.addDays(today, 14));
    if (near.length) return { phase: 'in', why: `${near.length} game${near.length === 1 ? '' : 's'} on the calendar within two weeks.` };
    const next = games.find((d) => d > today);
    if (next && C.daysBetween(today, next) <= 42) return { phase: 'pre', why: `First game is ${C.daysBetween(today, next)} days away.` };
    const last = [...games].reverse().find((d) => d < today);
    if (last && C.daysBetween(last, today) <= 30) return { phase: 'post', why: 'The season just ended.' };
    return { phase: 'off', why: games.length ? 'No games for at least six weeks.' : 'No games on the calendar yet, so it looks like the off-season.' };
  }

  // Where the team sits on speed, jump and strength tests (average norm band 0-4), from the latest results.
  function testGaps(state) {
    const T = TP();
    if (!T) return [];
    const GROUPS = { speed: ['dash40', 'dash20', 'split10'], agility: ['proagility'], jumping: ['vertical', 'broad'], strength: ['squat1rm', 'bench1rm', 'dead1rm'] };
    const out = [];
    for (const [key, tests] of Object.entries(GROUPS)) {
      const bands = [];
      for (const a of state.athletes || []) {
        for (const t of tests) {
          const r = (a.tests || []).filter((x) => x.testId === t && x.value > 0).sort((x, y) => (x.date < y.date ? 1 : -1))[0];
          if (!r) continue;
          const n = T.norm(a, t, r.value, { date: r.date });
          if (n && n.band != null) bands.push(n.band);
        }
      }
      if (bands.length >= 2) out.push({ key, avg: +(bands.reduce((s, x) => s + x, 0) / bands.length).toFixed(1), n: bands.length });
    }
    return out.sort((a, b) => a.avg - b.avg);
  }

  /*
   * recommend(state, today, { athleteId, audience }) -> { phase, reasons: [text], picks: [entry] }
   */
  function recommend(state, today, { athleteId = null, audience = 'team', profile = null } = {}) {
    const ph = phaseNow(state, today);
    const reasons = [ph.why];
    const gaps = testGaps(state).filter((g) => g.avg < 2);
    const wanted = new Set(gaps.map((g) => g.key));
    if (gaps.length) reasons.push(`Test results are below average for ${gaps.map((g) => EMPHASES[g.key].label.toLowerCase()).join(' and ')}.`);
    if (profile && Array.isArray(profile.goals)) for (const g of profile.goals) wanted.add(g);
    const list = all(state, { athleteId }).filter((e) => e.builtIn || e.favorite);
    const scored = list
      .map((e) => {
        let s = 0;
        if (e.phase === ph.phase) s += 3;
        else if (e.phase === 'any') s += 1;
        else s -= 3;
        for (const x of e.emphases) if (wanted.has(x.key)) s += 2 * (x.share / 100) + 1;
        if (audience === 'team' && e.audience === 'individual') s -= 2;
        if (audience === 'individual' && e.audience === 'team') s -= 1;
        if (e.favorite) s += 1;
        if (profile && profile.days && e.days === Number(profile.days)) s += 0.5;
        return { e, s };
      })
      .sort((a, b) => b.s - a.s);
    return { phase: ph.phase, reasons, picks: scored.slice(0, 4).map((x) => x.e) };
  }

  // ---------- 20: compare ----------

  function compareSpecs(a, b, pa, pb) {
    const rows = [
      ['Emphasis', mixText(a), mixText(b)],
      ['Season', PHASES[a.phase], PHASES[b.phase]],
      ['Days per week', a.days, b.days],
      ['Minutes per session', a.minutes, b.minutes],
      ['Weeks', a.weeks, b.weeks],
      ['Level', LEVELS[a.level], LEVELS[b.level]],
      ['Equipment', KIT[a.kit], KIT[b.kit]],
    ];
    const cmp = pa && pb && BP() ? BP().compare(pa, pb) : null;
    return { rows, summary: cmp ? cmp.summary : [], days: cmp ? cmp.rows : [] };
  }

  const mixText = (e) => e.emphases.map((x) => `${EMPHASES[x.key].label} ${x.share}%`).join(' · ');

  // The team's main sport: the one the coach picked, else the most common sport on the roster.
  function teamSport(state) {
    if (state.team && state.team.sport) return state.team.sport;
    const n = {};
    for (const a of state.athletes || []) if (a.sport && !(a.id === 'me' && !a.name)) n[a.sport] = (n[a.sport] || 0) + 1;
    return Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0] || 'other';
  }

  const PlanLib = {
    teamSport,
    EMPHASES, PHASES, LEVELS, AGES, KIT, KIT_RANK, LIBRARY,
    parseEmphases, normalizeShares, normalizeEntry, all, byId, build, blend, filter, outline, sportFit, phaseNow, testGaps, recommend, compareSpecs, mixText, kitList,
  };
  if (node) module.exports = PlanLib;
  else root.PlanLib = PlanLib;
})(typeof window !== 'undefined' ? window : globalThis);
