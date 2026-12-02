/*
 * Evidence library: what the research says about every exercise, programming rule, score and camera measure.
 * Grades:
 *   A = meta-analyses or several randomised trials agree
 *   B = randomised trials, prospective cohorts or systematic reviews
 *   C = expert consensus, narrative reviews or a sound mechanism with few trials
 *   P = coaching practice: widely used, but no trials on this exercise itself (an honest label, not a citation)
 * Each reference points at a source in sources.js (DOI / PubMed ID), so a citation is written once and checked by
 * tools/verify-citations.js. Every claim has an id used by the Science review page (science-review.js), an
 * `updated` date and a change log.
 *
 *   forExercise(name)  -> { name, grade, quality, refs, family, id } for any library exercise (explicit entry, then family)
 *   forRule(key)       -> { label, grade, refs, area, updated, changes } or null
 *   claims()           -> every reviewable claim: exercises, families, rules, user-facing number claims
 *   sourceIds()        -> every source id referenced anywhere (tests check each exists)
 * Browser: window.Evidence. Node: require('./evidence.js').
 */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const SRC = node ? require('./sources.js') : root.Sources;
  const Core = () => (node ? require('./core.js') : root.Core);

  const GRADES = {
    A: { label: 'Strong', desc: 'Two or more meta-analyses, systematic reviews or position stands agree (or a meta-analysis plus a randomised trial)' },
    B: { label: 'Moderate', desc: 'At least one randomised trial, prospective cohort or systematic review supports it' },
    C: { label: 'Emerging', desc: 'Narrative reviews, lab studies or a sound mechanism, with few trials' },
    P: { label: 'Coaching practice', desc: 'Widely used by coaches; no trials on this exercise itself' },
  };
  const ORDER = ['P', 'C', 'B', 'A'];

  /*
   * The grading rule (written down so a grade can't drift). Only peer-reviewed research counts; a textbook
   * or website never lifts a grade above P.
   *   A  needs 2+ top-tier sources (meta-analysis, systematic review, position stand), or a meta-analysis plus an RCT
   *   B  needs 1+ meta-analysis, systematic review, position stand, randomised trial or prospective cohort
   *   C  needs 1+ narrative review, lab or validation study, or published guideline
   *   P  otherwise
   * maxGrade(refs) is the highest grade the sources allow; a test fails if any claim is graded above it.
   */
  // measure: the claim is that a number is measured accurately (camera, bar speed, session RPE), where a
  // validation study against a reference device is the right kind of evidence, so it counts like a trial.
  function maxGrade(refs, { measure = false } = {}) {
    const kinds = (refs || []).map((r) => (SRC.SOURCES[r.id] || {}).kind).filter(Boolean).map((k) => (measure && k === 'lab' ? 'rct' : k));
    const top = kinds.filter((k) => SRC.TIER[k] === 1).length;
    const meta = kinds.filter((k) => k === 'meta').length;
    const rct = kinds.filter((k) => k === 'rct').length;
    if (top >= 2 || (meta >= 1 && rct >= 1)) return 'A';
    if (kinds.some((k) => SRC.TIER[k] <= 2)) return 'B';
    if (kinds.some((k) => SRC.TIER[k] === 3)) return 'C';
    return 'P';
  }
  const gradeOk = (grade, refs, opts) => ORDER.indexOf(grade) <= ORDER.indexOf(maxGrade(refs, opts));
  const youth = (refs) => (refs || []).some((r) => SRC.YOUTH.includes(r.id));

  // The date this library was last checked as a whole. Each claim can carry its own `updated`.
  const LIBRARY_UPDATED = '2026-12-01';

  // A reference: source id + what it found, in plain words.
  const R = (id, finding) => ({ id, finding });
  // Expand a reference for display: short citation, journal, kind, link.
  function expand(r) {
    const s = SRC.SOURCES[r.id] || {};
    return { id: r.id, cite: SRC.short(r.id), source: s.journal || '', kind: SRC.KIND_LABEL[s.kind] || '', title: s.title || '', link: SRC.link(r.id), finding: r.finding };
  }

  // ---------- exercises with their own entry ----------
  const EXERCISES = {
    'Nordic hamstring curl': { quality: 'Hamstring injury prevention', grade: 'A', refs: [R('vanDyk2019', 'Programmes that included the Nordic hamstring exercise had about half the hamstring injuries (meta-analysis of 8,459 athletes).'), R('alAttar2017', 'Programmes with the Nordic exercise cut hamstring injury rates by about 51% in soccer players (meta-analysis).')] },
    'Copenhagen plank': { quality: 'Groin injury prevention', grade: 'B', refs: [R('haroy2019', 'An adductor programme built on the Copenhagen exercise cut groin problems by about 41% in football players (cluster RCT).'), R('ishoi2016', 'Eight weeks of Copenhagen adductions raised eccentric adductor strength by about a third (RCT).')] },
    'Back squat': { quality: 'Lower-body strength', grade: 'A', refs: [R('ralston2017', 'Progressive resistance training reliably builds strength (meta-analysis).'), R('lesinski2016', 'Strength training improved strength, jumping and sprinting in youth athletes (meta-analysis).'), R('suchomel2016', 'Greater relative strength goes with better jumping, sprinting and change of direction (review).')] },
    'Front squat': { quality: 'Maximal strength', grade: 'B', refs: [R('suchomel2016', 'Strength underpins jumping, sprinting and change-of-direction performance (review).'), R('lesinski2016', 'Strength training improved jumping and sprinting in youth athletes (meta-analysis).')] },
    'Trap bar deadlift': { quality: 'Strength and power', grade: 'B', refs: [R('suchomel2016', 'Strength underpins power production in sport (review).'), R('lesinski2016', 'Strength training improved jumping and sprinting in youth athletes (meta-analysis).')] },
    Deadlift: { quality: 'Posterior-chain strength', grade: 'B', refs: [R('suchomel2016', 'Strength underpins power production in sport (review).'), R('lesinski2016', 'Strength training improved jumping and sprinting in youth athletes (meta-analysis).')] },
    'Power clean': { quality: 'Explosive power', grade: 'B', refs: [R('hackett2016', 'Weightlifting-style training improved vertical jump more than traditional resistance training (meta-analysis).')] },
    'Hang clean': { quality: 'Explosive power', grade: 'B', refs: [R('hackett2016', 'Weightlifting derivatives improved vertical jump more than traditional resistance training (meta-analysis).')] },
    'Jump squat': { quality: 'Power, jump height', grade: 'B', refs: [R('markovic2007', 'Jump training reliably improves vertical jump height (meta-analysis).'), R('samozino2012', 'Ballistic training at light loads shifts the force-velocity profile toward speed.')] },
    'Box jump': { quality: 'Power, jump height', grade: 'A', refs: [R('markovic2007', 'Plyometric training reliably improves vertical jump height (meta-analysis).'), R('deVillarreal2009', 'Plyometric training improves jumping, with best results from mixed jump types (meta-analysis).')] },
    'Pogo hops': { quality: 'Reactive strength, ankle stiffness', grade: 'A', refs: [R('markovic2007', 'Plyometric training reliably improves jump performance (meta-analysis).'), R('deVillarreal2009', 'Plyometric training improves jumping, with best results from mixed jump types (meta-analysis).')] },
    'Lateral bound (skater)': { quality: 'Lateral power, change of direction', grade: 'B', refs: [R('markovic2007', 'Plyometric training improves jump performance (meta-analysis).'), R('brughelli2008', 'Change of direction improves most with training that matches its direction and speed (review).')] },
    'Calf raise': { quality: 'Achilles and calf capacity', grade: 'B', refs: [R('alfredson1998', 'Heavy calf loading reduced pain and restored function in chronic Achilles tendinopathy.')] },
    'Single-leg RDL': { quality: 'Hamstring strength, balance', grade: 'B', refs: [R('hubscher2010', 'Multi-part neuromuscular and balance training reduces lower-limb injuries (systematic review).')] },
    'Bulgarian split squat': { quality: 'Single-leg strength', grade: 'B', refs: [R('speirs2016', 'Rear-foot-elevated split squats built as much strength, speed and agility as back squats in rugby players (RCT).')] },
    'Hip thrust': { quality: 'Glute and hip-extension strength', grade: 'B', refs: [R('contreras2017', 'Hip thrusts built strength as well as front squats in adolescent males (RCT). Transfer to sprinting was small and uncertain.'), R('lesinski2016', 'Resistance training reliably raises strength in youth athletes (meta-analysis).')] },
    'Pull-up': { quality: 'Upper-body pulling strength', grade: 'A', refs: [R('ralston2017', 'Progressive resistance training reliably builds strength, with more weekly sets giving more gain (meta-analysis).'), R('lesinski2016', 'Resistance training raised strength with large effects in youth athletes (meta-analysis).'), R('acsm2009', 'Multi-joint pulling exercises are core strength-building exercises (position stand).')] },
    'Bench press': { quality: 'Upper-body pushing strength', grade: 'A', refs: [R('ralston2017', 'Progressive resistance training reliably builds strength, with more weekly sets giving more gain (meta-analysis).'), R('lesinski2016', 'Resistance training raised strength with large effects in youth athletes (meta-analysis).'), R('acsm2009', 'Multi-joint presses are core strength-building exercises (position stand).')] },
    'Med ball rotational throw': { quality: 'Rotational power', grade: 'B', refs: [R('szymanski2007', 'Twelve weeks of medicine ball training raised torso rotational strength and bat speed in high-school baseball players (RCT).')] },
    'Med ball scoop toss': { quality: 'Rotational power', grade: 'B', refs: [R('szymanski2007', 'Medicine ball throws added to training raised bat speed in high-school hitters (RCT).')] },
    'Acceleration sprint': { quality: 'Acceleration speed', grade: 'B', refs: [R('haugen2019', 'Short maximal sprints with full recovery are the core of sprint development (review).'), R('rumpf2016', 'Sprint training methods improved sprint times over short distances (systematic review).')] },
    'Sled push': { quality: 'Acceleration, horizontal force', grade: 'B', refs: [R('petrakos2016', 'Resisted sprint training improves early acceleration in trained athletes (systematic review).')] },
    'Sled sprint': { quality: 'Acceleration, horizontal force', grade: 'B', refs: [R('petrakos2016', 'Resisted sprint training improves early acceleration in trained athletes (systematic review).')] },
    'Kettlebell swing': { quality: 'Hip power, conditioning', grade: 'C', refs: [R('suchomel2016', 'Hip-extension power exercise; few trials on transfer to sport.')] },
    'Eccentric heel drop': { quality: 'Achilles tendon care', grade: 'B', refs: [R('alfredson1998', 'Heavy eccentric heel drops reduced pain in chronic Achilles tendinopathy.')] },
    'Bent-knee eccentric heel drop': { quality: 'Soleus and Achilles care', grade: 'B', refs: [R('alfredson1998', 'The original protocol uses both straight- and bent-knee heel drops.')] },
    'Decline single-leg squat': { quality: 'Patellar tendon care', grade: 'B', refs: [R('kongsgaard2009', 'Decline squats and heavy slow resistance both improved patellar tendinopathy (RCT).')] },
    'Spanish squat': { quality: 'Patellar tendon care', grade: 'B', refs: [R('rio2015', 'Heavy isometric knee extension reduced patellar tendon pain straight away (RCT).')] },
    'Wall sit': { quality: 'Quad endurance, knee isometric', grade: 'B', refs: [R('rio2015', 'Isometric knee loading reduced patellar tendon pain in the short term (RCT).')] },
    'Single-leg balance': { quality: 'Ankle sprain prevention', grade: 'B', refs: [R('mcguine2006', 'A balance training programme cut ankle sprains in high-school athletes by about 38% (RCT).')] },
    '4-way neck (band)': { quality: 'Neck strength', grade: 'B', refs: [R('collins2014', 'Each pound of extra neck strength went with about 5% lower concussion odds in high-school athletes (cohort).')] },
    'Neck isometrics': { quality: 'Neck strength', grade: 'B', refs: [R('collins2014', 'Stronger necks went with fewer concussions in high-school sports (cohort).')] },
    'Band external rotation': { quality: 'Throwing shoulder care', grade: 'B', refs: [R('andersson2017', 'A shoulder programme of external rotation strength, scapular control and mobility cut shoulder problems by 28% in throwing athletes (cluster RCT).'), R('byram2010', 'Weak external rotation before the season predicted shoulder injury needing surgery in pitchers (cohort).')] },
    'Thrower’s band series': { quality: 'Throwing shoulder care', grade: 'B', refs: [R('sakata2019', 'A short arm-care programme of stretching, cuff and balance work roughly halved throwing injuries in youth baseball (RCT).')] },
    'Sleeper stretch': { quality: 'Shoulder internal rotation', grade: 'C', refs: [R('wilk2011', 'Pitchers with an internal rotation deficit of 20° or more were nearly twice as likely to be injured (cohort).')] },
    'Eccentric wrist extension': { quality: 'Elbow (tennis elbow) care', grade: 'B', refs: [R('cullinane2014', 'Eccentric wrist extension helps lateral elbow pain, especially combined with other treatment (systematic review).')] },
  };

  // ---------- exercise families: every library exercise matches one ----------
  // test(name, block) -> true when the family covers the exercise. First match wins.
  const FAMILIES = [
    { id: 'nordic', label: 'Nordic variations', test: (n) => /nordic(?!.*reverse)|hamstring isometric|hamstring bridge|long-lever bridge|slider hamstring|glute-ham/i.test(n) && !/reverse nordic/i.test(n), quality: 'Hamstring strength and injury prevention', grade: 'A', refs: [R('vanDyk2019', 'Nordic-based hamstring programmes about halved hamstring injuries (meta-analysis). Variations keep the same eccentric hamstring focus.'), R('alAttar2017', 'Programmes with the Nordic exercise cut hamstring injury rates by about 51% in soccer players (meta-analysis).')] },
    { id: 'adductor', label: 'Adductor work', test: (n, b) => /copenhagen|adductor/i.test(n) && b !== 'mobility', quality: 'Groin strength and injury prevention', grade: 'B', refs: [R('haroy2019', 'Adductor strengthening cut groin problems by about 41% (cluster RCT).')] },
    { id: 'calf-tendon', label: 'Calf and Achilles loading', test: (n, b) => /calf|heel drop|isometric calf/i.test(n) && !/stretch|roll|pedal/i.test(n), quality: 'Calf and Achilles capacity', grade: 'B', refs: [R('alfredson1998', 'Progressive heavy calf loading restored function in Achilles tendinopathy.')] },
    { id: 'knee-tendon', label: 'Knee tendon loading', test: (n) => /spanish squat|wall sit|decline|terminal knee|reverse nordic/i.test(n), quality: 'Patellar tendon and quad capacity', grade: 'B', refs: [R('kongsgaard2009', 'Heavy slow loading improved patellar tendinopathy (RCT).'), R('rio2015', 'Isometric knee loading eased tendon pain in the short term (RCT).')] },
    { id: 'arm-care', label: 'Arm and shoulder care', test: (n) => /external rotation|internal rotation(?!.*stretch)|y-t-w|scaption|ball-on-wall|plyo ball|thrower|serratus|push-up plus|scap|prone swimmer|band reverse throw|bottoms-up|face pull|band pull-apart|wall slide|wall-facing slide/i.test(n) && !/stretch/i.test(n), quality: 'Shoulder blade and rotator cuff strength', grade: 'B', refs: [R('andersson2017', 'A cuff and shoulder-blade programme cut shoulder problems by 28% in throwing athletes (cluster RCT).'), R('sakata2019', 'Arm-care work roughly halved throwing injuries in youth baseball (RCT).')] },
    { id: 'forearm', label: 'Wrist and forearm work', test: (n, b) => b !== 'mobility' && /wrist(?!.*stretch|.*rock)|forearm|pronation|wrist roller/i.test(n) && !/stretch|rocks/i.test(n), quality: 'Elbow and wrist capacity', grade: 'B', refs: [R('cullinane2014', 'Loading the wrist extensors helps lateral elbow pain (systematic review); used preventively by coaches.')] },
    { id: 'neck', label: 'Neck strength', test: (n) => /neck(?!.*cars|.*stretch)|chin tuck/i.test(n) && !/stretch|cars/i.test(n), quality: 'Neck strength', grade: 'B', refs: [R('collins2014', 'Stronger necks went with fewer concussions in high-school sports (cohort).')] },
    { id: 'balance', label: 'Balance and landing control', test: (n, b) => /balance|star excursion|drop landing|altitude landing|stick|snap-down|hip airplane|short foot|eversion|tibialis|ankle cars|step-down/i.test(n) && b !== 'mobility', quality: 'Ankle and knee control', grade: 'B', refs: [R('mcguine2006', 'Balance training cut ankle sprains by about 38% in high-school athletes (RCT).'), R('hubscher2010', 'Balance and landing training reduce lower-limb injuries (systematic review).')] },
    { id: 'olympic', label: 'Olympic lifts and derivatives', test: (n) => /clean|snatch|jerk|pull$|clean pull/i.test(n) && !/clean\b.*row/i.test(n), quality: 'Explosive power', grade: 'B', refs: [R('hackett2016', 'Weightlifting training improved vertical jump more than traditional resistance training (meta-analysis).')] },
    { id: 'medball', label: 'Medicine ball throws', test: (n, b) => /med ball|landmine rotational press/i.test(n) && b !== 'core', quality: 'Rotational and upper-body power', grade: 'B', refs: [R('szymanski2007', 'Medicine ball training raised rotational strength and bat speed in high-school baseball players (RCT).')] },
    { id: 'loaded-jump', label: 'Loaded jumps and swings', test: (n) => /jump squat|trap bar jump|kettlebell swing|dumbbell snatch/i.test(n), quality: 'Power at light loads', grade: 'B', refs: [R('coratella2018', 'Six weeks of weighted jump squats raised jump and sprint performance more than bodyweight jumps (RCT).'), R('samozino2012', 'Light-load ballistic work trains the speed end of the force-velocity curve.'), R('suchomel2016', 'Power builds on a base of strength (review).')] },
    { id: 'plyo', label: 'Plyometrics', test: (n, b) => b === 'plyo', quality: 'Jump power and reactive strength', grade: 'A', refs: [R('markovic2007', 'Plyometric training reliably improves vertical jump height (meta-analysis).'), R('deVillarreal2009', 'Gains are best with mixed jump types, 10+ sessions and moderate contact numbers (meta-analysis).')] },
    { id: 'resisted-sprint', label: 'Resisted sprints', test: (n) => /sled|band-resisted|hill sprint/i.test(n), quality: 'Acceleration', grade: 'B', refs: [R('petrakos2016', 'Resisted sprint training improves early acceleration (systematic review).')] },
    { id: 'sprint', label: 'Sprints', test: (n, b) => b === 'speed' && /sprint|start|wicket|strides|flying|home-to-first|curved/i.test(n), quality: 'Acceleration and top speed', grade: 'B', refs: [R('haugen2019', 'Maximal sprints with full recovery are the core of sprint development (review).'), R('malone2019', 'Athletes with well-built high-speed running had fewer injuries when load rose (cohort).')] },
    { id: 'sprint-drill', label: 'Sprint drills', test: (n) => /skip|high knees|butt kicks|wall drill|backward run|backpedal(?! to)/i.test(n), quality: 'Warm-up and running mechanics', grade: 'A', refs: [R('fradkin2010', 'Active warm-ups improved performance in about 79% of the measures studied (meta-analysis).'), R('behm2016', 'Dynamic warm-up drills improve performance in the session that follows, unlike long static stretching (systematic review).'), R('haugen2019', 'Skips and technical drills are a staple of elite sprint coaching; on their own they are not a substitute for sprinting (review).')] },
    { id: 'cod', label: 'Agility and change of direction', test: (n, b) => b === 'speed', quality: 'Change of direction and reactions', grade: 'B', refs: [R('falch2019', 'Change-of-direction, plyometric and sprint training all improved change-of-direction times (meta-analysis).'), R('asadi2016', 'Plyometric training improved change-of-direction ability with a large effect (meta-analysis).'), R('brughelli2008', 'Change of direction improves most with drills that match the sport\'s directions and speeds (review).')] },
    { id: 'unilateral', label: 'Single-leg strength', test: (n, b) => b === 'strength' && /split squat|lunge|step-up|single-leg|pistol|skater squat|cossack|lateral step/i.test(n) && !/jump|hop|balance|bridge/i.test(n), quality: 'Single-leg strength', grade: 'B', refs: [R('speirs2016', 'Single-leg squats built as much strength, speed and agility as back squats in rugby players (RCT).'), R('lauersen2018', 'Strength training reduces sports injuries (meta-analysis).')] },
    { id: 'hip-ext', label: 'Hip extension and glute work', test: (n, b) => b !== 'mobility' && /hip thrust|glute bridge|bridge|back extension|good morning|hip hike|abduction|hydrant|band walk|monster walk|frankenstein|mini-band/i.test(n), quality: 'Hip and glute strength', grade: 'B', refs: [R('contreras2017', 'Hip thrusts built strength similar to front squats in adolescents (RCT).'), R('emery2015', 'Hip and glute activation is part of the neuromuscular warm-ups that reduce youth injuries (meta-analysis).')] },
    { id: 'compound-lower', label: 'Squats and hinges', test: (n, b) => b === 'strength' && /squat|deadlift|rdl|leg press|box squat/i.test(n), quality: 'Lower-body strength', grade: 'A', refs: [R('ralston2017', 'Progressive resistance training reliably builds strength (meta-analysis).'), R('lesinski2016', 'Strength training improved strength, jumping and sprinting in youth athletes (meta-analysis).'), R('suchomel2016', 'Greater lower-body strength goes with better jumping, sprinting and change of direction (review).'), R('lauersen2018', 'Strength training reduces sports injuries (meta-analysis).')] },
    { id: 'upper-strength', label: 'Upper-body pressing and pulling', test: (n, b) => ['strength', 'warmup', 'power'].includes(b) && !/pallof/i.test(n) && /press|push-up|dip|row|pull-up|chin-up|pulldown|pull-up negative|inverted/i.test(n), quality: 'Upper-body strength', grade: 'A', refs: [R('ralston2017', 'Progressive resistance training reliably builds strength (meta-analysis).'), R('lesinski2016', 'Resistance training raised strength with large effects in youth athletes (meta-analysis).'), R('acsm2009', 'Balanced multi-joint pushing and pulling is the base of resistance training (position stand).'), R('suchomel2016', 'Strength supports performance and resilience (review).')] },
    { id: 'carry-grip', label: 'Carries and grip', test: (n, b) => b === 'strength' && /carry|hang|pinch|towel|hangboard/i.test(n), quality: 'Grip and trunk stiffness', grade: 'P', refs: [R('nsca2016', 'Common in strength practice for grip and trunk; few trials on transfer.')] },
    { id: 'core', label: 'Core and trunk', test: (n, b) => b === 'core', quality: 'Trunk strength and control', grade: 'B', refs: [R('prieske2016', 'Nine weeks of core strength training improved trunk strength and sprint times in elite youth soccer players (RCT).'), R('reed2012', 'Core training helps, but its transfer to sport performance is smaller than often claimed (systematic review).')] },
    { id: 'rsa', label: 'Repeat sprints and intervals', test: (n, b) => b === 'conditioning' && /repeated sprints|shuttle|line drills|bike sprints|assault|court|300-yard|500 m|intervals|tempo|hill repeats|stairs|fartlek|threshold|sprint/i.test(n), quality: 'Conditioning', grade: 'B', refs: [R('buchheit2013', 'Interval training can be matched to the energy system a sport needs (review).'), R('bishop2011', 'Repeat-sprint ability improves with short sprints and short rests plus interval work (review).'), R('milanovic2015', 'Both interval and continuous training raise aerobic fitness (VO2max) (meta-analysis).')] },
    { id: 'aerobic', label: 'Easy aerobic work', test: (n, b) => ['conditioning', 'cooldown'].includes(b) && /zone 2|easy|long run|pool running|elliptical|swim|walk/i.test(n), quality: 'Aerobic base', grade: 'B', refs: [R('seiler2010', 'Most endurance training by successful athletes is easy, with a smaller share of hard work (review).'), R('milanovic2015', 'Both interval and continuous training raise aerobic fitness (VO2max) (meta-analysis).')] },
    { id: 'gpp', label: 'General conditioning drills', test: (n, b) => b === 'conditioning', quality: 'Conditioning', grade: 'C', refs: [R('buchheit2013', 'Interval training works when work and rest are matched to the sport (review).'), R('nsca2016', 'Sport-style conditioning drills; no trials on the drills themselves.')] },
    { id: 'breathing', label: 'Slow breathing', test: (n) => /breathing|sigh|box breathing/i.test(n), quality: 'Calming down after training', grade: 'B', refs: [R('zaccaro2018', 'Slow breathing raises heart rate variability and lowers arousal (systematic review).'), R('balban2023', 'Five minutes a day of exhale-focused breathing improved mood and lowered breathing rate (RCT).')] },
    { id: 'foam', label: 'Foam rolling', test: (n) => /foam roll|ball roll|ball glute|release/i.test(n), quality: 'Short-term mobility and soreness', grade: 'B', refs: [R('wiewelhove2019', 'Foam rolling gives small short-term gains in sprint and flexibility and slightly less soreness (meta-analysis).')] },
    { id: 'dynamic-warmup', label: 'Dynamic warm-up', test: (n, b) => b === 'warmup', quality: 'Warm-up', grade: 'A', refs: [R('behm2016', 'Dynamic warm-ups improve performance straight after, unlike long static holds (systematic review).'), R('fradkin2010', 'Warming up improved performance in about 79% of measures studied (meta-analysis).'), R('emery2015', 'Neuromuscular warm-ups reduce injuries in youth sport (meta-analysis).')] },
    { id: 'stretch', label: 'Stretching and mobility', test: (n, b) => b === 'mobility' || /stretch|pose|fold|twist|hug|figure-4|pigeon|butterfly|legs up/i.test(n), quality: 'Range of motion', grade: 'B', refs: [R('thomas2018', 'Regular stretching increases range of motion; weekly time matters more than the type (systematic review).'), R('behm2016', 'Short static stretches (under 60 s a muscle) inside a dynamic warm-up barely affect performance (systematic review).')] },
    { id: 'cooldown', label: 'Cool-down', test: (n, b) => b === 'cooldown', quality: 'Cool-down', grade: 'C', refs: [R('vanHooren2018', 'An active cool-down feels good but does little for next-day performance or injuries (review).'), R('afonso2021', 'Post-exercise stretching does not speed recovery of strength or soreness (meta-analysis).')] },
  ];

  /*
   * Sport carryover: the second grade. The first grade says whether an exercise builds what it says
   * (bench press builds pressing strength: A). This one says how well that carries over to playing better or
   * staying healthy in sport, which is usually less certain. Same grading rule, its own sources.
   */
  const TRANSFER = {
    nordic: { grade: 'A', note: 'Fewer hamstring injuries in sport.', refs: [R('vanDyk2019', ''), R('lauersen2018', '')] },
    adductor: { grade: 'B', note: 'Fewer groin problems in kicking and skating sports.', refs: [R('haroy2019', '')] },
    'calf-tendon': { grade: 'C', note: 'Supports running and jumping volume; few trials on performance.', refs: [R('suchomel2016', '')] },
    'knee-tendon': { grade: 'C', note: 'Keeps jumpers training through knee pain; little direct performance data.', refs: [R('rio2015', '')] },
    'arm-care': { grade: 'B', note: 'Fewer shoulder and elbow problems in throwing athletes.', refs: [R('andersson2017', ''), R('sakata2019', '')] },
    forearm: { grade: 'C', note: 'Supports elbow and grip health; limited sport data.', refs: [R('cullinane2014', '')] },
    neck: { grade: 'B', note: 'Stronger necks went with fewer concussions.', refs: [R('collins2014', '')] },
    balance: { grade: 'A', note: 'Fewer ankle sprains and knee injuries.', refs: [R('mcguine2006', ''), R('emery2015', ''), R('hubscher2010', '')] },
    olympic: { grade: 'B', note: 'Higher jumps than standard lifting.', refs: [R('hackett2016', '')] },
    medball: { grade: 'B', note: 'Faster bat speed and rotational power.', refs: [R('szymanski2007', '')] },
    'loaded-jump': { grade: 'B', note: 'Better jump and sprint performance.', refs: [R('coratella2018', '')] },
    plyo: { grade: 'A', note: 'Higher jumps and better reactive strength.', refs: [R('markovic2007', ''), R('deVillarreal2009', '')] },
    'resisted-sprint': { grade: 'B', note: 'Faster early acceleration.', refs: [R('petrakos2016', '')] },
    sprint: { grade: 'B', note: 'Sprinting is the most specific way to get faster.', refs: [R('haugen2019', ''), R('malone2019', '')] },
    'sprint-drill': { grade: 'C', note: 'Prepares you to sprint; speed itself comes from sprinting.', refs: [R('haugen2019', '')] },
    cod: { grade: 'B', note: 'Quicker cuts when drills match the sport.', refs: [R('falch2019', ''), R('brughelli2008', '')] },
    unilateral: { grade: 'B', note: 'Strength, speed and agility gains in team-sport athletes.', refs: [R('speirs2016', '')] },
    'hip-ext': { grade: 'C', note: 'Builds glute strength; sprint carryover is small and uncertain.', refs: [R('contreras2017', '')] },
    'compound-lower': { grade: 'A', note: 'Better jumping and sprinting, and fewer injuries.', refs: [R('lesinski2016', ''), R('lauersen2018', '')] },
    'upper-strength': { grade: 'B', note: 'Stronger athletes perform better in youth sport.', refs: [R('lesinski2016', '')] },
    'carry-grip': { grade: 'P', note: 'Common for grip and trunk; few trials on sport carryover.', refs: [R('nsca2016', '')] },
    core: { grade: 'C', note: 'Carryover to sport is smaller than often claimed.', refs: [R('reed2012', ''), R('prieske2016', '')] },
    rsa: { grade: 'B', note: 'Better repeated-sprint fitness for team sports.', refs: [R('buchheit2013', ''), R('bishop2011', ''), R('milanovic2015', '')] },
    aerobic: { grade: 'B', note: 'Aerobic base for recovery between efforts.', refs: [R('seiler2010', ''), R('milanovic2015', '')] },
    gpp: { grade: 'C', note: 'General fitness; less specific than sport-matched intervals.', refs: [R('buchheit2013', '')] },
    breathing: { grade: 'B', note: 'Helps you calm down and recover after training.', refs: [R('zaccaro2018', '')] },
    foam: { grade: 'B', note: 'Small, short-term gains in flexibility and soreness.', refs: [R('wiewelhove2019', '')] },
    'dynamic-warmup': { grade: 'A', note: 'Better performance and fewer injuries.', refs: [R('fradkin2010', ''), R('emery2015', '')] },
    stretch: { grade: 'C', note: 'More range of motion; little effect on injury on its own.', refs: [R('behm2016', '')] },
    cooldown: { grade: 'C', note: 'Feels good; does little for next-day performance.', refs: [R('vanHooren2018', '')] },
    practice: { grade: 'P', note: 'Standard training practice.', refs: [R('nsca2016', '')] },
  };

  // ---------- programmes and warm-ups ----------
  const PROGRAMMES = {
    warmup: { label: 'Neuromuscular warm-up (e.g. FIFA 11+)', grade: 'A', refs: [R('thorborg2017', 'The FIFA 11+ warm-up reduced injuries in football by about a third (meta-analysis).'), R('hubscher2010', 'Neuromuscular training reduces lower-limb injuries across sports (systematic review).')] },
  };

  // ---------- rules: scores, programming, warm-ups, sport, camera ----------
  // area: scores | program | warmup | sport | camera | health. Each can have `changes: [{ date, what, why, refs }]`.
  const RULES = {
    // scores and monitoring
    sleep: { area: 'scores', label: 'Sleep', grade: 'B', refs: [R('milewski2014', 'Adolescent athletes sleeping under 8 hours had about 1.7 times the injury risk (cohort).'), R('walsh2021', 'Expert consensus: sleep quantity and quality both matter for performance and health.'), R('fullagar2015', 'Sleep loss impairs aspects of performance and recovery (review).')] },
    wellness: { area: 'scores', label: 'Wellness questions', grade: 'B', refs: [R('saw2016', 'Self-reported wellness responded to training load more consistently than common objective markers (systematic review).'), R('mclean2010', 'A short wellness questionnaire tracked fatigue across a match week in professional rugby league (cohort).')] },
    load: { area: 'scores', label: 'Training load', grade: 'B', measure: true, refs: [R('foster2001', 'Session RPE (minutes × effort) is a valid way to measure training load across activities.'), R('williams2017', 'Exponentially weighted averages give a more sensitive acute:chronic ratio than rolling averages.'), R('impellizzeri2020', 'The acute:chronic ratio has statistical problems; treat it as a guide, not a predictor.'), R('gabbett2016', 'Sudden spikes in load are linked to injury; well-built chronic load is protective (review).')] },
    monotony: { area: 'scores', label: 'Monotony and strain', grade: 'B', refs: [R('foster1998', 'High training monotony and strain went with illness and overtraining in athletes.')] },
    hrv: { area: 'scores', label: 'Heart rate variability', grade: 'B', refs: [R('plews2013', 'A rolling, log-transformed rMSSD against a personal baseline is the most useful way to track HRV (review).'), R('kiviniemi2007', 'Adjusting training from daily HRV improved endurance gains versus a fixed plan (RCT).')] },
    cmj: { area: 'scores', label: 'Jump testing for fatigue', grade: 'B', refs: [R('claudino2017', 'Countermovement jump measures are sensitive to neuromuscular fatigue and recovery (meta-analysis).')] },
    baseline: { area: 'scores', label: 'Personal baselines', grade: 'C', refs: [R('plews2013', 'Individual baselines and smallest worthwhile changes mean more than population norms.'), R('hopkins2000', 'Typical error and smallest worthwhile change tell real change from test noise.')] },
    maturity: { area: 'scores', label: 'Growth and maturity', grade: 'B', refs: [R('mirwald2002', 'Maturity offset (years from peak height velocity) can be estimated from age, height, sitting height and weight.'), R('vanDerSluis2014', 'Injury rates rose around the adolescent growth spurt in youth football (cohort).'), R('lloyd2012', 'The Youth Physical Development model: train fundamentals and strength at every stage, adjusted for maturity.')] },
    masters: { area: 'scores', label: 'Masters athletes', grade: 'C', refs: [R('tanaka2008', 'Endurance and power decline with age, but training slows the decline; recovery needs grow (review).')] },
    vbt: { area: 'scores', label: 'Velocity-based training', grade: 'B', measure: true, refs: [R('weakley2021', 'Bar speed can guide load, estimate daily maxes and limit fatigue through velocity-loss limits (review).'), R('gonzalez2010', 'Mean velocity is closely related to %1RM, so load can be set from speed.')] },
    redS: { area: 'health', label: 'Energy availability (RED-S)', grade: 'C', refs: [R('mountjoy2018', 'IOC consensus: low energy availability harms health and performance in all athletes, not only women.')] },
    supplements: { area: 'health', label: 'Supplement safety', grade: 'C', refs: [R('maughan2018', 'IOC consensus: supplements can be contaminated with banned substances; use third-party tested products.')] },
    nutrition: { area: 'health', label: 'Fuel and hydration targets', grade: 'C', refs: [R('thomas2016', 'ACSM joint position: carbohydrate and protein needs scale with training load and body mass.')] },
    concussion: { area: 'health', label: 'Concussion steps', grade: 'C', refs: [R('mccrory2017', 'Graduated return-to-sport steps after concussion, at least 24 hours per step (consensus).')] },
    painMonitoring: { area: 'health', label: 'Pain monitoring model', grade: 'B', refs: [R('silbernagel2007', 'Training while pain stays at 5/10 or less and settles by next morning worked as well as rest for Achilles tendinopathy (RCT).')] },
    rts: { area: 'health', label: 'Return-to-sport criteria', grade: 'B', refs: [R('ardern2016', 'Return to sport should be a criteria-based continuum, not a date (consensus).'), R('grindem2016', 'Passing strength and hop symmetry of 90%+ before return cut knee reinjury sharply after ACL reconstruction (cohort).')] },
    strengthRatios: { area: 'health', label: 'Strength ratios', grade: 'B', refs: [R('byram2010', 'Low external-rotation strength relative to internal rotation predicted shoulder injury in pitchers (cohort).'), R('wilk2011', 'An internal rotation deficit of 20° or more nearly doubled injury risk in pitchers (cohort).')] },

    // programming
    'prog.strength': { area: 'program', label: 'Strength: 3–6 reps at about 80% or more', grade: 'A', refs: [R('schoenfeld2017load', 'Heavier loads build more maximal strength than light loads (meta-analysis).'), R('acsm2009', 'Strength is best built with loads of 80% and above for low reps (position stand).')] },
    'prog.hypertrophy': { area: 'program', label: 'Muscle: 6–15 reps near failure, more weekly sets', grade: 'A', refs: [R('schoenfeld2017vol', 'More weekly sets per muscle gives more growth, up to about 10+ sets (meta-analysis).'), R('schoenfeld2017load', 'Light and heavy loads build similar muscle when sets go close to failure (meta-analysis).')] },
    'prog.volume': { area: 'program', label: 'Weekly sets per muscle group', grade: 'A', refs: [R('ralston2017', 'Medium to high weekly set volume gave more strength than low volume (meta-analysis).'), R('schoenfeld2017vol', 'Growth rises with weekly sets (meta-analysis).')] },
    'prog.rest': { area: 'program', label: 'Rest of 2–3 minutes or more on main lifts', grade: 'B', refs: [R('grgic2018', 'Longer rests (over 2 minutes) gave more strength gain in trained lifters (systematic review).')] },
    'prog.power': { area: 'program', label: 'Power: light to moderate loads moved fast, low reps', grade: 'B', refs: [R('hackett2016', 'Olympic-style lifting improves jump height (meta-analysis).'), R('acsm2009', 'Power training uses light to moderate loads at maximal speed for 1–6 reps (position stand).')] },
    'prog.plyoContacts': { area: 'program', label: 'Jump contacts per session by level (80 / 100 / 120)', grade: 'C', refs: [R('nsca2016', 'Textbook guidance: about 80–100 contacts for beginners, 100–120 intermediate, 120–140 advanced off-season.'), R('deVillarreal2009', 'Moderate contact numbers gave the best jump gains; more was not better (meta-analysis).')] },
    'prog.youth': { area: 'program', label: 'Youth lifting: moderate loads, 8–12 clean reps, coached', grade: 'A', refs: [R('lloyd2014', 'International consensus: resistance training is safe and helpful for youth when supervised and progressed by technique.'), R('faigenbaum2009', 'NSCA position: start with light loads for 10–15 reps, then progress.'), R('lesinski2016', 'Youth athletes gained strength and power from resistance training, best with technique-first progressions (meta-analysis).')] },
    'prog.youthPlyo': { area: 'program', label: 'Youth jump volume', grade: 'B', refs: [R('johnson2011', 'Plyometric programmes for children improved jumping and running when volume stayed modest (systematic review).'), R('behm2017', 'Power training helps youth, especially for power and speed outcomes (meta-analysis).')] },
    'prog.progression': { area: 'program', label: 'Small weekly load increases', grade: 'C', refs: [R('acsm2009', 'Load increases of about 2–10% when the target reps feel easy (position stand).'), R('buist2008', 'A strict 10% rule did not reduce injuries in novice runners (RCT), so the cap is a guide.'), R('gabbett2016', 'Big jumps in load relative to what an athlete is used to are linked to injury (review).')] },
    'prog.periodization': { area: 'program', label: 'Training blocks and planned lighter weeks', grade: 'B', refs: [R('rhea2004', 'Periodised programmes gave bigger strength gains than non-periodised ones (meta-analysis).'), R('kiely2012', 'Which periodisation model is best is not settled; plan, then adjust to the athlete (review).')] },
    'prog.taper': { area: 'program', label: 'Peaking (taper)', grade: 'B', refs: [R('bosquet2007', 'Cutting volume by 40–60% over about 2 weeks while keeping intensity improved performance (meta-analysis).')] },
    'prog.inSeason': { area: 'program', label: 'In-season maintenance (1–2 short lifts a week)', grade: 'B', refs: [R('bickel2011', 'Strength was kept with about a third of the training volume once a week if intensity stayed up (RCT).')] },
    'prog.order': { area: 'program', label: 'Speed and jumps first, while fresh', grade: 'C', refs: [R('nsca2016', 'Textbook guidance: power and speed work before fatiguing work.'), R('haugen2019', 'Sprint quality needs full recovery and freshness (review).')] },
    'prog.concurrent': { area: 'program', label: 'Mixing conditioning and lifting', grade: 'B', refs: [R('wilson2012', 'Running-based conditioning interfered most with strength and power; cycling and shorter intervals less (meta-analysis).')] },
    'prog.sprintVolume': { area: 'program', label: 'Weekly max-speed sprint exposure', grade: 'C', refs: [R('malone2019', 'Regular high-speed running made athletes more robust when load rose (cohort).'), R('haugen2019', 'Elite sprint practice uses modest volumes of maximal sprints with full rest (review).')] },
    'prog.rpe': { area: 'program', label: 'Effort targets (RPE and reps in reserve)', grade: 'B', measure: true, refs: [R('zourdos2016', 'A reps-in-reserve RPE scale tracked bar speed well in trained lifters.'), R('helms2016', 'How to use RPE / reps in reserve to set loads day to day (review).')] },
    'prog.velocityLoss': { area: 'program', label: 'Stop sets when bar speed drops', grade: 'B', refs: [R('pareja2017', 'Stopping sets at 20% velocity loss gave similar strength and better jump gains than 40% loss (RCT).')] },
    'prog.fv': { area: 'program', label: 'Force-velocity profile steering', grade: 'C', refs: [R('samozino2012', 'Jump performance depends on matching the force-velocity profile to the optimum.')] },
    'prog.coverage': { area: 'program', label: 'Squat, hinge, single-leg, push and pull every week', grade: 'C', refs: [R('acsm2009', 'Programmes should include multi-joint exercises for all major muscle groups (position stand).'), R('nsca2016', 'Balanced movement patterns are standard programme design.')] },
    'prog.staticStretch': { area: 'program', label: 'No long static stretching before power work', grade: 'B', refs: [R('behm2016', 'Static stretches over 60 s per muscle can reduce strength and power for a short while; shorter holds barely matter (systematic review).')] },
    'prog.growth': { area: 'program', label: 'Growth spurt: fewer jumps, more mobility', grade: 'B', refs: [R('vanDerSluis2014', 'Injuries cluster around peak height velocity (cohort).'), R('lloyd2012', 'Adjust training load to maturity status.')] },
    'prog.recoveryDays': { area: 'program', label: 'Easy days between hard days', grade: 'C', refs: [R('foster1998', 'High monotony (no easy days) went with illness and overtraining.')] },
    'prog.strengthInjury': { area: 'program', label: 'Strength training lowers injuries', grade: 'A', refs: [R('lauersen2018', 'Strength training reduced acute and overuse injuries in a dose-dependent way (meta-analysis).'), R('lauersen2014', 'Strength training reduced sports injuries to under a third; stretching did not (meta-analysis).')] },

    // warm-up
    'warmup.performance': { area: 'warmup', label: 'Warming up improves performance', grade: 'A', refs: [R('fradkin2010', 'Warming up improved performance in about 79% of measures (meta-analysis).'), R('mcgowan2015', 'Raise temperature, then move through sport-specific, increasingly intense work (review).'), R('behm2016', 'Dynamic warm-ups improve performance straight after (systematic review).')] },
    'warmup.length': { area: 'warmup', label: 'Warm-up length (5, 10 or 15–20 minutes)', grade: 'C', refs: [R('bishop2003', 'About 5–10 minutes of moderate activity then a short recovery suits most short, intense sport (review).'), R('mcgowan2015', 'Longer warm-ups help when they stay sport-specific and don\'t tire the athlete (review).')] },
    'warmup.preventionDose': { area: 'warmup', label: 'Prevention warm-up at least twice a week', grade: 'B', refs: [R('steffen2013', 'Teams that did the FIFA 11+ most often had the biggest injury reductions (cluster RCT).'), R('soligard2008', 'The full warm-up done before training and games cut severe injuries by about half (cluster RCT).')] },
    'warmup.ramp': { area: 'warmup', label: 'Ramp-up sets of the first main lift', grade: 'C', refs: [R('mcgowan2015', 'Specific, increasingly intense warm-up sets prepare the movement being trained (review).'), R('seitz2016', 'Heavy or explosive warm-up efforts can briefly improve jump and sprint performance (meta-analysis).')] },

    // sport
    'sport.armCare': { area: 'sport', label: 'Arm care for throwing and overhead athletes', grade: 'B', refs: [R('andersson2017', 'Cut shoulder problems by 28% in throwing athletes (cluster RCT).'), R('sakata2019', 'Roughly halved throwing injuries in youth baseball (RCT).')] },
    'sport.pitchCount': { area: 'sport', label: 'Pitch counts and rest days by age', grade: 'B', refs: [R('pitchSmart', 'Daily pitch limits and required rest by age.'), R('fleisig2011', 'Pitchers who threw more than 100 innings a year were about 3.5 times as likely to be injured (cohort).')] },
    'sport.gird': { area: 'sport', label: 'Shoulder rotation range in throwers', grade: 'B', refs: [R('wilk2011', 'An internal rotation deficit of 20° or more nearly doubled injury risk (cohort).'), R('wilk2015', 'Pitchers with a flexion deficit of 5° or more had higher injury risk (cohort).')] },
    'sport.rotationalPower': { area: 'sport', label: 'Rotational power for hitters', grade: 'B', refs: [R('szymanski2007', 'Medicine ball training raised rotational strength and bat speed in high-school baseball players (RCT).'), R('welch1995', 'The swing starts with the stride and hip rotation, then the trunk and arms, in sequence.')] },
    'sport.separation': { area: 'sport', label: 'Hip-shoulder separation', grade: 'C', refs: [R('welch1995', 'Hips lead the shoulders in the swing, storing energy in the trunk.'), R('aguinaldo2007', 'Starting trunk rotation later (more separation) lowered shoulder load in pitchers.')] },
    'sport.neck': { area: 'sport', label: 'Neck strength in contact sports', grade: 'B', refs: [R('collins2014', 'Stronger necks went with fewer concussions (cohort).')] },
    'sport.decel': { area: 'sport', label: 'Landing and braking control', grade: 'B', refs: [R('hewett2005', 'Knee caving on landing predicted ACL injury in female athletes (cohort).'), R('hubscher2010', 'Landing and balance training reduce lower-limb injuries (systematic review).')] },
    'sport.prevention': { area: 'sport', label: 'Sport prevention routine', grade: 'A', refs: [R('thorborg2017', 'FIFA 11+ reduced football injuries by about a third (meta-analysis).'), R('emery2015', 'Neuromuscular training reduces injuries across youth sports (meta-analysis).')] },
    'sport.needs': { area: 'sport', label: 'Sport needs analysis', grade: 'P', refs: [R('nsca2016', 'Programme design starts from a needs analysis: movements, energy systems and common injuries of the sport.')] },
    'sport.phases': { area: 'sport', label: 'Season phases (off, pre, in, post)', grade: 'C', refs: [R('rhea2004', 'Planned phases beat unplanned training for strength (meta-analysis).'), R('bickel2011', 'In season, lower volume keeps strength if intensity stays up (RCT).')] },

    // camera
    'camera.pose': { area: 'camera', label: 'Body tracking (MediaPipe BlazePose)', grade: 'C', refs: [R('bazarevsky2020', '33 body points from one phone camera; accuracy is best side-on, in good light, with the whole body in frame.')] },
    'camera.jump': { area: 'camera', label: 'Jump height from flight time on video', grade: 'B', refs: [R('balsalobre2015', 'Jump height from high-speed phone video agreed closely with a force plate.')] },
    'camera.reliability': { area: 'camera', label: 'Real change vs test noise (MDC)', grade: 'C', refs: [R('hopkins2000', 'Typical error and the minimal detectable change separate real change from test-to-test noise.')] },
    'camera.agreement': { area: 'camera', label: 'Agreement with a reference device', grade: 'B', refs: [R('blandAltman1986', 'Bias and 95% limits of agreement are the standard way to compare a new measure with a reference.')] },
    'camera.landing': { area: 'camera', label: 'Landing screen (LESS)', grade: 'B', refs: [R('padua2009', 'The Landing Error Scoring System is valid and reliable against 3D motion capture.')] },
    'camera.world3d': { area: 'camera', label: '3D joint angles from world points', grade: 'C', refs: [R('bazarevsky2020', 'BlazePose also estimates each point in 3D (metres around the hips), so angles hold up better when the camera is a little off to the side.')] },
    'camera.coverage': { area: 'camera', label: '"Not measured" when the joint is hidden', grade: 'P', refs: [R('bazarevsky2020', 'Tracking is least accurate for hidden or blurred joints, so Motiq skips a check instead of guessing.')] },
    'camera.barTrack': { area: 'camera', label: 'Bar speed from tracking the plate', grade: 'C', refs: [R('weakley2021', 'Video and optical systems can measure bar speed; agreement depends on frame rate and calibration (review).'), R('gonzalez2010', 'Mean concentric velocity is closely related to %1RM.')] },
    'camera.twoPhone': { area: 'camera', label: 'Two phones filming at once', grade: 'P', refs: [R('bazarevsky2020', 'Each phone sees what the other hides; points are combined, weighted by how clearly each phone saw them.')] },
    'camera.baseball': { area: 'camera', label: 'Baseball camera tests (experimental)', grade: 'C', refs: [R('welch1995', 'Stride and hip-shoulder separation are standard swing and throw measures in lab studies.'), R('aguinaldo2007', 'Trunk rotation timing changes shoulder load in pitchers.')] },
  };

  // ---------- user-facing number claims ----------
  // Every specific number the app or landing page tells users about research must be registered here with its source.
  // tools/claims-audit.js scans the source for such phrases and fails on any that isn't registered.
  const CLAIMS = [
    { id: 'claim.nordic-halves', pattern: 'halve[sd]? hamstring', rule: 'prog.strengthInjury', refs: ['vanDyk2019'] },
    { id: 'claim.copenhagen-41', pattern: '41%', refs: ['haroy2019'] },
    { id: 'claim.fifa-third', pattern: 'by (roughly |about )?a third', refs: ['thorborg2017'] },
    { id: 'claim.sleep-1.7', pattern: '1\\.7\\s*(×|times|x)', refs: ['milewski2014'] },
    { id: 'claim.warmup-79', pattern: '79%', refs: ['fradkin2010'] },
    { id: 'claim.ankle-38', pattern: '38%', refs: ['mcguine2006'] },
    { id: 'claim.shoulder-28', pattern: '28%', refs: ['andersson2017'] },
    { id: 'claim.neck-5', pattern: 'about 5% lower concussion', refs: ['collins2014'] },
    { id: 'claim.gird-20', pattern: '20° or more', refs: ['wilk2011'] },
    { id: 'claim.innings-100', pattern: '100 innings', refs: ['fleisig2011'] },
    { id: 'claim.reinjury-84', pattern: '84%', refs: ['grindem2016'] },
    { id: 'claim.taper-40-60', pattern: '40[–-]60%', refs: ['bosquet2007'] },
    { id: 'claim.velocity-20', pattern: '20% velocity loss', refs: ['pareja2017'] },
    { id: 'claim.hq-60', pattern: 'under 60% of quad', refs: ['croisier2008'] },
    { id: 'claim.adductor-17', pattern: '17×', refs: ['tyler2001'] },
    { id: 'claim.nmt-30-50', pattern: '30–50% fewer injuries', refs: ['hubscher2010', 'emery2015', 'steffen2013'] },
    { id: 'claim.acl-halves', pattern: 'roughly halves ACL', refs: ['webster2018'] },
    { id: 'claim.ankle-35-40', pattern: '35–40% fewer ankle', refs: ['mcguine2006', 'hubscher2010'] },
    { id: 'claim.strength-third', pattern: 'to under a third', refs: ['lauersen2014'] },
  ];

  // ---------- lookups ----------

  function entryFor(name) {
    const C = Core();
    const lib = C && C.libraryEntry ? C.libraryEntry(name) : null;
    return lib;
  }

  function familyFor(name, block) {
    return FAMILIES.find((f) => f.test(name, block)) || null;
  }

  function withInfo(name, e, extra) {
    const t = TRANSFER[extra.familyId] || null;
    const transfer = t ? { grade: t.grade, gradeInfo: GRADES[t.grade], note: t.note, refs: t.refs.map(expand) } : null;
    return { name, quality: e.quality, grade: e.grade, gradeInfo: GRADES[e.grade], refs: e.refs.map(expand), updated: e.updated || LIBRARY_UPDATED, transfer, youth: youth(e.refs) || !!(t && youth(t.refs)), ...extra };
  }

  function forExercise(name) {
    if (!name) return null;
    const n = String(name).toLowerCase();
    const key = Object.keys(EXERCISES).find((k) => k.toLowerCase() === n);
    const lib = entryFor(name);
    const fam = lib ? familyFor(lib.name, lib.block) : null;
    if (key) return withInfo(key, EXERCISES[key], { id: `ex.${key}`, family: null, familyId: fam ? fam.id : 'practice' });
    if (lib) {
      if (fam) return withInfo(lib.name, fam, { id: `family.${fam.id}`, family: fam.label, familyId: fam.id });
      return withInfo(lib.name, { quality: 'Training', grade: 'P', refs: [R('nsca2016', 'Standard training practice; no trials on this exercise itself.')] }, { id: 'family.practice', family: 'Coaching practice', familyId: 'practice' });
    }
    const pre = Object.keys(EXERCISES).find((k) => n.startsWith(k.toLowerCase()));
    return pre ? withInfo(pre, EXERCISES[pre], { id: `ex.${pre}`, family: null, familyId: 'practice' }) : null;
  }

  const forRule = (key) => (RULES[key] ? { key, ...RULES[key], gradeInfo: GRADES[RULES[key].grade], refs: RULES[key].refs.map(expand), updated: RULES[key].updated || LIBRARY_UPDATED, changes: RULES[key].changes || [] } : null);

  // Every reviewable claim, with a stable id, for the Science review page.
  function claims() {
    const out = [];
    for (const [k, e] of Object.entries(EXERCISES)) out.push({ id: `ex.${k}`, kind: 'exercise', label: k, grade: e.grade, refs: e.refs, updated: e.updated || LIBRARY_UPDATED });
    for (const f of FAMILIES) out.push({ id: `family.${f.id}`, kind: 'family', label: f.label, grade: f.grade, refs: f.refs, updated: f.updated || LIBRARY_UPDATED });
    for (const [k, r] of Object.entries(RULES)) out.push({ id: `rule.${k}`, kind: r.area, label: r.label, grade: r.grade, measure: !!r.measure || r.area === 'camera', refs: r.refs, updated: r.updated || LIBRARY_UPDATED, changes: r.changes || [] });
    out.push({ id: 'programme.warmup', kind: 'warmup', label: PROGRAMMES.warmup.label, grade: PROGRAMMES.warmup.grade, refs: PROGRAMMES.warmup.refs, updated: LIBRARY_UPDATED });
    for (const c of CLAIMS) out.push({ id: c.id, kind: 'claim', label: `Claim: "${c.pattern.replace(/\\/g, '')}"`, grade: null, refs: c.refs.map((id) => R(id, '')), updated: LIBRARY_UPDATED });
    return out;
  }

  function sourceIds() {
    const ids = new Set();
    for (const c of claims()) for (const r of c.refs) ids.add(r.id);
    return [...ids];
  }

  // How many library exercises each grade covers (for the evidence library header).
  function coverage() {
    const C = Core();
    const out = { total: 0, A: 0, B: 0, C: 0, P: 0 };
    for (const x of (C && C.EXERCISE_LIBRARY) || []) {
      const e = forExercise(x.name);
      out.total++;
      if (e) out[e.grade]++;
    }
    return out;
  }

  const api = { GRADES, ORDER, TRANSFER, maxGrade, gradeOk, LIBRARY_UPDATED, EXERCISES, FAMILIES, PROGRAMMES: { warmup: { ...PROGRAMMES.warmup, refs: PROGRAMMES.warmup.refs.map(expand) } }, RULES, CLAIMS, forExercise, forRule, familyFor, claims, sourceIds, coverage, expand };
  if (node) module.exports = api;
  else root.Evidence = api;
})(typeof window !== 'undefined' ? window : globalThis);
