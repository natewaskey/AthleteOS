/*
 * Team plans (Motiq 1.8, ideas 1-11). One plan for a whole team, kept live: the coach edits it once and
 * every athlete's upcoming sessions follow. Pure logic, no DOM; screens are in teamplan-ui.js.
 *   1  sync() / syncAll()    regenerate athletes' upcoming sessions when the plan, its program or the roster changes
 *   2  tracks                group tracks: a shared core plus extra blocks per group, or the group's own program
 *   3  scaleFor()            per-athlete scaling: injuries, equipment, level, age limits, mini-survey answers
 *   4  moves                 move one day's session for the whole team (or one track) to another day
 *   5  games                 sessions move off game days and taper around them, from the team calendar
 *   6  weightRoom()          today's session as a table: every athlete's sets, reps and load
 *   7  dashboard()           done today, completion, effort, most skipped and swapped exercises, records
 *   8  late joiners          an athlete added mid-plan starts this week with a lighter on-ramp week
 *   9  diffPrograms()        one short change note when the coach changes the plan
 *   10 owners                which staff member owns each kind of block
 *   11 seasons               a year of phases; library plans chained back to back into team plans
 * Sessions an athlete has started, logged or skipped, and ones edited by hand for one athlete, are never replaced.
 * Browser: window.TeamPlan. Node: require('./teamplan.js').
 */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const C = node ? require('./core.js') : root.Core;
  const P = node ? require('./program.js') : root.Program;
  const S = node ? require('./sports.js') : root.Sports;
  const BP = () => (node ? require('./builder-plus.js') : root.BuilderPlus);
  const FB = () => (node ? require('./feedback.js') : root.Feedback);

  const isoRe = /^\d{4}-\d{2}-\d{2}$/;
  const WORK = ['speed', 'plyo', 'power', 'strength', 'core', 'conditioning', 'mobility'];
  const OWNABLE = ['speed', 'plyo', 'power', 'strength', 'core', 'conditioning', 'mobility', 'warmup', 'cooldown'];
  const str = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
  const strs = (v, n = 40, max = 60) => (Array.isArray(v) ? [...new Set(v.map((x) => str(x, n)).filter(Boolean))].slice(0, max) : []);
  const clone = (x) => JSON.parse(JSON.stringify(x));

  // FNV-1a, enough to tell whether something changed.
  function hash(s) {
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(36) + ':' + s.length;
  }

  // ---------- model ----------

  // Extra emphasis a group can add on top of the shared core (idea 2). Each becomes one short block a session.
  const EXTRAS = {
    speed: { label: 'Extra speed', goal: 'speed', focus: ['speed'], take: ['speed'] },
    agility: { label: 'Extra agility', goal: 'speed', focus: ['agility'], take: ['speed'] },
    power: { label: 'Extra power', goal: 'power', focus: ['plyo'], take: ['plyo', 'power'] },
    strength: { label: 'Extra strength', goal: 'strength', focus: [], take: ['strength'] },
    upper: { label: 'Extra upper body', goal: 'strength', focus: ['upper'], take: ['strength'] },
    core: { label: 'Extra core', goal: 'general', focus: ['core'], take: ['core'] },
    conditioning: { label: 'Extra conditioning', goal: 'endurance', focus: ['conditioning'], take: ['conditioning'] },
    mobility: { label: 'Extra mobility', goal: 'general', focus: ['mobility'], take: ['mobility', 'cooldown'] },
  };

  function normalizeTrack(t = {}) {
    return {
      id: str(t.id, 40) || C.uid(),
      name: str(t.name, 40) || 'Group',
      groups: strs(t.groups),
      athleteIds: strs(t.athleteIds, 60, 200),
      mode: t.mode === 'own' ? 'own' : 'add',
      emphasis: EXTRAS[t.emphasis] ? t.emphasis : '',
      // Extra blocks added to the core: [{ day, block }] (mode 'add').
      extras: (Array.isArray(t.extras) ? t.extras : []).filter((x) => x && x.block).slice(0, 14).map((x) => ({ day: Math.max(0, Math.min(6, Math.round(Number(x.day) || 0))), block: clone(x.block) })),
      programId: t.mode === 'own' ? str(t.programId, 60) : '',
    };
  }

  function normalizeChange(c = {}) {
    return { at: Number(c.at) || Date.now(), by: str(c.by, 60), text: strs(c.text, 160, 12), note: str(c.note, 300), sent: !!c.sent };
  }

  function normalizeTeamPlan(p = {}) {
    const a = p.audience || {};
    const o = p.options || {};
    const owners = {};
    for (const [k, v] of Object.entries(p.owners || {})) if (OWNABLE.includes(k) && v) owners[k] = str(v, 60);
    const joined = {};
    for (const [k, v] of Object.entries(p.joined || {})) if (isoRe.test(v)) joined[str(k, 60)] = v;
    return {
      id: str(p.id, 60) || C.uid(),
      name: str(p.name, 80) || 'Team plan',
      programId: str(p.programId, 60),
      start: isoRe.test(p.start || '') ? p.start : C.toISODate(new Date()),
      status: ['active', 'paused', 'archived'].includes(p.status) ? p.status : 'active',
      audience: { all: a.all !== false && !strs(a.groups).length && !strs(a.athleteIds, 60, 200).length, groups: strs(a.groups), athleteIds: strs(a.athleteIds, 60, 200) },
      tracks: (Array.isArray(p.tracks) ? p.tracks : []).slice(0, 12).map(normalizeTrack),
      options: { fit: o.fit !== false, games: o.games !== false, onRamp: o.onRamp !== false, ageCap: o.ageCap !== false, balance: !!o.balance, asym: !!o.asym, miniSurvey: !!o.miniSurvey },
      moves: (Array.isArray(p.moves) ? p.moves : []).filter((m) => m && isoRe.test(m.from || '') && (m.to === '' || isoRe.test(m.to || ''))).slice(-200).map((m) => ({ from: m.from, to: m.to, trackId: str(m.trackId, 40) })),
      owners,
      joined,
      note: str(p.note, 300),
      changes: (Array.isArray(p.changes) ? p.changes : []).slice(-40).map(normalizeChange),
      published: p.published && typeof p.published === 'object' ? clone(p.published) : null,
      syncHash: str(p.syncHash, 40),
      seasonId: str(p.seasonId, 60),
      libraryId: str(p.libraryId, 60),
      createdBy: str(p.createdBy, 60),
      createdAt: Number(p.createdAt) || Date.now(),
      updatedAt: Number(p.updatedAt) || Date.now(),
    };
  }

  const SEASON_PHASES = { off: 'Off-season', pre: 'Pre-season', in: 'In-season', post: 'Post-season' };

  function normalizeSeason(s = {}) {
    return {
      id: str(s.id, 60) || C.uid(),
      name: str(s.name, 80) || 'Season plan',
      phases: (Array.isArray(s.phases) ? s.phases : []).slice(0, 12).map((ph) => ({
        id: str(ph.id, 40) || C.uid(),
        phase: SEASON_PHASES[ph.phase] ? ph.phase : 'off',
        start: isoRe.test(ph.start || '') ? ph.start : C.toISODate(new Date()),
        end: isoRe.test(ph.end || '') ? ph.end : C.toISODate(new Date()),
        // Library entries (planlib ids) or saved program ids, run back to back.
        entries: strs(ph.entries, 60, 8),
      })),
      audience: s.audience && typeof s.audience === 'object' ? { all: s.audience.all !== false, groups: strs(s.audience.groups), athleteIds: strs(s.audience.athleteIds, 60, 200) } : { all: true, groups: [], athleteIds: [] },
      planIds: strs(s.planIds, 60, 40),
      createdAt: Number(s.createdAt) || Date.now(),
    };
  }

  // Mini-survey answers (idea 22) and saved survey profiles (idea 26). One record per athlete per plan.
  function normalizeAnswer(x = {}) {
    return {
      id: str(x.id, 120) || C.uid(),
      athleteId: str(x.athleteId, 60),
      planId: str(x.planId, 60),
      kind: x.kind === 'profile' ? 'profile' : 'mini',
      experience: ['beginner', 'intermediate', 'advanced'].includes(x.experience) ? x.experience : '',
      equipment: ['gym', 'school', 'home', 'hotel', 'none'].includes(x.equipment) ? x.equipment : '',
      areas: strs(x.areas, 30, 12).filter((a) => C.BODY_AREA_LABEL[a]),
      answers: x.answers && typeof x.answers === 'object' ? clone(x.answers) : null,
      at: Number(x.at) || Date.now(),
    };
  }

  // ---------- who's in it ----------

  const inGroups = (a, groups) => groups.some((g) => (a.groups || []).includes(g));

  function inAudience(a, aud) {
    if (!aud || aud.all) return true;
    return aud.athleteIds.includes(a.id) || inGroups(a, aud.groups);
  }

  // [{ athleteId, trackId }] — an athlete goes in the first track that lists them or one of their groups; else the core ('').
  function members(state, plan) {
    const out = [];
    for (const a of state.athletes || []) {
      if (!a || !a.id || (a.id === 'me' && !a.name)) continue;
      if (!inAudience(a, plan.audience)) continue;
      const t = plan.tracks.find((x) => x.athleteIds.includes(a.id)) || plan.tracks.find((x) => inGroups(a, x.groups));
      out.push({ athleteId: a.id, trackId: t ? t.id : '' });
    }
    return out;
  }

  const programOf = (state, id) => (id ? (state.programs || []).find((p) => p.id === id) || null : null);

  // The program a track follows: the core with its extra blocks, or the track's own program.
  function trackProgram(state, plan, track) {
    const core = programOf(state, plan.programId);
    if (!track) return core;
    if (track.mode === 'own') return programOf(state, track.programId) || core;
    if (!core) return null;
    if (!track.extras.length) return core;
    const p = clone(core);
    for (const x of track.extras) {
      const s = p.sessions.find((y) => y.day === x.day);
      if (!s) continue;
      const blk = C.normalizePlanBlock({ ...clone(x.block), id: undefined, items: (x.block.items || []).map((i) => ({ ...i, id: undefined })) });
      blk.title = blk.title || (EXTRAS[track.emphasis] ? EXTRAS[track.emphasis].label : 'Group work') + ` (${track.name})`;
      // Before the cool-down, so it is still done warm.
      const k = s.plan.blocks.findIndex((b) => b.type === 'cooldown');
      if (k >= 0) s.plan.blocks.splice(k, 0, blk);
      else s.plan.blocks.push(blk);
    }
    return p;
  }

  /*
   * buildExtras(core, emphasis, ctx) -> [{ day, block }]
   * One short block per training day for a group's extra emphasis, built by the generator for the same sport.
   */
  function buildExtras(core, emphasis, ctx = {}) {
    const E = EXTRAS[emphasis];
    if (!E || !core) return [];
    const gen = P.generateProgram({ goal: E.goal, focus: E.focus, sport: ctx.sport || 'other', position: ctx.position || '', experience: ctx.experience || 'intermediate', daysPerWeek: Math.max(1, core.sessions.length), minutes: 30, weeks: core.weeks, equipment: core.equipment || ctx.equipment, phase: core.phase });
    const used = new Set(core.sessions.flatMap((s) => s.plan.blocks.flatMap((b) => b.items.map((i) => i.name))));
    const out = [];
    core.sessions.forEach((s, idx) => {
      const g = gen.sessions[idx % gen.sessions.length];
      if (!g) return;
      const items = g.plan.blocks.filter((b) => E.take.includes(b.type)).flatMap((b) => b.items.map((i) => ({ ...i, _type: b.type }))).filter((i) => !used.has(i.name)).slice(0, emphasis === 'mobility' ? 3 : 2);
      if (!items.length) return;
      const type = items[0]._type === 'cooldown' ? 'mobility' : items[0]._type;
      out.push({ day: s.day, block: { type, title: E.label, items: items.map(({ _type, ...i }) => i) } });
    });
    return out;
  }

  // ---------- per-athlete scaling (idea 3) ----------

  const workOf = (plan) => plan.blocks.filter((b) => WORK.includes(b.type));
  // What a coach could change by hand on one athlete's copy. Form-check drills and held weights are left out
  // (they come and go on their own), as are warm-ups and cool-downs.
  function workHash(plan) {
    return hash(JSON.stringify(workOf(plan).map((b) => [b.type, b.items.filter((i) => !i.formFix).map((i) => [i.name, i.sets, i.measure, i.amount, i.loadType, i.loadValue])])));
  }

  const PRESET_KIT = () => (BP() && BP().PRESETS) || {};

  function lighten(plan, { sets = 1, pct = 0.9 } = {}) {
    for (const b of workOf(plan)) {
      for (const i of b.items) {
        if (i.sets > 1) i.sets = Math.max(1, i.sets - sets);
        if (i.loadType === 'pct' && i.loadValue) i.loadValue = Math.round(i.loadValue * pct * 2) / 2;
        if (i.loadType === 'rpe' && i.loadValue) i.loadValue = Math.max(5, i.loadValue - 1);
        if (i.loadType === 'weight' && i.loadValue) i.loadValue = Math.round(i.loadValue * pct * 10) / 10;
      }
    }
  }

  /*
   * scaleFor(state, athlete, list, ctx) -> [change text]
   * ctx: { plan, program, today, answer }. Edits the athlete's new sessions in place.
   */
  function scaleFor(state, athlete, list, { plan, program, today, answer = null } = {}) {
    const changes = [];
    const o = plan.options;
    // Mini-survey answers: equipment, experience and sore or injured areas.
    const extraInj = answer ? answer.areas.map((area) => P.normalizeInjury({ athleteId: athlete.id, area, label: `${C.BODY_AREA_LABEL[area]} (from their quick survey)` })) : [];
    const kit = answer && answer.equipment ? (answer.equipment === 'none' ? [] : (PRESET_KIT()[answer.equipment] || {}).equipment) : undefined;
    if (o.fit && BP()) {
      const injuries = [...P.activeInjuries(state, athlete.id), ...extraInj];
      const ch = BP().fitToAthlete(list, athlete, { injuries, equipment: kit, experience: (answer && answer.experience) || null });
      changes.push(...ch);
    }
    // Age and level limits on jumps and sprints, week by week.
    if (o.ageCap) {
      const age = C.ageOn ? C.ageOn(athlete, today) : null;
      const exp = (answer && answer.experience) || (BP() && BP().LEVEL_OF[athlete.level]) || 'intermediate';
      const built = (program && program.builtFor) || {};
      const lim = S.limits({ age, ageGroup: age ? undefined : built.ageGroup || undefined, experience: exp, phase: program ? program.phase : 'general', goal: built.goal });
      const byWeek = {};
      for (const x of list) (byWeek[C.startOfWeek(x.date)] = byWeek[C.startOfWeek(x.date)] || []).push(x);
      let capped = false;
      for (const wk of Object.values(byWeek)) {
        const before = JSON.stringify(wk.map((x) => x.plan));
        P.capVolume(wk, lim);
        if (JSON.stringify(wk.map((x) => x.plan)) !== before) capped = true;
      }
      if (capped) {
        changes.push(`Jumps and sprints kept under the ${lim.ageGroup === 'adult' ? exp : S.AGE_LABEL ? (S.AGE_LABEL[lim.ageGroup] || lim.ageGroup).toLowerCase() : lim.ageGroup} limits`);
        for (const x of list) x.fitted = [...new Set([...(x.fitted || []), changes[changes.length - 1]])].slice(0, 12);
      }
    }
    return [...new Set(changes)];
  }

  // ---------- sync (ideas 1, 4, 5, 8) ----------

  const isLocked = (x, today) => x.status !== 'assigned' || !!x.startedAt || Object.keys(x.progress || {}).length > 0 || !!x.adjusted || x.date < today;
  // Changed by hand for one athlete after it was made (not by the athlete's own lighter/heavier choice).
  const isCustom = (x) => !!x.genHash && workHash(x.plan) !== x.genHash && !x.feedbackApplied;

  // Everything that decides what the athletes get. When it changes, the plan is synced again.
  function planKey(state, plan) {
    const progs = [plan.programId, ...plan.tracks.map((t) => t.programId)].filter(Boolean).map((id) => programOf(state, id));
    const roster = members(state, plan).map((m) => m.athleteId + '>' + m.trackId).join(',');
    const answers = (state.planAnswers || []).filter((x) => x.planId === plan.id).map((x) => x.id + x.at).join(',');
    return hash(JSON.stringify([progs, plan.tracks, plan.audience, plan.options, plan.moves, plan.start, plan.status, roster, answers]));
  }

  /*
   * sync(state, plan, today, { athleteById, extra }) -> { added, removed, kept, custom, members, joined: [ids], fitted }
   * Upcoming sessions nobody has touched are rebuilt from the plan. extra(list) lets the browser add balance and
   * weak-side work (balance.js, asymmetry.js) to the new sessions.
   */
  function sync(state, plan, today, { athleteById = null, extra = null } = {}) {
    const byId = athleteById || ((id) => (state.athletes || []).find((a) => a.id === id) || null);
    const res = { added: 0, removed: 0, kept: 0, custom: 0, members: 0, joined: [], fitted: 0 };
    state.assignments = state.assignments || [];
    const mem = plan.status === 'active' ? members(state, plan) : [];
    const memIds = new Set(mem.map((m) => m.athleteId));
    res.members = mem.length;
    // Drop upcoming, untouched sessions (and everything upcoming for athletes no longer in the plan).
    const feedback = {};
    const keepSlots = new Set();
    state.assignments = state.assignments.filter((x) => {
      if (x.teamPlanId !== plan.id) return true;
      if (isLocked(x, today)) {
        keepSlots.add(x.athleteId + '|' + x.slot);
        res.kept++;
        return true;
      }
      if (memIds.has(x.athleteId) && isCustom(x)) {
        keepSlots.add(x.athleteId + '|' + x.slot);
        res.custom++;
        return true;
      }
      if (x.feedbackApplied && memIds.has(x.athleteId)) feedback[x.athleteId] = x.feedbackApplied.kind;
      res.removed++;
      return false;
    });
    if (plan.status !== 'active') return res;
    const from = plan.start > today ? plan.start : today;
    // Late joiners (idea 8): first time in the plan after it started.
    // Everyone there at the first sync started with the plan, even if the coach set it up a few days late.
    const first = !plan.published && !Object.keys(plan.joined).length;
    for (const m of mem) {
      if (!plan.joined[m.athleteId]) {
        plan.joined[m.athleteId] = first ? plan.start : from;
        if (!first && from > plan.start) res.joined.push(m.athleteId);
      }
    }
    const answers = {};
    for (const x of state.planAnswers || []) if (x.planId === plan.id && x.kind === 'mini') answers[x.athleteId] = normalizeAnswer(x);
    const tracks = [{ id: '' }, ...plan.tracks];
    const fresh = [];
    for (const t of tracks) {
      const ids = mem.filter((m) => m.trackId === t.id).map((m) => m.athleteId);
      if (!ids.length) continue;
      const prog = trackProgram(state, plan, t.id ? t : null);
      if (!prog) continue;
      const list = P.expandProgram(prog, plan.start, ids, { coachNote: plan.note });
      for (const x of list) {
        x.slot = `${x.week}:${C.daysBetween(C.startOfWeek(x.date), x.date)}`;
        x.teamPlanId = plan.id;
        x.trackId = t.id;
        x.programId = prog.id;
        // Moves for the whole team or this track (idea 4); an empty "to" cancels that day.
        const mv = [...plan.moves].reverse().find((m) => m.from === x.date && (!m.trackId || m.trackId === t.id));
        if (mv) {
          if (!mv.to) continue;
          x.date = mv.to;
          x.coachNote = (x.coachNote ? x.coachNote + ' · ' : '') + 'Moved by your coach';
        }
        if (x.date < from || x.date < (plan.joined[x.athleteId] || from)) continue;
        if (keepSlots.has(x.athleteId + '|' + x.slot)) continue;
        fresh.push(x);
      }
    }
    // On-ramp week for late joiners.
    if (plan.options.onRamp) {
      for (const x of fresh) {
        const j = plan.joined[x.athleteId];
        if (j && j > plan.start && x.date < C.addDays(j, 7)) {
          lighten(x.plan, { sets: 1, pct: 0.88 });
          x.onRamp = true;
          x.coachNote = (x.coachNote ? x.coachNote + ' · ' : '') + 'On-ramp week: a little lighter while you catch up';
        }
      }
    }
    // Per-athlete scaling.
    const byAthlete = {};
    for (const x of fresh) (byAthlete[x.athleteId] = byAthlete[x.athleteId] || []).push(x);
    for (const [id, list] of Object.entries(byAthlete)) {
      const a = byId(id);
      if (!a) continue;
      const prog = programOf(state, list[0].programId) || programOf(state, plan.programId);
      const ch = scaleFor(state, a, list, { plan, program: prog, today, answer: answers[id] || null });
      if (ch.length) res.fitted++;
    }
    if (plan.options.games && BP()) BP().aroundGames(state, fresh, byId);
    if (extra) extra(fresh, plan);
    // An athlete's own "make it lighter / heavier" choice carries over to the rebuilt sessions.
    for (const [id, kind] of Object.entries(feedback)) {
      const F = FB();
      if (!F || !F.applyTrend) continue;
      const tmp = { assignments: fresh.filter((x) => x.athleteId === id) };
      F.applyTrend(tmp, id, kind, from);
    }
    for (const x of fresh) x.genHash = workHash(x.plan);
    state.assignments.push(...fresh.map((x) => C.normalizeAssignment(x)));
    res.added = fresh.length;
    return res;
  }

  // ---------- change notes (idea 9) ----------

  const DAY = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

  // A small copy of a program to compare against later.
  function compact(p) {
    if (!p) return null;
    return { name: p.name, weeks: p.weeks, sessions: p.sessions.map((s) => ({ day: s.day, name: s.plan.name, items: workOf(s.plan).flatMap((b) => b.items.map((i) => [i.name, i.sets, i.amount, i.loadType === 'pct' ? i.loadValue : null])) })) };
  }

  /*
   * diffPrograms(before, after) -> [short lines] in plain words, most useful first. before/after: compact() copies.
   */
  function diffPrograms(a, b) {
    if (!a || !b) return [];
    const out = [];
    if (a.weeks !== b.weeks) out.push(`Plan is now ${b.weeks} weeks (was ${a.weeks})`);
    const used = new Set();
    for (const s of b.sessions) {
      // Match a session by name first (to spot day moves), then by day.
      const same = a.sessions.find((x, i) => !used.has(i) && x.name === s.name) || a.sessions.find((x, i) => !used.has(i) && x.day === s.day);
      if (!same) {
        out.push(`New session on ${DAY[s.day]}: ${s.name}`);
        continue;
      }
      used.add(a.sessions.indexOf(same));
      if (same.day !== s.day) out.push(`${s.name} moved from ${DAY[same.day]} to ${DAY[s.day]}`);
      const before = new Map(same.items.map((i) => [i[0], i]));
      const after = new Map(s.items.map((i) => [i[0], i]));
      const added = s.items.filter((i) => !before.has(i[0])).map((i) => i[0]);
      const gone = same.items.filter((i) => !after.has(i[0])).map((i) => i[0]);
      if (added.length === 1 && gone.length === 1) out.push(`${DAY[s.day]}: ${gone[0]} swapped for ${added[0]}`);
      else {
        if (added.length) out.push(`${DAY[s.day]}: added ${added.slice(0, 3).join(', ')}${added.length > 3 ? ` and ${added.length - 3} more` : ''}`);
        if (gone.length) out.push(`${DAY[s.day]}: removed ${gone.slice(0, 3).join(', ')}${gone.length > 3 ? ` and ${gone.length - 3} more` : ''}`);
      }
      for (const [n, i] of after) {
        const j = before.get(n);
        if (!j) continue;
        if (j[1] !== i[1]) out.push(`${n}: ${i[1]} sets (was ${j[1]})`);
        else if (j[2] !== i[2]) out.push(`${n}: ${i[2]} per set (was ${j[2]})`);
        else if (j[3] != null && i[3] != null && j[3] !== i[3]) out.push(`${n}: ${i[3]}% (was ${j[3]}%)`);
      }
    }
    a.sessions.forEach((x, i) => {
      if (!used.has(i)) out.push(`${DAY[x.day]} session (${x.name}) removed`);
    });
    return out.slice(0, 10);
  }

  // Short note for a move on the team board.
  function moveNote(m, trackName) {
    const d = (iso) => DAY[C.daysBetween(C.startOfWeek(iso), iso)];
    return m.to ? `${trackName ? trackName + ': ' : ''}${d(m.from)} ${m.from.slice(5)} session moved to ${d(m.to)} ${m.to.slice(5)}` : `${trackName ? trackName + ': ' : ''}${d(m.from)} ${m.from.slice(5)} session cancelled`;
  }

  /*
   * syncAll(state, today, { by, athleteById, extra }) -> [{ plan, res, changes }]
   * Coach devices only. Plans whose program, tracks, roster or answers changed since the last sync are synced;
   * program edits go in the change log as one short note.
   */
  function syncAll(state, today, opts = {}) {
    const out = [];
    state.teamPlans = state.teamPlans || [];
    // Normalized in place, so screens holding a plan keep the same object.
    for (const plan of state.teamPlans) Object.assign(plan, normalizeTeamPlan(plan));
    for (const plan of state.teamPlans) {
      if (plan.status === 'archived') continue;
      const key = planKey(state, plan);
      if (key === plan.syncHash) continue;
      const progNow = { core: compact(programOf(state, plan.programId)) };
      for (const t of plan.tracks) if (t.mode === 'own') progNow[t.id] = compact(programOf(state, t.programId));
      let changes = [];
      if (plan.published) {
        changes = diffPrograms(plan.published.core, progNow.core);
        for (const t of plan.tracks) if (plan.published[t.id] && progNow[t.id]) changes.push(...diffPrograms(plan.published[t.id], progNow[t.id]).map((x) => `${t.name}: ${x}`));
      }
      const res = sync(state, plan, today, opts);
      plan.published = progNow;
      plan.syncHash = planKey(state, plan);
      plan.updatedAt = Date.now();
      if (changes.length) plan.changes.push(normalizeChange({ by: opts.by || '', text: changes.slice(0, 10) }));
      if (res.joined.length) plan.changes.push(normalizeChange({ by: opts.by || '', text: [`${res.joined.length} athlete${res.joined.length === 1 ? '' : 's'} joined mid-plan and started with an on-ramp week`] }));
      out.push({ plan, res, changes });
    }
    return out;
  }

  // Recent change notes an athlete in the plan should see (last 7 days).
  function notesFor(state, athleteId, today) {
    const out = [];
    for (const p of state.teamPlans || []) {
      if (p.status !== 'active') continue;
      if (!(state.assignments || []).some((x) => x.teamPlanId === p.id && x.athleteId === athleteId)) continue;
      for (const c of p.changes || []) if (c.at >= Date.parse(C.addDays(today, -7))) out.push({ plan: p, change: c });
    }
    return out.sort((a, b) => b.change.at - a.change.at).slice(0, 4);
  }

  // ---------- ownership (idea 10) ----------

  /*
   * canEdit(plan, blockType, staff) -> true when the staff member may change that kind of block.
   * Head coaches can change anything; a block with an owner is that owner's; unowned blocks are anyone's.
   */
  function canEdit(plan, blockType, staff) {
    if (!plan || !staff || staff.role === 'head') return true;
    const owner = plan.owners[blockType];
    return !owner || owner === staff.id;
  }

  // ---------- weight room (idea 6) ----------

  /*
   * weightRoom(state, plan, date) -> { date, tracks: [{ trackId, name, columns: [{ name, block }], rows: [{ athlete, asg, cells: [item|null], done }] }] }
   */
  function weightRoom(state, plan, date) {
    const list = (state.assignments || []).filter((x) => x.teamPlanId === plan.id && x.date === date);
    const groups = {};
    for (const x of list) (groups[x.trackId || ''] = groups[x.trackId || ''] || []).push(x);
    const tracks = Object.entries(groups).map(([tid, xs]) => {
      const cols = [];
      const seen = new Set();
      for (const x of xs) for (const b of workOf(x.plan)) for (const i of b.items) if (!seen.has(i.name)) seen.add(i.name), cols.push({ name: i.name, block: b.type });
      const rows = xs
        .map((x) => {
          const a = (state.athletes || []).find((y) => y.id === x.athleteId);
          const items = workOf(x.plan).flatMap((b) => b.items);
          return { athlete: a, asg: x, cells: cols.map((c) => items.find((i) => i.name === c.name) || null), done: x.status === 'completed' };
        })
        .filter((r) => r.athlete)
        .sort((p, q) => String(p.athlete.name).localeCompare(String(q.athlete.name)));
      const t = plan.tracks.find((y) => y.id === tid);
      return { trackId: tid, name: t ? t.name : plan.tracks.length ? 'Everyone else' : 'Everyone', columns: cols, rows };
    });
    return { date, tracks: tracks.sort((a, b) => (a.trackId === '' ? -1 : b.trackId === '' ? 1 : a.name.localeCompare(b.name))) };
  }

  // Next date with sessions on or after a date (for the weight room's default day).
  function nextSessionDate(state, plan, fromISO) {
    const ds = [...new Set((state.assignments || []).filter((x) => x.teamPlanId === plan.id && x.date >= fromISO).map((x) => x.date))].sort();
    return ds[0] || fromISO;
  }

  // ---------- dashboard (idea 7) ----------

  const e1rm = (kg, reps) => (kg > 0 && reps > 0 && reps <= 12 ? kg * (1 + reps / 30) : 0);

  function bestLifts(asgs) {
    const best = {};
    for (const x of asgs) {
      if (x.status !== 'completed') continue;
      for (const b of x.plan.blocks) {
        for (const i of b.items) {
          const p = (x.progress || {})[i.id];
          if (!p) continue;
          for (const s of p.sets || []) {
            const v = e1rm(s.weightKg, s.reps);
            if (v > (best[i.name] || { v: 0 }).v) best[i.name] = { v, kg: s.weightKg, reps: s.reps, date: x.date };
          }
        }
      }
    }
    return best;
  }

  /*
   * dashboard(state, plan, today) -> { members, today: { due, done, started, list }, completion, due, done, rpe, skippedEx, swappedEx, records, byTrack }
   */
  function dashboard(state, plan, today) {
    const all = (state.assignments || []).filter((x) => x.teamPlanId === plan.id);
    const mem = members(state, plan);
    const t = all.filter((x) => x.date === today);
    const due = all.filter((x) => x.date <= today);
    const done = due.filter((x) => x.status === 'completed');
    const week = all.filter((x) => x.status === 'completed' && x.date > C.addDays(today, -7) && x.date <= today && x.result);
    const rpe = week.length ? +(week.reduce((s, x) => s + x.result.rpe, 0) / week.length).toFixed(1) : null;
    const skipped = {}, swapped = {};
    for (const x of done) {
      for (const b of workOf(x.plan)) {
        for (const i of b.items) {
          const p = (x.progress || {})[i.id];
          if (p && p.sets.length && !p.sets.some((s) => s.done)) skipped[i.name] = (skipped[i.name] || 0) + 1;
          if (i.swappedFrom) swapped[i.swappedFrom] = (swapped[i.swappedFrom] || 0) + 1;
        }
      }
    }
    for (const x of due) if (x.status === 'skipped') skipped['Whole session'] = (skipped['Whole session'] || 0) + 1;
    const top = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, n]) => ({ name, n }));
    // Records: best estimated max during the plan beating the best before it started.
    const records = [];
    for (const m of mem) {
      const mine = (state.assignments || []).filter((x) => x.athleteId === m.athleteId);
      const before = bestLifts(mine.filter((x) => x.date < plan.start));
      const during = bestLifts(mine.filter((x) => x.teamPlanId === plan.id));
      for (const [name, b] of Object.entries(during)) {
        const prev = before[name];
        if (!prev || b.v > prev.v * 1.005) records.push({ athleteId: m.athleteId, name, kg: b.kg, reps: b.reps, date: b.date, gainPct: prev ? Math.round((b.v / prev.v - 1) * 100) : null });
      }
    }
    records.sort((a, b) => (a.date < b.date ? 1 : -1));
    const byTrack = [{ id: '', name: plan.tracks.length ? 'Everyone else' : 'Everyone' }, ...plan.tracks].map((tr) => {
      const xs = due.filter((x) => (x.trackId || '') === tr.id);
      return { id: tr.id, name: tr.name, due: xs.length, done: xs.filter((x) => x.status === 'completed').length, members: mem.filter((m) => m.trackId === tr.id).length };
    }).filter((x) => x.members || x.due);
    return {
      members: mem.length,
      today: { due: t.length, done: t.filter((x) => x.status === 'completed').length, started: t.filter((x) => x.status === 'assigned' && x.startedAt).length, list: t },
      due: due.length,
      done: done.length,
      completion: due.length ? Math.round((done.length / due.length) * 100) : null,
      rpe,
      skippedEx: top(skipped),
      swappedEx: top(swapped),
      records: records.slice(0, 12),
      byTrack,
    };
  }

  // The date a session had before any moves (moves are keyed by it): plan start week + its week/day slot.
  function origDate(plan, x) {
    const [w, d] = String(x.slot || '').split(':').map(Number);
    return w ? C.addDays(C.startOfWeek(plan.start), (w - 1) * 7 + (d || 0)) : x.date;
  }

  // Board (idea 4): for each day of a week, the sessions per track (one representative copy each).
  function board(state, plan, mondayISO) {
    const days = Array.from({ length: 7 }, (_, i) => C.addDays(mondayISO, i));
    const tracks = [{ id: '', name: plan.tracks.length ? 'Everyone else' : 'Everyone' }, ...plan.tracks];
    const all = (state.assignments || []).filter((x) => x.teamPlanId === plan.id && x.date >= days[0] && x.date <= days[6]);
    return {
      days,
      lanes: tracks.map((t) => ({
        id: t.id,
        name: t.name,
        cells: days.map((d) => {
          const xs = all.filter((x) => (x.trackId || '') === t.id && x.date === d);
          if (!xs.length) return null;
          return { date: d, orig: origDate(plan, xs[0]), name: xs[0].plan.name, minutes: C.estimateMinutes(xs[0].plan), count: xs.length, done: xs.filter((x) => x.status === 'completed').length, week: xs[0].week };
        }),
      })).filter((l) => l.cells.some(Boolean) || l.id === ''),
    };
  }

  // ---------- seasons (idea 11) ----------

  // The phase a date falls in, from the season plan if there is one.
  function seasonPhaseOn(state, today) {
    for (const s of state.seasonPlans || []) {
      const ph = (s.phases || []).find((x) => x.start <= today && x.end >= today);
      if (ph) return { phase: ph.phase, season: s, entry: ph };
    }
    return null;
  }

  /*
   * chainSeason(state, season, { build, today, by }) -> [teamPlan]
   * build(entryId, { weeks, phase }) -> program (from the library or a saved program). Each phase's plans run back to
   * back from the phase start, each one starting the day after the last one ends, trimmed to fit the phase.
   */
  function chainSeason(state, season, { build, today, by = '' } = {}) {
    const made = [];
    state.programs = state.programs || [];
    state.teamPlans = state.teamPlans || [];
    for (const ph of season.phases) {
      let cursor = C.startOfWeek(ph.start);
      if (cursor < ph.start) cursor = C.addDays(cursor, 7);
      for (const id of ph.entries) {
        const left = Math.floor((C.daysBetween(cursor, ph.end) + 1) / 7);
        if (left < 1) break;
        const prog = build(id, { phase: ph.phase, maxWeeks: left });
        if (!prog) continue;
        prog.weeks = Math.min(prog.weeks, left);
        if (prog.cycle) prog.cycle = P.periodize(prog.weeks);
        prog.ownerId = 'coach';
        state.programs.push(prog);
        const plan = normalizeTeamPlan({ name: `${SEASON_PHASES[ph.phase]}: ${prog.name}`, programId: prog.id, start: cursor < today ? today : cursor, audience: season.audience, seasonId: season.id, libraryId: id, createdBy: by });
        state.teamPlans.push(plan);
        made.push(plan);
        cursor = C.addDays(cursor, prog.weeks * 7);
      }
    }
    season.planIds = [...new Set([...(season.planIds || []), ...made.map((p) => p.id)])];
    return made;
  }

  const TeamPlan = {
    EXTRAS, OWNABLE, SEASON_PHASES, DAY,
    normalizeTeamPlan, normalizeTrack, normalizeSeason, normalizeAnswer, normalizeChange,
    members, inAudience, trackProgram, buildExtras, workHash, lighten, scaleFor,
    sync, syncAll, planKey, compact, diffPrograms, moveNote, notesFor, canEdit,
    weightRoom, nextSessionDate, dashboard, board, origDate, seasonPhaseOn, chainSeason,
  };
  if (node) module.exports = TeamPlan;
  else root.TeamPlan = TeamPlan;
})(typeof window !== 'undefined' ? window : globalThis);
