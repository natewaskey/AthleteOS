/*
 * Website samples (Motiq 1.9): a sample week from the real program builder, and the facts shown for each
 * sport (what it asks of the body, common injuries, key tests). Used live on the home page (site/try.js),
 * and at build time by tools/build-site.js to write the sport pages.
 *   SPORTS                 the sports with their own page: [{ id, group }]
 *   build({ sport, position, days, phase, level, age }) -> program from Program.generateProgram
 *   weekHTML(program)      the program's first week as cards (escaped)
 *   facts(sportId)         { label, family, qualities, injuries, focus, energy, positions, tests }
 * Browser: window.SiteSample (needs Core, Sports, Program). Node: require('./sample.js').
 */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const C = () => (node ? require('../src/core.js') : root.Core);
  const S = () => (node ? require('../src/sports.js') : root.Sports);
  const P = () => (node ? require('../src/program.js') : root.Program);

  // The sports grid on the home page; each has a page at /sports/<id>/.
  const SPORTS = [
    ...['football', 'soccer', 'basketball', 'baseball', 'softball', 'volleyball', 'lacrosse', 'ice-hockey', 'field-hockey', 'rugby', 'water-polo'].map((id) => ({ id, group: 'Team sports' })),
    ...['track-field', 'sprints', 'run', 'trail-run', 'swim', 'open-water', 'bike', 'row', 'alpine'].map((id) => ({ id, group: 'Speed, power and endurance' })),
    ...['tennis', 'pickleball', 'golf', 'wrestling', 'boxing', 'martial-arts', 'gymnastics', 'cheer', 'dance', 'climbing', 'surf', 'skate'].map((id) => ({ id, group: 'Skill, court and combat' })),
  ];
  // Friendlier names than the app's activity list where they differ.
  const NAMES = { run: 'Running', 'trail-run': 'Trail running', swim: 'Swimming', 'open-water': 'Open water swimming', bike: 'Cycling', row: 'Rowing', alpine: 'Skiing and snowboarding', 'track-field': 'Track and field', 'martial-arts': 'Martial arts', surf: 'Surfing', skate: 'Skating', 'ice-hockey': 'Ice hockey', 'field-hockey': 'Field hockey', 'water-polo': 'Water polo' };
  const name = (id) => NAMES[id] || C().sportInfo(id).label;

  // Tests worth running for each family of sport (names from the app's testing day).
  const TEST_LABEL = { hopL: 'Single-leg hops (both legs)', lungeL: 'Ankle range (knee to wall)', slrL: 'Hamstring range (straight-leg raise)', hipIRL: 'Hip rotation range', erThrow: 'Shoulder rotation range' };
  const TESTS_BY_FAMILY = {
    collision: ['split10', 'dash40', 'vertical', 'broad', 'proagility', 'hopL'],
    court: ['vertical', 'broad', 'proagility', 'split10', 'hopL', 'lungeL'],
    field: ['split10', 'dash40', 'proagility', 'vertical', 'hopL', 'shuttle300'],
    bat: ['split10', 'dash60', 'vertical', 'broad', 'mbRot', 'erThrow', 'hipIRL'],
    ice: ['split10', 'vertical', 'broad', 'proagility', 'hopL', 'hipIRL'],
    aquatic: ['vertical', 'broad', 'pullups', 'pushups', 'erThrow'],
    run: ['mile', 'split10', 'vertical', 'hopL', 'lungeL'],
    cyclic: ['vertical', 'broad', 'hopL', 'slrL', 'lungeL'],
    sprint: ['split10', 'dash40', 'vertical', 'broad', 'hopL'],
    racket: ['proagility', 'vertical', 'broad', 'hopL', 'erThrow'],
    golf: ['mbRot', 'hipIRL', 'broad', 'vertical', 'slrL'],
    combat: ['vertical', 'broad', 'pullups', 'pushups', 'proagility'],
    acro: ['vertical', 'broad', 'hopL', 'slrL', 'pullups'],
    climb: ['pullups', 'pushups', 'slrL', 'hipIRL'],
    snow: ['vertical', 'broad', 'hopL', 'proagility', 'lungeL'],
    gym: ['squat1rm', 'bench1rm', 'dead1rm', 'pullups', 'vertical'],
    mind: ['slrL', 'lungeL', 'hipIRL'],
  };
  function testName(id) {
    if (TEST_LABEL[id]) return TEST_LABEL[id];
    const t = (C().TESTS || []).find((x) => x.id === id);
    return t ? t.name : id;
  }

  function facts(id) {
    const n = S().needs(id) || {};
    const fam = n.family || 'gym';
    return {
      id,
      label: name(id),
      family: fam,
      energy: n.energy || '',
      movements: n.movements || [],
      qualities: n.qualities || [],
      injuries: n.injuries || [],
      focus: (n.focus || []).filter((f) => !/^[A-Z][a-z ]+:/.test(f)), // position notes are shown with the position
      positions: (S().POSITIONS[id] || []).map((p) => ({ id: p.id, label: p.label })),
      tests: (TESTS_BY_FAMILY[fam] || TESTS_BY_FAMILY.gym).map(testName),
    };
  }

  const PHASES = { off: 'off-season', pre: 'pre-season', in: 'in-season' };
  function build({ sport = 'soccer', position = '', days = 3, phase = 'off', level = 'intermediate', age = 16 } = {}) {
    return P().generateProgram({
      goal: phase === 'in' ? 'in-season' : phase === 'pre' ? 'power' : 'strength',
      phase,
      sport,
      position: position || undefined,
      daysPerWeek: Math.max(2, Math.min(5, Number(days) || 3)),
      minutes: 60,
      weeks: 6,
      experience: level,
      age,
    });
  }

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const BLOCK = { warmup: 'Warm-up', speed: 'Speed', plyo: 'Jumps', power: 'Power', strength: 'Strength', core: 'Core', conditioning: 'Conditioning', prevention: 'Injury prevention', mobility: 'Mobility', cooldown: 'Cool-down', skill: 'Skill', accessory: 'Accessory' };

  function amount(i) {
    const a = Number(i.amount);
    if (i.measure === 'dist') return a >= 400 ? `${Math.round(a)} m` : `${Math.round(a / 0.9144)} yd`;
    if (i.measure === 'sec') return a >= 120 ? `${Math.round(a / 60)} min` : `${Math.round(a)} s`;
    if (i.measure === 'min') return `${Math.round(a)} min`;
    return String(Math.round(a || i.reps || 0));
  }
  function prescription(i) {
    const one = (!i.measure || i.measure === 'reps') && Number(i.amount) === 1;
    let s = one ? `${i.sets} rep${i.sets === 1 ? '' : 's'}${i.eachSide ? ' each way' : ''}` : `${i.sets > 1 ? i.sets + ' × ' : ''}${amount(i)}${i.eachSide ? ' each side' : ''}`;
    if (i.loadType === 'pct' && i.loadValue) s += ` · ${Math.round(i.loadValue)}% of max`;
    else if (i.loadType === 'rpe' && i.loadValue) s += ` · effort ${i.loadValue}/10`;
    return s;
  }

  // First week of the program as day cards: the main work, with the warm-up and cool-down folded away.
  function weekHTML(prog) {
    return `<div class="week">${prog.sessions
      .map((s) => {
        const main = s.plan.blocks.filter((b) => !['warmup', 'cooldown'].includes(b.type) && b.items.length);
        const extra = s.plan.blocks.filter((b) => ['warmup', 'cooldown'].includes(b.type) && b.items.length);
        return `<article class="day card"><header><b>${DAYS[s.day % 7]}</b><span>${esc(s.plan.name.replace(/\s*·.*$/, ''))}</span></header>
          ${main.map((b) => `<div class="blk"><h4>${esc(BLOCK[b.type] || b.type)}</h4><ul>${b.items.map((i) => `<li title="${esc(i.why || '')}"><span>${esc(i.name)}</span><em>${esc(prescription(i))}</em></li>`).join('')}</ul></div>`).join('')}
          ${extra.length ? `<p class="extra">${extra.map((b) => `${esc(BLOCK[b.type])}: ${b.items.length} exercises`).join(' · ')}</p>` : ''}</article>`;
      })
      .join('')}</div>`;
  }

  const SiteSample = { SPORTS, NAMES, name, facts, build, weekHTML, prescription, TESTS_BY_FAMILY, PHASES };
  if (node) module.exports = SiteSample;
  else root.SiteSample = SiteSample;
})(typeof window !== 'undefined' ? window : globalThis);
