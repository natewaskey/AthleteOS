/*
 * Sport relevance: how much an exercise matters for a given sport (and position), separate from its research
 * grade. Bench press can be graded A for building strength and still be Low priority for a distance runner.
 *   forSport(name, sport, position) -> { level: 'high' | 'medium' | 'low', label, why }
 *   table(name) -> [{ sport, label, level }] for every sport family (the "Which sports?" list)
 * Built from the sport profiles in sports.js (what each sport needs) and the exercise's family in evidence.js.
 * Browser: window.Relevance. Node: require('./relevance.js').
 */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const Sports = node ? require('./sports.js') : root.Sports;
  const E = node ? require('./evidence.js') : root.Evidence;
  const Core = () => (node ? require('./core.js') : root.Core);

  const LEVELS = { high: 'High', medium: 'Medium', low: 'Low' };
  const lvl = (x, hi = 0.75, mid = 0.35) => (x >= hi ? 'high' : x >= mid ? 'medium' : 'low');
  const out = (level, why) => ({ level, label: LEVELS[level], why });

  const cache = new Map();
  function forSport(name, sport, position) {
    const key = `${name}|${sport}|${typeof position === 'object' && position ? position.id : position || ''}`;
    if (cache.has(key)) return cache.get(key);
    const r = compute(name, sport, position);
    cache.set(key, r);
    return r;
  }

  function compute(name, sport, position) {
    const ev = E.forExercise(name);
    if (!ev || !sport) return null;
    const p = Sports.profile(sport, position);
    const fam = ev.familyId;
    const n = String(name).toLowerCase();
    const sportName = (Core().SPORT_INFO && Core().SPORT_INFO[sport] && Core().SPORT_INFO[sport].label) || p.familyLabel;
    const fast = p.speed.accel || p.speed.maxV;
    const aerobicSport = /aerobic/.test(p.energy || '') || (p.cond || []).some((c) => /zone 2|easy|threshold|fartlek/i.test(c));
    // An exercise the sport profile names directly is always high.
    const named = [...(p.cond || []), ...(p.position && p.position.extras ? p.position.extras : [])].some((x) => x.toLowerCase() === n);
    if (named) return out('high', `Built into ${sportName}${p.position ? ` (${p.position.label})` : ''} programs.`);
    if (/lateral|skater|cossack|copenhagen|shuffle|slide/.test(n) && fam !== 'arm-care') return out(lvl(p.lat), p.lat >= 0.75 ? `${sportName} moves side to side a lot.` : p.lat >= 0.35 ? 'Some side-to-side movement in this sport.' : 'Little side-to-side movement in this sport.');
    switch (fam) {
      case 'plyo':
      case 'loaded-jump':
        return out(lvl(p.plyo, 0.8, 0.4), p.plyo >= 0.8 ? 'Jumping and landing are central to this sport.' : p.plyo >= 0.4 ? 'Useful power work; jumping is part of the sport.' : 'Little jumping in this sport; keep volumes low.');
      case 'olympic':
        return out((p.noPatterns || []).includes('olympic') ? 'low' : lvl(p.plyo, 0.7, 0.3), (p.noPatterns || []).includes('olympic') ? 'Not used for this sport (risk outweighs the benefit).' : 'Explosive hip power for sprinting and jumping.');
      case 'medball':
        return out(lvl(p.rot), p.rot >= 0.75 ? 'Rotational power drives this sport (swings, throws, strikes).' : p.rot >= 0.35 ? 'Some rotation in this sport.' : 'Little rotation in this sport.');
      case 'arm-care':
        return out(p.arm ? 'high' : 'low', p.arm ? 'Throwing or overhead sport: daily shoulder and elbow care.' : 'Not an overhead or throwing sport; optional balance work.');
      case 'forearm':
      case 'carry-grip':
        return out(p.arm || p.grip >= 0.75 ? 'high' : lvl(p.grip, 0.75, 0.35), p.grip >= 0.5 || p.arm ? 'Grip and forearm strength matter in this sport.' : 'Grip is not a big limiter in this sport.');
      case 'neck':
        return out(p.neck ? 'high' : 'low', p.neck ? 'Contact or head-impact risk: neck strength protects.' : 'Low head-impact risk in this sport.');
      case 'sprint-drill':
        return out(fast ? 'high' : 'medium', fast ? 'Warm-up and sprint mechanics for a fast sport.' : 'A good warm-up and running-form drill.');
      case 'sprint':
      case 'resisted-sprint':
        return out(fast ? 'high' : 'low', fast ? (p.speed.maxV ? 'Top speed matters in this sport.' : 'First-step acceleration matters in this sport.') : 'Sprinting is not a key part of this sport.');
      case 'cod':
        return out(p.speed.cod || p.speed.lateral ? 'high' : fast ? 'medium' : 'low', p.speed.cod || p.speed.lateral ? 'Cutting and reacting are key in this sport.' : 'Some quick changes of direction.');
      case 'nordic':
        return out(fast ? 'high' : 'medium', fast ? 'Sprinting sports carry the most hamstring injuries.' : 'Good general hamstring protection.');
      case 'adductor':
        return out(p.lat >= 0.6 || (p.routines || []).includes('copenhagen') ? 'high' : 'medium', p.lat >= 0.6 ? 'Kicking, skating or cutting loads the groin.' : 'Good general groin protection.');
      case 'balance':
        return out((p.routines || []).some((r) => r === 'ankle' || r === 'landing') ? 'high' : 'medium', 'Landing and ankle control cut sprains and knee injuries.');
      case 'calf-tendon':
      case 'knee-tendon':
        return out(p.plyo >= 0.7 || fast ? 'high' : 'medium', p.plyo >= 0.7 || fast ? 'Lots of running and jumping load on the tendons.' : 'Healthy tendons for general training.');
      case 'rsa':
      case 'gpp':
      case 'aerobic': {
        const fit = fam === 'aerobic' ? (aerobicSport ? 'high' : 'medium') : aerobicSport ? 'medium' : 'medium';
        return out(fit, fam === 'aerobic' ? (aerobicSport ? 'Endurance is the main fitness for this sport.' : 'Aerobic base helps you recover between efforts.') : 'General conditioning; the program picks the sport-matched version first.');
      }
      case 'compound-lower':
      case 'unilateral':
      case 'upper-strength':
      case 'hip-ext':
      case 'core':
        return out(fam === 'upper-strength' && !p.arm && p.rot < 0.5 && aerobicSport ? 'low' : fam === 'compound-lower' || fam === 'unilateral' ? 'high' : 'medium', fam === 'compound-lower' || fam === 'unilateral' ? 'Leg strength underpins speed, jumping and injury resistance in almost every sport.' : 'General strength that supports the sport.');
      default:
        return out('medium', 'Supports training in every sport (warm-up, mobility or recovery).');
    }
  }

  // Relevance across sport families, for the exercise detail view.
  function table(name) {
    return Object.entries(Sports.FAMILIES).map(([id, f]) => {
      const sport = f.sports[0];
      const r = forSport(name, sport);
      return r ? { family: id, label: f.label, level: r.level } : null;
    }).filter(Boolean);
  }

  const api = { LEVELS, forSport, table };
  if (node) module.exports = api;
  else root.Relevance = api;
})(typeof window !== 'undefined' ? window : globalThis);
