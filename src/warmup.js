/*
 * Warm-up length the athlete chooses (ideas 13-16). Pure logic, no DOM.
 *   Quick (~5 min): one pulse-raiser, the sport's must-keep prevention items, ramp-up sets of the first lift.
 *   Standard (~10 min): the warm-up the builder made.
 *   Full (~15-20 min): a complete RAMP warm-up (raise, activate and mobilise, potentiate) plus the sport's whole
 *     prevention routine, which counts toward the weekly prevention target (twice a week in the FIFA 11+ trials).
 *
 *   minutes(block) -> warm-up minutes
 *   apply(plan, length, { sport, position, lockPrevention, original }) -> { plan, length, dropped, added, kept, prevention, minutes }
 *       original: the warm-up block as first built (switching back and forth always starts from it)
 *   effective(pref, policy) -> the length used once the coach's minimum is applied
 *   weekPrevention(athlete, today) -> { done, target } full prevention warm-ups this week (Mon-Sun)
 *   standalone(sport, length, { position }) -> a warm-up-only plan (before practice or a game)
 * Browser: window.Warmup. Node: require('./warmup.js').
 */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const C = node ? require('./core.js') : root.Core;
  const S = node ? require('./sports.js') : root.Sports;
  const Prev = () => (node ? require('./prevention.js') : root.Prevention);

  const LENGTHS = {
    quick: { label: 'Quick', minutes: 5, desc: 'About 5 min: get warm, keep the injury-prevention work, ramp up on your first lift.' },
    standard: { label: 'Standard', minutes: 10, desc: 'About 10 min: the warm-up in your plan.' },
    full: { label: 'Full', minutes: 18, desc: 'About 15–20 min: full raise, mobilise and activate, plus your sport\'s whole prevention routine.' },
  };
  const ORDER = ['quick', 'standard', 'full'];
  const RAISE = ['Skipping', 'Jumping jacks', 'Butt kicks', 'High knees'];
  const MOBILISE = ['World\'s greatest stretch', 'Leg swings', 'Inchworm', 'Walking lunge with rotation', 'Lateral lunge walk', 'Spiderman lunge'];
  const ACTIVATE = ['Lateral band walk', 'Glute bridge', 'Mini-band squat', 'Band pull-apart'];
  const POTENTIATE = ['A-skips', 'Pogo hops', 'Strides'];
  const UPPER = /upper/i;

  const isGeneral = (i) => /^Warm-up:/.test(i.why || '') || /^RAMP/.test(i.why || '');
  function minutes(block) {
    if (!block) return 0;
    return C.estimateMinutes({ blocks: [block] }) - 0;
  }
  const lib = (n) => C.libraryEntry(n);

  function effective(pref, policy) {
    const want = ORDER.includes(pref) ? pref : 'standard';
    const min = policy && ORDER.includes(policy.warmupMin) ? policy.warmupMin : 'quick';
    return ORDER.indexOf(want) < ORDER.indexOf(min) ? min : want;
  }

  function apply(plan, length, { sport = 'other', position = '', lockPrevention = true, original = null } = {}) {
    const p = JSON.parse(JSON.stringify(plan));
    const len = LENGTHS[length] ? length : 'standard';
    const wi = p.blocks.findIndex((b) => b.type === 'warmup');
    const base = original ? JSON.parse(JSON.stringify(original)) : wi >= 0 ? JSON.parse(JSON.stringify(p.blocks[wi])) : { type: 'warmup', items: [] };
    const items = base.items || [];
    const general = items.filter(isGeneral);
    const prep = items.filter((i) => !isGeneral(i));
    const upper = UPPER.test(p.name || '');
    const hasPower = p.blocks.some((b) => ['speed', 'plyo', 'power'].includes(b.type));
    const names = new Set(p.blocks.filter((b) => b.type !== 'warmup').flatMap((b) => b.items.map((i) => i.name)));
    const mk = (name, why, extra = {}) => C.normalizePlanItem({ name, why, ...extra }, 'warmup');
    let out = [];
    const added = [];
    let prevention = false;
    const have = new Set(items.map((i) => i.name));
    const add = (list, n, why, extra) => {
      for (const name of list.filter((x) => lib(x) && !have.has(x) && !names.has(x)).slice(0, n)) {
        have.add(name);
        out.push(mk(name, why, extra));
        added.push(name);
      }
    };
    if (len === 'standard') {
      out = [...items];
      // A standard warm-up is about 10 minutes: top up a short one with mobility and activation.
      const pool = [...MOBILISE.filter((x) => !upper || !/lunge|leg/i.test(x)).map((n) => [n, 'Warm-up: move through the ranges the session needs.']), ...(upper ? ['Band pull-apart', 'Wall slide'] : ACTIVATE).map((n) => [n, 'Warm-up: wake up the muscles that stabilise the joints.'])];
      for (const [n, why] of pool) {
        if (minutes({ type: 'warmup', items: out }) >= 10) break;
        add([n], 1, why, { sets: 2 });
      }
    } else if (len === 'quick') {
      const raise = general.find((i) => RAISE.includes(i.name)) || general[0] || (lib('Jumping jacks') ? mk('Jumping jacks', 'Warm-up: raise your heart rate and body temperature.', { sets: 1, measure: 'sec', amount: 60 }) : null);
      out = [raise, ...(lockPrevention ? prep.slice(0, 4) : prep.slice(0, 2))].filter(Boolean);
    } else {
      add(RAISE, general.some((i) => RAISE.includes(i.name)) ? 0 : 1, 'RAMP raise: heart rate and body temperature up.', { sets: 1, measure: 'sec', amount: 90 });
      out.push(...general);
      add(MOBILISE.filter((x) => !upper || !/lunge|leg/i.test(x)), 3 - Math.min(2, general.length), 'RAMP mobilise: move through the ranges the session needs.', { sets: 1 });
      add(upper ? ['Band pull-apart', 'Wall slide'] : ACTIVATE, 2, 'RAMP activate: wake up the muscles that stabilise the joints.', { sets: 1 });
      out.push(...prep);
      // The sport's whole prevention routine (the version tested in the trials).
      const P0 = Prev();
      const prof = S.profile(sport, position);
      for (const rid of prof.routines || []) {
        const r = P0 && P0.ROUTINES[rid];
        if (!r) continue;
        for (const n of r.items) if (lib(n) && !have.has(n) && !names.has(n) && !(upper && ['plyo', 'speed'].includes(lib(n).block))) { have.add(n); out.push(mk(n, `${r.name}: ${r.why}.`, { sets: 1 })); added.push(n); }
        prevention = true;
      }
      if (hasPower && !upper) add(POTENTIATE, 2, 'RAMP potentiate: a few fast efforts so the first sprints and jumps are sharp.', { sets: 2 });
    }
    const outNames = new Set(out.map((i) => i.name));
    const dropped = items.filter((i) => !outNames.has(i.name)).map((i) => i.name);
    const block = { ...base, type: 'warmup', items: out };
    if (wi >= 0) p.blocks[wi] = block;
    else if (out.length) p.blocks.unshift(block);
    // Ramp-up sets on the first main lift (all lengths; short warm-ups lean on them most).
    const first = p.blocks.find((b) => b.type === 'strength');
    const lift = first && first.items[0];
    if (lift && !/Ramp-up/.test(lift.notes || '')) lift.notes = `${lift.notes ? lift.notes + ' ' : ''}Ramp-up: ${len === 'quick' ? '3' : '2'} lighter sets first (about 40%, 60%, 80% of today's weight).`.slice(0, 300);
    const np = C.normalizePlan(p);
    return { plan: np, length: len, dropped, added, kept: prep.map((i) => i.name).filter((n) => outNames.has(n)), prevention: prevention || (len !== 'quick' && prep.length >= 3), minutes: minutes(np.blocks.find((b) => b.type === 'warmup')) };
  }

  function weekPrevention(athlete, todayISO, policy) {
    const start = C.startOfWeek(todayISO);
    const done = ((athlete && athlete.warmupLog) || []).filter((x) => x.date >= start && x.date <= todayISO && x.prevention).length;
    return { done, target: policy && policy.preventionPerWeek != null ? policy.preventionPerWeek : 2 };
  }

  // Warm-up only: before practice or a game (idea 16).
  function standalone(sport, length = 'standard', { position = '' } = {}) {
    const prof = S.profile(sport, position);
    const fam = prof.family;
    const it = (name, why, extra = {}) => (lib(name) ? C.normalizePlanItem({ name, why, sets: 1, ...extra }, 'warmup') : null);
    const items = [
      it('Skipping', 'RAMP raise: heart rate and body temperature up.', { measure: 'sec', amount: 90 }),
      it('World\'s greatest stretch', 'RAMP mobilise.'),
      it('Leg swings', 'RAMP mobilise.'),
      it('Lateral band walk', 'RAMP activate.'),
    ];
    if (prof.arm) items.push(it('Band external rotation', 'Arm care before throwing.'), it('Thrower’s band series', 'Arm care before throwing.'), it('Ball-on-wall circles', 'Shoulder control before throwing.'));
    if (fam === 'bat') items.push(it('90/90 hip switches', 'Hip rotation for the swing.'), it('Med ball scoop toss', 'A few fast rotational throws to wake up the swing.', { sets: 2, amount: 3 }));
    if (prof.decel) items.push(it('Drop landing (stick it)', 'Landing control before cutting and jumping.', { sets: 2 }));
    if (prof.neck) items.push(it('Neck isometrics', 'Neck activation before contact.'));
    if (!prof.noPatterns.includes('sprint')) items.push(it('A-skips', 'RAMP potentiate.'), it('Strides', 'RAMP potentiate: build to fast, relaxed running.', { sets: 3 }));
    let list = items.filter(Boolean);
    if (length === 'quick') list = list.filter((i, k) => k === 0 || !/^RAMP (mobilise|activate)/.test(i.why)).slice(0, 6);
    if (length === 'full') {
      const P0 = Prev();
      const have = new Set(list.map((i) => i.name));
      for (const rid of prof.routines || []) for (const n of ((P0 && P0.ROUTINES[rid]) || { items: [] }).items) if (!have.has(n) && lib(n)) { have.add(n); list.push(it(n, `${P0.ROUTINES[rid].name}.`)); }
      list = list.filter(Boolean);
    }
    const name = `${LENGTHS[length] ? LENGTHS[length].label : 'Standard'} warm-up${fam === 'bat' ? ' · pre-game' : ''}`;
    return C.normalizePlan({ name, logAs: sport, blocks: [{ type: 'warmup', items: list }] });
  }

  const api = { LENGTHS, ORDER, minutes, apply, effective, weekPrevention, standalone, isGeneral };
  if (node) module.exports = api;
  else root.Warmup = api;
})(typeof window !== 'undefined' ? window : globalThis);
