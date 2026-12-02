/*
 * Test group (pilot) tools, pure logic. Ideas 17-23 and 26, plus the coach consent override.
 *   minorDefaults(a, today)        stricter privacy for under-18s, applied once (they can change them later)
 *   displayName(a, { coach, today }) teammates see minors as "First L."
 *   canAttest(a, today)            may a coach record "parent consent form on file"? Never under 13 (COPPA)
 *   consentRows(state, consents, today)  the coach's parent-consent dashboard
 *   parentLetter(...), inviteSheetHTML(...)  printable invites with QR codes and a letter for parents
 *   quickStart(state, opts)        team quick start for any sport: sport/position-matched starter programs + a test day
 *   feedbackDue / addFeedback / stats   weekly 3-question feedback and the pilot stats page
 *   backup(state)                  everything as JSON, for the end-of-pilot export
 * Browser: window.Pilot. Node: require('./pilot.js').
 */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const C = node ? require('./core.js') : root.Core;
  const P = () => (node ? require('./program.js') : root.Program);
  const S = () => (node ? require('./sports.js') : root.Sports);
  const TD = () => (node ? require('./testday.js') : root.TestDay);
  const Cal = () => (node ? require('./calendar.js') : root.Calendar);

  const age = (a, today) => C.ageOn(a, today);
  const minor = (a, today) => {
    const x = age(a, today);
    return x != null && x < 18;
  };

  // ---------- 21: stricter defaults for minors ----------
  function minorDefaults(a, today) {
    if (!a || a.minorDefaultsAt || !minor(a, today)) return false;
    a.privacy = { ...(a.privacy || {}), shareNotes: false, autoShareForm: false, shareCycle: false };
    if (a.profile && a.profile.show) a.profile.show = { ...a.profile.show, contact: false };
    a.minorDefaultsAt = Date.now();
    return true;
  }
  const MINOR_DEFAULTS = [
    'Check-in notes stay private unless the athlete chooses to share them.',
    'Form-check videos are only shared with the coach when the athlete taps Share.',
    'Cycle tracking is never shared.',
    'Contact details are hidden on the recruiting profile.',
    'Teammates see first name and last initial on leaderboards.',
    'Testing day uses the youth battery (no max lifts) for anyone under 16.',
  ];

  function displayName(a, { coach = false, today = C.toISODate(new Date()) } = {}) {
    const name = String((a && a.name) || '').trim() || 'Athlete';
    if (coach || !minor(a, today)) return name;
    const parts = name.split(/\s+/);
    return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.` : parts[0];
  }

  // ---------- 20: consent dashboard and coach override ----------
  function canAttest(a, today) {
    const x = age(a, today);
    if (x == null) return { ok: false, reason: 'Add the athlete’s birthday first.' };
    if (x >= 18) return { ok: false, reason: 'Adults don’t need parent consent.' };
    if (x < 13) return { ok: false, reason: 'Under 13: a parent has to approve from their own account (US COPPA rule). Send the parent letter.' };
    return { ok: true, reason: '' };
  }

  // consents: { athleteId: { at, name, method } } from the server (Cloud), or {} offline.
  function consentRows(state, consents = {}, today) {
    return (state.athletes || [])
      // Under 18 here, or the server says they have a parent link (a coach can't see a waiting minor's birthday).
      .filter((a) => a.name && (minor(a, today) || consents[a.id]))
      .map((a) => {
        const c = consents[a.id];
        const at = (c && c.at) || (a.guardian && a.guardian.consentAt) || null;
        const status = at ? (c && c.method === 'coach' ? 'attested' : 'approved') : c ? 'waiting' : 'no-code';
        return { athlete: a, age: age(a, today), status, at, by: (c && c.name) || (a.guardian && a.guardian.name) || '', attest: canAttest(a, today) };
      })
      .sort((x, y) => ['no-code', 'waiting', 'attested', 'approved'].indexOf(x.status) - ['no-code', 'waiting', 'attested', 'approved'].indexOf(y.status) || x.athlete.name.localeCompare(y.athlete.name));
  }
  const STATUS = { approved: 'Parent approved', attested: 'Consent form on file (coach)', waiting: 'Waiting on parent', 'no-code': 'Parent code not made yet' };

  // ---------- 19: bulk invites and the parent letter ----------
  function parseNames(text) {
    return [...new Set(String(text || '').split(/[\n,;]+/).map((s) => s.replace(/\s+/g, ' ').trim()).filter((s) => s.length >= 2 && s.length <= 60))].slice(0, 60);
  }

  function parentLetter({ teamName = 'our team', coachName = 'Coach', athleteName = 'your athlete', parentCode = '', appUrl = 'https://getmotiq.app/' }) {
    return `Dear parent or guardian,

${athleteName} is part of a small test group for Motiq, a training app, with ${teamName}. Motiq gives athletes their workouts, checks their exercise form with the phone camera and tracks how they recover.

What we see: until you approve, coaches can't see ${athleteName}'s training, check-ins or form videos. After you approve, the coaching staff sees them. Teammates never do. Form-check videos stay on the phone unless ${athleteName} chooses to share one. Motiq never sells data or shows ads, and it is a coaching aid, not medical advice.

To approve (2 minutes):
1. Go to ${appUrl} on your phone or computer and create your own account (not your athlete's).
2. Choose "I'm a parent" and enter this parent code: ${parentCode || '(your athlete will see it in the app)'}
3. Tap Approve. You can withdraw at any time the same way, and ask us to delete everything.

Questions? Reply to ${coachName}. Privacy policy: ${appUrl}privacy.html

Thank you,
${coachName}`;
  }

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  // rows: [{ name, code, parentCode, minor }]; qr(text) -> SVG markup.
  function inviteSheetHTML({ teamName = '', coachName = '', rows = [], appUrl = 'https://getmotiq.app/', qr = null, letters = true }) {
    const card = (r) => {
      const link = `${appUrl}?code=${encodeURIComponent(r.code)}`;
      return `<section class="card"><div class="qr">${qr ? qr(link, { size: 132, label: `Join link for ${r.name}` }) : ''}</div><div>
        <div class="brand">Mot<b>iq</b> · ${esc(teamName)}</div><h2>${esc(r.name)}</h2>
        <ol><li>Scan the code, or go to <strong>${esc(appUrl.replace(/^https?:\/\//, ''))}</strong></li><li>Create your account</li><li>Choose <em>Join my team</em> and enter <span class="code">${esc(r.code)}</span></li></ol>
        <p class="small">This code is just for you and links to your profile. Don’t share it.</p></div></section>`;
    };
    const letter = (r) => `<section class="letter"><pre>${esc(parentLetter({ teamName, coachName, athleteName: r.name, parentCode: r.parentCode, appUrl }))}</pre></section>`;
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(teamName || 'Team')} invites</title>
<style>body{font:14px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#111418;margin:0;padding:20px;background:#fff}.top{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(330px,1fr));gap:12px}.card{display:flex;gap:14px;border:1.5px dashed #9aa3ae;border-radius:12px;padding:14px;break-inside:avoid}.card h2{margin:.1rem 0 .3rem;font-size:18px}.brand{font-size:12px;color:#5b6470}.brand b{color:#1f7ae0}
.code{font:700 16px ui-monospace,Menlo,monospace;letter-spacing:.08em;background:#eef2f6;padding:1px 6px;border-radius:5px}ol{margin:.2rem 0;padding-left:1.2rem}.small{font-size:12px;color:#5b6470;margin:.4rem 0 0}.qr svg{display:block}
.letter{break-before:page;padding-top:10px}.letter pre{white-space:pre-wrap;font:15px/1.55 Georgia,serif;max-width:680px}button{font:inherit;padding:8px 14px;border-radius:8px;border:1px solid #d9dde3;background:#fff;cursor:pointer}@media print{body{padding:0}.noprint{display:none}}</style></head><body>
<div class="top"><div><strong>${esc(teamName || 'Team')}</strong> · ${rows.length} invite${rows.length === 1 ? '' : 's'}${letters && rows.some((r) => r.minor) ? ' · parent letters follow' : ''}</div><button class="noprint" onclick="window.print()">Print</button></div>
<div class="grid">${rows.map(card).join('')}</div>
${letters ? rows.filter((r) => r.minor).map(letter).join('') : ''}
</body></html>`;
  }

  // ---------- 22: team quick start (any sport) ----------
  const PHASE_GOAL = { off: 'strength', pre: 'power', in: 'in-season', post: 'general', general: 'general' };
  function quickStart(state, { sport, phase = 'pre', daysPerWeek = 3, minutes = 60, weeks = 6, start, testDate = null, setSport = 'empty', today = C.toISODate(new Date()), equipment = null } = {}) {
    if (!C.SPORT_INFO[sport]) throw new Error('Pick a sport');
    const begin = start || C.addDays(C.startOfWeek(today), 7);
    state.team = { ...(state.team || {}), sport };
    const athletes = (state.athletes || []).filter((a) => a.name);
    // 'all': everyone plays the team sport (positions still differ). 'empty': only athletes without one yet.
    for (const a of athletes) if (setSport === 'all' || (setSport === 'empty' && (!a.sport || a.sport === 'other'))) a.sport = sport;
    // One program per sport + position + age group + experience, so everyone gets work matched to them.
    const groups = new Map();
    for (const a of athletes) {
      const x = age(a, today);
      const pos = S().positionFor(a.sport, a.position);
      const ag = S().ageGroup(x) || 'adult';
      const exp = x != null && x < 16 ? 'beginner' : a.level === 'college' || a.level === 'pro' ? 'advanced' : 'intermediate';
      const key = [a.sport, pos ? pos.id : '', ag, exp].join('|');
      if (!groups.has(key)) groups.set(key, { sport: a.sport, position: pos ? pos.id : a.position || '', posLabel: pos ? pos.label : '', ageGroup: ag, age: x, experience: exp, ids: [] });
      groups.get(key).ids.push(a.id);
    }
    const programs = [];
    const assignments = [];
    for (const g of groups.values()) {
      const prog = P().generateProgram({ goal: PHASE_GOAL[phase] || 'general', sport: g.sport, position: g.position, age: g.age || undefined, ageGroup: g.ageGroup, experience: g.experience, daysPerWeek, minutes, weeks, phase, ...(equipment ? { equipment } : {}) });
      const label = `${C.sportInfo(g.sport).label}${g.posLabel ? ` · ${g.posLabel}` : ''} starter`;
      const saved = P().normalizeProgram({ ...prog, name: label, source: 'generator' });
      programs.push({ program: saved, athleteIds: g.ids, group: g });
      assignments.push(...P().expandProgram(saved, begin, g.ids, { coachNote: 'Team quick start: matched to your sport and position.' }));
    }
    state.programs = [...(state.programs || []), ...programs.map((x) => x.program)];
    state.assignments = [...(state.assignments || []), ...assignments];
    // A testing day in the first week, with a battery that suits the group (no max lifts for under-16s).
    let event = null;
    const youngest = Math.min(...athletes.map((a) => age(a, today) ?? 99));
    const battery = ['baseball', 'softball'].includes(sport) && youngest >= 13 ? 'baseball' : youngest < 16 ? 'youth' : 'speed';
    const when = testDate || begin;
    if (athletes.length && Cal()) {
      event = Cal().normalizeEvent({ type: 'other', title: 'Testing day', date: when, notes: `${TD().BATTERIES[battery].label} battery: ${TD().BATTERIES[battery].tests.map((id) => C.TEST_INFO[id].name).join(', ')}. Open Performance › Testing › Testing day.` });
      state.events = [...(state.events || []), event];
    }
    return { programs, assignments, event, battery, start: begin };
  }

  // ---------- 23: weekly feedback and pilot stats ----------
  const QUESTIONS = [
    { id: 'useful', text: 'How useful was Motiq this week?', scale: ['Not at all', 'A little', 'Somewhat', 'Very', 'Can’t train without it'] },
    { id: 'confusing', text: 'What was confusing, slow or broken?' },
    { id: 'wish', text: 'What one thing would make it better?' },
  ];
  const weekOf = (d) => C.startOfWeek(d);
  function pilotOn(state, today) {
    const p = state.team && state.team.pilot;
    return !!(p && p.on && (!p.start || today >= p.start) && (!p.end || today <= p.end));
  }
  function feedbackDue(state, a, today) {
    if (!a || state.mode === 'solo' || !pilotOn(state, today)) return false;
    const p = state.team.pilot;
    if (p.start && C.daysBetween(p.start, today) < 3) return false; // give them a few days first
    return !(a.pilotFeedback || []).some((f) => f.week === weekOf(today));
  }
  function addFeedback(a, { useful, confusing = '', wish = '' }, today) {
    const u = Math.max(1, Math.min(5, Math.round(Number(useful) || 0)));
    if (!useful) throw new Error('Pick how useful it was');
    const row = { week: weekOf(today), useful: u, confusing: String(confusing).trim().slice(0, 500), wish: String(wish).trim().slice(0, 500), at: Date.now() };
    a.pilotFeedback = [...(a.pilotFeedback || []).filter((f) => f.week !== row.week), row];
    return row;
  }

  function stats(state, today, { consents = {} } = {}) {
    const ath = (state.athletes || []).filter((a) => a.name);
    const from = C.addDays(today, -6);
    const inWeek = (d) => d >= from && d <= today;
    const anDate = (x) => C.toISODate(new Date(x.createdAt));
    const active = (a, lo, hi) => (a.workouts || []).some((w) => w.date >= lo && w.date <= hi) || (a.checkins || []).some((c) => c.date >= lo && c.date <= hi) || (state.analyses || []).some((x) => x.athleteId === a.id && anDate(x) >= lo && anDate(x) <= hi);
    const weeks = [];
    for (let k = 3; k >= 0; k--) {
      const hi = C.addDays(today, -7 * k);
      const lo = C.addDays(hi, -6);
      weeks.push({ from: lo, to: hi, active: ath.filter((a) => active(a, lo, hi)).length });
    }
    const fb = ath.flatMap((a) => (a.pilotFeedback || []).map((f) => ({ ...f, athlete: a })));
    const thisWeek = fb.filter((f) => f.week === weekOf(today));
    const useful = fb.filter((f) => f.useful);
    const rows = consentRows(state, consents, today);
    const live = (state.analyses || []).filter((x) => inWeek(anDate(x)) && x.source === 'live');
    return {
      athletes: ath.length,
      active7: ath.filter((a) => active(a, from, today)).length,
      checkinRate: ath.length ? Math.round((ath.reduce((s, a) => s + (a.checkins || []).filter((c) => inWeek(c.date)).length, 0) / (ath.length * 7)) * 100) : 0,
      sessions7: ath.reduce((s, a) => s + (a.workouts || []).filter((w) => inWeek(w.date)).length, 0),
      assigned7: (state.assignments || []).filter((x) => inWeek(x.date)).length,
      completed7: (state.assignments || []).filter((x) => inWeek(x.date) && x.status === 'completed').length,
      formChecks7: (state.analyses || []).filter((x) => inWeek(anDate(x))).length,
      liveSets7: live.length,
      tests7: ath.reduce((s, a) => s + (a.tests || []).filter((t) => inWeek(t.date)).length, 0),
      weeks,
      feedback: {
        thisWeek: thisWeek.length,
        avgUseful: useful.length ? Math.round((useful.reduce((s, f) => s + f.useful, 0) / useful.length) * 10) / 10 : null,
        recent: fb.filter((f) => f.confusing || f.wish).sort((x, y) => y.at - x.at).slice(0, 12),
      },
      consent: { minors: rows.length, approved: rows.filter((r) => r.status === 'approved' || r.status === 'attested').length, waiting: rows.filter((r) => r.status === 'waiting' || r.status === 'no-code').length },
    };
  }

  // ---------- 26: end of pilot ----------
  function backup(state) {
    return JSON.stringify({ app: 'Motiq', exportedAt: new Date().toISOString(), version: state.version, state }, null, 2);
  }

  const api = { minorDefaults, MINOR_DEFAULTS, displayName, canAttest, consentRows, STATUS, parseNames, parentLetter, inviteSheetHTML, quickStart, QUESTIONS, pilotOn, feedbackDue, addFeedback, stats, backup, weekOf };
  if (node) module.exports = api;
  else root.Pilot = api;
})(typeof window !== 'undefined' ? window : globalThis);
