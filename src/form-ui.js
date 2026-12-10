/*
 * Motiq form analysis UI: analyze flow, player with skeleton overlay, you-vs-target
 * comparison, angle chart, per-rep results, suggestions, comments and coach cues.
 * app.js calls FormUI.init(ctx) with access to state and helpers.
 */
(function (root) {
  'use strict';

  const M = root.Movement;
  let ctx = null;

  const COLORS = { good: '#22c55e', warn: '#f59e0b', bad: '#ef4444', none: '#38f2ff', ghost: '#22c55e' };
  const JOINT_BONES = {
    hip: [['sh', 'hip'], ['hip', 'kn']],
    sh: [['sh', 'hip']],
    kn: [['hip', 'kn'], ['kn', 'an']],
    an: [['kn', 'an']],
    he: [['an', 'he'], ['he', 'ft']],
    el: [['sh', 'el'], ['el', 'wr']],
    wr: [['el', 'wr']],
    okn: [['ohip', 'okn'], ['okn', 'oan']],
  };
  const RANK = { good: 0, warn: 1, bad: 2 };

  const frameCache = new Map(); // analysis id -> { frames, aspect }
  const resultCache = new Map(); // id|exercise|view -> result
  const playerTime = new Map(); // analysis id -> last time, so re-renders keep position
  const uiState = { compareRep: null, compareMode: 'overlay', skeleton: true, ghost: true, barpath: true };
  let active = null; // { id, player, result, frames, aspect, raf }
  // Telestrator: strokes are normalised 0..1 to the video frame.
  const draw = { active: false, tool: 'line', color: '#facc15', strokes: [], current: null };
  const DRAW_COLORS = ['#facc15', '#ef4444', '#22d3ee', '#ffffff'];

  const solo = () => !!(ctx && ctx.solo && ctx.solo());
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
  const esc = (s) => ctx.esc(s);
  const fmtT = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  const exInfo = (id) => M.EXERCISES[id];

  // ---------- data ----------

  const analyses = () => ctx.state().analyses;
  const byId = (id) => analyses().find((a) => a.id === id) || null;

  function visibleAnalyses() {
    const list = [...analyses()].sort((a, b) => b.createdAt - a.createdAt);
    if (ctx.role() === 'coach') return list.filter((a) => a.sharedWithCoach);
    return list.filter((a) => a.athleteId === ctx.me().id);
  }

  function unseenCount() {
    if (ctx.role() === 'coach') return analyses().filter((a) => a.sharedWithCoach && !a.seenByCoach).length;
    return analyses().filter((a) => a.athleteId === ctx.me().id && !a.seenByAthlete).length;
  }

  async function loadFrames(an) {
    if (frameCache.has(an.id)) return frameCache.get(an.id);
    let data;
    if (an.demo) {
      const sim = M.simulate(an.exercise, an.demo.opts);
      data = { frames: sim.frames, aspect: sim.aspect };
    } else {
      data = await ctx.Media.getPoses(an.id);
      if (!data) throw new Error('The pose data for this analysis is not on this device.');
    }
    frameCache.set(an.id, data);
    return data;
  }

  // Standing height (for real-world cm and m/s) and body-blueprint limits for the analysed athlete.
  function athleteFor(an) {
    return (ctx.state().athletes || []).find((a) => a.id === an.athleteId) || null;
  }
  function heightOf(a) {
    if (!a) return null;
    const g = (a.growth || []).filter((x) => x.heightCm).slice(-1)[0];
    return (g && g.heightCm) || (a.profile && a.profile.heightCm) || null;
  }

  // Strict / loose per check: fits-you defaults (age, goal), then the coach's team and per-athlete settings.
  function standardsOf(an) {
    const FP = root.FormPro;
    const a = athleteFor(an);
    if (!FP || !a) return { standards: {}, sources: [] };
    const age = ctx.C.ageOn ? ctx.C.ageOn(a, ctx.C.toISODate(new Date())) : null;
    return FP.standardsFor(ctx.state(), a, an.exercise, { age });
  }

  function computeResult(an, data) {
    const a = athleteFor(an);
    const heightCm = heightOf(a);
    const limits = (a && a.blueprint && a.blueprint.limits) || null;
    const std = standardsOf(an);
    const timeScale = an.timeScale || 1;
    const key = `${an.id}|${an.exercise}|${an.view}|${heightCm || ''}|${limits ? JSON.stringify(limits) : ''}|${an.calib ? an.calib.cmPerUnit : ''}|${timeScale}|${JSON.stringify(std.standards)}`;
    if (resultCache.has(key)) return resultCache.get(key);
    const V = root.Vision;
    const opts = { exercise: an.exercise, aspect: data.aspect, view: an.view, heightCm, limits, calib: an.calib, timeScale, standards: std.standards };
    const result = V ? V.run(data.frames, opts) : M.analyze(data.frames, opts);
    result.standardSources = std.sources;
    // Slow motion: everything was measured in real time; the player still runs on the video's clock.
    if (timeScale > 1 && result.times) {
      result.realTimes = result.times;
      result.times = result.times.map((t) => +(t * timeScale).toFixed(4));
      if (result.frames) result.frames = result.frames.map((f) => ({ ...f, t: +(f.t * timeScale).toFixed(4) }));
    }
    delete result.preparedFrames;
    result.framesRef = data.frames.filter((f) => f && f.lm && f.lm.length >= 33);
    // More data points (ideas 18, 20, 22, 23): "not measured" instead of a guess, 3D angles, hands and feet.
    const CP = root.CameraPlus;
    if (CP && !result.error) {
      CP.gate(result, result.framesRef);
      result.threeD = CP.summary3D(result, result.framesRef);
      result.extremities = CP.extremities(result.framesRef, result.side || 'L', data.aspect);
      result.timing = CP.timing(result.framesRef.map((f) => f.t));
    }
    if (a && !an.demo && result.L && result.view === 'side' && !result.error) rememberLengths(a, an, result.L);
    resultCache.set(key, result);
    return result;
  }

  // Side-on clips feed the body blueprint (#45): segment lengths per analysis, latest 12 kept.
  function rememberLengths(a, an, L) {
    const list = (a.bodyLengths || []).filter((x) => x.analysisId !== an.id);
    const r = (x) => +(+x || 0).toFixed(4);
    list.push({ analysisId: an.id, date: new Date(an.createdAt || Date.now()).toISOString().slice(0, 10), torso: r(L.torso), thigh: r(L.thigh), shin: r(L.shin), upper: r(L.upper), fore: r(L.fore) });
    a.bodyLengths = list.slice(-12);
  }

  // Keep the stored summary (for lists and the coach's roster) in sync with the result.
  function storeSummary(an, result) {
    const checks = (result.checks || []).filter((c) => !c.info).map((c) => ({ id: c.id, label: c.label, status: c.status, display: c.display, ...(c.confidenceLevel ? { conf: c.confidenceLevel } : {}) }));
    const repScores = (result.reps || []).map((r) => r.score).filter((x) => x != null).map((x) => Math.round(x));
    const seenView = ['side', 'front', 'angled'].includes(result.view) ? result.view : null;
    const changed = an.score !== (result.score ?? null) || an.reps !== result.reps?.length || JSON.stringify(an.checks) !== JSON.stringify(checks) || JSON.stringify(an.repScores || []) !== JSON.stringify(repScores) || an.seenView !== seenView;
    if (!changed) return false;
    an.repScores = repScores;
    an.seenView = seenView;
    an.score = result.error ? null : result.score ?? null;
    an.reps = result.reps ? result.reps.length : 0;
    an.checks = checks;
    return true;
  }

  // Demo analyses carry parameters instead of stored frames; fill their summaries once.
  async function ensureSummaries() {
    let changed = false;
    for (const an of analyses()) {
      if (an.score != null || !an.demo) continue;
      const data = await loadFrames(an);
      changed = storeSummary(an, computeResult(an, data)) || changed;
    }
    if (changed) {
      ctx.save();
      ctx.render();
    }
  }

  // ---------- shared bits ----------

  function scoreBand(score) {
    return score == null ? '' : score >= 80 ? 'go' : score >= 60 ? 'steady' : score >= 40 ? 'easy' : 'rest';
  }

  function miniScore(score) {
    return `<div class="mini-ring ${score == null ? '' : 'band-' + scoreBand(score)}" style="--pct:${score ?? 0}"><span>${score ?? '–'}</span></div>`;
  }

  function statusDot(status) {
    return `<span class="status-dot ${status}" aria-label="${status}"></span>`;
  }

  function topIssue(an) {
    const bad = an.checks.find((c) => c.status === 'bad') || an.checks.find((c) => c.status === 'warn');
    return bad ? `${bad.label}: ${bad.display}` : an.score != null ? 'Looking solid' : 'Not analysed yet';
  }

  // ---------- list views ----------

  function listView() {
    const coach = ctx.role() === 'coach';
    const list = visibleAnalyses();
    const exercises = M.EXERCISES;
    const intro = coach
      ? `<p class="muted" style="margin-top:0">Form checks your athletes have shared with you. Open one to review the movement, compare it to the target position and leave cues.</p>`
      : `<p class="muted" style="margin-top:0">Record a set, and Motiq tracks 33 body points on your phone to check depth, angles, bar path and tempo, then shows you what good looks like.</p>`;
    return `
      <div class="row" style="margin-bottom:.5rem"><h1 class="page-title" style="margin:0">${coach ? 'Team form checks' : 'Form analysis'}</h1><div class="spacer"></div>
        ${coach ? (root.CamCheck ? '<button class="btn btn-primary" data-form-action="coach-film">🎥 Film my athletes</button>' : '') + '<button class="btn" data-tab-link="measure">📐 Measure tools</button>' : '<button class="btn" data-tab-link="measure">📐 Measure</button><button class="btn" data-tab-link="live">🎥 Live coach</button><button class="btn btn-primary" data-form-action="new">📷 Check my form</button>'}</div>
      ${intro}
      ${coach ? teamBoardCard() : recheckCard()}
      ${coach && root.FormPlus ? root.FormPlus.reviewCard(ctx.state(), (id) => { const a = ctx.athleteById(id); return a ? ctx.athleteName(a) : 'Athlete'; }) : ''}
      ${trendsHTML(list)}
      ${
        coach
          ? ''
          : `<div class="exercise-strip">${Object.entries(exercises)
              .map(([id, e]) => `<button class="exercise-chip" data-form-action="new" data-exercise="${id}"><span>${e.icon}</span>${esc(e.label)}</button>`)
              .join('')}</div>`
      }
      ${
        list.length
          ? `<div class="analysis-grid">${list.map((an) => analysisCard(an, coach)).join('')}</div>`
          : `<div class="card empty">${coach ? 'No form checks shared yet. Athletes can send one from the Form tab.' : 'No analyses yet. Pick an exercise above to start.'}</div>`
      }`;
  }

  // Re-check reminders (idea 25): a lift that flagged something a week or more ago.
  function rechecks() {
    const FP = root.FormPro;
    return FP && ctx.role() !== 'coach' ? FP.rechecksDue(analyses(), ctx.me().id, Date.now()) : [];
  }
  function recheckCard({ compact = false } = {}) {
    const due = rechecks();
    if (!due.length) return '';
    return `<section class="card recheck-card${compact ? ' span-12' : ''}" style="${compact ? '' : 'margin-bottom:1rem'}"><div class="card-head"><h3>🔁 Time to re-check</h3><span class="muted small">See if the fix stuck</span></div>
      <ul class="list">${due
        .slice(0, 3)
        .map((d) => `<li><span class="sport-dot">${exInfo(d.exercise).icon}</span><div class="main"><strong>${esc(exInfo(d.exercise).label)}</strong><div class="muted small">${esc(d.check)} was ${d.status === 'bad' ? 'off' : 'close'} ${d.days} days ago</div></div>
          <button class="btn btn-sm btn-primary" data-form-action="new" data-exercise="${esc(d.exercise)}">📷 Re-check</button><button class="btn btn-sm btn-ghost" data-form-action="recheck-off" data-id="${esc(d.analysisId)}" aria-label="Not now">✕</button></li>`)
        .join('')}</ul>
      <p class="hint" style="margin:.3rem 0 0">Film it the same way as last time and you’ll get a before / after.</p></section>`;
  }

  // Coach team form board (idea 29): every athlete's latest check per lift, open faults, re-checks due.
  function teamBoardCard() {
    const FP = root.FormPro;
    if (!FP || solo()) return '';
    const athletes = (ctx.state().athletes || []).filter((a) => !a.archived);
    const b = FP.teamBoard(analyses(), athletes, Date.now());
    const rows = b.rows.filter((r) => r.checks);
    if (!b.lifts.length || !rows.length) return '';
    const cell = (c) => (c ? `<button class="board-cell band-${scoreBand(c.score)}" data-form-open="${esc(c.analysisId)}" title="${c.open ? `${c.open} open fault${c.open === 1 ? '' : 's'}` : 'No open faults'}${c.fixed ? ` · ${c.fixed} fixed` : ''}"><strong class="num">${c.score ?? '–'}</strong>${c.open ? `<small class="bad-t">${c.open}⚠</small>` : c.fixed ? '<small class="good-t">✓</small>' : ''}</button>` : '<span class="muted">·</span>');
    return `<section class="card team-board" style="margin-bottom:1rem"><div class="card-head"><h3>Team form board</h3><span class="muted small">${rows.length} athlete${rows.length === 1 ? '' : 's'} · latest shared check per lift</span></div>
      <div class="table-scroll"><table class="board"><thead><tr><th>Athlete</th>${b.lifts.map((l) => `<th title="${esc(exInfo(l).label)}">${exInfo(l).icon} ${esc(exInfo(l).label)}</th>`).join('')}<th>Open</th><th>Re-check</th><th>Last</th></tr></thead>
      <tbody>${rows
        .map((r) => `<tr><th scope="row">${esc(ctx.athleteName(r.athlete))}</th>${b.lifts.map((l) => `<td>${cell(r.cells[l])}</td>`).join('')}<td>${r.open ? `<span class="pill warn">${r.open}</span>` : '<span class="pill good">0</span>'}</td><td>${r.due ? `<span class="pill info">${r.due} due</span>` : ''}</td><td class="muted small">${r.last ? esc(ctx.relTime(r.last)) : ''}</td></tr>`)
        .join('')}</tbody></table></div>
      <p class="hint" style="margin:.4rem 0 0">Tap a score to open that check. ⚠ = faults still open, ✓ = a fault fixed (passed twice in a row).</p></section>`;
  }

  // Today hero (idea 28): the form checker up front on the home page.
  function todayTile() {
    if (ctx.role() === 'coach') return '';
    const me = ctx.me();
    const mine = analyses().filter((a) => a.athleteId === me.id && !a.demo && a.score != null).sort((a, b) => b.createdAt - a.createdAt);
    const last = mine[0];
    const due = rechecks()[0];
    const sub = due ? `${exInfo(due.exercise).label}: re-check ${due.check.toLowerCase()}` : last ? `Last: ${exInfo(last.exercise).label} · ${last.score}` : 'Film one set. Get your score and the one fix that matters.';
    return `<section class="tile tile-form"><div class="tile-head"><span class="eyebrow">Form check</span>${last ? `<span class="pill ${last.score >= 80 ? 'good' : last.score >= 60 ? 'info' : 'warn'}">${last.score}</span>` : ''}</div>
      <p class="small" style="margin:0">${esc(sub)}</p>
      <div class="tile-actions"><button class="btn btn-primary" data-form-action="new" ${due ? `data-exercise="${esc(due.exercise)}"` : ''}>📷 Check my form</button>${last ? `<button class="btn btn-ghost" data-form-open="${esc(last.id)}">Last result</button>` : ''}</div></section>`;
  }

  // Score over time per exercise (needs 2+ analysed checks of the same lift).
  function trendsHTML(list) {
    if (!root.ProgressUI) return '';
    const byEx = {};
    for (const an of list) if (an.score != null) (byEx[an.exercise] = byEx[an.exercise] || []).push(an);
    const multi = Object.entries(byEx).filter(([, l]) => l.length >= 2);
    if (!multi.length) return '';
    return `<section class="card" style="margin-bottom:1rem"><div class="card-head"><h3>Form trends</h3></div><div class="trend-grid">${multi
      .map(([ex, l]) => {
        const pts = [...l].sort((a, b) => a.createdAt - b.createdAt).map((a) => ({ date: ctx.C.toISODate(new Date(a.createdAt)), value: a.score }));
        const delta = pts[pts.length - 1].value - pts[0].value;
        return `<div><div class="row"><strong>${exInfo(ex).icon} ${esc(exInfo(ex).label)}</strong><div class="spacer"></div><span class="${delta >= 0 ? 'good-text' : 'pain-text'} small">${delta >= 0 ? '▲' : '▼'} ${Math.abs(delta)} pts</span></div>${root.ProgressUI.lineChart(pts, { fmt: (v) => Math.round(v), height: 130 })}</div>`;
      })
      .join('')}</div></section>`;
  }

  function analysisCard(an, coach) {
    const e = exInfo(an.exercise);
    const a = ctx.athleteById(an.athleteId);
    const isNew = coach ? !an.seenByCoach : !an.seenByAthlete;
    return `<article class="card analysis-card clickable" data-form-open="${an.id}" tabindex="0">
      <div class="row" style="flex-wrap:nowrap">
        <div class="sport-dot" aria-hidden="true">${e.icon}</div>
        <div class="main" style="min-width:0"><strong>${esc(e.label)}</strong>
          <div class="muted small">${coach && a ? esc(ctx.athleteName(a)) + ' · ' : ''}${esc(ctx.relTime(an.createdAt))}${an.reps ? ` · ${an.reps} reps` : ''}</div></div>
        <div class="spacer"></div>${miniScore(an.score)}
      </div>
      <div class="small" style="margin-top:.5rem">${esc(topIssue(an))}</div>
      <div class="row" style="margin-top:.5rem;gap:.35rem">
        ${isNew ? `<span class="pill new">${coach ? 'New' : 'New feedback'}</span>` : ''}
        ${!coach && !solo() ? (an.sharedWithCoach ? '<span class="pill info">Shared with coach</span>' : '<span class="pill">Private</span>') : ''}
        ${an.coachCues.length ? `<span class="pill good">${an.coachCues.length} coach cue${an.coachCues.length > 1 ? 's' : ''}</span>` : ''}
        ${an.demo ? '<span class="pill">Demo</span>' : ''}
      </div>
    </article>`;
  }

  // Card on the coach's athlete detail page.
  function athleteCard(athlete) {
    const list = analyses().filter((a) => a.athleteId === athlete.id && a.sharedWithCoach).sort((a, b) => b.createdAt - a.createdAt);
    return `<section class="card span-12"><div class="card-head"><h3>Form checks</h3><span class="muted small">${list.length}</span></div>
      ${list.length ? `<div class="analysis-grid">${list.slice(0, 6).map((an) => analysisCard(an, true)).join('')}</div>` : '<p class="muted">No form checks shared yet.</p>'}
    </section>`;
  }

  // Compact card inside a chat bubble.
  function messageCard(id) {
    const an = byId(id);
    if (!an) return '<div class="msg-analysis muted small">Form analysis (deleted)</div>';
    const e = exInfo(an.exercise);
    return `<button class="msg-analysis" data-form-open="${an.id}">
      <span class="sport-dot">${e.icon}</span><span class="main"><strong>${esc(e.label)} analysis</strong><span class="small">${an.score != null ? `Score ${an.score}/100 · ` : ''}${esc(topIssue(an))}</span></span><span>›</span></button>`;
  }

  // ---------- detail view ----------

  function detailView(id) {
    const an = byId(id);
    if (!an) return `<div class="card empty">This analysis no longer exists. <button class="btn" data-tab-link="form">Back</button></div>`;
    const e = exInfo(an.exercise);
    const a = ctx.athleteById(an.athleteId);
    const coach = ctx.role() === 'coach';
    return `
      <button class="btn btn-sm btn-ghost" data-tab-link="form" style="margin-bottom:.5rem">‹ ${coach ? 'Team form checks' : 'Form analysis'}</button>
      <div class="row form-head" style="margin-bottom:1rem">
        <div class="sport-dot lg" aria-hidden="true">${e.icon}</div>
        <div><h1 class="page-title" style="margin:0">${esc(e.label)}</h1>
          <div class="muted">${a ? esc(ctx.athleteName(a)) + ' · ' : ''}${esc(ctx.relTime(an.createdAt))}${an.demo ? ' · demo (simulated movement)' : ''}${an.timeScale ? ` · ${an.timeScale}× slow motion` : ''}</div></div>
        <div class="spacer"></div>
        <div class="row" style="gap:.4rem">
          ${!coach && !solo() && !an.sharedWithCoach ? '<button class="btn btn-primary" data-form-action="share">Send to coach</button>' : ''}
          <button class="btn" data-form-action="share-card" title="Make an image of this result to share">↗ Share</button>
          <details class="menu-more"><summary class="btn btn-ghost" aria-label="More">⋯</summary><div class="menu-pop">
            <label class="inline-select">Exercise <select data-form-field="exercise">${Object.entries(M.EXERCISES).map(([k, x]) => `<option value="${k}" ${k === an.exercise ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select></label>
            <label class="inline-select">Camera <select data-form-field="view">${['auto', 'side', 'front'].map((v) => `<option value="${v}" ${v === an.view ? 'selected' : ''}>${v === 'auto' ? 'Auto-detect' : v === 'side' ? 'Side-on' : 'Front-on'}</option>`).join('')}</select></label>
            <label class="inline-select">Slow motion <select data-form-field="timeScale">${[1, 2, 4, 8].map((x) => `<option value="${x}" ${(an.timeScale || 1) === x ? 'selected' : ''}>${x === 1 ? 'Normal speed' : x + '× slow'}</option>`).join('')}</select></label>
            ${root.Notes ? root.Notes.button('form', an.id, an.athleteId) : ''}
            ${root.FormPlus ? '<button class="btn" data-form-action="report">🖨 Form report</button>' : ''}
            ${root.Accuracy ? '<button class="btn btn-ghost" data-form-action="export-poses" title="Download the tracked movement to grade each check, for testing the form checker’s accuracy">⬇ Pose data</button>' : ''}
            ${!coach ? '<button class="btn btn-ghost btn-danger" data-form-action="delete">Delete</button>' : ''}
          </div></details>
        </div>
      </div>
      <div id="form-detail" data-id="${an.id}"><div class="card empty"><div class="spinner"></div>Loading analysis…</div></div>`;
  }

  // Fix this first: the one change that matters most, the rep that shows it, and the correct rep beside it.
  function topFixCard(an, result) {
    const f = M.topFix ? M.topFix(result) : null;
    if (!f) return '';
    const coach = ctx.role() === 'coach';
    const has3D = root.Demo3D && root.Demo3D.supported() && result.framesRef && result.framesRef.length;
    const how = root.HowTo && root.HowTo.forForm(an.exercise);
    return `<section class="card top-fix ${f.severity}" aria-label="Fix this first">
      <div class="top-fix-head"><span class="top-fix-tag">Fix this first</span><h3>${esc(f.title)}</h3>
        <span class="muted small">${esc(f.display)}${f.target ? ` · target: ${esc(f.target)}` : ''}${f.reps > 1 ? ` · ${f.off} of ${f.reps} reps` : ''}</span></div>
      ${f.rep ? `<figure class="freeze-wrap"><canvas class="freeze" data-freeze="${f.rep}" role="img" aria-label="Rep ${f.rep} at the moment that shows it, with the target drawn in green"></canvas><figcaption class="small muted">Rep ${f.rep} · ${esc(f.display)}${f.target ? ` · target ${esc(f.target)}` : ''} · green dashes = target</figcaption></figure>` : ''}
      <p class="top-fix-cue">${esc(f.cue)}</p>
      ${f.drill ? `<p class="small muted" style="margin:.2rem 0 0">Drill: ${esc(f.drill)}</p>` : ''}
      <div class="row" style="margin-top:.6rem;gap:.4rem;flex-wrap:wrap">
        ${f.rep ? `<button type="button" class="btn btn-sm" data-form-action="show-fix" data-rep="${f.rep}">👁 Show me on rep ${f.rep}</button>` : ''}
        ${has3D ? `<button type="button" class="btn btn-sm btn-primary" data-form-3d="${esc(an.id)}" data-rep="${f.rep || ''}"><span class="cube" aria-hidden="true"></span> ${coach ? 'Their' : 'Your'} rep vs the correct rep</button>` : ''}
        ${how && root.ExerciseDemo ? `<button type="button" class="btn btn-sm btn-ghost" data-howto-demo="${esc(an.exercise)}" data-howto-kind="form">▶ Watch the correct rep</button>` : ''}
      </div>
      <p class="small muted" style="margin:.5rem 0 0">Work on just this one. The rest is under Checks and can wait until this passes.</p>
    </section>`;
  }

  // What this form check is changing in the athlete's upcoming sessions (formplan.js).
  function programCard(an) {
    const FP = root.FormPlan;
    if (!FP) return '';
    const flags = FP.describe(ctx.state(), an.athleteId, ctx.C.toISODate(new Date())).filter((f) => f.analysisId === an.id);
    if (!flags.length) return '';
    const coach = ctx.role() === 'coach';
    return `<section class="card form-fix"><div class="card-head"><h3>🔧 ${coach ? 'Their' : 'Your'} program is adjusting</h3></div>
      <ul style="margin:0;padding-left:1.1rem">${flags
        .map((f) => `<li style="margin-bottom:.4rem"><strong>${esc(f.label)}:</strong> ${esc(f.drill)} ${f.sessions ? `added to the warm-up of ${f.sessions} upcoming session${f.sessions === 1 ? '' : 's'}` : 'will be added to the warm-up of sessions with this lift'}${f.holds.length ? `, and the weight on ${esc(f.holds.join(', '))} is held` : ''}.
          <button class="btn btn-sm btn-ghost" data-form-action="clear-flag" data-check="${esc(f.check)}">Mark as fixed</button></li>`)
        .join('')}</ul>
      <p class="small muted" style="margin:.25rem 0 .5rem">These come off by themselves once a re-check of this lift passes.</p>
      ${coach ? '' : `<button class="btn btn-sm" data-form-action="new" data-exercise="${esc(an.exercise)}">📐 Film a re-check</button>`}
    </section>`;
  }

  const FPl = () => root.FormPlus;
  // Form vs weight for this lift (idea 15), using the estimated max from logged sessions.
  function formLoadHTML(an) {
    const FP = FPl(), BP = root.BuilderPlus;
    const a = ctx.athleteById(an.athleteId);
    if (!FP || !BP || !a || !FP.LIFT_FOR[an.exercise]) return '';
    const prof = BP.liftProfile(ctx.state(), a, FP.LIFT_FOR[an.exercise], ctx.C.toISODate(new Date()));
    return prof ? FP.formLoadCard(ctx.state(), a, an.exercise, prof.recentMax) : '';
  }

  // ---------- result page (idea 14): the answer up top, the rest in tabs ----------

  const TABS = [
    ['checks', 'Checks'],
    ['charts', 'Charts'],
    ['data', 'Data'],
    ['notes', 'Notes'],
    ['more', '3D & compare'],
  ];

  // Auto-detect (idea 12): the guess, and one tap to correct it.
  function guessBanner(an) {
    if (!an.guess || an.guess.confirmed || ctx.role() === 'coach') return '';
    const others = an.guess.ids.filter((x) => x !== an.exercise && M.EXERCISES[x]).slice(0, 3);
    return `<div class="banner info guess-banner"><span>Motiq thinks this is <strong>${esc(exInfo(an.exercise).label.toLowerCase())}</strong>. Right?</span>
      <div class="row" style="gap:.35rem;flex-wrap:wrap"><button class="btn btn-sm btn-primary" data-form-action="guess" data-ex="${esc(an.exercise)}">Yes</button>${others.map((x) => `<button class="btn btn-sm" data-form-action="guess" data-ex="${esc(x)}">${exInfo(x).icon} ${esc(exInfo(x).label)}</button>`).join('')}<button class="btn btn-sm btn-ghost" data-form-action="guess-other">Something else</button></div></div>`;
  }

  // Slow motion (idea 7): asked when the reps look too slow to be real time.
  function slowMoBanner(an) {
    if (!an.slowMoAsk || an.timeScale || an.slowMoNo || ctx.role() === 'coach') return '';
    return `<div class="banner warn"><span>Each rep took a long time. Was this filmed in slow motion? Rep speed and tempo depend on it.</span>
      <div class="row" style="gap:.35rem;flex-wrap:wrap">${[2, 4, 8].map((x) => `<button class="btn btn-sm ${x === an.slowMoAsk ? 'btn-primary' : ''}" data-form-action="slowmo" data-scale="${x}">${x}× slow</button>`).join('')}<button class="btn btn-sm btn-ghost" data-form-action="slowmo" data-scale="1">No, normal speed</button></div></div>`;
  }

  // Film again (idea 21): when the camera didn't see enough, say so instead of a shaky score.
  function filmAgainCard(an, result) {
    const FP = root.FormPro;
    const fa = FP && FP.filmAgain(result);
    if (!fa || uiState.anyway === an.id) return '';
    const coach = ctx.role() === 'coach';
    return `<section class="card film-again"><div class="card-head"><h3>📷 Film this one again</h3></div>
      <p style="margin-top:0">A score from this clip wouldn’t be reliable:</p>
      <ul class="small">${fa.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
      <p class="small" style="margin:.4rem 0 .2rem"><strong>Next time</strong></p>
      <ul class="small muted">${fa.tips.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
      <div class="row" style="gap:.4rem;margin-top:.5rem">${coach ? '' : `<button class="btn btn-primary" data-form-action="new" data-exercise="${esc(an.exercise)}">📷 Film again</button>`}<button class="btn btn-ghost" data-form-action="anyway">Show the numbers anyway</button></div></section>`;
  }

  // What changed since the last check of this lift (idea 25).
  function beforeAfterHTML(an) {
    const FP = root.FormPro;
    const ba = FP && FP.beforeAfter(analyses(), an);
    if (!ba) return '';
    const fixed = ba.changes.filter((c) => c.after === 'good');
    const worse = ba.changes.filter((c) => RANK[c.after] > RANK[c.before]);
    const parts = [];
    if (fixed.length) parts.push(`✅ ${fixed.map((c) => esc(c.label)).join(', ')} now on target`);
    if (worse.length) parts.push(`⚠️ ${worse.map((c) => esc(c.label)).join(', ')} slipped`);
    return `<div class="before-after small"><span class="muted">Since ${ba.days ? `${ba.days} day${ba.days === 1 ? '' : 's'} ago` : 'last time'}: ${ba.scoreDiff >= 0 ? '+' : ''}${ba.scoreDiff} pts.</span> ${parts.join(' · ') || '<span class="muted">Same checks as last time.</span>'}${ghostButton(ba.prev.id, an.id, '👻 Before / after')}</div>`;
  }

  // "Set for you" badge (idea 17) and the coach's standard (idea 22).
  function standardsLine(result) {
    const src = result.standardSources || [];
    if (!src.length) return '';
    return `<p class="small muted std-line" style="margin:.3rem 0 0">🎯 ${src.map((x) => esc(x.text)).join(' · ')}</p>`;
  }

  function heroCard(an, result) {
    const e = exInfo(an.exercise);
    const reps = result.reps || [];
    return `<div class="readiness">
        <div class="ring band-${scoreBand(result.score)}" style="--pct:${result.score ?? 0}"><span>${result.score ?? '–'}</span></div>
        <div><h2>${result.score >= 80 ? 'Great form' : result.score >= 60 ? 'Good, with fixes' : result.score >= 40 ? 'Needs work' : 'Let’s fix this'}</h2>
          <p class="muted" style="margin:0">${e.custom ? `${fmtT(result.times[result.times.length - 1] || 0)} analysed · ${result.view}-on view` : e.gait ? `${result.cadence ? Math.round(result.cadence) + ' steps/min · ' : ''}${fmtT(result.times[result.times.length - 1] || 0)} analysed` : `${reps.length} rep${reps.length === 1 ? '' : 's'} · ${result.view}-on view`}</p>
          ${result.strengths && result.strengths.length ? `<p class="small" style="margin:.4rem 0 0">✅ ${esc(result.strengths.slice(0, 3).join(', '))}</p>` : ''}
          ${scoreChangeLine(an, result)}${standardsLine(result)}</div>
      </div>${beforeAfterHTML(an)}`;
  }

  function detailBody(an, result, data) {
    const e = exInfo(an.exercise);
    if (result.error) {
      return `${guessBanner(an)}<div class="card"><h2>We couldn’t analyse this one</h2><p>${esc(result.error)}</p>
        ${(result.warnings || []).map((w) => `<p class="muted">${esc(w)}</p>`).join('')}
        <p class="muted">Tip: ${esc(e.tips)}</p>
        ${ctx.role() === 'coach' ? '' : `<button class="btn btn-primary" data-form-action="new" data-exercise="${esc(an.exercise)}">📷 Film again</button>`}
        ${playerCard(an, result)}${discussionCards(an, result)}</div>`;
    }
    const reps = result.reps || [];
    const compareRep = reps.find((r) => r.n === uiState.compareRep) || reps.find((r) => r.n === result.keyRep) || null;
    const tab = TABS.some(([k]) => k === uiState.tab) ? uiState.tab : 'checks';
    const warns = result.warnings || [];
    const fa = filmAgainCard(an, result);
    const panel = (k, html) => `<div class="tab-panel" data-tab-panel="${k}" ${k === tab ? '' : 'hidden'}><div class="grid">${html}</div></div>`;
    const first = firstOf(an);
    return `
      ${guessBanner(an)}${slowMoBanner(an)}
      ${warns.length ? `<details class="banner warn notes-fold"><summary>${esc(warns[0])}${warns.length > 1 ? ` <span class="muted small">+${warns.length - 1} more</span>` : ''}</summary>${warns.slice(1).map((w) => `<p class="small" style="margin:.3rem 0 0">${esc(w)}</p>`).join('')}</details>` : ''}
      ${FPl() ? FPl().fatigueBanner(result) : ''}
      ${fa}
      <div class="grid result-hero ${fa ? 'muted-hero' : ''}">
        <section class="card span-7 player-card">${playerCard(an, result)}</section>
        <div class="span-5 hero-side">
          ${fa ? '' : `<section class="card score-card">${heroCard(an, result)}</section>`}
          ${fa ? '' : topFixCard(an, result)}
        </div>
      </div>
      <div class="form-tabs" role="tablist">${TABS.map(([k, l]) => `<button role="tab" data-form-action="tab" data-ftab="${k}" aria-selected="${k === tab}">${l}${k === 'notes' && an.comments.length ? ` <span class="pill">${an.comments.length}</span>` : ''}</button>`).join('')}</div>
      ${panel(
        'checks',
        `<section class="card span-12">
          <div class="card-head"><h3>Checks</h3><span class="muted small">${e.gait || e.custom ? 'Across the whole clip' : 'Steadiest frames of each rep, median across reps'}${result.confidenceLevel ? ` · ${esc(result.confidenceLevel)} confidence overall` : ''}${result.coverage != null ? ` · body seen in ${Math.round(result.coverage * 100)}% of frames` : ''}${root.Explain ? root.Explain.btn('confidence') : ''}</span></div>
          ${accuracyLine(an)}
          <ul class="list checks">${result.checks.map((c) => checkRow(an, c)).join('')}</ul>
        </section>
        ${faultHistoryCard(an)}
        ${programCard(an)}
        ${suggestionsCard(an, result)}
        ${standardsCard(an, result)}`
      )}
      ${panel(
        'charts',
        `<section class="card span-6">
          <div class="card-head"><h3>You vs target${compareRep ? ` · rep ${compareRep.n}` : ''}</h3>
            <div class="segmented small-seg"><button data-form-action="compare-mode" data-mode="overlay" aria-pressed="${uiState.compareMode === 'overlay'}">Overlay</button><button data-form-action="compare-mode" data-mode="side" aria-pressed="${uiState.compareMode === 'side'}">Side by side</button></div></div>
          <div id="compare">${compareHTML(result, data, compareRep)}</div>
        </section>
        <section class="card span-6">
          <div class="card-head"><h3>${esc(e.signalLabel)} over time</h3><span class="muted small">Tap the chart to jump there</span></div>
          <div id="form-chart">${chartSVG(result)}</div>
          ${reps.length ? `<div class="rep-strip">${reps.map((r) => `<button class="rep-btn ${repStatus(r)}" data-form-action="rep" data-rep="${r.n}" aria-pressed="${compareRep && compareRep.n === r.n}">Rep ${r.n}<small>${r.score ?? '–'}</small></button>`).join('')}</div>` : ''}
          ${velocityHTML(result)}
          ${barPathHTML(result)}
        </section>
        ${FPl() ? FPl().timelineCard(result) : ''}`
      )}
      ${panel('data', `${twoAngleCard(an, result)}${dataPointsCard(an, result)}${barTrackCard(an, result)}${formLoadHTML(an)}${FPl() ? FPl().refilmCard(result) : ''}`)}
      ${panel('notes', discussionCards(an, result).replace('class="card span-6"', 'class="card span-12"'))}
      ${panel(
        'more',
        `<section class="card span-12"><div class="card-head"><h3>3D and compare</h3></div>
          <div class="row" style="gap:.5rem;flex-wrap:wrap">
          ${root.Demo3D && root.Demo3D.supported() ? `<button type="button" class="btn replay-3d-btn" data-form-3d="${esc(an.id)}"><span class="cube" aria-hidden="true"></span> 3D replay</button>` : ''}
          ${first ? `${ghostButton(first.id, an.id, '👻 Compare with your first check')}${an.videoId && first.videoId ? `<button type="button" class="btn btn-ghost" data-form-sync="${esc(first.id)}:${esc(an.id)}">↔ Rep by rep</button>` : ''}` : ''}
          </div>
          <p class="muted small" style="margin:.5rem 0 0">${first ? `First ${esc(e.label.toLowerCase())} check: score ${first.score}. ` : ''}Spin your best rep in 3D next to the model rep.</p></section>`
      )}`;
  }

  // One check: status, value, target, and how sure we are (borderline, standard, agreement).
  function checkRow(an, c) {
    const lvl = c.standard && c.standard !== 'standard' ? `<span class="pill std-pill" title="Set by ${c.standard === 'strict' ? 'a stricter' : 'a looser'} standard">${c.standard}</span>` : '';
    const border = c.borderline ? '<span class="pill warn-soft" title="Just inside the target range: count it as good, but watch it">borderline</span>' : '';
    return `<li class="${c.notMeasured ? 'not-measured' : ''}">${statusDot(c.info ? 'info' : c.notMeasured ? 'na' : c.status)}
      <div class="main"><strong>${esc(c.label)}</strong>${root.Explain ? root.Explain.btn(`${an.exercise}.${c.id}`) : ''} <span class="muted">· ${esc(c.display || '')}</span>${c.notMeasured ? '' : confBadge(c)}${border}${lvl}${agreeChip(an, c)}${trustChip(c)}${root.ValidationUI && !c.info ? root.ValidationUI.betaChip(an.exercise, c.id) : ''}
        <div class="muted small">${c.notMeasured ? `${esc(c.whyNot || '')} Film again with this joint in clear view.` : `Target: ${esc(c.target || '')}${c.reps > 1 && c.off ? ` · ${c.off} of ${c.reps} reps off` : ''}${c.downgraded ? ' · Looked off, but the camera view was unclear. Film again to confirm.' : ''}`}</div></div>${c.info || c.notMeasured ? '' : labelButtons(an, c)}</li>`;
  }

  // Accuracy shown per check (idea 27): how often a person watching agreed with the camera.
  function agreeChip(an, c) {
    const FP = root.FormPro;
    if (!FP || c.info || c.notMeasured) return '';
    const g = FP.agreement(analyses(), an.exercise)[c.id];
    if (!g || g.n < 3) return '';
    const tone = g.pct >= 85 ? 'good' : g.pct >= 70 ? 'info' : 'warn';
    return ` <span class="pill ${tone} agree-chip" title="People who watched agreed with the camera on ${g.right} of ${g.n} rated clips">agreed ${g.right}/${g.n}</span>`;
  }

  // Fault history (idea 23): every check that was ever off for this lift, and which are fixed.
  function faultHistoryCard(an) {
    const FP = root.FormPro;
    if (!FP) return '';
    const list = FP.faultHistory(analyses().filter((x) => ctx.role() !== 'coach' || x.sharedWithCoach), an.athleteId, an.exercise);
    if (!list.length) return '';
    const dot = (st) => `<i class="fh-dot ${st}" title="${st}"></i>`;
    return `<section class="card span-6"><div class="card-head"><h3>Fault history</h3><span class="muted small">${esc(exInfo(an.exercise).label)}</span></div>
      <ul class="list fault-hist">${list
        .map((f) => `<li><div class="main"><strong>${esc(f.label)}</strong> ${f.fixed ? '<span class="pill good">✓ Fixed</span>' : f.open ? '<span class="pill warn">Working on it</span>' : '<span class="pill info">Passed once</span>'}
          <div class="fh-row">${f.history.slice(-10).map((h) => dot(h.status)).join('')}</div></div></li>`)
        .join('')}</ul>
      <p class="hint" style="margin:.3rem 0 0">Oldest to newest. A fault counts as fixed after it passes two checks in a row.</p></section>`;
  }

  // Coach standards (idea 22): stricter or looser per check, for the team or for this athlete.
  function standardsCard(an, result) {
    if (ctx.role() !== 'coach' || solo()) return '';
    const st = ctx.state();
    const team = ((st.coach && st.coach.formStandards) || {})[an.exercise] || {};
    const a = athleteFor(an);
    const mine = ((a && a.formStandards) || {})[an.exercise] || {};
    const scope = uiState.stdScope === 'athlete' ? 'athlete' : 'team';
    const cur = scope === 'team' ? team : mine;
    const rows = (result.checks || []).filter((c) => !c.info && !c.notMeasured);
    if (!rows.length) return '';
    return `<section class="card span-6"><div class="card-head"><h3>Standards</h3>
        <div class="segmented small-seg"><button data-form-action="std-scope" data-scope="team" aria-pressed="${scope === 'team'}">Whole team</button><button data-form-action="std-scope" data-scope="athlete" aria-pressed="${scope === 'athlete'}">${esc(a ? ctx.athleteName(a).split(' ')[0] : 'Athlete')} only</button></div></div>
      <p class="small muted" style="margin-top:0">How strict each ${esc(exInfo(an.exercise).label.toLowerCase())} check is. Stricter narrows what counts as good, looser widens it. ${scope === 'athlete' ? 'This athlete’s setting beats the team one.' : 'Applies to every athlete’s checks of this lift.'}</p>
      <ul class="list std-list">${rows
        .map((c) => {
          const v = cur[c.id] || 'standard';
          return `<li><div class="main"><strong>${esc(c.label)}</strong></div><div class="segmented small-seg">${['strict', 'standard', 'loose'].map((l) => `<button data-form-action="standard" data-check="${esc(c.id)}" data-level="${l}" data-scope="${scope}" aria-pressed="${v === l}">${l[0].toUpperCase() + l.slice(1)}</button>`).join('')}</div></li>`;
        })
        .join('')}</ul></section>`;
  }

  // "Was this right?" on each check: builds a record of how often the camera agrees with the coach's eye.
  function labelButtons(an, c) {
    const v = (an.labels || {})[c.id];
    return `<div class="label-btns" role="group" aria-label="Was this check right?"><span class="muted small">Right?</span><button class="btn btn-xs ${v === 'right' ? 'on' : ''}" data-form-action="label" data-check="${esc(c.id)}" data-v="right" aria-pressed="${v === 'right'}">Yes</button><button class="btn btn-xs ${v === 'wrong' ? 'on' : ''}" data-form-action="label" data-check="${esc(c.id)}" data-v="wrong" aria-pressed="${v === 'wrong'}">No</button></div>`;
  }

  function accuracyLine(an) {
    if (!root.Reliability) return '';
    const mine = analyses().filter((x) => x.exercise === an.exercise && x.labels && Object.keys(x.labels).length);
    const acc = root.Reliability.labelAccuracy(mine);
    if (!acc.n) return `<p class="hint" style="margin:0 0 .4rem">Tap Yes or No on a check if you can see whether it was right. Over time this shows how often the camera agrees with a coach’s eye for ${esc(exInfo(an.exercise).label.toLowerCase())}. ${root.ValidationUI ? '<button type="button" class="link-btn" data-val="open">How accurate is the camera?</button>' : ''}</p>`;
    const worst = Object.values(acc.byCheck).filter((c) => c.n >= 3).sort((a, b) => a.right / a.n - b.right / b.n)[0];
    return `<p class="hint" style="margin:0 0 .4rem"><strong>Camera agreed ${acc.pct}% of the time</strong> on ${acc.n} rated ${esc(exInfo(an.exercise).label.toLowerCase())} checks${worst && worst.right / worst.n < 0.7 ? ` · least reliable: ${esc(worst.label)} (${Math.round((worst.right / worst.n) * 100)}%), double-check it by eye` : ''}. ${root.ValidationUI ? '<button type="button" class="link-btn" data-val="open">How accurate is the camera?</button>' : ''}</p>`;
  }

  // Score change vs the last check of the same lift, judged against how much the reps varied.
  function scoreChangeLine(an, result) {
    if (!root.Reliability || result.score == null) return '';
    const prev = analyses().filter((x) => x.id !== an.id && x.athleteId === an.athleteId && x.exercise === an.exercise && x.createdAt < an.createdAt && x.score != null).sort((a, b) => b.createdAt - a.createdAt)[0];
    if (!prev) return '';
    const cur = (result.reps || []).map((r) => r.score).filter((x) => x != null);
    const ch = root.Reliability.scoreChange(prev.repScores && prev.repScores.length ? prev.repScores : [prev.score], cur.length ? cur : [result.score]);
    if (ch.diff == null) return '';
    const txt = ch.real ? `${ch.diff > 0 ? 'Up' : 'Down'} ${Math.abs(ch.diff)} since last time, a real change (noise ±${ch.band})` : `${ch.diff >= 0 ? '+' : ''}${ch.diff} since last time, within rep-to-rep noise (±${ch.band})`;
    return `<p class="small ${ch.real ? (ch.diff > 0 ? 'good-t' : 'bad-t') : 'muted'}" style="margin:.3rem 0 0">${esc(txt)}</p>`;
  }

  function confBadge(c) {
    if (!c.confidenceLevel || c.info) return '';
    const why = c.confidenceWhy && c.confidenceWhy.length ? `: ${c.confidenceWhy.join(', ')}` : '';
    return ` <span class="conf conf-${c.confidenceLevel}" title="${esc(`How sure the camera is${why}`)}">${c.confidenceLevel === 'high' ? 'sure' : c.confidenceLevel === 'medium' ? 'fairly sure' : 'unsure'}</span>`;
  }

  function barPathHTML(result) {
    const bp = result.barPath;
    if (!bp) return '';
    const unit = (cm, rel) => (cm != null ? `${cm} cm` : `${Math.round(rel * 100)}% of leg length`);
    const lim = 0.08;
    return `<div class="small" style="margin-top:.6rem"><strong>Bar path</strong>${root.Explain ? root.Explain.btn('barpath') : ''} <span class="muted">· estimated from your ${bp.point === 'sh' ? 'shoulders' : 'hands'}. Turn on the bar path toggle above the video to see it.</span>
      <div class="muted">Sideways drift: ${unit(bp.driftCm, bp.drift)} per rep (${bp.drift <= lim ? 'straight, good' : 'drifts, keep it over mid-foot'})${result.calibration ? '' : ' · add your height in your profile to see centimetres'}</div></div>`;
  }

  // Two-angle combine (#61): a side-on and a front-on clip of the same lift within 3 days.
  function partnerFor(an) {
    const viewOf = (x) => (x.view === 'auto' ? x.seenView : x.view);
    const other = viewOf(an) === 'front' ? 'side' : 'front';
    return analyses()
      .filter((x) => x.id !== an.id && x.athleteId === an.athleteId && x.exercise === an.exercise && viewOf(x) === other && Math.abs((x.createdAt || 0) - (an.createdAt || 0)) < 3 * 864e5)
      .sort((a, b) => Math.abs(a.createdAt - an.createdAt) - Math.abs(b.createdAt - an.createdAt))[0] || null;
  }

  function twoAngleCard(an, result) {
    const V = root.Vision;
    const e = exInfo(an.exercise);
    if (!V || e.gait || e.custom || result.error) return '';
    const p = partnerFor(an);
    if (!p) {
      const v = an.view === 'auto' ? result.view : an.view;
      if ((v !== 'side' && v !== 'front') || !e.views || e.views.length < 2) return '';
      return `<section class="card span-12"><div class="card-head"><h3>Add a second angle</h3></div>
        <p class="muted small" style="margin:0 0 .6rem">Film the same lift from the ${v === 'front' ? 'side' : 'front'} too. Side-on measures depth, lean and bar path; front-on measures knees caving in and shifting. Together you get one full report, and each check comes from the angle that sees it best. Got two phones? Film the same set on both at once: Motiq lines them up from the movement, with no clap or countdown needed.</p>
        ${ctx.role() === 'coach' ? '' : `<button class="btn btn-primary btn-sm" data-form-action="second-angle" data-exercise="${an.exercise}" data-view="${v === 'front' ? 'side' : 'front'}">📷 Film the ${v === 'front' ? 'side' : 'front'} angle now</button>`}</section>`;
    }
    const pd = frameCache.get(p.id);
    if (!pd) {
      loadFrames(p).then(() => ctx.render()).catch(() => {});
      return '';
    }
    const pr = computeResult(p, pd);
    const c = V.combine(result, pr);
    if (!c) return '';
    // Two phones at once (idea 21): line the clips up by the movement itself, then pair reps and merge 3D points.
    const CP = root.CameraPlus;
    let twoPhone = '';
    if (CP) {
      const sync = CP.syncOffset(result.framesRef, pr.framesRef);
      const sameSet = sync.ok && Math.abs((an.createdAt || 0) - (p.createdAt || 0)) < 30 * 60e3;
      if (sameSet) {
        const pairs = CP.pairReps(result, pr, sync.offset);
        const fused = CP.fuseWorld(result.framesRef, pr.framesRef, sync.offset);
        const f3 = fused ? CP.summary3D(result, fused) : null;
        twoPhone = `<div class="two-phone"><p class="small" style="margin:0 0 .3rem"><strong>Filmed on two phones at once.</strong> Synced from the movement (${sync.offset > 0 ? '+' : ''}${sync.offset.toFixed(2)} s, match ${Math.round(sync.r * 100)}%), ${pairs.length} of ${(result.reps || []).length} reps matched.</p>
          ${pairs.length ? `<div class="rep-pairs">${pairs.map((x) => `<span class="pill ${repStatus({ score: Math.min(x.a.score ?? 100, x.b.score ?? 100) })}">Rep ${x.a.n}: ${x.a.score ?? '–'} / ${x.b.score ?? '–'}</span>`).join(' ')}</div>` : ''}
          ${f3 && f3.knee != null ? `<p class="small muted" style="margin:.3rem 0 0">3D from both phones: knee bend ${Math.round(f3.knee)}°${f3.kneeIn != null ? `, knee ${Math.abs(Math.round(f3.kneeIn))}° ${f3.kneeIn > 0 ? 'in' : 'out'}` : ''}, trunk ${Math.round(f3.trunk)}° from upright.</p>` : ''}</div>`;
        if (!an.pair || an.pair.id !== p.id) {
          an.pair = { id: p.id, offset: sync.offset, r: sync.r };
          setTimeout(() => ctx.save(), 0);
        }
      }
    }
    return `<section class="card span-12"><div class="card-head"><h3>Both angles together · ${c.score ?? '–'}</h3><div class="row" style="gap:.3rem">${an.videoId && p.videoId ? `<button class="btn btn-sm btn-ghost" data-form-sync="${esc(p.id)}:${esc(an.id)}">↔ Rep by rep</button>` : ''}<button class="btn btn-sm btn-ghost" data-form-open="${p.id}">Open the ${esc(p.view)} clip</button></div></div>
      <p class="muted small" style="margin:0 0 .5rem">Each check comes from the angle that sees it best: ${c.fromSide} from the side, ${c.fromFront} from the front.</p>${twoPhone}
      <ul class="list checks">${c.checks.filter((x) => !x.info).map((x) => `<li>${statusDot(x.status)}<div class="main"><strong>${esc(x.label)}</strong> <span class="muted">· ${esc(x.display || '')} · ${esc(x.from)}</span></div></li>`).join('')}</ul></section>`;
  }

  // Trust label on a number (idea 34): Measured, Estimated or Rule of thumb.
  function trustChip(c) {
    const T = root.Trust;
    if (!T || c.info || c.notMeasured) return '';
    return T.chip(T.forCheck(c));
  }

  // ---------- more data points (ideas 18, 20, 22) ----------

  function dataPointsCard(an, result) {
    if (result.error) return '';
    const d3 = result.threeD;
    const ex = result.extremities;
    const tm = result.timing;
    const T = root.Trust;
    const chip = (lvl) => (T ? T.chip(lvl) : '');
    const rows = [];
    if (d3) {
      if (d3.knee != null) rows.push(['Knee bend (3D)', `${Math.round(d3.knee)}°`, 'estimated', 'From the model’s 3D points, so it holds up when the camera is a little off to the side.']);
      if (d3.hip != null) rows.push(['Hip bend (3D)', `${Math.round(d3.hip)}°`, 'estimated', '']);
      if (d3.kneeIn != null && Math.abs(d3.kneeIn) >= 1) rows.push(['Knee in / out (3D)', `${Math.abs(Math.round(d3.kneeIn))}° ${d3.kneeIn > 0 ? 'in' : 'out'}`, 'estimated', 'How far the knee sits inside or outside the hip-ankle line, seen from the front of the body.']);
    }
    if (ex) {
      if (ex.heelLift != null) rows.push(['Heel lift', ex.heelLift < 4 ? 'Heels stayed down' : `${Math.round(ex.heelLift)}% of shin length`, 'measured', 'From the heel and toe points.']);
      for (const sd of ['L', 'R']) if (ex.toeOut && ex.toeOut[sd] != null) rows.push([`Toes out (${sd === 'L' ? 'left' : 'right'})`, `${Math.round(ex.toeOut[sd])}°`, 'estimated', '']);
      if (ex.wristExt != null && ['bench', 'ohp', 'pushup', 'frontsquat', 'pushpress', 'clean'].includes(an.exercise)) rows.push(['Wrist bend', `${Math.round(ex.wristExt)}°`, 'estimated', 'From the elbow, wrist and index-finger points; a stand-in for a hand tracker.']);
      if (ex.gripWidth != null && ['bench', 'ohp', 'row', 'pullup', 'deadlift', 'pushpress', 'clean'].includes(an.exercise)) rows.push(['Grip width', `${ex.gripWidth}× shoulder width`, 'estimated', '']);
    }
    const timingLine = tm && tm.fps ? `${tm.fps} frames a second analysed${tm.dropped ? ` · ${tm.dropped} frame${tm.dropped === 1 ? '' : 's'} missing from the recording` : ' · no dropped frames'}${result.blurShare ? ` · ${Math.round(result.blurShare * 100)}% of frames blurry` : ''}${an.timing && an.timing.real ? ' · real frame times' : ''}${an.model === 'heavy' ? ' · most accurate model' : ''}` : '';
    if (!rows.length && !timingLine) return '';
    return `<section class="card span-12"><div class="card-head"><h3>More data points</h3><span class="muted small">${result.notMeasured ? `${result.notMeasured} check${result.notMeasured === 1 ? '' : 's'} not measured` : 'Everything was in view'}</span></div>
      ${rows.length ? `<ul class="list dp-list">${rows.map(([l, v, lvl, why]) => `<li><div class="main"><strong>${esc(l)}</strong> <span class="muted">· ${esc(v)}</span>${chip(lvl)}${why ? `<div class="muted small">${esc(why)}</div>` : ''}</div></li>`).join('')}</ul>` : ''}
      ${timingLine ? `<p class="hint" style="margin:.4rem 0 0">${esc(timingLine)}</p>` : ''}
      ${result.blurShare > 0.2 ? '<p class="small warn-t" style="margin:.3rem 0 0">Lots of blurry frames: add light, or use slow-motion, so fast parts of the rep are sharp.</p>' : ''}</section>`;
  }

  // ---------- bar tracking from the plate (idea 19) ----------

  const BARBELL = ['squat', 'frontsquat', 'deadlift', 'rdl', 'bench', 'ohp', 'pushpress', 'row', 'hipthrust', 'clean'];
  const barState = { an: null, frames: null, plate: null, result: null, scale: 1, job: null };

  function barTrackCard(an, result) {
    if (!root.BarTrack || !BARBELL.includes(an.exercise) || !an.videoId || result.error) return '';
    const bt = an.barTrack;
    const T = root.Trust;
    if (!bt) return `<section class="card span-12"><div class="card-head"><h3>Bar speed from the plate</h3>${T ? T.chip('measured') : ''}</div>
      <p class="muted small" style="margin:0 0 .6rem">Tap the middle of the plate on the first frame. Motiq finds its edge, uses the plate’s real size (45 cm) for scale and follows it through the set: bar speed, range and drift for every rep, without a sensor. Film side-on with the plate end facing the phone.</p>
      <button class="btn btn-sm btn-primary" data-form-action="bar-track">🎯 Track the plate</button></section>`;
    const best = Math.max(...bt.reps.map((r) => r.mcv), 0);
    return `<section class="card span-12"><div class="card-head"><h3>Bar speed from the plate</h3>${T ? T.chip('measured') : ''}<button class="btn btn-sm btn-ghost" data-form-action="bar-track">Track again</button></div>
      <div class="table-wrap"><table class="rc-table"><thead><tr><th>Rep</th><th class="num">Mean speed</th><th class="num">Peak</th><th class="num">Range</th><th class="num">Drift</th></tr></thead><tbody>
      ${bt.reps.map((r) => `<tr><td>${r.n}</td><td class="num"><strong>${r.mcv.toFixed(2)} m/s</strong>${best && r.mcv < best * 0.8 ? ' <span class="pill warn">−' + Math.round((1 - r.mcv / best) * 100) + '%</span>' : ''}</td><td class="num">${r.peak.toFixed(2)}</td><td class="num">${r.rom} cm</td><td class="num">${r.drift} cm</td></tr>`).join('')}
      </tbody></table></div>
      <p class="hint" style="margin:.4rem 0 0">${bt.velocityLoss != null ? `Speed dropped ${bt.velocityLoss}% from the fastest rep to the last. ` : ''}Mean speed is the upward part of each rep. A bar-speed sensor is more exact; use Camera › How accurate to compare them.</p></section>`;
  }

  function grayToCanvas(cv, f) {
    cv.width = f.w;
    cv.height = f.h;
    const g = cv.getContext('2d');
    const img = g.createImageData(f.w, f.h);
    for (let i = 0, k = 0; i < f.gray.length; i++, k += 4) (img.data[k] = img.data[k + 1] = img.data[k + 2] = f.gray[i]), (img.data[k + 3] = 255);
    g.putImageData(img, 0, 0);
    return g;
  }

  async function openBarTrack(an) {
    if (!root.BarTrack || !an.videoId) return;
    const url = await ctx.Media.url(an.videoId).catch(() => null);
    if (!url) return ctx.toast('That video isn’t on this device.');
    Object.assign(barState, { an, frames: null, plate: null, result: null });
    Dialogs.html(`<div class="eyebrow">Bar tracking</div><h2 id="app-dialog-title">Track the plate</h2>
      <div class="bt-stage"><canvas data-bt-canvas></canvas></div>
      <p class="small" data-bt-msg>Reading the video…</p>
      <div data-bt-out></div>
      <div class="dialog-actions"><button type="button" class="btn btn-ghost" data-dlg-cancel>Close</button><button type="button" class="btn" data-form-action="bar-run" disabled>Track the bar</button><button type="button" class="btn btn-primary" data-form-action="bar-save" hidden>Save</button></div>`, { wide: true }).then(() => barState.job && barState.job.abort());
    const d = Dialogs.el();
    const msg = d.querySelector('[data-bt-msg]');
    barState.job = new AbortController();
    try {
      const start = an.trim ? an.trim.start : 0;
      const r = await root.BarTrack.readFrames(url, { fps: Math.min(60, Math.max(30, an.fps || 30)), width: 320, maxSeconds: an.trim ? an.trim.end : 30, signal: barState.job.signal, onProgress: (f) => (msg.textContent = `Reading the video… ${Math.round(f * 100)}%`) });
      barState.frames = r.frames.filter((f) => f.t >= start);
      const cv = d.querySelector('[data-bt-canvas]');
      grayToCanvas(cv, barState.frames[0]);
      msg.innerHTML = '<strong>Tap the middle of the plate.</strong> Use the plate end facing the phone.';
      cv.addEventListener('click', (e) => {
        const b = cv.getBoundingClientRect();
        const x = Math.round(((e.clientX - b.left) / b.width) * cv.width), y = Math.round(((e.clientY - b.top) / b.height) * cv.height);
        const f = barState.frames[0];
        const p = root.BarTrack.findPlate(f.gray, f.w, f.h, x, y);
        barState.plate = p;
        const g = grayToCanvas(cv, f);
        g.strokeStyle = '#38f2ff';
        g.lineWidth = 2;
        g.beginPath();
        g.arc(p.x, p.y, p.r || 10, 0, Math.PI * 2);
        g.stroke();
        msg.textContent = p.r ? `Plate found: ${p.r * 2} px across, so 1 px ≈ ${root.BarTrack.cmPerPxFrom(p.r).toFixed(2)} cm. If the circle is off, tap again.` : 'Couldn’t find the plate edge there. Tap the centre of the plate.';
        d.querySelector('[data-form-action="bar-run"]').disabled = !p.r;
      });
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      msg.textContent = err && err.message ? err.message : 'Couldn’t read the video.';
    }
  }

  function runBarTrack() {
    const d = Dialogs.el();
    if (!barState.frames || !barState.plate || !barState.plate.r) return;
    const msg = d.querySelector('[data-bt-msg]');
    msg.textContent = 'Following the plate…';
    setTimeout(() => {
      const BT = root.BarTrack;
      const path = BT.track(barState.frames, barState.plate);
      const res = BT.analyze(path, { cmPerPx: BT.cmPerPxFrom(barState.plate.r) });
      barState.result = { ...res, cmPerPx: BT.cmPerPxFrom(barState.plate.r) };
      const cv = d.querySelector('[data-bt-canvas]');
      const g = grayToCanvas(cv, barState.frames[0]);
      g.strokeStyle = '#38f2ff';
      g.lineWidth = 2;
      g.beginPath();
      path.filter((p) => !p.lost).forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
      g.stroke();
      const lostPct = Math.round((res.lost / Math.max(1, path.length)) * 100);
      msg.textContent = res.reps.length ? `${res.reps.length} rep${res.reps.length === 1 ? '' : 's'} found${lostPct > 10 ? ` · lost the plate in ${lostPct}% of frames, so some numbers may be off` : ''}.` : 'No reps found. The plate needs to move at least 15 cm up per rep.';
      d.querySelector('[data-bt-out]').innerHTML = res.reps.length ? `<table class="rc-table"><thead><tr><th>Rep</th><th class="num">Mean speed</th><th class="num">Peak</th><th class="num">Range</th><th class="num">Drift</th></tr></thead><tbody>${res.reps.map((r) => `<tr><td>${r.n}</td><td class="num">${r.mcv.toFixed(2)} m/s</td><td class="num">${r.peak.toFixed(2)} m/s</td><td class="num">${r.rom} cm</td><td class="num">${r.drift} cm</td></tr>`).join('')}</tbody></table>` : '';
      d.querySelector('[data-form-action="bar-save"]').hidden = !res.reps.length;
    }, 30);
  }

  // ---------- coach filming mode (idea 32) ----------
  // The coach holds the phone and films athlete after athlete; each clip is saved and analysed for that athlete.

  const filmQueue = [];
  let filming = false;

  function openCoachFilm() {
    const list = (ctx.state().athletes || []).filter((a) => !a.archived);
    if (!list.length) return ctx.toast('Add athletes to your team first');
    const opts = Object.entries(M.EXERCISES).filter(([, e]) => !e.gait).map(([id, e]) => `<option value="${id}">${esc(e.label)}</option>`).join('');
    Dialogs.html(`<div class="eyebrow">Coach filming</div><h2 id="app-dialog-title">Film my athletes</h2>
      <p class="muted" style="margin-top:.2rem">Film one athlete after another on this phone. After each set the next athlete is lined up, and every clip is analysed for the right person when you close the camera.</p>
      <form data-coach-film class="stack">
        <label>Exercise <select name="exercise">${opts}</select></label>
        <fieldset class="coach-film-list"><legend class="small">Who's filming today</legend>${list.map((a) => `<label class="check"><input type="checkbox" name="who" value="${esc(a.id)}" checked/> ${esc(ctx.athleteName(a))}</label>`).join('')}</fieldset>
        <div class="dialog-actions"><button type="button" class="btn btn-ghost" data-dlg-cancel>Cancel</button><button class="btn btn-primary">Open the camera</button></div>
      </form>`, { wide: true });
  }

  function startCoachFilm(form) {
    const exercise = form.exercise.value;
    const ids = [...form.querySelectorAll('input[name=who]:checked')].map((x) => x.value);
    if (!ids.length) return ctx.toast('Pick at least one athlete');
    const athletes = ids.map((id) => ({ id, name: ctx.athleteName(ctx.athleteById(id)) }));
    Dialogs.close();
    filming = true;
    root.CamCheck.open({
      exercise,
      title: `${M.EXERCISES[exercise].label} · filming the team`,
      athletes,
      onVideo: (blob, info) => filmQueue.push({ blob, info, exercise }),
    });
    // Analyse once the camera is closed (the live camera and the analysis share the pose model).
    const wait = setInterval(() => {
      if (root.CamCheck.isOpen()) return;
      clearInterval(wait);
      filming = false;
      runFilmQueue();
    }, 500);
  }

  async function runFilmQueue() {
    if (!filmQueue.length) return;
    const staff = ctx.activeStaff ? ctx.activeStaff() : null;
    const by = (staff && staff.name) || ctx.coachName();
    ctx.toast(`Analysing ${filmQueue.length} clip${filmQueue.length === 1 ? '' : 's'}…`);
    let done = 0;
    while (filmQueue.length) {
      if (filming) return;
      const { blob, info, exercise } = filmQueue.shift();
      const ext = /mp4/.test(blob.type) ? 'mp4' : 'webm';
      const file = new File([blob], `form-check-${Date.now()}.${ext}`, { type: blob.type || 'video/webm' });
      try {
        const meta = await ctx.storeVideo(file, info.athleteId, { caption: `${M.EXERCISES[exercise].label} form check (filmed by ${by})` });
        if (!meta) continue;
        const url = await ctx.Media.url(meta.id);
        const data = await root.Pose.detect(url, { accurate: uiState.accurate !== false, ...(info.trim ? { start: info.trim.start, end: info.trim.end } : {}) });
        if (data.frames.length < 5) continue;
        const an = ctx.C.normalizeAnalysis({ athleteId: info.athleteId, videoId: meta.id, exercise, view: 'auto', aspect: data.aspect, duration: data.duration, source: 'camera', fps: info.fps || data.fps, model: data.model, trim: info.trim, filmedBy: by, timing: { fps: data.timing && data.timing.fps, dropped: info.dropped || 0, real: !!data.realTimes }, sharedWithCoach: true, seenByCoach: true, seenByAthlete: false });
        await ctx.Media.putPoses(an.id, { frames: data.frames, aspect: data.aspect, width: data.width, height: data.height });
        frameCache.set(an.id, { frames: data.frames, aspect: data.aspect });
        storeSummary(an, computeResult(an, { frames: data.frames, aspect: data.aspect }));
        ctx.state().analyses.push(an);
        ctx.save();
        done++;
      } catch {}
    }
    ctx.toast(`${done} form check${done === 1 ? '' : 's'} ready`);
    ctx.render();
  }

  function velocityHTML(result) {
    const v = (result.checks || []).find((c) => c.id === 'velocity');
    if (!v || !v.series) return '';
    const max = Math.max(...v.series.filter((x) => x != null));
    const ms = (result.reps || []).map((r) => r.speedMs).filter((x) => x != null);
    return `<div class="velocity"><div class="small"><strong>Rep speed</strong>${root.Explain ? root.Explain.btn('velocity') : ''} <span class="muted">· ${ms.length ? `about ${Math.max(...ms).toFixed(2)} m/s on the fastest rep (from your height; a bar-speed sensor is more exact)` : 'how fast each rep came up (relative)'}</span></div>
      <div class="vel-bars">${v.series.map((x, i) => {
        const pct = x == null || !max ? 0 : Math.round((x / max) * 100);
        const sp = result.reps && result.reps[i] && result.reps[i].speedMs;
        return `<div class="vel-bar ${pct < 75 ? 'bad' : pct < 85 ? 'warn' : ''}" title="Rep ${i + 1}: ${pct}% of fastest${sp ? ` · ${sp} m/s` : ''}"><i style="height:${pct}%"></i><span>${i + 1}</span></div>`;
      }).join('')}</div></div>`;
  }

  function repStatus(r) {
    return r.score == null ? '' : r.score >= 80 ? 'good' : r.score >= 55 ? 'warn' : 'bad';
  }

  // ---------- size calibration from a known object ----------
  // Tap both ends of something of known size in the picture (a 45 cm bumper plate, a 1 m tape mark).
  // Real-world numbers (cm, m/s) then come from that instead of the athlete's height.
  const calibState = { on: false, points: [] };
  const REFS = [['plate', 'Bumper plate (45 cm across)', 45], ['tape', 'Tape mark (1 m)', 100], ['box', 'Plyo box (61 cm / 24 in tall)', 61], ['custom', 'Something else', null]];
  function calibPanel(an) {
    const n = calibState.points.length;
    if (n < 2) return `<p class="small" style="margin:0"><strong>Step ${n + 1} of 2:</strong> pause the video and tap ${n ? 'the other end' : 'one end'} of something you know the size of. A bumper plate is 45 cm across.</p>
      <button class="btn btn-sm btn-ghost" data-form-action="calibrate-cancel">Cancel</button>${an.calib ? ' <button class="btn btn-sm btn-ghost" data-form-action="calibrate-clear">Use my height instead</button>' : ''}`;
    return `<div class="row" style="gap:.5rem;flex-wrap:wrap;align-items:flex-end">
      <label>What did you mark? <select data-calib-ref>${REFS.map(([id, l]) => `<option value="${id}">${esc(l)}</option>`).join('')}</select></label>
      <label>Length (cm) <input type="number" data-calib-cm min="5" max="400" step="0.5" value="45" style="width:6rem"/></label>
      <button class="btn btn-sm btn-primary" data-form-action="calibrate-save">Save size</button>
      <button class="btn btn-sm btn-ghost" data-form-action="calibrate-cancel">Cancel</button></div>`;
  }
  // cm per frame unit from two tapped points (0..1 of the picture's width and height).
  function calibFrom(points, aspect, cm) {
    if (points.length < 2 || !(cm > 0)) return null;
    const [a, b] = points;
    const d = Math.hypot((b[0] - a[0]) * aspect, b[1] - a[1]);
    return d > 0.01 ? cm / d : null;
  }
  function drawCalibMarks(container) {
    container.querySelectorAll('.calib-dot, .calib-line').forEach((x) => x.remove());
    for (const [x, y] of calibState.points) {
      const dot = document.createElement('i');
      dot.className = 'calib-dot';
      dot.style.left = `${x * 100}%`;
      dot.style.top = `${y * 100}%`;
      container.append(dot);
    }
  }

  function playerCard(an, result) {
    return `<div class="player hud" id="form-player" style="aspect-ratio:${an.aspect}"></div>
      <div class="player-controls">
        <div class="segmented small-seg" role="group" aria-label="Playback speed">
          ${[0.25, 0.5, 1].map((r) => `<button data-form-action="rate" data-rate="${r}" aria-pressed="${r === 0.5}">${r}×</button>`).join('')}
        </div>
        <label class="check"><input type="checkbox" data-form-toggle="skeleton" ${uiState.skeleton ? 'checked' : ''}/> Skeleton</label>
        <label class="check"><input type="checkbox" data-form-toggle="ghost" ${uiState.ghost ? 'checked' : ''}/> Target ghost</label>
        ${result && result.barPath ? `<label class="check"><input type="checkbox" data-form-toggle="barpath" ${uiState.barpath ? 'checked' : ''}/> Bar path</label>` : ''}
        <button class="btn btn-sm" data-form-action="draw" aria-pressed="${!!draw.active}">✏️ Draw</button>
        ${ctx.role() === 'coach' && !an.calib ? '' : `<button class="btn btn-sm" data-form-action="calibrate" aria-pressed="${!!calibState.on}" title="Tap both ends of something you know the size of">📏 ${an.calib ? `Size: ${esc(an.calib.label || 'calibrated')}` : 'Calibrate size'}</button>`}
        <div class="spacer"></div>
        <span class="muted small" id="form-time">0:00</span>
      </div>
      <div id="calib-panel" class="calib-panel" ${calibState.on ? '' : 'hidden'}>${calibPanel(an)}</div>
      <p class="hint" style="margin:.4rem 0 0">Green dashed figure = target position at the ${esc((exInfo(an.exercise).keyLabel || 'key point').toLowerCase())}. Colours show which parts need work.</p>`;
  }

  function suggestionsCard(an, result) {
    const coachName = ctx.coachName();
    const cues = an.coachCues;
    const top = M.topFix ? M.topFix(result) : null;
    const sug = (result.suggestions || []).filter((x) => !top || x.id !== top.id);
    return `<section class="card span-6">
      <div class="card-head"><h3>${top ? 'After that' : 'Suggestions'}</h3></div>
      ${cues
        .map(
          (c) => `<div class="cue coach"><div class="small"><strong>${esc(coachName)}</strong> · ${esc(ctx.relTime(c.ts))}</div><div>${esc(c.text)}</div></div>`
        )
        .join('')}
      ${
        sug.length
          ? `<ol class="suggestions">${sug
              .map(
                (s) => `<li class="${s.severity}"><strong>${esc(s.title)}</strong>${s.detail ? ` <span class="muted small">· ${esc(s.detail)}</span>` : ''}
                <div>${esc(s.cue)}</div>${s.drill ? `<div class="muted small">Try: ${esc(s.drill)}</div>` : ''}</li>`
              )
              .join('')}</ol>`
          : result.error
            ? ''
            : top
              ? '<p class="muted">Nothing else for now. Fix the one above first.</p>'
              : '<p>Nothing to fix here. Keep it up and add load gradually. 💪</p>'
      }
      ${ctx.role() === 'coach' ? `<form data-form-submit="cue" class="stack"><label>Add a coaching cue for ${esc(ctx.athleteName(ctx.athleteById(an.athleteId)) || 'the athlete')}
          <textarea name="text" rows="2" maxlength="1000" placeholder="e.g. Sit back into your heels and keep your chest proud" required></textarea></label>
          <button class="btn btn-primary" type="submit">Send cue</button></form>` : ''}
    </section>`;
  }

  function discussionCards(an, result) {
    const coach = ctx.role() === 'coach';
    const units = ctx.U();
    const loadShown = an.loadKg == null ? '' : +ctx.C.kgToDisplay(an.loadKg, ctx.units()).toFixed(1);
    const comments = [...an.comments].sort((x, y) => (x.t ?? 1e9) - (y.t ?? 1e9) || x.ts - y.ts);
    return `<section class="card span-6">
      <div class="card-head"><h3>Notes & comments</h3></div>
      ${
        coach
          ? `<p class="small" style="margin-top:0">${an.loadKg != null ? `<strong>${esc(loadShown)} ${units.weight}</strong>${an.loadReps ? ` × ${an.loadReps}` : ''}` : ''}${an.athleteNote ? `${an.loadKg != null ? ' · ' : ''}“${esc(an.athleteNote)}”` : ''}${an.loadKg == null && !an.athleteNote ? '<span class="muted">No notes from the athlete.</span>' : ''}</p>`
          : `<form data-form-submit="notes" class="notes-form">
              <div class="grid-3">
                <label>Weight (${units.weight}) <input type="number" name="load" min="0" step="any" value="${loadShown}" /></label>
                <label>Reps <input type="number" name="reps" min="0" step="1" value="${an.loadReps ?? ''}" /></label>
                <label class="span-all">How did it feel? <input name="note" maxlength="1000" value="${esc(an.athleteNote)}" placeholder="e.g. Knees felt wobbly on rep 4" /></label>
              </div>
              <button class="btn btn-sm" type="submit">Save notes</button>
            </form>`
      }
      <ul class="list comments">${
        comments.length
          ? comments
              .map(
                (c) => `<li>${c.t != null ? `<button class="btn btn-sm time-chip" data-form-action="seek" data-t="${c.t}">${c.drawing ? '✏️ ' : ''}${fmtT(c.t)}</button>` : '<span class="time-chip muted small">general</span>'}
                <div class="main"><strong>${esc(c.from === 'coach' ? ctx.coachName() : ctx.athleteName(ctx.athleteById(an.athleteId)) || 'Athlete')}</strong> <span class="muted small">· ${esc(ctx.relTime(c.ts))}</span><div>${esc(c.text)}</div></div></li>`
              )
              .join('')
          : '<li class="muted">No comments yet. Pause the video on a moment and comment on it.</li>'
      }</ul>
      <form data-form-submit="comment" class="stack">
        <textarea name="text" rows="2" maxlength="2000" placeholder="${coach ? 'Comment on a moment for the athlete…' : solo() ? 'Add a note about a moment…' : 'Ask your coach about a moment…'}" required></textarea>
        <div class="row"><label class="check"><input type="checkbox" name="attime" checked /> Pin to <span data-form-now>0:00</span></label><div class="spacer"></div><button class="btn" type="submit">Post</button></div>
      </form>
    </section>`;
  }

  // ---------- comparison graphic ----------

  function jointStatuses(checks) {
    const out = {};
    for (const c of checks || []) {
      if (!c.joint || c.info || !c.status) continue;
      if (!out[c.joint] || RANK[c.status] > RANK[out[c.joint]]) out[c.joint] = c.status;
    }
    return out;
  }

  function boneColors(checks) {
    const js = jointStatuses(checks);
    const colors = {};
    for (const [joint, st] of Object.entries(js)) {
      if (st === 'good') continue; // only highlight what needs work; green is reserved for the target
      for (const [a, b] of JOINT_BONES[joint] || []) {
        const key = a + '-' + b;
        if (!colors[key] || RANK[st] > RANK[colors[key]]) colors[key] = st;
      }
    }
    return colors;
  }

  function compareHTML(result, data, rep) {
    const frames = result.framesRef;
    const idx = rep ? rep.key : result.keyIndex;
    const frame = frames[idx];
    if (!frame) return '<p class="muted">No key frame available.</p>';
    const user = M.joints(frame, result.side, data.aspect);
    const ideal = M.idealPose(result, frame, data.aspect);
    const checks = rep ? rep.checks : result.checks;
    const colors = boneColors(checks);
    const pts = [...Object.values(user), ...Object.values(ideal || {})].filter((p) => p && p.v >= 0.45);
    if (!pts.length) return '<p class="muted">Body not visible at the key moment.</p>';
    let minX = Math.min(...pts.map((p) => p.x)), maxX = Math.max(...pts.map((p) => p.x));
    let minY = Math.min(...pts.map((p) => p.y)), maxY = Math.max(...pts.map((p) => p.y));
    const size = Math.max(maxX - minX, maxY - minY);
    const pad = size * 0.14;
    const side = uiState.compareMode === 'side' && ideal;
    const w = maxX - minX + pad * 2;
    const offset = side ? w : 0;
    const vbW = side ? w * 2 : w;
    const vbH = maxY - minY + pad * 2;
    const sw = size * 0.018;
    const floorY = maxY + pad * 0.25;
    const draw = (J, style, dx) =>
      M.BONES.filter(([a, b]) => J[a] && J[b] && J[a].v >= 0.45 && J[b].v >= 0.45)
        .map(([a, b]) => {
          const far = a.startsWith('o') || b.startsWith('o');
          const st = style === 'ghost' ? 'ghost' : colors[a + '-' + b];
          const color = style === 'ghost' ? COLORS.ghost : st ? COLORS[st] : 'var(--text)';
          return `<line x1="${J[a].x + dx}" y1="${J[a].y}" x2="${J[b].x + dx}" y2="${J[b].y}" stroke="${color}" stroke-width="${style === 'ghost' ? sw * 1.5 : sw}" stroke-linecap="round" ${style === 'ghost' ? `stroke-dasharray="${sw * 1.4} ${sw * 1.2}" opacity="0.75"` : far ? 'opacity="0.35"' : ''}/>`;
        })
        .join('') + (J.nose && J.nose.v >= 0.45 ? `<circle cx="${J.nose.x + dx}" cy="${J.nose.y}" r="${size * 0.045}" fill="none" stroke="${style === 'ghost' ? COLORS.ghost : 'var(--text)'}" stroke-width="${sw * 0.8}" ${style === 'ghost' ? `stroke-dasharray="${sw} ${sw}" opacity="0.75"` : ''}/>` : '');
    // Numbered markers at joints that need work.
    const issues = (checks || []).filter((c) => c.joint && !c.info && c.status && c.status !== 'good' && user[c.joint]);
    const markers = issues
      .map((c, i) => {
        const p = user[c.joint];
        return `<g><circle cx="${p.x}" cy="${p.y}" r="${size * 0.04}" fill="${COLORS[c.status]}"/><text x="${p.x}" y="${p.y}" dy="0.35em" text-anchor="middle" font-size="${size * 0.05}" fill="#fff" font-weight="700">${i + 1}</text></g>`;
      })
      .join('');
    const tx = -minX + pad, ty = -minY + pad;
    const svg = `<svg class="compare-svg" viewBox="0 0 ${vbW} ${vbH}" role="img" aria-label="Your position compared with the target position">
      <g transform="translate(${tx} ${ty})">
        <line x1="${minX - pad}" x2="${maxX + pad + offset}" y1="${floorY}" y2="${floorY}" stroke="var(--border)" stroke-width="${sw * 0.6}"/>
        ${ideal ? draw(ideal, 'ghost', offset) : ''}
        ${draw(user, 'user', 0)}
        ${markers}
        ${side ? `<text x="${(minX + maxX) / 2}" y="${minY - pad * 0.45}" text-anchor="middle" font-size="${size * 0.06}" fill="var(--muted)">You</text><text x="${(minX + maxX) / 2 + offset}" y="${minY - pad * 0.45}" text-anchor="middle" font-size="${size * 0.06}" fill="${COLORS.ghost}">Target</text>` : ''}
      </g></svg>`;
    const legend = issues.length
      ? `<ol class="compare-legend">${issues.map((c) => `<li class="${c.status}"><strong>${esc(c.label)}</strong>: ${esc(c.display)}<div class="muted small">Target: ${esc(c.target)}</div></li>`).join('')}</ol>`
      : `<p class="small" style="margin:.5rem 0 0">✅ This ${rep ? 'rep' : 'moment'} matches the target position closely.</p>`;
    const key = exInfo(result.exercise).keyLabel;
    return `${svg}<div class="compare-key"><span><i class="solid"></i>You (${esc(key.toLowerCase())})</span>${ideal ? '<span><i class="dashed"></i>Target</span>' : ''}</div>${legend}`;
  }

  // ---------- chart ----------

  function chartSVG(result) {
    const e = exInfo(result.exercise);
    const times = result.times;
    const series = M.smooth(result.series, 1);
    const W = 800, H = 190, padL = 38, padB = 22, padT = 10;
    const vals = series.filter((v) => v != null);
    if (!vals.length || times.length < 2) return '<p class="muted">No data.</p>';
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (e.target) (lo = Math.min(lo, e.target.value)), (hi = Math.max(hi, e.target.value));
    lo = Math.floor((lo - 5) / 10) * 10;
    hi = Math.ceil((hi + 5) / 10) * 10;
    const t0 = times[0], t1 = times[times.length - 1] || 1;
    const x = (t) => padL + ((W - padL) * (t - t0)) / (t1 - t0 || 1);
    const y = (v) => padT + ((H - padT - padB) * (hi - v)) / (hi - lo || 1);
    const path = series.map((v, i) => (v == null ? '' : `${i && series[i - 1] != null ? 'L' : 'M'}${x(times[i]).toFixed(1)},${y(v).toFixed(1)}`)).join('');
    let out = `<svg class="chart form-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(e.signalLabel)} over time" data-t0="${t0}" data-t1="${t1}" data-padl="${padL}" data-w="${W}">`;
    for (const v of [lo, (lo + hi) / 2, hi]) out += `<line class="grid-line" x1="${padL}" x2="${W}" y1="${y(v)}" y2="${y(v)}"/><text x="${padL - 6}" y="${y(v) + 4}" text-anchor="end">${Math.round(v)}°</text>`;
    for (const r of result.reps || []) {
      out += `<rect x="${x(times[r.start])}" y="${padT}" width="${Math.max(1, x(times[r.end]) - x(times[r.start]))}" height="${H - padT - padB}" fill="var(--surface-2)" opacity="0.6"/>`;
    }
    if (e.target) out += `<line x1="${padL}" x2="${W}" y1="${y(e.target.value)}" y2="${y(e.target.value)}" stroke="${COLORS.good}" stroke-dasharray="6 5" stroke-width="2"/><text x="${padL + 6}" y="${y(e.target.value) - 5}" text-anchor="start" fill="${COLORS.good}">${esc(e.target.label)}</text>`;
    out += `<path d="${path}" fill="none" stroke="var(--accent)" stroke-width="2.5"/>`;
    for (const r of result.reps || []) {
      const st = repStatus(r) || 'good';
      out += `<circle cx="${x(times[r.key])}" cy="${y(series[r.key])}" r="6" fill="${COLORS[st]}" stroke="var(--surface)" stroke-width="2"><title>Rep ${r.n}: ${r.score}</title></circle>`;
      out += `<text x="${x(times[r.key])}" y="${H - 6}" text-anchor="middle">${r.n}</text>`;
    }
    if (result.contacts) for (const i of result.contacts.near) out += `<line x1="${x(times[i])}" x2="${x(times[i])}" y1="${H - padB}" y2="${H - padB - 10}" stroke="var(--info)" stroke-width="2"/>`;
    out += `<line id="form-playhead" x1="${padL}" x2="${padL}" y1="${padT}" y2="${H - padB}" stroke="var(--text)" stroke-width="1.5" opacity="0.7"/>`;
    return out + '</svg>';
  }

  // ---------- player ----------

  function nearestFrame(frames, t) {
    let lo = 0, hi = frames.length - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (frames[m].t < t) lo = m + 1;
      else hi = m;
    }
    if (lo > 0 && Math.abs(frames[lo - 1].t - t) < Math.abs(frames[lo].t - t)) lo--;
    return lo;
  }

  function createPlayer(container, { url, aspect, duration }) {
    container.innerHTML = '';
    const canvas = document.createElement('canvas');
    canvas.className = 'overlay';
    let video = null;
    let virt = null;
    if (url) {
      video = document.createElement('video');
      video.src = url;
      video.controls = true;
      video.playsInline = true;
      video.preload = 'auto';
      video.playbackRate = 0.5;
      container.append(video, canvas);
    } else {
      // Demo analyses have no video: play the skeleton on its own clock.
      virt = { t: 0, playing: false, rate: 0.5, last: 0 };
      container.classList.add('virtual');
      const bar = document.createElement('div');
      bar.className = 'virtual-bar';
      bar.innerHTML = `<button class="btn btn-sm" data-vplay>▶︎</button><input type="range" min="0" max="${duration}" step="0.01" value="0" aria-label="Scrub"/>`;
      container.append(canvas, bar);
      const btn = bar.querySelector('button');
      const range = bar.querySelector('input');
      btn.addEventListener('click', () => {
        virt.playing = !virt.playing;
        virt.last = performance.now();
        if (virt.playing && virt.t >= duration) virt.t = 0;
        btn.textContent = virt.playing ? '❚❚' : '▶︎';
      });
      range.addEventListener('input', () => {
        virt.t = Number(range.value);
      });
      virt.sync = () => {
        range.value = virt.t;
        btn.textContent = virt.playing ? '❚❚' : '▶︎';
      };
    }
    return {
      canvas,
      video,
      time() {
        if (video) return video.currentTime || 0;
        if (virt.playing) {
          const now = performance.now();
          virt.t += ((now - virt.last) / 1000) * virt.rate;
          virt.last = now;
          if (virt.t >= duration) (virt.t = duration), (virt.playing = false);
          virt.sync();
        }
        return virt.t;
      },
      seek(t) {
        if (video) video.currentTime = Math.max(0, t);
        else (virt.t = Math.max(0, Math.min(duration, t))), virt.sync();
      },
      pause() {
        if (video) video.pause();
        else (virt.playing = false), virt.sync();
      },
      setRate(r) {
        if (video) video.playbackRate = r;
        else virt.rate = r;
      },
    };
  }

  function drawOverlay(player, result, data, opt = {}) {
    const c = player.canvas;
    const dpr = root.devicePixelRatio || 1;
    const w = opt.w || Math.round(c.clientWidth * dpr), h = opt.h || Math.round(c.clientHeight * dpr);
    if (!w || !h) return;
    if (c.width !== w || c.height !== h) (c.width = w), (c.height = h);
    const show = opt.force ? { ghost: true, skeleton: true, barpath: false } : uiState;
    const g = c.getContext('2d');
    g.clearRect(0, 0, w, h);
    const frames = result.framesRef;
    if (!frames || !frames.length) return;
    const t = player.time();
    const i = nearestFrame(frames, t);
    const aspect = data.aspect;
    const P = (p) => ({ x: (p.x / aspect) * w, y: p.y * h });
    const rep = (result.reps || []).find((r) => i >= r.start && i <= r.end);
    const checks = rep ? rep.checks : result.checks;
    const colors = boneColors(checks);
    const lw = Math.max(3, w / 170);
    if (!player.video) {
      g.fillStyle = '#12151c';
      g.fillRect(0, 0, w, h);
      g.strokeStyle = 'rgba(255,255,255,0.08)';
      g.lineWidth = 1;
      for (let gx = 0; gx < w; gx += w / 16) (g.beginPath(), g.moveTo(gx, 0), g.lineTo(gx, h), g.stroke());
    }
    // Target ghost near the key moment of the current rep (or the key frame for running).
    if (show.ghost) {
      const keyIdx = rep ? rep.key : result.contacts ? nearestContact(result.contacts.near, i) : null;
      if (keyIdx != null && Math.abs(frames[keyIdx].t - t) < 0.35) {
        const ideal = M.idealPose(result, frames[keyIdx], aspect);
        if (ideal) {
          g.setLineDash([lw * 1.6, lw * 1.2]);
          g.strokeStyle = COLORS.ghost;
          g.globalAlpha = 0.85;
          g.lineWidth = lw * 1.4;
          for (const [a, b] of M.BONES) {
            if (!ideal[a] || !ideal[b]) continue;
            const pa = P(ideal[a]), pb = P(ideal[b]);
            g.beginPath();
            g.moveTo(pa.x, pa.y);
            g.lineTo(pb.x, pb.y);
            g.stroke();
          }
          g.setLineDash([]);
          g.globalAlpha = 1;
        }
      }
    }
    if (show.skeleton) {
      const J = M.joints(frames[i], result.side, aspect);
      g.lineCap = 'round';
      for (const [a, b] of M.BONES) {
        if (!J[a] || !J[b] || J[a].v < 0.45 || J[b].v < 0.45) continue;
        const far = a.startsWith('o') || b.startsWith('o');
        const pa = P(J[a]), pb = P(J[b]);
        g.strokeStyle = colors[a + '-' + b] ? COLORS[colors[a + '-' + b]] : COLORS.none;
        g.globalAlpha = far ? 0.4 : 1;
        g.lineWidth = lw;
        g.beginPath();
        g.moveTo(pa.x, pa.y);
        g.lineTo(pb.x, pb.y);
        g.stroke();
      }
      g.globalAlpha = 1;
      g.fillStyle = '#fff';
      for (const k of ['sh', 'el', 'wr', 'hip', 'kn', 'an']) {
        if (!J[k] || J[k].v < 0.45) continue;
        const p = P(J[k]);
        g.beginPath();
        g.arc(p.x, p.y, lw * 0.9, 0, Math.PI * 2);
        g.fill();
      }
      // Live angle label at the joint the chart tracks.
      const val = result.series[i];
      const lab = { squat: 'kn', lunge: 'kn', bss: 'kn', deadlift: 'hip', rdl: 'hip', running: 'kn', hipthrust: 'hip', sprintstart: 'sh' }[result.exercise] || 'el';
      const degrees = !['clean', 'cut', 'landing'].includes(result.exercise) && !(result.view === 'front' && ['squat', 'bss'].includes(result.exercise));
      if (degrees && val != null && J[lab] && J[lab].v >= 0.45) {
        const p = P(J[lab]);
        g.font = `600 ${Math.round(lw * 4)}px 'Geist Mono', ui-monospace, monospace`;
        const txt = `${Math.round(val)}°`;
        const tw = g.measureText(txt).width;
        g.fillStyle = 'rgba(2,4,7,0.78)';
        g.fillRect(p.x + lw * 2, p.y - lw * 4, tw + lw * 2, lw * 5);
        g.fillStyle = '#38f2ff';
        g.fillText(txt, p.x + lw * 3, p.y);
      }
    }
    // Bar path so far in the current rep (or the last 2 s).
    if (show.barpath && result.barPath && result.barPath.path) {
      const from = rep ? rep.start : Math.max(0, i - 30);
      g.strokeStyle = '#22d3ee';
      g.lineWidth = lw * 0.8;
      g.beginPath();
      let started = false;
      for (let k = from; k <= i; k++) {
        const q = result.barPath.path[k];
        if (!q) continue;
        const x = q[0] * w, y = q[1] * h;
        if (!started) (g.moveTo(x, y), (started = true));
        else g.lineTo(x, y);
      }
      g.stroke();
    }
    // Drawings: saved ones near their timestamp, plus the one being made.
    const an = opt.force ? null : byId(active && active.id);
    const saved = an ? an.comments.filter((c) => c.drawing && c.t != null && Math.abs(c.t - t) < 0.4) : [];
    for (const c of saved) for (const st of c.drawing) drawStroke(g, st, w, h, lw);
    if (draw.active && !opt.force) {
      for (const st of draw.strokes) drawStroke(g, st, w, h, lw);
      if (draw.current) drawStroke(g, draw.current, w, h, lw);
    }
    // Rep counter badge.
    if (rep) {
      g.font = `700 ${Math.round(lw * 4.5)}px system-ui, sans-serif`;
      const txt = `Rep ${rep.n}`;
      g.fillStyle = 'rgba(0,0,0,0.6)';
      g.fillRect(lw * 3, lw * 3, g.measureText(txt).width + lw * 4, lw * 7);
      g.fillStyle = '#fff';
      g.fillText(txt, lw * 5, lw * 8);
    }
  }

  function drawStroke(g, st, w, h, lw) {
    const pts = st.pts.map(([x, y]) => [x * w, y * h]);
    if (!pts.length) return;
    g.save();
    g.strokeStyle = st.color;
    g.fillStyle = st.color;
    g.lineWidth = lw * 0.9;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.beginPath();
    g.moveTo(...pts[0]);
    for (const p of pts.slice(1)) g.lineTo(...p);
    g.stroke();
    for (const p of st.tool === 'pen' ? [] : pts) {
      g.beginPath();
      g.arc(p[0], p[1], lw * 1.1, 0, Math.PI * 2);
      g.fill();
    }
    if (st.tool === 'angle' && pts.length === 3) {
      const [a, b, c] = pts;
      const ang = Math.round((Math.abs(Math.atan2(a[1] - b[1], a[0] - b[0]) - Math.atan2(c[1] - b[1], c[0] - b[0])) * 180) / Math.PI);
      const deg = ang > 180 ? 360 - ang : ang;
      g.font = `700 ${Math.round(lw * 5)}px system-ui, sans-serif`;
      g.fillStyle = 'rgba(0,0,0,.7)';
      g.fillRect(b[0] + lw * 2, b[1] - lw * 6, g.measureText(`${deg}°`).width + lw * 2, lw * 6.5);
      g.fillStyle = st.color;
      g.fillText(`${deg}°`, b[0] + lw * 3, b[1] - lw * 1.2);
    }
    g.restore();
  }

  function drawToolbar() {
    return `<div class="draw-toolbar" role="toolbar" aria-label="Drawing tools">
      ${['line', 'angle', 'pen'].map((t) => `<button class="btn btn-sm" data-draw-tool="${t}" aria-pressed="${draw.tool === t}">${t === 'line' ? '╱ Line' : t === 'angle' ? '∠ Angle' : '✎ Pen'}</button>`).join('')}
      ${DRAW_COLORS.map((c) => `<button class="swatch" data-draw-color="${c}" style="--c:${c}" aria-pressed="${draw.color === c}" aria-label="Colour ${c}"></button>`).join('')}
      <button class="btn btn-sm" data-form-action="draw-undo">↶ Undo</button>
      <button class="btn btn-sm" data-form-action="draw-clear">Clear</button>
      <input class="draw-note" placeholder="Note for this drawing…" maxlength="300"/>
      <button class="btn btn-sm btn-primary" data-form-action="draw-save">Save to comments</button>
    </div>`;
  }

  function setupDrawLayer(container) {
    let layer = $('.draw-layer', container);
    if (!draw.active) {
      if (layer) layer.remove();
      const tb = $('.draw-toolbar');
      if (tb) tb.remove();
      return;
    }
    if (!layer) {
      layer = document.createElement('div');
      layer.className = 'draw-layer';
      container.append(layer);
      container.insertAdjacentHTML('afterend', drawToolbar());
    }
    const norm = (e) => {
      const r = layer.getBoundingClientRect();
      return [Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (e.clientY - r.top) / r.height))];
    };
    layer.onpointerdown = (e) => {
      e.preventDefault();
      if (active) active.player.pause();
      layer.setPointerCapture(e.pointerId);
      const p = norm(e);
      if (draw.tool === 'angle') {
        // Three taps: vertex in the middle.
        if (!draw.current || draw.current.tool !== 'angle') draw.current = { tool: 'angle', color: draw.color, pts: [] };
        draw.current.pts.push(p);
        if (draw.current.pts.length === 3) (draw.strokes.push(draw.current), (draw.current = null));
        return;
      }
      draw.current = { tool: draw.tool, color: draw.color, pts: [p, p] };
    };
    layer.onpointermove = (e) => {
      if (!draw.current || draw.tool === 'angle' || !e.buttons) return;
      const p = norm(e);
      if (draw.tool === 'line') draw.current.pts[1] = p;
      else draw.current.pts.push(p);
    };
    layer.onpointerup = () => {
      if (draw.current && draw.tool !== 'angle') (draw.strokes.push(draw.current), (draw.current = null));
    };
  }

  function nearestContact(list, i) {
    let best = null;
    for (const c of list || []) if (best == null || Math.abs(c - i) < Math.abs(best - i)) best = c;
    return best;
  }

  // ---------- mount (after each app render) ----------

  function mount(rootEl) {
    if (active && active.raf) cancelAnimationFrame(active.raf);
    const holder = $('#form-detail', rootEl);
    if (!holder) {
      active = null;
      if (analyses().some((a) => a.demo && a.score == null)) ensureSummaries();
      return;
    }
    const an = byId(holder.dataset.id);
    if (!an) return;
    // Opening marks it seen for the viewer.
    const coach = ctx.role() === 'coach';
    if (coach && !an.seenByCoach) (an.seenByCoach = true), ctx.save(), ctx.renderChrome();
    if (!coach && an.athleteId === ctx.me().id && !an.seenByAthlete) (an.seenByAthlete = true), ctx.save(), ctx.renderChrome();

    loadFrames(an)
      .then(async (data) => {
        const result = computeResult(an, data);
        if (storeSummary(an, result)) ctx.save();
        if (!holder.isConnected) return;
        holder.innerHTML = detailBody(an, result, data);
        const url = an.videoId ? await ctx.Media.url(an.videoId).catch(() => null) : null;
        const container = $('#form-player', holder);
        if (!container) return;
        const times = result.times || [];
        const player = createPlayer(container, { url, aspect: data.aspect, duration: times[times.length - 1] || an.duration || 1 });
        const prev = playerTime.get(an.id);
        // Opens paused on the rep that matters most (idea 14).
        const kt = keyTime(result);
        if (prev) player.seek(prev);
        else if (kt != null) player.seek(Math.max(0, kt - 0.4));
        drawFreeze(holder, result, data, url).catch(() => {});
        active = { id: an.id, player, result, data, raf: 0 };
        draw.active = false;
        draw.strokes = [];
        draw.current = null;
        if (!url && an.videoId) container.insertAdjacentHTML('afterbegin', '<p class="muted small player-note">Original video isn’t on this device. Showing the tracked skeleton only.</p>');
        const tick = () => {
          if (!holder.isConnected || !active || active.player !== player) return;
          drawOverlay(player, result, data);
          const t = player.time();
          playerTime.set(an.id, t);
          const timeEl = $('#form-time', holder);
          if (timeEl) timeEl.textContent = fmtT(t);
          $$('[data-form-now]', holder).forEach((el) => (el.textContent = fmtT(t)));
          const ph = $('#form-playhead', holder);
          if (ph) {
            const svg = ph.ownerSVGElement;
            const t0 = +svg.dataset.t0, t1 = +svg.dataset.t1, padL = +svg.dataset.padl, W = +svg.dataset.w;
            const xx = padL + ((W - padL) * (t - t0)) / (t1 - t0 || 1);
            ph.setAttribute('x1', xx);
            ph.setAttribute('x2', xx);
          }
          active.raf = requestAnimationFrame(tick);
        };
        tick();
      })
      .catch((err) => {
        if (holder.isConnected) holder.innerHTML = `<div class="card empty">${esc(err.message || 'Could not load this analysis.')}</div>`;
      });
  }

  // Video time of the worst rep's key moment (the top fix's rep when there is one).
  function keyTime(result) {
    const f = M.topFix ? M.topFix(result) : null;
    const n = (f && f.rep) || result.keyRep;
    const rep = (result.reps || []).find((r) => r.n === n);
    const fr = result.framesRef || [];
    return rep && fr[rep.key] ? fr[rep.key].t : null;
  }

  // One video frame as a canvas image (null if the video can't be read here).
  function grabFrame(url, t, width = 720) {
    return new Promise((resolve) => {
      if (!url) return resolve(null);
      const v = document.createElement('video');
      v.muted = true;
      v.playsInline = true;
      v.preload = 'auto';
      let done = false;
      const finish = (cv) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        v.removeAttribute('src');
        v.load();
        resolve(cv);
      };
      const timer = setTimeout(() => finish(null), 8000);
      v.onloadeddata = () => (v.currentTime = Math.max(0, Math.min(t, (v.duration || t) - 0.05)));
      v.onseeked = () => {
        try {
          const cv = document.createElement('canvas');
          cv.width = width;
          cv.height = Math.round((width * v.videoHeight) / v.videoWidth) || Math.round(width * 0.5625);
          cv.getContext('2d').drawImage(v, 0, 0, cv.width, cv.height);
          finish(cv);
        } catch {
          finish(null);
        }
      };
      v.onerror = () => finish(null);
      v.src = url;
    });
  }

  /*
   * Fault freeze-frame (idea 16): the worst rep at its key moment, the skeleton coloured by what's
   * off, the target pose dashed in green and the joint's angle written on it.
   */
  async function renderFreeze(result, data, url, width = 720) {
    const t = keyTime(result);
    if (t == null) return null;
    const frame = await grabFrame(url, t, width);
    const w = width, h = frame ? frame.height : Math.round(width / (data.aspect || 16 / 9));
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const g = out.getContext('2d');
    const layer = document.createElement('canvas');
    drawOverlay({ canvas: layer, video: frame ? {} : null, time: () => t }, result, data, { w, h, force: true });
    if (frame) {
      g.drawImage(frame, 0, 0);
      g.fillStyle = 'rgba(8,10,14,.25)';
      g.fillRect(0, 0, w, h);
    }
    g.drawImage(layer, 0, 0);
    return out;
  }

  async function drawFreeze(holder, result, data, url) {
    const cv = $('canvas[data-freeze]', holder);
    if (!cv) return;
    const img = await renderFreeze(result, data, url, 720);
    if (!img || !cv.isConnected) return cv && cv.closest('figure') && (cv.closest('figure').hidden = !img);
    cv.width = img.width;
    cv.height = img.height;
    cv.getContext('2d').drawImage(img, 0, 0);
    freezeCache.set(holder.dataset.id, img);
  }
  const freezeCache = new Map();

  // ---------- share card (idea 30) ----------

  async function shareCard(an) {
    if (!active || active.id !== an.id) return;
    const { result, data } = active;
    const url = an.videoId ? await ctx.Media.url(an.videoId).catch(() => null) : null;
    const W = 1080, H = 1350;
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    const g = cv.getContext('2d');
    const bg = g.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#0a0f1c');
    bg.addColorStop(1, '#141032');
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    const font = (wt, px, mono) => `${wt} ${px}px ${mono ? "'Geist Mono', ui-monospace, monospace" : "'Geist', system-ui, sans-serif"}`;
    g.fillStyle = '#7dd3fc';
    g.font = font(600, 30, true);
    g.fillText('MOTIQ · FORM CHECK', 72, 96);
    g.fillStyle = '#ffffff';
    g.font = font(700, 64);
    g.fillText(exInfo(an.exercise).label, 72, 176);
    g.fillStyle = 'rgba(255,255,255,.6)';
    g.font = font(400, 30);
    g.fillText(new Date(an.createdAt).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' }), 72, 226);
    // Score ring.
    const cx = W - 190, cy = 170, r = 100, sc = result.score ?? 0;
    g.lineWidth = 22;
    g.strokeStyle = 'rgba(255,255,255,.12)';
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.stroke();
    g.strokeStyle = sc >= 80 ? '#22d3ee' : sc >= 60 ? '#a78bfa' : '#f59e0b';
    g.beginPath();
    g.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * sc) / 100);
    g.stroke();
    g.fillStyle = '#fff';
    g.font = font(700, 84, true);
    g.textAlign = 'center';
    g.fillText(String(result.score ?? '–'), cx, cy + 28);
    g.textAlign = 'left';
    // The freeze-frame.
    const img = freezeCache.get(an.id) || (await renderFreeze(result, data, url, 936).catch(() => null));
    let y = 300;
    if (img) {
      const iw = W - 144, ih = Math.min(640, Math.round((iw * img.height) / img.width));
      g.save();
      g.beginPath();
      g.roundRect ? g.roundRect(72, y, iw, ih, 28) : g.rect(72, y, iw, ih);
      g.clip();
      g.drawImage(img, 72, y, iw, ih);
      g.restore();
      y += ih + 60;
    }
    const f = M.topFix ? M.topFix(result) : null;
    const wrap = (txt, x, yy, maxW, lh) => {
      const words = String(txt).split(' ');
      let line = '';
      for (const wd of words) {
        if (g.measureText(line + wd).width > maxW && line) (g.fillText(line.trim(), x, yy), (yy += lh), (line = ''));
        line += wd + ' ';
      }
      if (line.trim()) g.fillText(line.trim(), x, yy), (yy += lh);
      return yy;
    };
    if (result.strengths && result.strengths.length) {
      g.fillStyle = '#86efac';
      g.font = font(600, 34);
      y = wrap('✓ ' + result.strengths.slice(0, 2).join(' · '), 72, y, W - 144, 46) + 12;
    }
    if (f) {
      g.fillStyle = '#fcd34d';
      g.font = font(600, 30, true);
      g.fillText('WORKING ON', 72, y);
      y += 48;
      g.fillStyle = '#fff';
      g.font = font(600, 40);
      y = wrap(f.title, 72, y, W - 144, 52);
    }
    g.fillStyle = 'rgba(255,255,255,.45)';
    g.font = font(400, 26, true);
    g.fillText('getmotiq.app', 72, H - 64);
    const blob = await new Promise((res) => cv.toBlob(res, 'image/png'));
    if (!blob) return ctx.toast('Couldn’t make the image on this device.');
    const file = new File([blob], `motiq-${an.exercise}-${new Date(an.createdAt).toISOString().slice(0, 10)}.png`, { type: 'image/png' });
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: `${exInfo(an.exercise).label} form check` });
        return;
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = file.name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    ctx.toast('Image saved');
  }

  function refreshDetail() {
    // Re-render only the analysis body (keeps the page, reloads the player at the same time).
    if (active) playerTime.set(active.id, active.player.time());
    ctx.render();
  }

  // ---------- analyze dialog ----------

  let dialog = null;
  let job = null;

  function ensureDialog() {
    if (dialog) return dialog;
    dialog = document.createElement('dialog');
    dialog.id = 'analyze-dialog';
    dialog.className = 'wide';
    document.body.append(dialog);
    // Closing stops the scan, unless it was sent to the background (idea 15).
    dialog.addEventListener('close', () => {
      if (job && !job.background) job.abort();
    });
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog && !job) dialog.close();
    });
    return dialog;
  }

  const exChip = (id) => (id === 'auto' ? '<b>✨</b>Auto-detect' : `<b>${M.EXERCISES[id].icon}</b>${esc(M.EXERCISES[id].label)}`);

  /*
   * Check my form (idea 13): three steps. The exercise comes filled in from wherever it was opened
   * (or Auto-detect), then record or pick a video, then go. Camera angle, speed and slow motion
   * sit under "More options" and are set automatically otherwise.
   */
  function openAnalyze({ exercise = null, videoId = null, view = 'auto', file = null } = {}) {
    if (job && job.background) {
      ctx.toast('A form check is already scanning. It’ll be ready in a moment.');
      return;
    }
    const d = ensureDialog();
    const me = ctx.me();
    const pick = exercise && M.EXERCISES[exercise] ? exercise : 'auto';
    const vids = ctx.state().videos.filter((v) => v.athleteId === me.id).sort((a, b) => b.ts - a.ts);
    const heavy = root.Pose && root.Pose.heavyOk && root.Pose.heavyOk();
    d.innerHTML = `<form id="analyze-form" method="dialog" class="check-form">
      <div class="row"><h2 style="margin:0">Check my form</h2><div class="spacer"></div><button type="button" class="btn btn-sm btn-ghost" data-close aria-label="Close">✕</button></div>
      <ol class="check-steps">
        <li><span class="step-n">1</span><div class="step-body"><div class="row" style="gap:.5rem;flex-wrap:wrap"><span class="ex-picked" data-ex-picked>${exChip(pick)}</span><button type="button" class="btn btn-sm btn-ghost" data-ex-change aria-expanded="false">Change</button></div>
          <div class="ex-picker" data-ex-picker hidden>
            <input type="text" class="ex-search" placeholder="Search movements" aria-label="Search movements" data-no-draft />
            <div class="exercise-pick"><label class="exercise-opt"><input type="radio" name="exercise" value="auto" ${pick === 'auto' ? 'checked' : ''}/><span><b>✨</b>Auto-detect</span></label>${Object.entries(M.EXERCISES)
              .map(([id, e]) => `<label class="exercise-opt" data-ex-name="${esc(e.label.toLowerCase())}"><input type="radio" name="exercise" value="${id}" ${id === pick ? 'checked' : ''}/><span><b>${e.icon}</b>${esc(e.label)}</span></label>`)
              .join('')}</div></div>
          <p class="hint" id="analyze-tip" style="margin:.35rem 0 0"></p><div id="analyze-setup"></div></div></li>
        <li><span class="step-n">2</span><div class="step-body">
          <div class="row" style="gap:.5rem;flex-wrap:wrap">${root.CamCheck ? '<button type="button" class="btn btn-primary" data-form-action="record-in-app">📷 Record</button>' : ''}
            <label class="file-pick"><input type="file" name="file" accept="video/*" /><span class="btn">🎥 Choose a video</span></label></div>
          <p class="small muted file-name" data-file-name style="margin:.35rem 0 0">${root.CamCheck ? 'Record checks distance, angle, level and light first.' : 'No video selected'}</p>
          <div class="clip-pick" data-clip-pick hidden></div>
          ${
            vids.length
              ? `<details ${videoId ? 'open' : ''}><summary class="small">…or one you already have (${vids.length})</summary>
                <div class="video-pick">${vids
                  .map((v) => `<label class="check"><input type="radio" name="videoId" value="${v.id}" ${v.id === videoId ? 'checked' : ''}/> ${esc(v.caption || v.name)} <span class="muted small">· ${esc(ctx.relTime(v.ts))}</span></label>`)
                  .join('')}</div></details>`
              : ''
          }</div></li>
        <li><span class="step-n">3</span><div class="step-body"><button class="btn btn-primary btn-lg" type="submit">Check my form</button></div></li>
      </ol>
      <details class="more-opts"><summary class="small">More options</summary>
        <label>Camera angle <select name="view"><option value="auto">Auto-detect</option><option value="side" ${view === 'side' ? 'selected' : ''}>Side-on</option><option value="front" ${view === 'front' ? 'selected' : ''}>Front-on</option></select></label>
        <label>Frames to read <select name="speed"><option value="auto">Automatic</option><option value="precise" ${uiState.speed === 'precise' ? 'selected' : ''}>Every frame (best for fast moves, slower)</option><option value="normal" ${uiState.speed === 'normal' ? 'selected' : ''}>Normal (faster)</option></select></label>
        <label>Slow motion <select name="slowmo"><option value="auto">Detect automatically</option><option value="1">Normal speed</option><option value="2">2× slow motion</option><option value="4">4× slow motion (120 fps)</option><option value="8">8× slow motion (240 fps)</option></select></label>
        ${heavy ? `<label class="check"><input type="checkbox" name="accurate" ${uiState.accurate !== false ? 'checked' : ''}/> Most accurate tracking (larger model, about 30 MB once; slower)</label>` : ''}
        <p class="hint" style="margin:.2rem 0 0">Runs on this device. Up to ${root.Pose ? root.Pose.MAX_SECONDS : 90} s of video is analysed; longer clips let you pick the part.</p>
      </details>
      <div id="analyze-progress" hidden><div class="scan-box" aria-hidden="true"><canvas class="scan-canvas"></canvas><i class="scan-line"></i><span class="scan-tag">SCANNING · ON DEVICE</span></div><div class="progress"><i style="width:0%"></i></div>
        <div class="row" style="gap:.5rem"><p class="small muted" data-status style="margin:0">Loading the pose model…</p><div class="spacer"></div><button type="button" class="btn btn-sm" data-form-action="background">Keep using the app</button></div></div>
      <p class="pain-text small" id="analyze-error" hidden></p>
    </form>`;
    const form = $('#analyze-form', d);
    const picker = $('[data-ex-picker]', d);
    const syncTip = () => {
      const id = form.exercise.value;
      $('[data-ex-picked]', d).innerHTML = exChip(id);
      if (id === 'auto') {
        $('#analyze-tip', d).textContent = 'Motiq works out the movement from the video, then asks you to confirm it.';
        $('#analyze-setup', d).innerHTML = '';
        return;
      }
      const e = M.EXERCISES[id];
      $('#analyze-tip', d).textContent = '📱 ' + e.tips;
      const MU = root.MobilityUI;
      const v = (e.views || ['side'])[0];
      const guide = MU && MU.filmDiagram ? `<details class="film-guide-wrap"${uiState.guideOpen ? ' open' : ''}><summary class="small">📐 Where to put the phone</summary><div class="film-guide">${MU.filmDiagram(v, { distance: e.custom === 'sprintstart' ? 9 : e.gait ? 6 : e.custom === 'cut' ? 6 : 3, height: ['pushup', 'bench', 'hipthrust'].includes(id) ? 'knee' : 'hip' })}<p class="small" style="margin:0">${esc(e.views && e.views.length > 1 ? `Best from the ${e.views[0]}. Film from the ${e.views[1]} as well and the app combines both angles into one report.` : `Film from the ${v}.`)} Put the phone on something steady, landscape, with a metre of space above your head and below your feet.</p></div></details>` : '';
      const demo = root.ExerciseDemo && root.ExerciseDemo.button ? root.ExerciseDemo.button('form', id, '▶ Watch good form') : '';
      $('#analyze-setup', d).innerHTML = `<div class="row" style="gap:.4rem;flex-wrap:wrap;margin-top:.3rem">${guide}${demo}</div>`;
    };
    syncTip();
    $('[data-ex-change]', d).addEventListener('click', (e) => {
      picker.hidden = !picker.hidden;
      e.currentTarget.setAttribute('aria-expanded', String(!picker.hidden));
      if (!picker.hidden) $('.ex-search', picker).focus();
    });
    $('.ex-search', picker).addEventListener('input', (e) => {
      const q = e.target.value.trim().toLowerCase();
      $$('[data-ex-name]', picker).forEach((el) => (el.hidden = q && !el.dataset.exName.includes(q)));
    });
    form.addEventListener('change', (e) => {
      if (e.target.name === 'exercise') {
        syncTip();
        picker.hidden = true;
      }
      if (e.target.name === 'file') {
        const f = e.target.files[0];
        form._recorded = null;
        form._recInfo = null;
        $('[data-file-name]', form).textContent = f ? `${f.name} · ${(f.size / 1e6).toFixed(1)} MB` : 'No video selected';
        $$('input[name=videoId]', form).forEach((r) => (r.checked = false));
        clipPicker(form, f);
      }
      if (e.target.name === 'videoId') {
        form.file.value = '';
        form._recorded = null;
        $('[data-file-name]', form).textContent = 'No video selected';
        clipPicker(form, null);
      }
    });
    d.addEventListener('click', (e) => {
      if (e.target.closest('[data-close]')) d.close();
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      runAnalysis(form);
    });
    d.showModal();
    // A video shared to Motiq from another app goes straight in.
    if (file) {
      let set = false;
      try {
        const dt = new DataTransfer();
        dt.items.add(file);
        form.file.files = dt.files;
        set = form.file.files.length === 1;
      } catch {}
      if (!set) form._recorded = file;
      $('[data-file-name]', form).textContent = `Shared to Motiq · ${file.name} · ${(file.size / 1e6).toFixed(1)} MB`;
      clipPicker(form, file);
    }
    // Warm up the model while the athlete picks a video.
    if (root.Pose) root.Pose.preload().catch(() => {});
  }

  // Long clips (idea 24): pick which part to analyse instead of only the first 90 seconds.
  function clipPicker(form, file) {
    const box = $('[data-clip-pick]', form);
    form._window = null;
    box.hidden = true;
    box.innerHTML = '';
    if (!file || !root.FormPro) return;
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.muted = true;
    const url = URL.createObjectURL(file);
    const done = () => URL.revokeObjectURL(url);
    v.onloadedmetadata = () => {
      const dur = v.duration;
      done();
      const max = root.Pose ? root.Pose.MAX_SECONDS : 90;
      if (!isFinite(dur) || dur <= max || !form.isConnected) return;
      const show = (start) => {
        const w = root.FormPro.clipWindow(dur, start, max);
        form._window = w;
        $('[data-clip-label]', box).textContent = `${fmtT(w.start)} – ${fmtT(w.end)}`;
      };
      box.innerHTML = `<p class="small" style="margin:.3rem 0">This video is ${fmtT(dur)} long. Motiq checks ${max} seconds of it: slide to the part with your set.</p>
        <div class="row" style="gap:.5rem"><input type="range" min="0" max="${Math.floor(dur - max)}" step="1" value="0" data-clip-start aria-label="Start of the part to check" style="flex:1"/><strong class="num" data-clip-label></strong></div>`;
      box.hidden = false;
      $('[data-clip-start]', box).addEventListener('input', (e) => show(Number(e.target.value)));
      show(0);
    };
    v.onerror = done;
    v.src = url;
  }

  // A video recorded with the camera check goes in as if it had been picked.
  function attachRecording(form, blob, info = {}) {
    if (!form.isConnected) return;
    const ext = /mp4/.test(blob.type) ? 'mp4' : 'webm';
    const file = new File([blob], `form-check-${Date.now()}.${ext}`, { type: blob.type || 'video/webm' });
    form._recorded = file;
    form._recInfo = info;
    form._window = null;
    try {
      const dt = new DataTransfer();
      dt.items.add(file);
      form.file.files = dt.files;
    } catch {}
    $$('input[name=videoId]', form).forEach((r) => (r.checked = false));
    $('[data-file-name]', form).textContent = `Recorded in the app · ${Math.round(info.seconds || 0)} s${info.fps ? ` · ${Math.round(info.fps)} fps` : ''}`;
    clipPicker(form, null);
  }

  // ---------- background scan (idea 15) ----------

  function scanPill(html, { id = null, tone = '' } = {}) {
    let el = document.getElementById('scan-pill');
    if (!html) return el && el.remove();
    if (!el) {
      el = document.createElement('div');
      el.id = 'scan-pill';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      document.body.append(el);
    }
    el.className = `scan-pill ${tone}`;
    el.innerHTML = html;
    if (id) el.dataset.formOpen = id;
    else delete el.dataset.formOpen;
  }

  function toBackground() {
    if (!job) return;
    job.background = true;
    if (dialog && dialog.open) dialog.close();
    scanPill(`<span class="scan-dot"></span><span data-pill-text>Checking your form…</span>`);
    ctx.toast('Keep going. Motiq will tell you when your form check is ready.');
  }

  async function runAnalysis(form) {
    const file = form.file.files[0] || form._recorded || null;
    const speed = form.speed ? form.speed.value : 'auto';
    uiState.speed = speed;
    uiState.accurate = !!(form.accurate && form.accurate.checked);
    const picked = form.querySelector('input[name=videoId]:checked');
    let exercise = form.exercise.value;
    const view = form.view.value;
    const slowmo = form.slowmo ? form.slowmo.value : 'auto';
    const errEl = $('#analyze-error', form);
    const showError = (msg) => {
      errEl.hidden = false;
      errEl.textContent = msg;
    };
    errEl.hidden = true;
    if (!file && !picked) return showError('Record or choose a video first.');
    if (!root.Pose) return showError('Pose detection is not available in this browser.');
    // Motiq Free: a few form checks a month (Motiq 2.0). Always allowed while billing is off.
    if (root.Membership && !(await root.Membership.beforeFormCheck())) return;
    const prog = $('#analyze-progress', form);
    const bar = $('.progress i', prog);
    const status = $('[data-status]', prog);
    const submit = form.querySelector('[type=submit]');
    prog.hidden = false;
    submit.disabled = true;
    const me = ctx.me();
    const controller = new AbortController();
    job = controller;
    const say = (txt) => {
      status.textContent = txt;
      const p = document.querySelector('#scan-pill [data-pill-text]');
      if (p) p.textContent = txt;
    };
    try {
      let videoId = picked ? picked.value : null;
      const label = exercise === 'auto' ? 'Form check' : `${M.EXERCISES[exercise].label} form check`;
      if (file) {
        say('Saving video…');
        const meta = await ctx.storeVideo(file, me.id, { caption: label });
        if (!meta) throw new Error('Could not save the video.');
        videoId = meta.id;
        ctx.save();
      }
      const url = await ctx.Media.url(videoId);
      if (!url) throw new Error('That video isn’t available on this device.');
      // Best settings automatically (idea 10): fast movements and high frame rates read every frame.
      const recFps = form._recInfo && form._recInfo.fps;
      const auto = root.FormPro ? root.FormPro.autoSettings({ exercise: exercise === 'auto' ? null : exercise, fps: recFps, heavyOk: uiState.accurate }) : { precise: false };
      const precise = speed === 'precise' || (speed === 'auto' && auto.precise);
      const win = form._recInfo && form._recInfo.trim ? form._recInfo.trim : form._window && form._window.long ? form._window : null;
      say('Loading the pose model…');
      const data = await root.Pose.detect(url, {
        signal: controller.signal,
        precise,
        accurate: uiState.accurate,
        type: file ? file.type : '',
        // Auto-trim (idea 31) for in-app recordings, or the part picked from a long clip (idea 24).
        ...(win ? { start: win.start, end: win.end } : {}),
        onProgress: (f, seen) => {
          bar.style.width = `${Math.round(f * 100)}%`;
          if (!controller.background) scanDraw(prog, seen);
          say(`Tracking your movement… ${Math.round(f * 100)}%`);
        },
      });
      if (data.frames.length < 5) throw new Error('No person was detected. Make sure your whole body is in frame and well lit.');
      // Exercise auto-detect (idea 12): best guess now, confirmed on the result page.
      let guess = null;
      if (exercise === 'auto') {
        let g = M.guessExercise(data.frames, data.aspect);
        if (!g.length) throw new Error('Couldn’t tell which movement this is. Pick the exercise and try again.');
        // A close guess that finds no reps is the wrong one: take the next that reads cleanly.
        const reads = (id) => {
          try {
            return !M.analyze(data.frames, { exercise: id, aspect: data.aspect, view }).error;
          } catch {
            return false;
          }
        };
        const ok = g.slice(0, 3).find((x) => reads(x.id));
        if (ok) g = [ok, ...g.filter((x) => x !== ok)];
        exercise = g[0].id;
        guess = { ids: g.map((x) => x.id), confirmed: false };
      }
      const scale = Number(slowmo) > 1 ? Number(slowmo) : null;
      const an = ctx.C.normalizeAnalysis({ athleteId: me.id, videoId, exercise, view, aspect: data.aspect, duration: data.duration, seenByAthlete: !controller.background, source: form._recorded ? 'camera' : 'upload', fps: recFps || data.fps, model: data.model, trim: win ? { start: win.start, end: win.end } : null, guess, timeScale: scale, slowMoNo: slowmo === '1', timing: { fps: data.timing && data.timing.fps, dropped: (form._recInfo && form._recInfo.dropped != null ? form._recInfo.dropped : data.timing && data.timing.dropped) || 0, blur: root.CameraPlus ? root.CameraPlus.blur(data.frames).share : null, real: !!data.realTimes }, sharedWithCoach: !!(me.privacy && me.privacy.autoShareForm), seenByCoach: false });
      await ctx.Media.putPoses(an.id, { frames: data.frames, aspect: data.aspect, width: data.width, height: data.height });
      frameCache.set(an.id, { frames: data.frames, aspect: data.aspect });
      let result = computeResult(an, { frames: data.frames, aspect: data.aspect });
      // Slow motion (idea 7): fix the clock when it's clear, ask when it isn't.
      if (slowmo === 'auto' && M.slowMotionGuess) {
        const g = M.slowMotionGuess(result);
        if (g && g.sure) (an.timeScale = g.scale), (result = computeResult(an, { frames: data.frames, aspect: data.aspect }));
        else if (g) an.slowMoAsk = g.scale;
      }
      storeSummary(an, result);
      ctx.state().analyses.push(an);
      ctx.save();
      if (root.Membership) root.Membership.usedFormCheck();
      const bg = controller.background;
      job = null;
      if (form.closest('dialog') && form.closest('dialog').open) form.closest('dialog').close();
      const shaky = root.FormPro && root.FormPro.filmAgain(result);
      const msg = shaky ? 'Form check ready · the camera didn’t see enough, see why' : an.score != null ? `Form check ready · score ${an.score}` : 'Form check ready';
      if (bg) {
        scanPill(`<span>✓ ${esc(msg)}</span><b>View</b>`, { id: an.id, tone: 'done' });
        setTimeout(() => {
          const el = document.getElementById('scan-pill');
          if (el && el.dataset.formOpen === an.id) el.remove();
        }, 20000);
        ctx.renderChrome && ctx.renderChrome();
      } else {
        ctx.toast(msg);
        ctx.go('form', an.id);
      }
    } catch (err) {
      const bg = controller.background;
      job = null;
      submit.disabled = false;
      prog.hidden = true;
      if (err && err.name === 'AbortError') return scanPill(null);
      showError(err && err.message ? err.message : 'Something went wrong while analysing.');
      if (bg) scanPill(`<span>Form check didn’t finish</span><b>See why</b>`, { tone: 'bad' }), (document.getElementById('scan-pill').dataset.formRetry = '1');
    }
  }

  // Scan effect while a video is analysed: the frame being read, with the joints found so far.
  function scanDraw(prog, seen) {
    const cv = prog && prog.querySelector('.scan-canvas');
    if (!cv || !seen || !seen.video || !seen.video.videoWidth) return;
    const v = seen.video;
    const w = (cv.width = cv.clientWidth * (devicePixelRatio || 1) || 320);
    const h = (cv.height = Math.round((w * v.videoHeight) / v.videoWidth));
    const g = cv.getContext('2d');
    try {
      g.drawImage(v, 0, 0, w, h);
    } catch {
      return;
    }
    g.fillStyle = 'rgba(8,10,14,.45)';
    g.fillRect(0, 0, w, h);
    const lm = seen.lm;
    if (!lm) return;
    const P = (i) => [lm[i][0] * w, lm[i][1] * h];
    g.strokeStyle = 'rgba(56,242,255,.9)';
    g.lineWidth = Math.max(2, w / 200);
    g.lineCap = 'round';
    for (const [a, b] of [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28]]) {
      if ((lm[a][3] ?? 1) < 0.4 || (lm[b][3] ?? 1) < 0.4) continue;
      g.beginPath();
      g.moveTo(...P(a));
      g.lineTo(...P(b));
      g.stroke();
    }
    g.fillStyle = '#dff8ff';
    for (const i of [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]) {
      if ((lm[i][3] ?? 1) < 0.4) continue;
      g.beginPath();
      g.arc(...P(i), g.lineWidth * 1.1, 0, Math.PI * 2);
      g.fill();
    }
  }

  // ---------- events ----------

  // ---------- ghost replay (#47): then vs now ----------

  function ghostButton(oldId, newId, label = '👻 Then vs now') {
    if (!oldId || !newId || oldId === newId) return '';
    return `<button type="button" class="btn btn-sm btn-ghost" data-form-ghost="${esc(oldId)}:${esc(newId)}">${esc(label)}</button>`;
  }

  // Oldest analysis of the same lift, same athlete, same view, for the detail page button.
  function firstOf(an) {
    return analyses().filter((x) => x.id !== an.id && x.athleteId === an.athleteId && x.exercise === an.exercise && x.view === an.view && x.createdAt < an.createdAt && x.score != null).sort((a, b) => a.createdAt - b.createdAt)[0] || null;
  }

  // One rep as a list of poses, normalised: ankle at the origin, leg length = 1, facing right.
  function repTrack(result, frames, aspect) {
    const reps = result.reps || [];
    const best = reps.length ? reps.reduce((a, b) => ((b.score ?? 0) > (a.score ?? 0) ? b : a)) : null;
    const [from, to] = best ? [best.start, best.end] : [0, frames.length - 1];
    const L = (result.L && result.L.leg) || 0.4;
    const f0 = M.joints(frames[from], result.side, aspect);
    const o = f0.an && f0.an.v >= 0.45 ? f0.an : { x: aspect / 2, y: 0.9 };
    const flip = result.facing === -1 ? -1 : 1;
    const out = [];
    for (let i = from; i <= to; i++) {
      const j = M.joints(frames[i], result.side, aspect);
      const p = {};
      for (const [k, q] of Object.entries(j)) if (q && q.v >= 0.45) p[k] = { x: ((q.x - o.x) * flip) / L, y: (q.y - o.y) / L };
      out.push(p);
    }
    return { poses: out, score: best ? best.score : result.score, rep: best ? best.n : null };
  }

  // Rep-synced compare (idea 33): two videos, each rep stretched to the same timeline, so the bottom of one rep
  // lines up with the bottom of the other however fast each was.
  let syncRaf = 0;
  function bestRep(result) {
    const reps = result.reps || [];
    return reps.length ? reps.reduce((x, y) => ((y.score ?? 0) > (x.score ?? 0) ? y : x)) : null;
  }
  async function openRepSync(aId, bId) {
    const a = byId(aId), b = byId(bId);
    const CP = root.CameraPlus;
    if (!a || !b || !CP) return;
    let ra, rb, ua, ub;
    try {
      const [da, db] = await Promise.all([loadFrames(a), loadFrames(b)]);
      ra = computeResult(a, da);
      rb = computeResult(b, db);
      [ua, ub] = await Promise.all([a.videoId ? ctx.Media.url(a.videoId) : null, b.videoId ? ctx.Media.url(b.videoId) : null]);
    } catch {
      return ctx.toast('The videos for this comparison aren’t on this device.');
    }
    if (!ua || !ub) return ctx.toast('Both videos need to be on this device to compare them.');
    const pa = bestRep(ra), pb = bestRep(rb);
    if (!pa || !pb) return ctx.toast('Each video needs at least one full rep.');
    const when = (x) => ctx.fmtDate(C().toISODate(new Date(x.createdAt)), { month: 'short', day: 'numeric' });
    const who = (x) => ctx.athleteName(ctx.athleteById(x.athleteId)) || '';
    Dialogs.html(`<h2 id="app-dialog-title">↔ ${esc(exInfo(b.exercise).label)}: rep by rep</h2>
      <div class="rep-sync"><figure><video playsinline muted preload="auto" data-rs="a" src="${ua}"></video><figcaption class="small">${esc(who(a))} · ${esc(when(a))} · rep ${pa.n} · score ${pa.score ?? '–'}</figcaption></figure>
      <figure><video playsinline muted preload="auto" data-rs="b" src="${ub}"></video><figcaption class="small">${esc(who(b))} · ${esc(when(b))} · rep ${pb.n} · score ${pb.score ?? '–'}</figcaption></figure></div>
      <div class="row" style="gap:.6rem;align-items:center"><button type="button" class="btn btn-sm" data-rs-play>▶ Play</button><input type="range" min="0" max="1000" value="0" data-rs-phase style="flex:1" aria-label="Point in the rep"/><span class="small muted" data-rs-label>Start</span></div>
      <p class="hint">Both reps run on the same timeline: start, bottom and finish line up, so you see position against position, not speed.</p>
      <div class="dialog-actions"><button type="button" class="btn btn-primary" data-dlg-cancel>Close</button></div>`, { wide: true }).then(() => cancelAnimationFrame(syncRaf));
    const d = Dialogs.el();
    const va = d.querySelector('[data-rs="a"]'), vb = d.querySelector('[data-rs="b"]');
    const range = d.querySelector('[data-rs-phase]'), lab = d.querySelector('[data-rs-label]');
    const seek = (ph) => {
      const x = CP.phaseTime(pa, ra.times, ph), y = CP.phaseTime(pb, rb.times, ph);
      if (x != null) va.currentTime = x;
      if (y != null) vb.currentTime = y;
      lab.textContent = ph < 0.05 ? 'Start' : Math.abs(ph - 0.5) < 0.05 ? (exInfo(b.exercise).keyLabel || 'Bottom') : ph > 0.95 ? 'Finish' : `${Math.round(ph * 100)}%`;
    };
    range.addEventListener('input', () => seek(range.value / 1000));
    d.querySelector('[data-rs-play]').addEventListener('click', () => {
      cancelAnimationFrame(syncRaf);
      const t0 = performance.now();
      const step = () => {
        const ph = Math.min(1, (performance.now() - t0) / 4000);
        range.value = Math.round(ph * 1000);
        seek(ph);
        if (ph < 1 && d.open) syncRaf = requestAnimationFrame(step);
      };
      syncRaf = requestAnimationFrame(step);
    });
    va.addEventListener('loadeddata', () => seek(0), { once: true });
    vb.addEventListener('loadeddata', () => seek(0), { once: true });
  }

  async function openGhost(oldId, newId) {
    const a = byId(oldId), b = byId(newId);
    if (!a || !b || !root.Dialogs) return;
    let ra, rb, da, db;
    try {
      [da, db] = await Promise.all([loadFrames(a), loadFrames(b)]);
      ra = computeResult(a, da);
      rb = computeResult(b, db);
    } catch (err) {
      return ctx.toast(err && err.message ? err.message : 'The videos for this comparison aren’t on this device.');
    }
    const ta = repTrack(ra, ra.framesRef, da.aspect), tb = repTrack(rb, rb.framesRef, db.aspect);
    const when = (x) => ctx.fmtDate(C().toISODate(new Date(x.createdAt)), { month: 'short', day: 'numeric', year: 'numeric' });
    const changes = (rb.checks || []).filter((c) => !c.info).map((c) => {
      const old = (ra.checks || []).find((x) => x.id === c.id);
      if (!old || old.status === c.status) return null;
      const better = RANK[c.status] < RANK[old.status];
      const WORD = { good: 'good', warn: 'close', bad: 'off' };
      const same = (old.display || '') === (c.display || '');
      return `<li class="${better ? 'good-text' : 'pain-text'}">${better ? '▲' : '▼'} ${esc(c.label)}: ${esc(same ? WORD[old.status] : old.display || WORD[old.status])} → ${esc(same ? WORD[c.status] : c.display || WORD[c.status])}</li>`;
    }).filter(Boolean);
    root.Dialogs.html(
      `<h2 id="app-dialog-title">👻 ${esc(exInfo(b.exercise).label)}: then vs now</h2>
      <div class="ghost-legend small"><span><i class="g-old"></i> ${esc(when(a))} · score ${ra.score ?? '–'}</span><span><i class="g-new"></i> ${esc(when(b))} · score ${rb.score ?? '–'}</span></div>
      <canvas class="ghost-canvas" width="640" height="420" data-ghost-canvas></canvas>
      <p class="hint" style="margin:.3rem 0">Best rep from each video, lined up at the feet and scaled to the same leg length, played at the same pace.</p>
      ${changes.length ? `<ul class="small plain">${changes.join('')}</ul>` : '<p class="small muted">The checks scored the same both times.</p>'}
      <div class="dialog-actions"><button type="button" class="btn btn-primary" data-dlg-cancel>Close</button></div>`,
      { wide: true }
    ).then(() => cancelAnimationFrame(ghostRaf));
    const cv = $('[data-ghost-canvas]', root.Dialogs.el());
    const g = cv.getContext('2d');
    const all = [...ta.poses, ...tb.poses].flatMap((p) => Object.values(p));
    const xs = all.map((p) => p.x), ys = all.map((p) => p.y);
    const minX = Math.min(...xs, -0.3), maxX = Math.max(...xs, 0.6), minY = Math.min(...ys, -2.4), maxY = Math.max(...ys, 0.2);
    const sc = Math.min((cv.width - 40) / (maxX - minX), (cv.height - 40) / (maxY - minY));
    const offX = (cv.width - (maxX - minX) * sc) / 2;
    const P = (p) => [offX + (p.x - minX) * sc, 20 + (p.y - minY) * sc];
    const drawPose = (pose, color, dash) => {
      g.strokeStyle = color;
      g.lineWidth = 5;
      g.lineCap = 'round';
      g.setLineDash(dash);
      for (const [x, y] of M.BONES) {
        if (!pose[x] || !pose[y] || x.startsWith('o') || y.startsWith('o')) continue;
        const p1 = P(pose[x]), p2 = P(pose[y]);
        g.beginPath();
        g.moveTo(...p1);
        g.lineTo(...p2);
        g.stroke();
      }
      g.setLineDash([]);
    };
    const t0 = performance.now();
    const loop = () => {
      const u = (((performance.now() - t0) / 2600) % 1);
      g.clearRect(0, 0, cv.width, cv.height);
      g.fillStyle = 'rgba(255,255,255,0.06)';
      g.fillRect(0, P({ x: 0, y: 0 })[1], cv.width, 2);
      const pick = (tr) => tr.poses[Math.min(tr.poses.length - 1, Math.floor(u * tr.poses.length))] || {};
      drawPose(pick(ta), 'rgba(160,160,170,0.75)', [8, 7]);
      drawPose(pick(tb), '#22c55e', []);
      if (cv.isConnected) ghostRaf = requestAnimationFrame(loop);
    };
    loop();
  }
  let ghostRaf = 0;

  // 3D replay: the best rep from the video as a 3D figure you can spin, with the model rep beside it (or overlaid).
  // Depth comes from the pose model's estimate from one camera, so it is approximate; height and timing are real.
  async function open3D(id, repN = null) {
    const an = byId(id);
    const D3 = root.Demo3D;
    if (!an || !D3 || !root.Dialogs) return;
    let data, result;
    try {
      data = await loadFrames(an);
      result = computeResult(an, data);
      await D3.load();
    } catch (err) {
      return ctx.toast(err && err.message ? err.message : 'The pose data for this check isn’t on this device.');
    }
    const frames = (result.framesRef || data.frames || []).filter((f) => f && f.lm && f.lm.length >= 33);
    if (frames.length < 3) return ctx.toast('Not enough tracked frames for a 3D replay.');
    const reps = result.reps || [];
    const asked = repN ? reps.find((r) => r.n === repN) : null;
    const best = asked || (reps.length ? reps.reduce((a, b) => ((b.score ?? 0) > (a.score ?? 0) ? b : a)) : null);
    const range = { rep: best ? [best.start, best.end] : [0, frames.length - 1], all: [0, frames.length - 1] };
    const aspect = data.aspect || 16 / 9;
    // one scale and origin for the whole clip, so the figure moves through space
    const first = D3.fromLandmarks(frames[range.rep[0]].lm, aspect);
    const norm = D3.normalise(first.P);
    const k = first.P.hip[1] ? norm.hip[1] / first.P.hip[1] : 1;
    const scale = isFinite(k) && k > 0 ? k : 1;
    const facing = result.facing === -1 ? -1 : 1;
    const poseAt = (i) => {
      const r = D3.fromLandmarks(frames[i].lm, aspect, first.origin);
      const P = {};
      for (const [n, p] of Object.entries(r.P)) P[n] = [p[0] * scale * facing, p[1] * scale, p[2] * scale];
      return P;
    };
    const how = root.HowTo && root.HowTo.forForm(an.exercise);
    const ED = root.ExerciseDemo;
    const model = how && ED && ED.DEMOS[how.demo] && ED.DEMOS[how.demo].view !== 'top' ? how.demo : null;
    const st = { mode: 'rep', layout: 'side', speed: 1, t0: performance.now(), raf: 0, view: null, heat: {} };
    // Ideal vs you (idea 46): the model is matched to your rep by position (same depth, same half of the rep),
    // so you compare like with like, and joints more than 15° off the model light up.
    const DC = root.DemoChecks;
    const repPs = [];
    for (let i = range.rep[0]; i <= range.rep[1]; i++) repPs.push(poseAt(i));
    const cmp = model && DC ? DC.compare(repPs, model) : null;
    root.Dialogs.html(
      `<h2 id="app-dialog-title"><span class="cube" aria-hidden="true"></span> ${esc(exInfo(an.exercise).label)} in 3D</h2>
      <div class="demo-stage"><canvas class="demo-canvas v3d-canvas replay3d" data-replay3d role="img" aria-label="3D replay of your rep. Drag to turn it."></canvas>
        <div class="replay-legend small"><span><i class="you"></i> You${best ? ` · rep ${best.n}` : ''}</span>${model ? '<span><i class="model"></i> Model rep</span>' : ''}</div>
        <span class="v3d-hint">Drag to turn · pinch or scroll to zoom</span></div>
      <div class="row demo-controls" style="margin-top:.5rem">
        ${D3.controls('replay')}
        <div class="segmented" role="group" aria-label="Clip"><button type="button" data-replay-clip="rep" aria-pressed="true">${asked ? `Rep ${asked.n}` : 'Best rep'}</button><button type="button" data-replay-clip="all" aria-pressed="false">Whole set</button></div>
        ${model ? `<div class="segmented" role="group" aria-label="Model"><button type="button" data-replay-layout="side" aria-pressed="true">Beside</button><button type="button" data-replay-layout="overlay" aria-pressed="false">Overlay</button><button type="button" data-replay-layout="off" aria-pressed="false">Off</button></div>` : ''}
        <div class="segmented" role="group" aria-label="Speed"><button type="button" data-replay-speed="0.5">0.5×</button><button type="button" data-replay-speed="1" aria-pressed="true">1×</button></div>
      </div>
      ${cmp ? `<div class="vs-panel"><div class="small"><strong>You vs the model at the bottom</strong></div>${cmp.bottom.length ? `<ul class="vs-list">${cmp.bottom.map((d) => `<li><span class="vs-gap num">${d.diff > 0 ? '+' : ''}${d.diff}°</span> ${esc(d.text)}</li>`).join('')}</ul>` : '<p class="small" style="margin:.25rem 0 0">✓ Your angles at the bottom are within a few degrees of the model.</p>'}<p class="small muted" data-vs-now style="margin:.25rem 0 0"></p></div>` : ''}
      <p class="hint" style="margin:.4rem 0 0">Depth is estimated from a single camera, so turn it to look at the shape, not exact millimetres. ${cmp ? 'The model follows your rep position by position, lined up at the hips; joints more than 15° off the model glow red.' : 'The model rep is lined up to start and finish with yours.'}</p>
      <div class="dialog-actions"><button type="button" class="btn btn-primary" data-dlg-cancel>Close</button></div>`,
      { wide: true }
    ).then(() => {
      cancelAnimationFrame(st.raf);
      if (st.view) st.view.dispose();
    });
    const dlg = root.Dialogs.el();
    const cv = $('[data-replay3d]', dlg);
    cv.style.height = `${Math.round(Math.min(460, Math.max(280, innerHeight * 0.5)))}px`;
    st.view = D3.viewer(cv, { heat: st.heat });
    st.view.frameTo([0, 0.55, 0], 1.1);
    st.view.orbit.dist = 3.2;
    const fps = data.fps || (frames.length > 1 ? 1 / Math.max(1e-3, frames[1].t - frames[0].t) : 30);
    dlg.addEventListener('click', (e) => {
      const cam = e.target.closest('[data-replay-cam]');
      if (cam) {
        const v = cam.dataset.replayCam;
        if (v === 'spin') st.view.orbit.auto = !st.view.orbit.auto;
        else st.view.setView(v);
        dlg.querySelectorAll('[data-replay-cam]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.replayCam === 'spin' ? st.view.orbit.auto : b === cam)));
      }
      const clip = e.target.closest('[data-replay-clip]');
      if (clip) {
        st.mode = clip.dataset.replayClip;
        st.t0 = performance.now();
        dlg.querySelectorAll('[data-replay-clip]').forEach((b) => b.setAttribute('aria-pressed', String(b === clip)));
      }
      const lay = e.target.closest('[data-replay-layout]');
      if (lay) {
        st.layout = lay.dataset.replayLayout;
        dlg.querySelectorAll('[data-replay-layout]').forEach((b) => b.setAttribute('aria-pressed', String(b === lay)));
      }
      const sp = e.target.closest('[data-replay-speed]');
      if (sp) {
        st.speed = +sp.dataset.replaySpeed;
        dlg.querySelectorAll('[data-replay-speed]').forEach((b) => b.setAttribute('aria-pressed', String(b === sp)));
      }
    });
    const loop = (now) => {
      if (!cv.isConnected) return;
      const [a, b] = range[st.mode];
      const n = b - a + 1;
      const dur = Math.max(0.6, n / fps) + 0.6; // brief pause at the end of each loop
      const tt = (((now - st.t0) / 1000) * st.speed) % dur;
      const u = Math.min(1, tt / Math.max(0.6, n / fps));
      const i = Math.min(b, a + Math.floor(u * (n - 1)));
      const you = poseAt(i);
      const s = D3.skeleton(you);
      for (const k of Object.keys(st.heat)) delete st.heat[k];
      const matched = cmp && st.mode === 'rep' && i - a < cmp.u.length;
      if (matched && st.layout !== 'off') {
        const gaps = cmp.at(i - a).filter((d) => d.joint !== 'trunk' && Math.abs(d.diff) > 15);
        for (const d of gaps) st.heat[d.joint] = 1;
        const now = $('[data-vs-now]', dlg);
        const txt = gaps.length ? `Right now: ${[...new Map(gaps.map((d) => [d.joint.replace(/[AB]$/, ''), d])).entries()].slice(0, 2).map(([k, d]) => `${k} ${d.diff > 0 ? '+' : ''}${d.diff}°`).join(', ')} vs the model` : 'Right now: close to the model';
        if (now && now.textContent !== txt) now.textContent = txt;
      }
      if (model && st.layout !== 'off') {
        const f = ED.frame(model, (matched ? cmp.u[i - a] : u) * ED.DEMOS[model].sec);
        const m = D3.build(f);
        if (m) {
          const dz = st.layout === 'side' ? -0.75 : 0;
          // Overlay: model hips on your hips.
          const hx = st.layout === 'overlay' && you.hip ? you.hip[0] - m.P.hip[0] : 0;
          const hz = st.layout === 'overlay' && you.hip ? you.hip[2] - m.P.hip[2] : 0;
          const move = (p) => [p[0] + hx, p[1], p[2] + dz + hz];
          for (const g of m.segs) s.prims.push({ kind: 'cyl', a: move(g.a), b: move(g.b), r: g.r * 0.92, tone: 'ghost' });
          if (m.head.c) s.prims.push({ kind: 'sph', c: move(m.head.c), r: m.head.r, tone: 'ghost' });
        }
      }
      st.view.show(s);
      st.raf = requestAnimationFrame(loop);
    };
    st.raf = requestAnimationFrame(loop);
  }
  const C = () => ctx.C;

  async function onClick(e) {
    const r3 = e.target.closest('[data-form-3d]');
    if (r3) return open3D(r3.getAttribute('data-form-3d'), Number(r3.dataset.rep) || null);
    const rs = e.target.closest('[data-form-sync]');
    if (rs) {
      const [x, y] = rs.dataset.formSync.split(':');
      return openRepSync(x, y);
    }
    const gh = e.target.closest('[data-form-ghost]');
    if (gh) {
      const [x, y] = gh.dataset.formGhost.split(':');
      return openGhost(x, y);
    }
    const tool = e.target.closest('[data-draw-tool]');
    if (tool) {
      draw.tool = tool.dataset.drawTool;
      draw.current = null;
      $$('[data-draw-tool]').forEach((b) => b.setAttribute('aria-pressed', String(b === tool)));
      return;
    }
    const sw = e.target.closest('[data-draw-color]');
    if (sw) {
      draw.color = sw.dataset.drawColor;
      $$('[data-draw-color]').forEach((b) => b.setAttribute('aria-pressed', String(b === sw)));
      return;
    }
    const retry = e.target.closest('#scan-pill[data-form-retry]');
    if (retry) {
      retry.remove();
      if (dialog) dialog.showModal();
      return;
    }
    const open = e.target.closest('[data-form-open]');
    if (open) {
      uiState.compareRep = null;
      if (open.id === 'scan-pill') open.remove();
      return ctx.go('form', open.dataset.formOpen);
    }
    const el = e.target.closest('[data-form-action]');
    if (!el) return;
    const an = active ? byId(active.id) : null;
    switch (el.dataset.formAction) {
      case 'new': {
        const other = document.querySelector('dialog[open]:not(#analyze-dialog)');
        if (other) other.close();
        return openAnalyze({ exercise: el.dataset.exercise || null });
      }
      case 'background':
        return toBackground();
      case 'tab': {
        uiState.tab = el.dataset.ftab;
        $$('[data-form-action=tab]').forEach((b) => b.setAttribute('aria-selected', String(b === el)));
        $$('[data-tab-panel]').forEach((p) => (p.hidden = p.dataset.tabPanel !== uiState.tab));
        return;
      }
      case 'guess': {
        if (!an) return;
        if (an.exercise !== el.dataset.ex) an.exercise = el.dataset.ex;
        an.guess = { ...(an.guess || { ids: [] }), confirmed: true };
        uiState.compareRep = null;
        ctx.save();
        return refreshDetail();
      }
      case 'guess-other': {
        const sel = $('[data-form-field=exercise]');
        const menu = sel && sel.closest('details');
        if (menu) (menu.open = true), sel.focus();
        return;
      }
      case 'slowmo': {
        if (!an) return;
        const x = Number(el.dataset.scale);
        an.slowMoAsk = null;
        if (x > 1) an.timeScale = x;
        else an.slowMoNo = true;
        ctx.save();
        return refreshDetail();
      }
      case 'anyway':
        if (an) uiState.anyway = an.id;
        return refreshDetail();
      case 'share-card':
        if (an) shareCard(an).catch(() => ctx.toast('Couldn’t make the image.'));
        return;
      case 'std-scope':
        uiState.stdScope = el.dataset.scope;
        return refreshDetail();
      case 'standard': {
        if (!an || ctx.role() !== 'coach') return;
        const st = ctx.state();
        const lvl = el.dataset.level;
        const put = (obj) => {
          const ex = Object.fromEntries(Object.entries((obj || {})[an.exercise] || {}).filter(([k]) => k !== el.dataset.check));
          if (!(lvl === 'standard' && el.dataset.scope === 'team')) ex[el.dataset.check] = lvl;
          const rest = Object.fromEntries(Object.entries(obj || {}).filter(([k]) => k !== an.exercise));
          return Object.keys(ex).length ? { ...rest, [an.exercise]: ex } : rest;
        };
        if (el.dataset.scope === 'athlete') {
          const a = athleteFor(an);
          if (!a) return;
          a.formStandards = put(a.formStandards);
        } else st.coach = { ...(st.coach || {}), formStandards: put(st.coach && st.coach.formStandards) };
        ctx.save();
        return refreshDetail();
      }
      case 'recheck-off': {
        const x = byId(el.dataset.id);
        if (x) (x.recheckOff = true), ctx.save(), ctx.render();
        return;
      }
      case 'analyze-video': {
        const openDialog = document.querySelector('dialog[open]');
        if (openDialog) openDialog.close();
        return openAnalyze({ videoId: el.dataset.videoId });
      }
      case 'rate':
        if (active) active.player.setRate(Number(el.dataset.rate));
        $$('[data-form-action=rate]').forEach((b) => b.setAttribute('aria-pressed', String(b === el)));
        return;
      case 'rep': {
        if (!active) return;
        const r = active.result.reps.find((x) => x.n === Number(el.dataset.rep));
        if (!r) return;
        uiState.compareRep = r.n;
        active.player.pause();
        active.player.seek(active.result.framesRef[r.key].t);
        $('#compare').innerHTML = compareHTML(active.result, active.data, r);
        $$('[data-form-action=rep]').forEach((b) => b.setAttribute('aria-pressed', String(b === el)));
        const h = el.closest('.grid').querySelector('.card-head h3');
        if (h) h.textContent = `You vs target · rep ${r.n}`;
        return;
      }
      case 'show-fix': {
        // Side by side with the target, on the rep that shows the problem, with the video paused there.
        uiState.compareMode = 'side';
        uiState.tab = 'charts';
        $$('[data-form-action=tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.ftab === 'charts')));
        $$('[data-tab-panel]').forEach((p) => (p.hidden = p.dataset.tabPanel !== 'charts'));
        $$('[data-form-action=compare-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === 'side')));
        const btn = $(`.rep-strip [data-form-action=rep][data-rep="${el.dataset.rep}"]`);
        if (btn) btn.click();
        const pc = $('.player-card');
        if (pc) pc.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
      case 'compare-mode':
        uiState.compareMode = el.dataset.mode;
        if (active) {
          const r = active.result.reps.find((x) => x.n === uiState.compareRep) || active.result.reps.find((x) => x.n === active.result.keyRep);
          $('#compare').innerHTML = compareHTML(active.result, active.data, r);
        }
        $$('[data-form-action=compare-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b === el)));
        return;
      case 'draw': {
        draw.active = !draw.active;
        draw.strokes = [];
        draw.current = null;
        el.setAttribute('aria-pressed', String(draw.active));
        if (active) active.player.pause();
        const c = $('#form-player');
        if (c) setupDrawLayer(c);
        return;
      }
      case 'draw-undo':
        if (draw.current) draw.current = null;
        else draw.strokes.pop();
        return;
      case 'draw-clear':
        draw.strokes = [];
        draw.current = null;
        return;
      case 'draw-save': {
        if (!an || !draw.strokes.length) return ctx.toast('Draw something first');
        const note = ($('.draw-note') || {}).value || '';
        an.comments.push(ctx.C.normalizeFormComment({ from: ctx.role(), t: +active.player.time().toFixed(2), text: note.trim() || '✏️ Drawing', drawing: draw.strokes }));
        if (ctx.role() === 'coach') an.seenByAthlete = false;
        else if (an.sharedWithCoach) an.seenByCoach = false;
        draw.active = false;
        draw.strokes = [];
        ctx.save();
        ctx.toast('Drawing saved. It appears at this moment in the video.');
        return refreshDetail();
      }
      case 'seek':
        if (active) active.player.pause(), active.player.seek(Number(el.dataset.t));
        return;
      case 'report': {
        if (!an || !active || active.id !== an.id || !active.result) return ctx.toast('Wait for the analysis to load first.');
        const a = ctx.athleteById(an.athleteId);
        let frame = null;
        try {
          const v = document.querySelector('#form-detail video'), cv = document.querySelector('#form-detail canvas');
          if (v && v.videoWidth) {
            const c = document.createElement('canvas');
            c.width = Math.min(960, v.videoWidth);
            c.height = Math.round((c.width * v.videoHeight) / v.videoWidth);
            const g = c.getContext('2d');
            g.drawImage(v, 0, 0, c.width, c.height);
            if (cv) g.drawImage(cv, 0, 0, c.width, c.height);
            frame = c.toDataURL('image/jpeg', 0.82);
          }
        } catch {}
        const ok = root.FormPlus.openReport({ analysis: an, result: active.result, athleteName: a ? ctx.athleteName(a) : '', frame, date: new Date(an.createdAt).toLocaleDateString(), coach: ctx.state().team && ctx.state().team.name });
        if (!ok) ctx.toast('Allow pop-ups for Motiq to open the report.');
        return;
      }
      case 'export-poses': {
        if (!an || !active || active.id !== an.id) return ctx.toast('Wait for the analysis to load first.');
        const file = root.Accuracy.toExport(an, active.data, active.result);
        if (root.Nav) {
          const r = await root.Nav.saveFile(JSON.stringify(file), `${an.exercise}-${ctx.C.toISODate(new Date(an.createdAt))}-${an.id.slice(0, 6)}.json`, 'application/json');
          return r === 'cancelled' ? undefined : ctx.toast('Saved. Mark each check good or bad, then run the accuracy report.');
        }
        const url = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: 'application/json' }));
        const link = Object.assign(document.createElement('a'), { href: url, download: `${an.exercise}-${ctx.C.toISODate(new Date(an.createdAt))}-${an.id.slice(0, 6)}.json` });
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        return ctx.toast('Downloaded. Mark each check good or bad, then run the accuracy report.');
      }
      case 'calibrate': {
        calibState.on = !calibState.on;
        calibState.points = [];
        el.setAttribute('aria-pressed', String(calibState.on));
        if (active) active.player.pause && active.player.pause();
        const panel = $('#calib-panel');
        if (panel && an) (panel.hidden = !calibState.on), (panel.innerHTML = calibPanel(an));
        const pl = $('#form-player');
        if (pl) pl.classList.toggle('calibrating', calibState.on), drawCalibMarks(pl);
        return;
      }
      case 'calibrate-cancel': {
        calibState.on = false;
        calibState.points = [];
        return refreshDetail();
      }
      case 'calibrate-clear': {
        if (!an) return;
        an.calib = null;
        calibState.on = false;
        ctx.save();
        return refreshDetail();
      }
      case 'calibrate-save': {
        if (!an || !active) return;
        const cm = Number($('[data-calib-cm]').value);
        const ref = $('[data-calib-ref]').value;
        const cmPerUnit = calibFrom(calibState.points, active.data.aspect || an.aspect, cm);
        if (!cmPerUnit) return ctx.toast('Tap two points further apart, then try again.');
        const label = ref === 'custom' ? `${cm} cm reference` : REFS.find((r) => r[0] === ref)[1].split(' (')[0];
        an.calib = { cmPerUnit, refCm: cm, label };
        calibState.on = false;
        calibState.points = [];
        ctx.save();
        ctx.toast('Size saved. Centimetres and bar speed now use your reference.');
        return refreshDetail();
      }
      case 'coach-film':
        return openCoachFilm();
      case 'bar-track':
        return an && openBarTrack(an);
      case 'bar-run':
        return runBarTrack();
      case 'bar-save': {
        const target = barState.an;
        const r = barState.result;
        if (!target || !r) return;
        target.barTrack = ctx.C.normalizeAnalysis({ barTrack: { cmPerPx: r.cmPerPx, lost: r.lost, velocityLoss: r.velocityLoss, reps: r.reps } }).barTrack;
        ctx.save();
        Dialogs.close();
        ctx.toast('Bar speeds saved');
        return refreshDetail();
      }
      case 'second-angle':
        return openAnalyze({ exercise: el.dataset.exercise, view: el.dataset.view });
      case 'record-in-app': {
        const form = document.getElementById('analyze-form');
        if (!form || !root.CamCheck) return;
        const ex = form.exercise.value;
        const auto = ex === 'auto';
        root.CamCheck.open({ exercise: auto ? 'squat' : ex, view: form.view.value, title: auto ? 'Camera check' : `${M.EXERCISES[ex].label} · camera check`, ...(auto ? { free: true } : {}), onVideo: (blob, info) => attachRecording(form, blob, info) });
        return;
      }
      case 'setup-check': {
        const openDialog = document.querySelector('dialog[open]');
        if (openDialog) openDialog.close();
        return ctx.go('live', el.dataset.exercise);
      }
      case 'label': {
        if (!an) return;
        an.labels = { ...(an.labels || {}) };
        if (an.labels[el.dataset.check] === el.dataset.v) delete an.labels[el.dataset.check];
        else an.labels[el.dataset.check] = el.dataset.v;
        ctx.save();
        ctx.render();
        return;
      }
      case 'clear-flag': {
        if (!an || !root.FormPlan) return;
        const st = ctx.state();
        root.FormPlan.clearFlag(st, an.id, el.dataset.check);
        const athlete = ctx.athleteById(an.athleteId);
        if (athlete) root.FormPlan.syncAthlete(st, athlete, ctx.C.toISODate(new Date()));
        ctx.save();
        ctx.toast('Marked as fixed. The drill and weight hold are off.');
        return refreshDetail();
      }
      case 'share':
        if (!an) return;
        an.sharedWithCoach = true;
        an.seenByCoach = false;
        ctx.state().messages.push(ctx.C.normalizeMessage({ athleteId: an.athleteId, from: 'athlete', text: `Form check: ${M.EXERCISES[an.exercise].label}${an.score != null ? ` (score ${an.score})` : ''}. Can you take a look?`, analysisId: an.id }));
        ctx.save();
        ctx.toast('Sent to your coach');
        return refreshDetail();
      case 'delete':
        if (!an || !(await Dialogs.confirm('Delete this analysis? The video stays in your library.', { title: 'Delete analysis?', ok: 'Delete', danger: true }))) return;
        ctx.state().analyses = analyses().filter((x) => x.id !== an.id);
        ctx.Media.removePoses(an.id).catch(() => {});
        frameCache.delete(an.id);
        ctx.save();
        ctx.toast('Analysis deleted');
        return ctx.go('form');
    }
  }

  function onChange(e) {
    const t = e.target;
    if (t.dataset.formToggle) {
      uiState[t.dataset.formToggle] = t.checked;
      return;
    }
    if (t.dataset.formField && active) {
      const an = byId(active.id);
      if (t.dataset.formField === 'timeScale') {
        const x = Number(t.value);
        an.timeScale = x > 1 ? x : null;
        if (x <= 1) an.slowMoNo = true;
        an.slowMoAsk = null;
      } else an[t.dataset.formField] = t.value;
      // Changing the exercise by hand is a confirmation too.
      if (t.dataset.formField === 'exercise' && an.guess) an.guess = { ...an.guess, confirmed: true };
      uiState.compareRep = null;
      ctx.save();
      refreshDetail();
    }
  }

  function onSubmit(e) {
    const cf = e.target.closest('[data-coach-film]');
    if (cf) {
      e.preventDefault();
      return startCoachFilm(cf);
    }
    const f = e.target.closest('[data-form-submit]');
    if (!f || !active) return;
    e.preventDefault();
    const an = byId(active.id);
    const kind = f.dataset.formSubmit;
    const from = ctx.role();
    const text = f.text ? f.text.value.trim() : '';
    if (kind === 'comment') {
      if (!text) return;
      const t = f.attime.checked ? +active.player.time().toFixed(2) : null;
      an.comments.push(ctx.C.normalizeFormComment({ from, t, text }));
      if (from === 'coach') an.seenByAthlete = false;
      else if (an.sharedWithCoach) an.seenByCoach = false;
    } else if (kind === 'cue') {
      if (!text) return;
      an.coachCues.push(ctx.C.normalizeFormComment({ from: 'coach', text }));
      an.seenByAthlete = false;
      ctx.state().messages.push(ctx.C.normalizeMessage({ athleteId: an.athleteId, from: 'coach', text: `Coaching cue on your ${M.EXERCISES[an.exercise].label.toLowerCase()}: ${text}`, analysisId: an.id }));
      ctx.toast('Cue sent to the athlete');
    } else if (kind === 'notes') {
      an.loadKg = ctx.C.displayToKg(f.load.value, ctx.units());
      an.loadReps = f.reps.value === '' ? null : Math.max(0, Math.round(Number(f.reps.value)));
      an.athleteNote = f.note.value.trim();
      ctx.toast('Notes saved');
    }
    ctx.save();
    refreshDetail();
  }

  // While calibrating, taps on the video mark the reference object's ends.
  function onCalibTap(e) {
    if (!calibState.on) return;
    const pl = e.target.closest('#form-player');
    if (!pl || e.target.closest('button, input, .virtual-bar')) return;
    e.preventDefault();
    e.stopPropagation();
    const r = pl.getBoundingClientRect();
    if (calibState.points.length >= 2) calibState.points = [];
    calibState.points.push([(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]);
    drawCalibMarks(pl);
    const an = active ? byId(active.id) : null;
    const panel = $('#calib-panel');
    if (panel && an) panel.innerHTML = calibPanel(an);
  }

  function init(c) {
    ctx = c;
    document.addEventListener('click', onCalibTap, true);
    document.addEventListener('change', (e) => {
      if (!e.target.matches('[data-calib-ref]')) return;
      const ref = REFS.find((r) => r[0] === e.target.value);
      const input = $('[data-calib-cm]');
      if (ref && ref[2] && input) input.value = ref[2];
    });
    document.addEventListener('click', onClick);
    document.addEventListener('change', onChange);
    document.addEventListener('submit', onSubmit);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.matches('[data-form-open][tabindex]')) e.target.click();
    });
  }

  function clearCaches() {
    frameCache.clear();
    resultCache.clear();
    playerTime.clear();
    uiState.compareRep = null;
  }

  root.FormUI = { isCoach: () => !!ctx && ctx.role() === 'coach', ghostButton, openGhost, init, todayTile, recheckCard, listView, detailView, athleteCard, messageCard, unseenCount, mount, openAnalyze, clearCaches };
})(window);
