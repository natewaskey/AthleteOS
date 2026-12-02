/*
 * Bibliography: every paper, position stand and guideline the app cites, in one place.
 * Evidence (evidence.js) refers to these by id, so a citation is written once and checked once.
 *
 *   id: { author, year, title, journal, doi?, pmid?, url?, isbn?, kind }
 *   author: first author's surname as printed (used by the checker), plus "et al." when there are more.
 *   kind: meta (meta-analysis), sr (systematic review), rct, cohort, review (narrative), consensus
 *         (position stand / consensus statement), lab (lab or validation study), guideline, book.
 *
 * Every entry needs a DOI, a PubMed ID, an ISBN or a URL. `node tools/verify-citations.js` looks each
 * DOI up on Crossref and each PubMed ID on PubMed and fails if the author, year or title don't match.
 * CI runs it on every pull request. Browser: window.Sources. Node: require('./sources.js').
 */
(function (root) {
  'use strict';

  const S = {
    // ---------- injury prevention ----------
    vanDyk2019: { author: 'van Dyk et al.', year: 2019, title: 'Including the Nordic hamstring exercise in injury prevention programmes halves the rate of hamstring injuries: a systematic review and meta-analysis of 8459 athletes', journal: 'Br J Sports Med', doi: '10.1136/bjsports-2018-100045', pmid: '30808663', kind: 'meta' },
    haroy2019: { author: 'Harøy et al.', year: 2019, title: 'The Adductor Strengthening Programme prevents groin problems among male football players: a cluster-randomised controlled trial', journal: 'Br J Sports Med', doi: '10.1136/bjsports-2017-098937', pmid: '29891614', kind: 'rct' },
    ishoi2016: { author: 'Ishøi et al.', year: 2016, title: 'Large eccentric strength increase using the Copenhagen Adduction exercise in football: a randomized controlled trial', journal: 'Scand J Med Sci Sports', doi: '10.1111/sms.12585', pmid: '26589483', kind: 'rct' },
    thorborg2017: { author: 'Thorborg et al.', year: 2017, title: 'Effect of specific exercise-based football injury prevention programmes on the overall injury rate in football: a systematic review and meta-analysis of the FIFA 11 and 11+ programmes', journal: 'Br J Sports Med', doi: '10.1136/bjsports-2016-097066', pmid: '28087568', kind: 'meta' },
    soligard2008: { author: 'Soligard et al.', year: 2008, title: 'Comprehensive warm-up programme to prevent injuries in young female footballers: cluster randomised controlled trial', journal: 'BMJ', doi: '10.1136/bmj.a2469', pmid: '19066253', kind: 'rct' },
    steffen2013: { author: 'Steffen et al.', year: 2013, title: 'High adherence to a neuromuscular injury prevention programme (FIFA 11+) improves functional balance and reduces injury risk in Canadian youth female football players: a cluster randomised trial', journal: 'Br J Sports Med', doi: '10.1136/bjsports-2012-091886', pmid: '23559666', kind: 'rct' },
    hubscher2010: { author: 'Hübscher et al.', year: 2010, title: 'Neuromuscular training for sports injury prevention: a systematic review', journal: 'Med Sci Sports Exerc', doi: '10.1249/MSS.0b013e3181b88d37', pmid: '19952811', kind: 'sr' },
    emery2015: { author: 'Emery et al.', year: 2015, title: 'Neuromuscular training injury prevention strategies in youth sport: a systematic review and meta-analysis', journal: 'Br J Sports Med', doi: '10.1136/bjsports-2015-094639', pmid: '26084526', kind: 'meta' },
    lauersen2014: { author: 'Lauersen et al.', year: 2014, title: 'The effectiveness of exercise interventions to prevent sports injuries: a systematic review and meta-analysis of randomised controlled trials', journal: 'Br J Sports Med', doi: '10.1136/bjsports-2013-092538', pmid: '24100287', kind: 'meta' },
    lauersen2018: { author: 'Lauersen et al.', year: 2018, title: 'Strength training as superior, dose-dependent and safe prevention of acute and overuse sports injuries: a systematic review, qualitative analysis and meta-analysis', journal: 'Br J Sports Med', doi: '10.1136/bjsports-2018-099078', pmid: '30131332', kind: 'meta' },
    mcguine2006: { author: 'McGuine et al.', year: 2006, title: 'The effect of a balance training program on the risk of ankle sprains in high school athletes', journal: 'Am J Sports Med', doi: '10.1177/0363546505284191', pmid: '16476915', kind: 'rct' },
    hewett2005: { author: 'Hewett et al.', year: 2005, title: 'Biomechanical measures of neuromuscular control and valgus loading of the knee predict anterior cruciate ligament injury risk in female athletes: a prospective study', journal: 'Am J Sports Med', doi: '10.1177/0363546504269591', pmid: '15722287', kind: 'cohort' },
    padua2009: { author: 'Padua et al.', year: 2009, title: 'The Landing Error Scoring System (LESS) is a valid and reliable clinical assessment tool of jump-landing biomechanics: the JUMP-ACL study', journal: 'Am J Sports Med', doi: '10.1177/0363546509343200', pmid: '19726623', kind: 'lab' },
    collins2014: { author: 'Collins et al.', year: 2014, title: 'Neck strength: a protective factor reducing risk for concussion in high school sports', journal: 'J Prim Prev', doi: '10.1007/s10935-014-0355-2', pmid: '24930131', kind: 'cohort' },
    andersson2017: { author: 'Andersson et al.', year: 2017, title: 'Preventing overuse shoulder injuries among throwing athletes: a cluster-randomised controlled trial in 660 elite handball players', journal: 'Br J Sports Med', doi: '10.1136/bjsports-2016-096226', pmid: '27313171', kind: 'rct' },
    sakata2019: { author: 'Sakata et al.', year: 2019, title: 'Throwing injuries in youth baseball players: can a prevention program help? A randomized controlled trial', journal: 'Am J Sports Med', doi: '10.1177/0363546519861378', pmid: '31336051', kind: 'rct' },
    gabbett2016: { author: 'Gabbett', year: 2016, title: 'The training-injury prevention paradox: should athletes be training smarter and harder?', journal: 'Br J Sports Med', doi: '10.1136/bjsports-2015-095788', pmid: '26758673', kind: 'review' },
    croisier2008: { author: 'Croisier et al.', year: 2008, title: 'Strength imbalances and prevention of hamstring injury in professional soccer players: a prospective study', journal: 'Am J Sports Med', doi: '10.1177/0363546508316764', pmid: '18448578', kind: 'cohort' },
    tyler2001: { author: 'Tyler et al.', year: 2001, title: 'The association of hip strength and flexibility with the incidence of adductor muscle strains in professional ice hockey players', journal: 'Am J Sports Med', doi: '10.1177/03635465010290020301', pmid: '11292035', kind: 'cohort' },
    webster2018: { author: 'Webster & Hewett', year: 2018, title: 'Meta-analysis of meta-analyses of anterior cruciate ligament injury reduction training programs', journal: 'J Orthop Res', doi: '10.1002/jor.24043', pmid: '29737024', kind: 'meta' },
    malone2019: { author: 'Malone et al.', year: 2019, title: 'Can the workload-injury relationship be moderated by improved strength, speed and repeated-sprint qualities?', journal: 'J Sci Med Sport', doi: '10.1016/j.jsams.2018.01.010', kind: 'cohort' },

    // ---------- added 2026-12-01: change of direction, core, loaded jumps ----------
    falch2019: { author: 'Nygaard Falch et al.', year: 2019, title: 'Effect of different physical training forms on change of direction ability: a systematic review and meta-analysis', journal: 'Sports Med Open', doi: '10.1186/s40798-019-0223-y', kind: 'meta' },
    asadi2016: { author: 'Asadi et al.', year: 2016, title: 'The effects of plyometric training on change-of-direction ability: a meta-analysis', journal: 'Int J Sports Physiol Perform', doi: '10.1123/ijspp.2015-0694', kind: 'meta' },
    prieske2016: { author: 'Prieske et al.', year: 2016, title: 'Neuromuscular and athletic performance following core strength training in elite youth soccer: role of instability', journal: 'Scand J Med Sci Sports', doi: '10.1111/sms.12403', kind: 'rct' },
    coratella2018: { author: 'Coratella et al.', year: 2018, title: 'Specific adaptations in performance and muscle architecture after weighted jump-squat vs. body mass squat jump training in recreational soccer players', journal: 'J Strength Cond Res', doi: '10.1519/JSC.0000000000002463', kind: 'rct' },

    alAttar2017: { author: 'Al Attar et al.', year: 2017, title: 'Effect of injury prevention programs that include the Nordic hamstring exercise on hamstring injury rates in soccer players: a systematic review and meta-analysis', journal: 'Sports Med', doi: '10.1007/s40279-016-0638-2', kind: 'meta' },
    rumpf2016: { author: 'Rumpf et al.', year: 2016, title: 'Effect of different sprint training methods on sprint performance over various distances: a brief review', journal: 'J Strength Cond Res', doi: '10.1519/JSC.0000000000001245', kind: 'sr' },
    milanovic2015: { author: 'Milanović et al.', year: 2015, title: 'Effectiveness of high-intensity interval training (HIT) and continuous endurance training for VO2max improvements: a systematic review and meta-analysis of controlled trials', journal: 'Sports Med', doi: '10.1007/s40279-015-0365-0', kind: 'meta' },

    // ---------- baseball and throwing ----------
    fleisig2011: { author: 'Fleisig et al.', year: 2011, title: 'Risk of serious injury for young baseball pitchers: a 10-year prospective study', journal: 'Am J Sports Med', doi: '10.1177/0363546510384224', pmid: '21098816', kind: 'cohort' },
    wilk2011: { author: 'Wilk et al.', year: 2011, title: 'Correlation of glenohumeral internal rotation deficit and total rotational motion to shoulder injuries in professional baseball pitchers', journal: 'Am J Sports Med', doi: '10.1177/0363546510384223', pmid: '21131681', kind: 'cohort' },
    wilk2015: { author: 'Wilk et al.', year: 2015, title: 'Deficits in glenohumeral passive range of motion increase risk of shoulder injury in professional baseball pitchers: a prospective study', journal: 'Am J Sports Med', doi: '10.1177/0363546515594380', pmid: '26272516', kind: 'cohort' },
    byram2010: { author: 'Byram et al.', year: 2010, title: 'Preseason shoulder strength measurements in professional baseball pitchers: identifying players at risk for injury', journal: 'Am J Sports Med', doi: '10.1177/0363546509360404', pmid: '20489215', kind: 'cohort' },
    szymanski2007: { author: 'Szymanski et al.', year: 2007, title: 'Effect of twelve weeks of medicine ball training on high school baseball players', journal: 'J Strength Cond Res', doi: '10.1519/R-18415.1', kind: 'rct' },
    welch1995: { author: 'Welch et al.', year: 1995, title: 'Hitting a baseball: a biomechanical description', journal: 'J Orthop Sports Phys Ther', doi: '10.2519/jospt.1995.22.5.193', pmid: '8580946', kind: 'lab' },
    aguinaldo2007: { author: 'Aguinaldo et al.', year: 2007, title: 'Effects of upper trunk rotation on shoulder joint torque among baseball pitchers of various levels', journal: 'J Appl Biomech', doi: '10.1123/jab.23.1.42', pmid: '17585177', kind: 'lab' },
    pitchSmart: { author: 'MLB and USA Baseball', year: 2014, title: 'Pitch Smart: pitching guidelines by age', journal: 'Guideline', url: 'https://www.mlb.com/pitch-smart/pitching-guidelines', kind: 'guideline' },

    // ---------- strength, power and programming ----------
    suchomel2016: { author: 'Suchomel et al.', year: 2016, title: 'The importance of muscular strength in athletic performance', journal: 'Sports Med', doi: '10.1007/s40279-016-0486-0', pmid: '26838985', kind: 'review' },
    acsm2009: { author: 'American College of Sports Medicine', year: 2009, title: 'American College of Sports Medicine position stand. Progression models in resistance training for healthy adults', journal: 'Med Sci Sports Exerc', doi: '10.1249/MSS.0b013e3181915670', pmid: '19204579', kind: 'consensus' },
    schoenfeld2017vol: { author: 'Schoenfeld et al.', year: 2017, title: 'Dose-response relationship between weekly resistance training volume and increases in muscle mass: a systematic review and meta-analysis', journal: 'J Sports Sci', doi: '10.1080/02640414.2016.1210197', pmid: '27433992', kind: 'meta' },
    schoenfeld2017load: { author: 'Schoenfeld et al.', year: 2017, title: 'Strength and hypertrophy adaptations between low- vs. high-load resistance training: a systematic review and meta-analysis', journal: 'J Strength Cond Res', doi: '10.1519/JSC.0000000000002200', pmid: '28834797', kind: 'meta' },
    ralston2017: { author: 'Ralston et al.', year: 2017, title: 'The effect of weekly set volume on strength gain: a meta-analysis', journal: 'Sports Med', doi: '10.1007/s40279-017-0762-7', pmid: '28755103', kind: 'meta' },
    grgic2018: { author: 'Grgic et al.', year: 2018, title: 'Effects of rest interval duration in resistance training on measures of muscular strength: a systematic review', journal: 'Sports Med', doi: '10.1007/s40279-017-0788-x', pmid: '28933024', kind: 'sr' },
    rhea2004: { author: 'Rhea & Alderman', year: 2004, title: 'A meta-analysis of periodized versus nonperiodized strength and power training programs', journal: 'Res Q Exerc Sport', doi: '10.1080/02701367.2004.10609174', pmid: '15673040', kind: 'meta' },
    kiely2012: { author: 'Kiely', year: 2012, title: 'Periodization paradigms in the 21st century: evidence-led or tradition-driven?', journal: 'Int J Sports Physiol Perform', doi: '10.1123/ijspp.7.3.242', pmid: '22356774', kind: 'review' },
    bickel2011: { author: 'Bickel et al.', year: 2011, title: 'Exercise dosing to retain resistance training adaptations in young and older adults', journal: 'Med Sci Sports Exerc', doi: '10.1249/MSS.0b013e318207c15d', pmid: '21131862', kind: 'rct' },
    bosquet2007: { author: 'Bosquet et al.', year: 2007, title: 'Effects of tapering on performance: a meta-analysis', journal: 'Med Sci Sports Exerc', doi: '10.1249/mss.0b013e31806010e0', pmid: '17762369', kind: 'meta' },
    hackett2016: { author: 'Hackett et al.', year: 2016, title: 'Olympic weightlifting training improves vertical jump height in sportspeople: a systematic review with meta-analysis', journal: 'Br J Sports Med', doi: '10.1136/bjsports-2015-094951', pmid: '26626268', kind: 'meta' },
    contreras2017: { author: 'Contreras et al.', year: 2017, title: 'Effects of a six-week hip thrust vs. front squat resistance training program on performance in adolescent males: a randomized controlled trial', journal: 'J Strength Cond Res', doi: '10.1519/JSC.0000000000001510', pmid: '27253835', kind: 'rct' },
    speirs2016: { author: 'Speirs et al.', year: 2016, title: 'Unilateral vs. bilateral squat training for strength, sprints, and agility in academy rugby players', journal: 'J Strength Cond Res', doi: '10.1519/JSC.0000000000001096', pmid: '26200193', kind: 'rct' },
    wilson2012: { author: 'Wilson et al.', year: 2012, title: 'Concurrent training: a meta-analysis examining interference of aerobic and resistance exercises', journal: 'J Strength Cond Res', doi: '10.1519/JSC.0b013e31823a3e2d', pmid: '22002517', kind: 'meta' },
    reed2012: { author: 'Reed et al.', year: 2012, title: 'The effects of isolated and integrated core stability training on athletic performance measures: a systematic review', journal: 'Sports Med', doi: '10.2165/11633450-000000000-00000', pmid: '22784233', kind: 'sr' },
    seitz2016: { author: 'Seitz & Haff', year: 2016, title: 'Factors modulating post-activation potentiation of jump, sprint, throw, and upper-body ballistic performances: a systematic review with meta-analysis', journal: 'Sports Med', doi: '10.1007/s40279-015-0415-7', pmid: '26508319', kind: 'meta' },
    buist2008: { author: 'Buist et al.', year: 2008, title: 'No effect of a graded training program on the number of running-related injuries in novice runners: a randomized controlled trial', journal: 'Am J Sports Med', doi: '10.1177/0363546507307505', pmid: '17940147', kind: 'rct' },
    nsca2016: { author: 'Haff & Triplett', year: 2016, title: 'Essentials of Strength Training and Conditioning (4th edition)', journal: 'Human Kinetics', isbn: '9781492501626', kind: 'book' },

    // ---------- autoregulation and monitoring ----------
    helms2016: { author: 'Helms et al.', year: 2016, title: 'Application of the repetitions in reserve-based rating of perceived exertion scale for resistance training', journal: 'Strength Cond J', doi: '10.1519/SSC.0000000000000218', pmid: '27531969', kind: 'review' },
    zourdos2016: { author: 'Zourdos et al.', year: 2016, title: 'Novel resistance training-specific rating of perceived exertion scale measuring repetitions in reserve', journal: 'J Strength Cond Res', doi: '10.1519/JSC.0000000000001049', pmid: '26049792', kind: 'lab' },
    pareja2017: { author: 'Pareja-Blanco et al.', year: 2017, title: 'Effects of velocity loss during resistance training on athletic performance, strength gains and muscle adaptations', journal: 'Scand J Med Sci Sports', doi: '10.1111/sms.12678', pmid: '27038416', kind: 'rct' },
    weakley2021: { author: 'Weakley et al.', year: 2021, title: 'Velocity-based training: from theory to application', journal: 'Strength Cond J', doi: '10.1519/SSC.0000000000000560', kind: 'review' },
    gonzalez2010: { author: 'González-Badillo & Sánchez-Medina', year: 2010, title: 'Movement velocity as a measure of loading intensity in resistance training', journal: 'Int J Sports Med', doi: '10.1055/s-0030-1248333', pmid: '20180176', kind: 'lab' },
    foster2001: { author: 'Foster et al.', year: 2001, title: 'A new approach to monitoring exercise training', journal: 'J Strength Cond Res', pmid: '11708692', kind: 'lab' },
    foster1998: { author: 'Foster', year: 1998, title: 'Monitoring training in athletes with reference to overtraining syndrome', journal: 'Med Sci Sports Exerc', doi: '10.1097/00005768-199807000-00023', pmid: '9662690', kind: 'cohort' },
    williams2017: { author: 'Williams et al.', year: 2017, title: 'Better way to determine the acute:chronic workload ratio?', journal: 'Br J Sports Med', doi: '10.1136/bjsports-2016-096589', pmid: '27650255', kind: 'review' },
    impellizzeri2020: { author: 'Impellizzeri et al.', year: 2020, title: 'Acute:chronic workload ratio: conceptual issues and fundamental pitfalls', journal: 'Int J Sports Physiol Perform', doi: '10.1123/ijspp.2019-0864', pmid: '32502973', kind: 'review' },
    plews2013: { author: 'Plews et al.', year: 2013, title: 'Training adaptation and heart rate variability in elite endurance athletes: opening the door to effective monitoring', journal: 'Sports Med', doi: '10.1007/s40279-013-0071-8', pmid: '23852425', kind: 'review' },
    kiviniemi2007: { author: 'Kiviniemi et al.', year: 2007, title: 'Endurance training guided individually by daily heart rate variability measurements', journal: 'Eur J Appl Physiol', doi: '10.1007/s00421-007-0552-2', pmid: '17849143', kind: 'rct' },
    claudino2017: { author: 'Claudino et al.', year: 2017, title: 'The countermovement jump to monitor neuromuscular status: a meta-analysis', journal: 'J Sci Med Sport', doi: '10.1016/j.jsams.2016.08.011', pmid: '27663764', kind: 'meta' },
    saw2016: { author: 'Saw et al.', year: 2016, title: 'Monitoring the athlete training response: subjective self-reported measures trump commonly used objective measures: a systematic review', journal: 'Br J Sports Med', doi: '10.1136/bjsports-2015-094758', pmid: '26423706', kind: 'sr' },
    mclean2010: { author: 'McLean et al.', year: 2010, title: 'Neuromuscular, endocrine, and perceptual fatigue responses during different length between-match microcycles in professional rugby league players', journal: 'Int J Sports Physiol Perform', doi: '10.1123/ijspp.5.3.367', pmid: '20861526', kind: 'cohort' },

    // ---------- plyometrics, speed and conditioning ----------
    markovic2007: { author: 'Markovic', year: 2007, title: 'Does plyometric training improve vertical jump height? A meta-analytical review', journal: 'Br J Sports Med', doi: '10.1136/bjsm.2007.035113', pmid: '17347316', kind: 'meta' },
    deVillarreal2009: { author: 'de Villarreal et al.', year: 2009, title: 'Determining variables of plyometric training for improving vertical jump height performance: a meta-analysis', journal: 'J Strength Cond Res', doi: '10.1519/JSC.0b013e318196b7c6', pmid: '19197203', kind: 'meta' },
    johnson2011: { author: 'Johnson et al.', year: 2011, title: 'A systematic review: plyometric training programs for young children', journal: 'J Strength Cond Res', pmid: '21849911', kind: 'sr' },
    petrakos2016: { author: 'Petrakos et al.', year: 2016, title: 'Resisted sled sprint training to improve sprint performance: a systematic review', journal: 'Sports Med', doi: '10.1007/s40279-015-0422-8', pmid: '26553497', kind: 'sr' },
    haugen2019: { author: 'Haugen et al.', year: 2019, title: 'The training and development of elite sprint performance: an integration of scientific and best practice literature', journal: 'Sports Med Open', doi: '10.1186/s40798-019-0221-0', pmid: '31754845', kind: 'review' },
    brughelli2008: { author: 'Brughelli et al.', year: 2008, title: 'Understanding change of direction ability in sport: a review of resistance training studies', journal: 'Sports Med', doi: '10.2165/00007256-200838120-00007', pmid: '19026020', kind: 'review' },
    bishop2011: { author: 'Bishop et al.', year: 2011, title: 'Repeated-sprint ability - part II: recommendations for training', journal: 'Sports Med', doi: '10.2165/11590560-000000000-00000', pmid: '21846163', kind: 'review' },
    buchheit2013: { author: 'Buchheit & Laursen', year: 2013, title: 'High-intensity interval training, solutions to the programming puzzle: Part I: cardiopulmonary emphasis', journal: 'Sports Med', doi: '10.1007/s40279-013-0029-x', pmid: '23539308', kind: 'review' },
    seiler2010: { author: 'Seiler', year: 2010, title: 'What is best practice for training intensity and duration distribution in endurance athletes?', journal: 'Int J Sports Physiol Perform', doi: '10.1123/ijspp.5.3.276', pmid: '20861519', kind: 'review' },
    samozino2012: { author: 'Samozino et al.', year: 2012, title: 'Optimal force-velocity profile in ballistic movements--altius: citius or fortius?', journal: 'Med Sci Sports Exerc', doi: '10.1249/MSS.0b013e31822d757a', pmid: '21775909', kind: 'lab' },

    // ---------- warm-up, mobility, recovery ----------
    fradkin2010: { author: 'Fradkin et al.', year: 2010, title: 'Effects of warming-up on physical performance: a systematic review with meta-analysis', journal: 'J Strength Cond Res', doi: '10.1519/JSC.0b013e3181c643a0', pmid: '19996770', kind: 'meta' },
    mcgowan2015: { author: 'McGowan et al.', year: 2015, title: 'Warm-up strategies for sport and exercise: mechanisms and applications', journal: 'Sports Med', doi: '10.1007/s40279-015-0376-x', pmid: '26400696', kind: 'review' },
    bishop2003: { author: 'Bishop', year: 2003, title: 'Warm up II: performance changes following active warm up and how to structure the warm up', journal: 'Sports Med', doi: '10.2165/00007256-200333070-00002', pmid: '12762825', kind: 'review' },
    behm2016: { author: 'Behm et al.', year: 2016, title: 'Acute effects of muscle stretching on physical performance, range of motion, and injury incidence in healthy active individuals: a systematic review', journal: 'Appl Physiol Nutr Metab', doi: '10.1139/apnm-2015-0235', pmid: '26642915', kind: 'sr' },
    thomas2018: { author: 'Thomas et al.', year: 2018, title: 'The relation between stretching typology and stretching duration: the effects on range of motion', journal: 'Int J Sports Med', doi: '10.1055/s-0044-101146', pmid: '29506306', kind: 'sr' },
    afonso2021: { author: 'Afonso et al.', year: 2021, title: 'The effectiveness of post-exercise stretching in short-term and delayed recovery of strength, range of motion and delayed onset muscle soreness: a systematic review and meta-analysis of randomized controlled trials', journal: 'Front Physiol', doi: '10.3389/fphys.2021.677581', pmid: '34025459', kind: 'meta' },
    wiewelhove2019: { author: 'Wiewelhove et al.', year: 2019, title: 'A meta-analysis of the effects of foam rolling on performance and recovery', journal: 'Front Physiol', doi: '10.3389/fphys.2019.00376', pmid: '31024339', kind: 'meta' },
    vanHooren2018: { author: 'Van Hooren & Peake', year: 2018, title: 'Do we need a cool-down after exercise? A narrative review of the psychophysiological effects and the effects on performance, injuries and the long-term adaptive response', journal: 'Sports Med', doi: '10.1007/s40279-018-0916-2', pmid: '29663142', kind: 'review' },
    zaccaro2018: { author: 'Zaccaro et al.', year: 2018, title: 'How breath-control can change your life: a systematic review on psycho-physiological correlates of slow breathing', journal: 'Front Hum Neurosci', doi: '10.3389/fnhum.2018.00353', pmid: '30245619', kind: 'sr' },
    balban2023: { author: 'Balban et al.', year: 2023, title: 'Brief structured respiration practices enhance mood and reduce physiological arousal', journal: 'Cell Rep Med', doi: '10.1016/j.xcrm.2022.100895', pmid: '36630953', kind: 'rct' },

    // ---------- tendons ----------
    alfredson1998: { author: 'Alfredson et al.', year: 1998, title: 'Heavy-load eccentric calf muscle training for the treatment of chronic Achilles tendinosis', journal: 'Am J Sports Med', doi: '10.1177/03635465980260030301', pmid: '9617396', kind: 'cohort' },
    kongsgaard2009: { author: 'Kongsgaard et al.', year: 2009, title: 'Corticosteroid injections, eccentric decline squat training and heavy slow resistance training in patellar tendinopathy', journal: 'Scand J Med Sci Sports', doi: '10.1111/j.1600-0838.2009.00949.x', pmid: '19793213', kind: 'rct' },
    rio2015: { author: 'Rio et al.', year: 2015, title: 'Isometric exercise induces analgesia and reduces inhibition in patellar tendinopathy', journal: 'Br J Sports Med', doi: '10.1136/bjsports-2014-094386', pmid: '25979840', kind: 'rct' },
    cullinane2014: { author: 'Cullinane et al.', year: 2014, title: 'Is eccentric exercise an effective treatment for lateral epicondylitis? A systematic review', journal: 'Clin Rehabil', doi: '10.1177/0269215513491974', pmid: '23881334', kind: 'sr' },
    silbernagel2007: { author: 'Silbernagel et al.', year: 2007, title: 'Continued sports activity, using a pain-monitoring model, during rehabilitation in patients with Achilles tendinopathy: a randomized controlled study', journal: 'Am J Sports Med', doi: '10.1177/0363546506298279', pmid: '17307888', kind: 'rct' },

    // ---------- youth, sleep, health ----------
    faigenbaum2009: { author: 'Faigenbaum et al.', year: 2009, title: 'Youth resistance training: updated position statement paper from the National Strength and Conditioning Association', journal: 'J Strength Cond Res', doi: '10.1519/JSC.0b013e31819df407', pmid: '19620931', kind: 'consensus' },
    lloyd2014: { author: 'Lloyd et al.', year: 2014, title: 'Position statement on youth resistance training: the 2014 International Consensus', journal: 'Br J Sports Med', doi: '10.1136/bjsports-2013-092952', pmid: '24055781', kind: 'consensus' },
    lloyd2012: { author: 'Lloyd & Oliver', year: 2012, title: 'The youth physical development model: a new approach to long-term athletic development', journal: 'Strength Cond J', doi: '10.1519/SSC.0b013e31825760ea', kind: 'review' },
    lesinski2016: { author: 'Lesinski et al.', year: 2016, title: 'Effects and dose-response relationships of resistance training on physical performance in youth athletes: a systematic review and meta-analysis', journal: 'Br J Sports Med', doi: '10.1136/bjsports-2015-095497', pmid: '26851290', kind: 'meta' },
    behm2017: { author: 'Behm et al.', year: 2017, title: 'Effectiveness of traditional strength vs. power training on muscle strength, power and speed with youth: a systematic review and meta-analysis', journal: 'Front Physiol', doi: '10.3389/fphys.2017.00423', pmid: '28713281', kind: 'meta' },
    mirwald2002: { author: 'Mirwald et al.', year: 2002, title: 'An assessment of maturity from anthropometric measurements', journal: 'Med Sci Sports Exerc', doi: '10.1097/00005768-200204000-00020', pmid: '11932580', kind: 'lab' },
    vanDerSluis2014: { author: 'van der Sluis et al.', year: 2014, title: 'Sport injuries aligned to peak height velocity in talented pubertal soccer players', journal: 'Int J Sports Med', doi: '10.1055/s-0033-1349874', pmid: '24022568', kind: 'cohort' },
    milewski2014: { author: 'Milewski et al.', year: 2014, title: 'Chronic lack of sleep is associated with increased sports injuries in adolescent athletes', journal: 'J Pediatr Orthop', doi: '10.1097/BPO.0000000000000151', pmid: '25028798', kind: 'cohort' },
    walsh2021: { author: 'Walsh et al.', year: 2021, title: 'Sleep and the athlete: narrative review and 2021 expert consensus recommendations', journal: 'Br J Sports Med', doi: '10.1136/bjsports-2020-102025', pmid: '33144349', kind: 'consensus' },
    fullagar2015: { author: 'Fullagar et al.', year: 2015, title: 'Sleep and athletic performance: the effects of sleep loss on exercise performance, and physiological and cognitive responses to exercise', journal: 'Sports Med', doi: '10.1007/s40279-014-0260-0', pmid: '25315456', kind: 'review' },
    tanaka2008: { author: 'Tanaka & Seals', year: 2008, title: 'Endurance exercise performance in Masters athletes: age-associated changes and underlying physiological mechanisms', journal: 'J Physiol', doi: '10.1113/jphysiol.2007.141879', pmid: '17717011', kind: 'review' },
    mountjoy2018: { author: 'Mountjoy et al.', year: 2018, title: 'IOC consensus statement on relative energy deficiency in sport (RED-S): 2018 update', journal: 'Br J Sports Med', doi: '10.1136/bjsports-2018-099193', pmid: '29773536', kind: 'consensus' },
    maughan2018: { author: 'Maughan et al.', year: 2018, title: 'IOC consensus statement: dietary supplements and the high-performance athlete', journal: 'Br J Sports Med', doi: '10.1136/bjsports-2018-099027', pmid: '29540367', kind: 'consensus' },
    thomas2016: { author: 'Thomas et al.', year: 2016, title: 'American College of Sports Medicine Joint Position Statement. Nutrition and Athletic Performance', journal: 'Med Sci Sports Exerc', doi: '10.1249/MSS.0000000000000852', pmid: '26891166', kind: 'consensus' },
    mccrory2017: { author: 'McCrory et al.', year: 2017, title: 'Consensus statement on concussion in sport-the 5th international conference on concussion in sport held in Berlin, October 2016', journal: 'Br J Sports Med', doi: '10.1136/bjsports-2017-097699', pmid: '28446457', kind: 'consensus' },
    ardern2016: { author: 'Ardern et al.', year: 2016, title: '2016 Consensus statement on return to sport from the First World Congress in Sports Physical Therapy, Bern', journal: 'Br J Sports Med', doi: '10.1136/bjsports-2016-096278', pmid: '27226389', kind: 'consensus' },
    grindem2016: { author: 'Grindem et al.', year: 2016, title: 'Simple decision rules can reduce reinjury risk by 84% after ACL reconstruction: the Delaware-Oslo ACL cohort study', journal: 'Br J Sports Med', doi: '10.1136/bjsports-2016-096031', pmid: '27162233', kind: 'cohort' },

    // ---------- measurement ----------
    hopkins2000: { author: 'Hopkins', year: 2000, title: 'Measures of reliability in sports medicine and science', journal: 'Sports Med', doi: '10.2165/00007256-200030010-00001', pmid: '10907753', kind: 'review' },
    blandAltman1986: { author: 'Bland & Altman', year: 1986, title: 'Statistical methods for assessing agreement between two methods of clinical measurement', journal: 'Lancet', doi: '10.1016/S0140-6736(86)90837-8', pmid: '2868172', kind: 'lab' },
    balsalobre2015: { author: 'Balsalobre-Fernández et al.', year: 2015, title: 'The validity and reliability of an iPhone app for measuring vertical jump performance', journal: 'J Sports Sci', doi: '10.1080/02640414.2014.996184', pmid: '25555023', kind: 'lab' },
    bazarevsky2020: { author: 'Bazarevsky et al.', year: 2020, title: 'BlazePose: On-device Real-time Body Pose tracking', journal: 'arXiv', url: 'https://arxiv.org/abs/2006.10204', kind: 'lab' },
  };

  // "van Dyk et al. 2019" style short citation.
  const short = (id) => (S[id] ? `${S[id].author} ${S[id].year}` : id);
  // Best link for a source: PubMed first (stable, free abstract), then DOI, then the URL.
  const link = (id) => {
    const s = S[id];
    if (!s) return '';
    if (s.pmid) return `https://pubmed.ncbi.nlm.nih.gov/${s.pmid}/`;
    if (s.doi) return `https://doi.org/${s.doi}`;
    return s.url || '';
  };
  // Sources whose participants included adolescents (shown as "Studied in teens").
  const YOUTH = ['mcguine2006', 'collins2014', 'sakata2019', 'szymanski2007', 'contreras2017', 'emery2015', 'soligard2008', 'steffen2013', 'faigenbaum2009', 'lloyd2014', 'lloyd2012', 'lesinski2016', 'behm2017', 'prieske2016', 'milewski2014', 'fleisig2011', 'pitchSmart'];

  // Source tiers (the grading rule in evidence.js): only top-tier kinds can make a grade A.
  const TIER = { meta: 1, sr: 1, consensus: 1, rct: 2, cohort: 2, review: 3, lab: 3, guideline: 3, book: 4 };

  const KIND_LABEL = { meta: 'Meta-analysis', sr: 'Systematic review', rct: 'Randomised trial', cohort: 'Cohort study', review: 'Review', consensus: 'Position stand', lab: 'Lab / validation study', guideline: 'Guideline', book: 'Textbook' };

  const api = { SOURCES: S, KIND_LABEL, YOUTH, TIER, short, link };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Sources = api;
})(typeof window !== 'undefined' ? window : globalThis);
