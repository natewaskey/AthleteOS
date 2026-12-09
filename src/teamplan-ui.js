/*
 * Team plan screens (Motiq 1.8). Routes live under the Plan tab:
 *   #plan/teams            team plans and the season planner
 *   #plan/team:<id>        one plan: week board, dashboard, groups and scaling, staff, change notes
 *   #plan/room:<id>        weight-room mode (today's session for the whole team, tap a name to log)
 *   #plan/season:<id>      season planner
 * Logic is in teamplan.js. app.js calls TeamPlanUI.init(ctx) and TeamPlanUI.autoSync() on coach renders.
 */
(function (root) {
  'use strict';

  let ctx = null;
  let C = null;
  const T = () => root.TeamPlan;
  const L = () => root.PlanLib;
  const P = () => root.Program;
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
  const esc = (s) => ctx.esc(s);
  const today = () => C.toISODate(new Date());
  const st = () => ctx.state();
  const plans = () => (st().teamPlans = st().teamPlans || []);
  const planById = (id) => plans().find((p) => p.id === id) || null;
  const programOf = (id) => (st().programs || []).find((p) => p.id === id) || null;
  const groupsOf = () => [...new Set(st().athletes.flatMap((a) => a.groups || []))].sort();
  const staffNow = () => (ctx.activeStaff ? ctx.activeStaff() : null);
  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  let tab = 'board';
  let boardWeek = null;
  let roomDate = null;

  // ---------- sync ----------

  // Called on every coach render: plans whose program, groups or roster changed are synced and saved.
  function autoSync() {
    if (!T() || ctx.role() !== 'coach' || !(st().teamPlans || []).length) return false;
    const out = T().syncAll(st(), today(), {
      by: ctx.coachName(),
      athleteById: ctx.athleteById,
      extra: (list, plan) => {
        if (plan.options.asym && root.Asymmetry) root.Asymmetry.applyToAssignments(list, ctx.athleteById, today());
        if (plan.options.balance && root.Balance) root.Balance.applyToAssignments(st(), list, ctx.athleteById, today());
      },
    });
    if (out.length) ctx.save();
    return out.length > 0;
  }

  // ---------- create ----------

  /*
   * create(program, { libraryId, name }) — asks who it's for and when it starts, then makes the plan and syncs it.
   */
  async function create(program, { libraryId = '', name = '' } = {}) {
    const groups = groupsOf();
    const athletes = st().athletes.filter((a) => a.name || a.id !== 'me');
    const start = C.addDays(C.startOfWeek(today()), 7);
    const html = `<form class="app-dialog" id="tp-create" method="dialog">
      <div class="dialog-title-row"><h2 style="margin:0">Make it a team plan</h2></div>
      <p class="muted small" style="margin-top:.25rem">One plan for the team, kept live: change it once and every athlete’s upcoming sessions update.</p>
      <label>Plan name <input name="name" maxlength="80" value="${esc(name || program.name)}" required/></label>
      <label>Starts <input type="date" name="start" value="${program.peakDate ? C.startOfWeek(C.addDays(program.peakDate, -7 * (program.weeks - 1))) : start}" required/></label>
      <fieldset><legend>Who’s it for</legend>
        <label class="check"><input type="radio" name="who" value="all" checked/> Whole team (${athletes.length})</label>
        ${groups.length ? `<label class="check"><input type="radio" name="who" value="groups"/> Some groups</label><div class="row" style="gap:.35rem;flex-wrap:wrap;margin:.25rem 0 .5rem 1.6rem">${groups.map((g) => `<label class="day-pick"><input type="checkbox" name="groups" value="${esc(g)}"/><span>${esc(g)}</span></label>`).join('')}</div>` : ''}
        <label class="check"><input type="radio" name="who" value="some"/> Pick athletes</label>
        <div class="athlete-pick" style="max-height:9rem;overflow:auto;margin-left:1.6rem">${athletes.map((a) => `<label class="check"><input type="checkbox" name="athlete" value="${a.id}"/> ${esc(ctx.athleteName(a))}</label>`).join('')}</div>
      </fieldset>
      <fieldset><legend>Fit it to each athlete</legend>
        <label class="check"><input type="checkbox" name="fit" checked/> Swap for injuries and equipment, fewer sets for beginners, one more for advanced</label>
        <label class="check"><input type="checkbox" name="ageCap" checked/> Keep jumps and sprints under each athlete’s age and level limits</label>
        <label class="check"><input type="checkbox" name="games" checked/> Train around games (move off game days, taper, recover)</label>
        <label class="check"><input type="checkbox" name="onRamp" checked/> Lighter first week for athletes who join mid-plan</label>
        ${root.Balance ? '<label class="check"><input type="checkbox" name="balance"/> Add each athlete’s prevention and balance work</label>' : ''}
        ${root.Asymmetry ? '<label class="check"><input type="checkbox" name="asym"/> Extra set on the weaker side for athletes with a left/right gap</label>' : ''}
        <label class="check"><input type="checkbox" name="miniSurvey"/> Ask each athlete 3 quick questions (experience, equipment, anything sore) and scale their copy</label>
      </fieldset>
      <div class="dialog-actions"><button type="button" class="btn btn-ghost" data-dlg-cancel>Cancel</button><button class="btn btn-primary" data-dlg-ok>Create team plan</button></div>
    </form>`;
    const done = new Promise((resolve) => {
      setTimeout(() => {
        const f = document.getElementById('tp-create');
        if (!f) return resolve(null);
        f.addEventListener('submit', (e) => {
          e.preventDefault();
          const fd = new FormData(f);
          resolve({
            name: fd.get('name'), start: fd.get('start'), who: fd.get('who'), groups: fd.getAll('groups'), athletes: fd.getAll('athlete'),
            options: { fit: !!fd.get('fit'), ageCap: !!fd.get('ageCap'), games: !!fd.get('games'), onRamp: !!fd.get('onRamp'), balance: !!fd.get('balance'), asym: !!fd.get('asym'), miniSurvey: !!fd.get('miniSurvey') },
          });
          root.Dialogs.close();
        });
        f.querySelector('[data-dlg-cancel]').addEventListener('click', () => (resolve(null), root.Dialogs.close()));
      }, 0);
    });
    root.Dialogs.html(html, { wide: true }).then(() => {});
    const d = await done;
    if (!d) return null;
    // Save the program (a copy owned by the team) and the plan.
    const prog = P().normalizeProgram({ ...JSON.parse(JSON.stringify(program)), id: undefined });
    Object.assign(prog, { ownerId: 'coach', libraryId: program.libraryId || libraryId || undefined });
    st().programs.push(prog);
    const plan = T().normalizeTeamPlan({
      name: d.name, programId: prog.id, start: d.start, libraryId: libraryId || program.libraryId || '', createdBy: ctx.coachName(),
      audience: d.who === 'groups' ? { all: false, groups: d.groups } : d.who === 'some' ? { all: false, athleteIds: d.athletes } : { all: true }, options: d.options,
    });
    plans().push(plan);
    autoSync();
    ctx.save();
    const n = st().assignments.filter((x) => x.teamPlanId === plan.id).length;
    ctx.toast(`Team plan created · ${n} sessions for ${T().members(st(), plan).length} athletes`);
    tab = 'board';
    boardWeek = C.startOfWeek(plan.start > today() ? plan.start : today());
    ctx.go('plan', 'team:' + plan.id);
    return plan;
  }

  // ---------- views ----------

  function view(id) {
    if (!T()) return '';
    if (ctx.role() !== 'coach') return `<div class="card empty">Team plans are set up by coaches. <button class="btn" data-tab-link="plan">Back to my plan</button></div>`;
    if (id === 'teams') return listView();
    if (id.startsWith('team:')) return planView(id.slice(5));
    if (id.startsWith('room:')) return roomView(id.slice(5));
    if (id.startsWith('season')) return seasonView(id.slice(7));
    return listView();
  }

  function planCard(p) {
    const d = T().dashboard(st(), p, today());
    const prog = programOf(p.programId);
    const end = prog ? C.addDays(C.startOfWeek(p.start), prog.weeks * 7 - 1) : p.start;
    return `<article class="card template-card">
      <div class="row" style="flex-wrap:nowrap"><div class="sport-dot" aria-hidden="true">👥</div>
        <div class="main" style="min-width:0"><strong>${esc(p.name)}</strong>
          <div class="muted small">${ctx.fmtDate(p.start, { month: 'short', day: 'numeric' })} – ${ctx.fmtDate(end, { month: 'short', day: 'numeric' })} · ${d.members} athletes${p.tracks.length ? ` · ${p.tracks.length} group track${p.tracks.length === 1 ? '' : 's'}` : ''}</div></div>
        <span class="pill ${p.status === 'active' ? 'good' : ''}">${p.status === 'active' ? (p.start > today() ? 'Starts soon' : end < today() ? 'Finished' : 'Active') : p.status === 'paused' ? 'Paused' : 'Archived'}</span></div>
      <p class="small" style="margin:.5rem 0 0">${d.completion != null ? `${d.completion}% of sessions done so far` : 'Nothing due yet'}${d.today.due ? ` · today ${d.today.done}/${d.today.due} done` : ''}</p>
      <div class="row" style="margin-top:auto;padding-top:.6rem">
        <button class="btn btn-sm btn-primary" data-tab-link-id="team:${p.id}">Open</button>
        ${d.today.due ? `<button class="btn btn-sm" data-tab-link-id="room:${p.id}">Weight room</button>` : ''}
      </div></article>`;
  }

  function listView() {
    const list = plans().filter((p) => p.status !== 'archived').sort((a, b) => (a.start < b.start ? 1 : -1));
    const archived = plans().filter((p) => p.status === 'archived');
    const seasons = st().seasonPlans || [];
    return `<button class="btn btn-sm btn-ghost" data-tab-link="plan" style="margin-bottom:.5rem">‹ Training plan</button>
      <div class="row" style="margin-bottom:.5rem"><h1 class="page-title" style="margin:0">Team plans</h1><div class="spacer"></div>
        <button class="btn" data-tab-link-id="quick-plan">⚡ Quick survey</button>
        <button class="btn btn-primary" data-tab-link-id="plans">Pick from the plan library</button></div>
      <p class="muted" style="margin-top:0">One plan for the whole team or for groups. Edit it once and every athlete’s upcoming sessions update, scaled to each athlete.</p>
      ${list.length ? `<div class="analysis-grid">${list.map(planCard).join('')}</div>` : `<div class="card empty">No team plans yet. Pick one from the <button class="btn btn-sm" data-tab-link-id="plans">plan library</button>, answer the <button class="btn btn-sm" data-tab-link-id="quick-plan">quick survey</button>, or open any program and tap “Make it a team plan”.</div>`}
      <h2 class="section-title" style="margin-top:1.25rem">Season planner</h2>
      <p class="muted small" style="margin-top:0">Lay out the year (off-season, pre-season, in-season, post-season), drop plans into each phase, and Motiq runs them back to back as team plans.</p>
      <div class="analysis-grid">${seasons.map((s) => `<article class="card template-card"><strong>${esc(s.name)}</strong>
          <div class="muted small">${s.phases.map((ph) => `${T().SEASON_PHASES[ph.phase]} ${ctx.fmtDate(ph.start, { month: 'short', day: 'numeric' })}`).join(' → ')}</div>
          <div class="row" style="margin-top:auto;padding-top:.6rem"><button class="btn btn-sm btn-primary" data-tab-link-id="season:${s.id}">Open</button></div></article>`).join('')}
        <article class="card template-card"><strong>New season plan</strong><p class="small muted" style="margin:.4rem 0">Starts with four phases you can adjust.</p>
          <div class="row" style="margin-top:auto"><button class="btn btn-sm" data-tp="new-season">+ New season plan</button></div></article></div>
      ${archived.length ? `<details style="margin-top:1rem"><summary class="muted">Archived (${archived.length})</summary><div class="analysis-grid" style="margin-top:.5rem">${archived.map(planCard).join('')}</div></details>` : ''}`;
  }

  function planView(id) {
    const p = planById(id);
    if (!p) return `<div class="card empty">This team plan was deleted. <button class="btn" data-tab-link-id="teams">Team plans</button></div>`;
    const prog = programOf(p.programId);
    const tabs = [['board', 'Week board'], ['dash', 'Dashboard'], ['groups', 'Groups & scaling'], ['staff', 'Staff'], ['changes', `Change notes${p.changes.length ? ` (${p.changes.length})` : ''}`]];
    const body = tab === 'dash' ? dashHTML(p) : tab === 'groups' ? groupsHTML(p) : tab === 'staff' ? staffHTML(p) : tab === 'changes' ? changesHTML(p) : boardHTML(p);
    return `<button class="btn btn-sm btn-ghost" data-tab-link-id="teams" style="margin-bottom:.5rem">‹ Team plans</button>
      <div class="row" style="margin-bottom:.25rem;align-items:flex-start">
        <div style="flex:1;min-width:14rem"><input class="title-input" data-tp-field="name" data-id="${p.id}" value="${esc(p.name)}" aria-label="Plan name" maxlength="80"/>
          <div class="muted small">${prog ? `${prog.weeks} weeks · ${prog.sessions.length} sessions/week · ` : ''}starts ${ctx.fmtDate(p.start, { weekday: 'short', month: 'short', day: 'numeric' })} · ${T().members(st(), p).length} athletes</div></div>
        <div class="row">
          ${prog ? `<button class="btn" data-tab-link-id="program:${prog.id}">Edit exercises</button>` : ''}
          <button class="btn" data-tab-link-id="quick-plan:${p.id}">Re-take survey</button>
          <button class="btn btn-primary" data-tab-link-id="room:${p.id}">Weight room</button>
        </div></div>
      ${prog && prog.emphases ? `<div class="chips" style="margin:.25rem 0 .5rem">${prog.emphases.map((x) => `<span class="chip">${L() ? L().EMPHASES[x.key].icon + ' ' + esc(L().EMPHASES[x.key].label) : esc(x.key)} ${x.share}%</span>`).join('')}</div>` : ''}
      <div class="segmented" role="group" aria-label="Team plan view" style="margin:.5rem 0 1rem;flex-wrap:wrap">${tabs.map(([k, l]) => `<button data-tp="tab" data-k="${k}" aria-pressed="${tab === k}">${esc(l)}</button>`).join('')}</div>
      ${body}`;
  }

  // Week board (idea 4): a lane per track, drag a session (or tap it) to move it for everyone in the lane or the team.
  function boardHTML(p) {
    if (!boardWeek) boardWeek = C.startOfWeek(p.start > today() ? p.start : today());
    const b = T().board(st(), p, boardWeek);
    const t = today();
    return `<div class="row" style="margin-bottom:.5rem"><button class="btn btn-sm" data-tp="week" data-d="-7" aria-label="Previous week">‹</button>
        <strong>Week of ${ctx.fmtDate(boardWeek, { month: 'short', day: 'numeric' })}</strong>
        <button class="btn btn-sm" data-tp="week" data-d="7" aria-label="Next week">›</button><div class="spacer"></div>
        <span class="muted small">Drag a session to another day, or tap it, to move it for the whole lane.</span></div>
      <div class="table-wrap"><table class="plan-cal tp-board"><thead><tr><th>Group</th>${b.days.map((d) => `<th class="${d === t ? 'is-today' : ''}">${DAYS[C.daysBetween(boardWeek, d)]}<div class="muted small">${d.slice(5)}</div></th>`).join('')}</tr></thead>
        <tbody>${b.lanes.map((l) => `<tr><th>${esc(l.name)}</th>${l.cells.map((c, i) => `<td class="${b.days[i] === t ? 'is-today' : ''}" data-tp-drop="${b.days[i]}" data-lane="${esc(l.id)}">${c ? `<button class="cal-chip tp-cell" draggable="true" data-tp="cell" data-lane="${esc(l.id)}" data-from="${c.orig}" data-date="${c.date}" title="Move this session">
            <strong>${esc(c.name)}</strong><span class="muted small">${c.minutes} min · ${c.done}/${c.count} done</span></button>` : ''}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
      ${p.moves.filter((m) => m.from >= b.days[0] && m.from <= b.days[6]).length ? `<p class="small muted">Moved this week: ${p.moves.filter((m) => m.from >= b.days[0] && m.from <= b.days[6]).map((m) => esc(T().moveNote(m, (p.tracks.find((x) => x.id === m.trackId) || {}).name))).join(' · ')} <button class="btn btn-xs btn-ghost" data-tp="undo-moves">Undo moves this week</button></p>` : ''}
      ${gamesNote(p, b.days)}`;
  }

  function gamesNote(p, days) {
    const evs = (st().events || []).filter((e) => days.includes(e.date) && ['game', 'meet', 'travel'].includes(e.type));
    if (!evs.length) return '';
    return `<div class="banner info-banner">📅 ${evs.map((e) => `${esc(e.title)} ${DAYS[C.daysBetween(days[0], e.date)]}`).join(' · ')}. ${p.options.games ? 'Sessions move off game days, taper the day before and recover the day after, for every athlete on that schedule.' : 'Training around games is off for this plan (Groups & scaling).'}</div>`;
  }

  // Dashboard (idea 7).
  function dashHTML(p) {
    const d = T().dashboard(st(), p, today());
    const name = (id) => ctx.athleteName(ctx.athleteById(id) || {});
    const lb = ctx.units() !== 'metric';
    const w = (kg) => (lb ? `${Math.round(kg / 0.45359237)} lb` : `${Math.round(kg)} kg`);
    const todayList = d.today.list.map((x) => `<li class="row"><span>${esc(name(x.athleteId))}</span><div class="spacer"></div><span class="pill ${x.status === 'completed' ? 'good' : x.status === 'skipped' ? 'bad' : x.startedAt ? 'info' : ''}">${x.status === 'completed' ? 'Done' : x.status === 'skipped' ? 'Skipped' : x.startedAt ? 'Started' : 'Not started'}</span></li>`).join('');
    return `<div class="grid">
      <section class="card span-3"><div class="muted small">Done today</div><div class="big-num">${d.today.done}<span class="muted small">/${d.today.due}</span></div></section>
      <section class="card span-3"><div class="muted small">Sessions done so far</div><div class="big-num">${d.completion != null ? d.completion + '%' : '–'}</div><div class="muted small">${d.done} of ${d.due}</div></section>
      <section class="card span-3"><div class="muted small">Average effort (7 days)</div><div class="big-num">${d.rpe != null ? d.rpe : '–'}</div><div class="muted small">RPE out of 10</div></section>
      <section class="card span-3"><div class="muted small">Records during the plan</div><div class="big-num">${d.records.length}</div></section>
      <section class="card span-6"><div class="card-head"><h3>Today</h3></div>${todayList ? `<ul class="list">${todayList}</ul>` : '<p class="muted">No sessions today.</p>'}</section>
      <section class="card span-6"><div class="card-head"><h3>By group</h3></div><ul class="list">${d.byTrack.map((x) => `<li class="row"><span>${esc(x.name)} <span class="muted small">· ${x.members} athletes</span></span><div class="spacer"></div><span>${x.due ? Math.round((x.done / x.due) * 100) + '%' : '–'}</span></li>`).join('')}</ul></section>
      <section class="card span-6"><div class="card-head"><h3>Most skipped</h3></div>${d.skippedEx.length ? `<ul class="list">${d.skippedEx.map((x) => `<li class="row"><span>${esc(x.name)}</span><div class="spacer"></div><span class="muted">${x.n}×</span></li>`).join('')}</ul>` : '<p class="muted">Nothing skipped yet.</p>'}</section>
      <section class="card span-6"><div class="card-head"><h3>Most swapped</h3></div>${d.swappedEx.length ? `<ul class="list">${d.swappedEx.map((x) => `<li class="row"><span>${esc(x.name)}</span><div class="spacer"></div><span class="muted">${x.n}×</span></li>`).join('')}</ul><p class="small muted">Swapped a lot? It may not fit your equipment or your athletes. Change it once in Edit exercises.</p>` : '<p class="muted">No swaps yet.</p>'}</section>
      <section class="card span-12"><div class="card-head"><h3>Team records</h3></div>${d.records.length ? `<div class="table-wrap"><table><thead><tr><th>Athlete</th><th>Lift</th><th>Set</th><th>Change</th><th>Date</th></tr></thead><tbody>${d.records.map((r) => `<tr><td>${esc(name(r.athleteId))}</td><td>${esc(r.name)}</td><td>${w(r.kg)} × ${r.reps}</td><td>${r.gainPct != null ? `+${r.gainPct}% est. max` : 'First logged'}</td><td>${ctx.fmtDate(r.date, { month: 'short', day: 'numeric' })}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Records show here as athletes log heavier sets than before the plan started.</p>'}</section>
    </div>`;
  }

  // Groups & scaling (ideas 2, 3, 8, 22).
  function groupsHTML(p) {
    const groups = groupsOf();
    const mem = T().members(st(), p);
    const E = T().EXTRAS;
    const progs = (st().programs || []).filter((x) => x.id !== p.programId);
    const fittedCount = new Set(st().assignments.filter((x) => x.teamPlanId === p.id && x.date >= today() && x.fitted && x.fitted.length).map((x) => x.athleteId)).size;
    const answers = (st().planAnswers || []).filter((x) => x.planId === p.id && x.kind === 'mini');
    return `<div class="grid">
      <section class="card span-12"><div class="card-head"><h3>Who’s in it</h3></div>
        <div class="row" style="gap:.4rem;flex-wrap:wrap">
          <label class="day-pick"><input type="checkbox" data-tp-aud="all" ${p.audience.all ? 'checked' : ''}/><span>Whole team</span></label>
          ${groups.map((g) => `<label class="day-pick"><input type="checkbox" data-tp-aud="group" value="${esc(g)}" ${p.audience.groups.includes(g) ? 'checked' : ''} ${p.audience.all ? 'disabled' : ''}/><span>${esc(g)}</span></label>`).join('')}
        </div>
        <p class="small muted" style="margin-bottom:0">${mem.length} athletes. New athletes who match join automatically${p.options.onRamp ? ' with a lighter first week' : ''}. Groups are set on the Team page.</p></section>
      <section class="card span-12"><div class="card-head"><h3>Group tracks</h3><button class="btn btn-sm" data-tp="add-track">+ Add a group track</button></div>
        <p class="muted small" style="margin-top:0">Everyone does the shared plan. A track adds extra work for one group, or gives that group its own program.</p>
        ${p.tracks.length ? p.tracks.map((t) => `<div class="card" style="margin:.5rem 0;background:var(--surface-2)">
          <div class="row"><input class="title-input" style="font-size:1rem;max-width:14rem" data-tp-track="name" data-t="${t.id}" value="${esc(t.name)}" aria-label="Track name"/><div class="spacer"></div>
            <span class="muted small">${mem.filter((m) => m.trackId === t.id).length} athletes</span>
            <button class="btn btn-sm btn-ghost btn-danger" data-tp="del-track" data-t="${t.id}" aria-label="Remove track">✕</button></div>
          <div class="row" style="gap:.35rem;flex-wrap:wrap;margin:.4rem 0">${groups.map((g) => `<label class="day-pick"><input type="checkbox" data-tp-track="group" data-t="${t.id}" value="${esc(g)}" ${t.groups.includes(g) ? 'checked' : ''}/><span>${esc(g)}</span></label>`).join('') || '<span class="muted small">Add groups to athletes on the Team page first.</span>'}</div>
          <div class="grid-2">
            <label>What this group gets <select data-tp-track="mode" data-t="${t.id}"><option value="add" ${t.mode === 'add' ? 'selected' : ''}>The shared plan plus extra work</option><option value="own" ${t.mode === 'own' ? 'selected' : ''}>Its own program</option></select></label>
            ${t.mode === 'add'
              ? `<label>Extra work <select data-tp-track="emphasis" data-t="${t.id}"><option value="">None</option>${Object.entries(E).map(([k, v]) => `<option value="${k}" ${t.emphasis === k ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select></label>`
              : `<label>Program <select data-tp-track="program" data-t="${t.id}"><option value="">Pick a saved program</option>${progs.map((x) => `<option value="${x.id}" ${t.programId === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>`}
          </div>
          ${t.mode === 'add' && t.extras.length ? `<p class="small muted" style="margin:.4rem 0 0">Adds: ${t.extras.map((x) => `${DAYS[x.day]} ${esc(x.block.items.map((i) => i.name).join(', '))}`).join(' · ')}</p>` : ''}
        </div>`).join('') : '<p class="muted small">No tracks. Everyone does the same plan, each fitted to them.</p>'}</section>
      <section class="card span-12"><div class="card-head"><h3>Scaling for each athlete</h3><span class="muted small">${fittedCount} athletes have changes</span></div>
        <div class="grid-2">
          ${[['fit', 'Swap for injuries and equipment; fewer sets for beginners, one more for advanced'], ['ageCap', 'Jumps and sprints under each athlete’s age and level limits'], ['games', 'Train around games on the team calendar'], ['onRamp', 'Lighter first week for late joiners'], ['balance', 'Add each athlete’s prevention and balance work'], ['asym', 'Extra weak-side set for left/right gaps'], ['miniSurvey', 'Ask athletes 3 quick questions and scale their copy']]
            .map(([k, l]) => `<label class="check"><input type="checkbox" data-tp-opt="${k}" ${p.options[k] ? 'checked' : ''}/> ${esc(l)}</label>`).join('')}
        </div>
        <p class="small muted">Loads written as % of max use each athlete’s own maxes, so one plan gives everyone their own weights.</p>
        ${p.options.miniSurvey ? `<p class="small">${answers.length} of ${mem.length} athletes answered the quick questions.</p>` : ''}
        ${scalingList(p)}</section>
      <section class="card span-12"><div class="card-head"><h3>Plan status</h3></div>
        <div class="row"><label>Start date <input type="date" data-tp-field="start" data-id="${p.id}" value="${p.start}"/></label><div class="spacer"></div>
          ${p.status === 'active' ? '<button class="btn" data-tp="status" data-s="paused">Pause</button>' : '<button class="btn" data-tp="status" data-s="active">Resume</button>'}
          <button class="btn btn-ghost" data-tp="status" data-s="archived">Archive</button>
          <button class="btn btn-ghost btn-danger" data-tp="delete">Delete</button></div>
        <p class="small muted">Pausing or archiving removes upcoming sessions nobody has started; logged work stays.</p></section>
    </div>`;
  }

  function scalingList(p) {
    const rows = [];
    const seen = new Set();
    for (const x of st().assignments) {
      if (x.teamPlanId !== p.id || x.date < today() || seen.has(x.athleteId)) continue;
      const notes = [...(x.fitted || []), ...(x.onRamp ? ['On-ramp week'] : [])];
      if (!notes.length) continue;
      seen.add(x.athleteId);
      const a = ctx.athleteById(x.athleteId);
      if (a) rows.push(`<li><strong>${esc(ctx.athleteName(a))}</strong>: ${esc(notes.join(' · '))}</li>`);
    }
    return rows.length ? `<details><summary class="small">What changed for whom (${rows.length})</summary><ul class="small">${rows.join('')}</ul></details>` : '';
  }

  // Staff (idea 10): who owns which kind of block.
  function staffHTML(p) {
    const staff = (st().staff || []).filter((s) => s.name);
    const types = T().OWNABLE.filter((k) => C.BLOCK_TYPES[k]);
    const me = staffNow();
    return `<section class="card"><div class="card-head"><h3>Who owns what</h3></div>
      <p class="muted small" style="margin-top:0">Give each kind of work an owner: the speed coach owns speed, the strength coach owns lifting, the trainer owns warm-ups and mobility. Only the owner (or the head coach) can change those blocks when editing exercises. Staff who need sign-off still go through Approvals.</p>
      ${staff.length > 1 ? `<div class="grid-3">${types.map((k) => `<label>${C.BLOCK_TYPES[k].icon} ${esc(C.BLOCK_TYPES[k].label)} <select data-tp-owner="${k}"><option value="">Anyone</option>${staff.map((s) => `<option value="${s.id}" ${p.owners[k] === s.id ? 'selected' : ''}>${esc(s.name)} · ${esc(C.STAFF_ROLES[s.role] || s.role)}</option>`).join('')}</select></label>`).join('')}</div>` : '<p class="muted">Add your staff in Settings to split the plan between coaches.</p>'}
      ${me ? `<p class="small muted">You’re using Motiq as ${esc(me.name || 'the head coach')}${me.role === 'head' ? ' (head coach: you can change everything)' : ''}.</p>` : ''}</section>`;
  }

  // Change notes (idea 9).
  function changesHTML(p) {
    const list = [...p.changes].reverse();
    return `<section class="card"><div class="card-head"><h3>Change notes</h3><button class="btn btn-sm" data-tp="note">+ Write a note</button></div>
      <p class="muted small" style="margin-top:0">When you change the plan, Motiq writes one short note. Athletes on the plan see notes from the last 7 days at the top of their plan. Send one as a message if you want everyone notified.</p>
      ${list.length ? `<ul class="list">${list.map((c, i) => `<li><div class="row"><span class="muted small">${new Date(c.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}${c.by ? ` · ${esc(c.by)}` : ''}</span><div class="spacer"></div>
          ${c.sent ? '<span class="pill good">Sent</span>' : `<button class="btn btn-xs" data-tp="send-note" data-i="${p.changes.length - 1 - i}">Message the team</button>`}</div>
          ${c.note ? `<p style="margin:.25rem 0">${esc(c.note)}</p>` : ''}<ul class="small" style="margin:.25rem 0">${c.text.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></li>`).join('')}</ul>` : '<p class="muted">No changes yet.</p>'}</section>`;
  }

  // ---------- weight room (idea 6) ----------

  function roomView(rest) {
    const [id, dateArg] = rest.split(':');
    const p = planById(id);
    if (!p) return `<div class="card empty">Plan not found. <button class="btn" data-tab-link-id="teams">Team plans</button></div>`;
    const date = dateArg || roomDate || T().nextSessionDate(st(), p, today());
    const wr = T().weightRoom(st(), p, date);
    const Plan = root.PlanUI;
    const total = wr.tracks.reduce((t, x) => t + x.rows.length, 0);
    const done = wr.tracks.reduce((t, x) => t + x.rows.filter((r) => r.done).length, 0);
    return `<div class="weight-room">
      <div class="row room-bar" style="margin-bottom:.5rem;flex-wrap:wrap;gap:.4rem"><button class="btn btn-sm btn-ghost" data-tab-link-id="team:${p.id}">‹ ${esc(p.name)}</button><div class="spacer"></div>
        <button class="btn btn-sm" data-tp="room-day" data-d="-1" aria-label="Previous day">‹</button><input type="date" data-tp-room-date="${p.id}" value="${date}" aria-label="Day"/><button class="btn btn-sm" data-tp="room-day" data-d="1" aria-label="Next day">›</button>
        <button class="btn btn-sm" data-tp="fullscreen">⛶ Full screen</button><button class="btn btn-sm" data-tp="print">Print sheet</button></div>
      <h1 class="page-title" style="margin:.25rem 0">${esc(p.name)} · ${ctx.fmtDate(date, { weekday: 'long', month: 'short', day: 'numeric' })}</h1>
      <p class="muted" style="margin-top:0">${total ? `${done} of ${total} done. Tap your name to log your sets.` : 'No sessions on this day.'}</p>
      ${wr.tracks.map((t) => `<section class="card" style="margin-bottom:1rem"><div class="card-head"><h3>${esc(t.name)}</h3><span class="muted small">${t.rows.length} athletes</span></div>
        <div class="table-wrap"><table class="room-table"><thead><tr><th>Athlete</th>${t.columns.map((c) => `<th>${C.BLOCK_TYPES[c.block].icon} ${esc(c.name)}</th>`).join('')}</tr></thead>
        <tbody>${t.rows.map((r) => `<tr class="${r.done ? 'room-done' : ''}"><th><button class="btn btn-sm ${r.done ? '' : 'btn-primary'}" data-tp="room-log" data-a="${r.asg.id}">${r.done ? '✓ ' : ''}${esc(ctx.athleteName(r.athlete))}</button>${r.asg.fitted && r.asg.fitted.length ? '<div class="muted small" title="' + esc(r.asg.fitted.join(' · ')) + '">fitted</div>' : ''}</th>
          ${r.cells.map((i) => `<td>${i ? esc(Plan.prescription({ ...i, restSec: 0, tempo: '' }, r.athlete)) : '<span class="muted">–</span>'}</td>`).join('')}</tr>`).join('')}</tbody></table></div></section>`).join('')}</div>`;
  }

  async function roomLog(asgId) {
    const a = st().assignments.find((x) => x.id === asgId);
    if (!a) return;
    const athlete = ctx.athleteById(a.athleteId);
    const lb = ctx.units() !== 'metric';
    const toU = (kg) => (kg == null ? '' : lb ? Math.round(kg / 0.45359237) : Math.round(kg * 10) / 10);
    const items = a.plan.blocks.filter((b) => !['warmup', 'cooldown'].includes(b.type)).flatMap((b) => b.items.map((i) => ({ b, i })));
    const html = `<form class="app-dialog" id="tp-room-form" method="dialog">
      <div class="dialog-title-row"><h2 style="margin:0">${esc(ctx.athleteName(athlete))}</h2></div>
      <p class="muted small">${esc(a.plan.name)}. Tick each set as it’s done; change reps or weight if they differ.</p>
      ${items.map(({ i }) => {
        const prog = (a.progress || {})[i.id];
        const kg = C.resolveLoadKg ? C.resolveLoadKg(i, athlete) : null;
        const reps = i.measure === 'reps' ? i.amount : '';
        return `<fieldset style="margin:.4rem 0"><legend>${esc(i.name)} <span class="muted small">${esc(root.PlanUI.prescription({ ...i, restSec: 0, tempo: '' }, athlete))}</span></legend>
          <div class="row" style="gap:.35rem;flex-wrap:wrap">${Array.from({ length: i.sets }, (_, k) => {
            const s = prog && prog.sets[k];
            return `<span class="room-set"><input type="checkbox" name="d:${i.id}:${k}" ${s && s.done ? 'checked' : ''} aria-label="Set ${k + 1} done"/>
              ${i.measure === 'reps' ? `<input type="number" name="r:${i.id}:${k}" value="${s && s.reps != null ? s.reps : reps}" placeholder="reps" aria-label="Reps"/>` : ''}
              ${['weight', 'pct', 'rpe'].includes(i.loadType) || ['strength', 'power'].includes(a.plan.blocks.find((b) => b.items.includes(i)).type) ? `<input type="number" step="any" name="w:${i.id}:${k}" value="${s && s.weightKg != null ? toU(s.weightKg) : toU(kg)}" placeholder="${lb ? 'lb' : 'kg'}" aria-label="Weight ${lb ? 'lb' : 'kg'}"/>` : ''}</span>`;
          }).join('')}</div></fieldset>`;
      }).join('')}
      <div class="grid-2"><label>Effort (RPE 1-10) <input type="number" name="rpe" min="1" max="10" value="7"/></label><label>Minutes <input type="number" name="duration" min="0" value="${C.estimateMinutes(a.plan)}"/></label></div>
      <div class="dialog-actions"><button type="button" class="btn btn-ghost" data-dlg-cancel>Cancel</button><button type="button" class="btn" data-tp-room-save="partial">Save sets</button><button class="btn btn-primary" data-dlg-ok>Done: complete session</button></div>
    </form>`;
    const result = new Promise((resolve) => {
      setTimeout(() => {
        const f = document.getElementById('tp-room-form');
        if (!f) return resolve(null);
        const read = () => {
          const fd = new FormData(f);
          a.progress = a.progress || {};
          for (const { i } of items) {
            const sets = Array.from({ length: i.sets }, (_, k) => {
              const w = fd.get(`w:${i.id}:${k}`);
              const r = fd.get(`r:${i.id}:${k}`);
              return { reps: r === null || r === '' ? null : Number(r), weightKg: w === null || w === '' ? null : lb ? Number(w) * 0.45359237 : Number(w), done: !!fd.get(`d:${i.id}:${k}`) };
            });
            a.progress[i.id] = { sets, note: (a.progress[i.id] && a.progress[i.id].note) || '' };
          }
          return { rpe: Number(fd.get('rpe')) || 7, duration: Number(fd.get('duration')) || 0 };
        };
        f.addEventListener('submit', (e) => {
          e.preventDefault();
          resolve({ done: true, ...read() });
          root.Dialogs.close();
        });
        f.querySelector('[data-tp-room-save]').addEventListener('click', () => {
          read();
          if (!a.startedAt) a.startedAt = Date.now();
          resolve({ done: false });
          root.Dialogs.close();
        });
        f.querySelector('[data-dlg-cancel]').addEventListener('click', () => (resolve(null), root.Dialogs.close()));
      }, 0);
    });
    root.Dialogs.html(html, { wide: true }).then(() => {});
    const r = await result;
    if (!r) return;
    if (r.done && athlete) {
      a.progress = C.normalizeAssignment(a).progress;
      const res = { rpe: r.rpe, duration: r.duration, note: 'Logged in the weight room', feel: null };
      const w = C.normalizeWorkout(C.workoutFromAssignment(a, res));
      athlete.workouts.push(w);
      a.status = 'completed';
      a.result = { ...res, completedAt: Date.now(), workoutId: w.id };
      ctx.toast(`${ctx.athleteName(athlete)}: session complete`);
    }
    ctx.save();
    ctx.render();
  }

  // ---------- season planner (idea 11) ----------

  function newSeason() {
    const t = today();
    const y = Number(t.slice(0, 4));
    const off = C.startOfWeek(t);
    const pre = C.addDays(off, 12 * 7);
    const inS = C.addDays(pre, 6 * 7);
    const post = C.addDays(inS, 14 * 7);
    const s = T().normalizeSeason({
      name: `${y}–${String(y + 1).slice(2)} season`,
      phases: [
        { phase: 'off', start: off, end: C.addDays(pre, -1), entries: ['strength-off-8', 'speed-off-6'] },
        { phase: 'pre', start: pre, end: C.addDays(inS, -1), entries: ['pre-complete-6'] },
        { phase: 'in', start: inS, end: C.addDays(post, -1), entries: ['two-day-maint'] },
        { phase: 'post', start: post, end: C.addDays(post, 4 * 7 - 1), entries: ['recovery-post-3'] },
      ],
    });
    st().seasonPlans = st().seasonPlans || [];
    st().seasonPlans.push(s);
    ctx.save();
    ctx.go('plan', 'season:' + s.id);
  }

  function seasonView(id) {
    const s = (st().seasonPlans || []).find((x) => x.id === id);
    if (!s) return `<div class="card empty">Season plan not found. <button class="btn" data-tab-link-id="teams">Team plans</button></div>`;
    const lib = L() ? L().all(st()) : [];
    const name = (eid) => (lib.find((e) => e.id === eid) || programOf(eid) || { name: eid }).name;
    const made = plans().filter((p) => p.seasonId === s.id);
    const first = s.phases.length ? s.phases[0].start : today();
    const last = s.phases.length ? s.phases[s.phases.length - 1].end : today();
    const span = Math.max(1, C.daysBetween(first, last) + 1);
    const COL = { off: 'var(--accent)', pre: '#7c5cff', in: '#22c4a5', post: '#8a94a6' };
    return `<button class="btn btn-sm btn-ghost" data-tab-link-id="teams" style="margin-bottom:.5rem">‹ Team plans</button>
      <input class="title-input" data-tp-season="name" data-id="${s.id}" value="${esc(s.name)}" aria-label="Season name" maxlength="80"/>
      <div class="season-bar" role="img" aria-label="Season timeline">${s.phases.map((ph) => `<div style="flex:${C.daysBetween(ph.start, ph.end) + 1};background:${COL[ph.phase]}" title="${esc(T().SEASON_PHASES[ph.phase])}">${esc(T().SEASON_PHASES[ph.phase])}</div>`).join('')}</div>
      <p class="muted small">${ctx.fmtDate(first, { month: 'short', day: 'numeric', year: 'numeric' })} – ${ctx.fmtDate(last, { month: 'short', day: 'numeric', year: 'numeric' })} · ${Math.round(span / 7)} weeks. Plans in a phase run back to back; each starts the day after the last ends, and loads come from each athlete’s latest maxes, so every block picks up where the last left off.</p>
      ${s.phases.map((ph, k) => `<section class="card" style="margin-bottom:.75rem"><div class="row"><h3 style="margin:0">${esc(T().SEASON_PHASES[ph.phase])}</h3><div class="spacer"></div>
          <label class="inline-select">From <input type="date" data-tp-phase="start" data-k="${k}" value="${ph.start}"/></label>
          <label class="inline-select">To <input type="date" data-tp-phase="end" data-k="${k}" value="${ph.end}"/></label></div>
        <ol class="block-summary">${ph.entries.map((eid, j) => `<li><strong>${esc(name(eid))}</strong> <button class="btn btn-xs btn-ghost" data-tp="phase-del" data-k="${k}" data-j="${j}" aria-label="Remove">✕</button></li>`).join('') || '<li class="muted">No plans yet</li>'}</ol>
        <label class="inline-select">Add a plan <select data-tp-phase="add" data-k="${k}"><option value="">Pick from the library…</option>${lib.filter((e) => e.phase === ph.phase || e.phase === 'any').map((e) => `<option value="${e.id}">${esc(e.name)} (${e.weeks} wk)</option>`).join('')}</select></label></section>`).join('')}
      <div class="row"><button class="btn btn-primary" data-tp="chain" data-id="${s.id}">${made.length ? 'Rebuild team plans from this season' : 'Create the team plans'}</button>
        <button class="btn btn-ghost btn-danger" data-tp="del-season" data-id="${s.id}">Delete season plan</button></div>
      ${made.length ? `<h2 class="section-title" style="margin-top:1rem">Team plans from this season</h2><div class="analysis-grid">${made.map(planCard).join('')}</div>` : ''}`;
  }

  async function chain(id) {
    const s = (st().seasonPlans || []).find((x) => x.id === id);
    if (!s) return;
    const old = plans().filter((p) => p.seasonId === s.id);
    if (old.length && !(await root.Dialogs.confirm(`Replace the ${old.length} team plans made from this season? Logged sessions stay.`, { title: 'Rebuild season', ok: 'Rebuild' }))) return;
    for (const p of old) p.status = 'archived';
    autoSync();
    const sport = L() ? L().teamSport(st()) : 'other';
    const made = T().chainSeason(st(), T().normalizeSeason(s), {
      today: today(),
      by: ctx.coachName(),
      build: (eid, { phase, maxWeeks }) => {
        const e = L() && L().byId(st(), eid);
        if (e) return L().build(e, { sport, phase: e.phase === 'any' ? phase : undefined, weeks: Math.min(e.weeks, maxWeeks) });
        const saved = programOf(eid);
        return saved ? P().normalizeProgram({ ...JSON.parse(JSON.stringify(saved)), id: undefined }) : null;
      },
    });
    s.planIds = made.map((p) => p.id);
    autoSync();
    ctx.save();
    ctx.toast(`${made.length} team plans created, back to back`);
    ctx.render();
  }

  // ---------- events ----------

  function plan() {
    const m = /^team:(.+)$/.exec(location.hash.replace(/^#plan\//, '')) || /^room:([^:]+)/.exec(location.hash.replace(/^#plan\//, ''));
    return m ? planById(decodeURIComponent(m[1])) : null;
  }

  function touch(p, note) {
    p.updatedAt = Date.now();
    if (note) p.changes.push(T().normalizeChange({ by: ctx.coachName(), text: [note] }));
    autoSync();
    ctx.save();
    ctx.render();
  }

  function moveSession(p, from, to, lane) {
    const scope = lane || '';
    p.moves = p.moves.filter((m) => !(m.from === from && m.trackId === scope));
    if (from !== to) p.moves.push({ from, to, trackId: scope });
    const tr = p.tracks.find((x) => x.id === scope);
    touch(p, from === to ? null : T().moveNote({ from, to }, tr ? tr.name : p.tracks.length ? 'Everyone else' : ''));
  }

  async function onClick(e) {
    const el = e.target.closest('[data-tp]');
    if (!el || !T()) return;
    const p = plan();
    switch (el.dataset.tp) {
      case 'tab':
        tab = el.dataset.k;
        return ctx.render();
      case 'week':
        boardWeek = C.addDays(boardWeek, Number(el.dataset.d));
        return ctx.render();
      case 'cell': {
        if (!p) return;
        const from = el.dataset.from;
        const monday = C.startOfWeek(el.dataset.date);
        const choice = await root.Dialogs.html(`<form class="app-dialog" method="dialog"><h2>Move this session</h2>
          <p class="muted small">For ${esc(el.dataset.lane ? (p.tracks.find((x) => x.id === el.dataset.lane) || {}).name || 'this group' : p.tracks.length ? 'everyone not in a group track' : 'the whole team')}. Sessions athletes already started stay where they are.</p>
          <div class="row" style="gap:.35rem;flex-wrap:wrap">${DAYS.map((d, i) => `<button type="button" class="btn btn-sm" data-dlg-value="${C.addDays(monday, i)}" ${C.addDays(monday, i) === el.dataset.date ? 'disabled' : ''}>${d} ${C.addDays(monday, i).slice(5)}</button>`).join('')}</div>
          <div class="dialog-actions"><button type="button" class="btn btn-ghost btn-danger" data-dlg-value="cancel">Cancel this day</button><button type="button" class="btn" data-dlg-cancel>Close</button></div></form>`);
        if (choice === undefined || choice === null || choice === '') return;
        return moveSession(p, from, choice === 'cancel' ? '' : choice, el.dataset.lane);
      }
      case 'undo-moves': {
        if (!p) return;
        const days = Array.from({ length: 7 }, (_, i) => C.addDays(boardWeek, i));
        p.moves = p.moves.filter((m) => !days.includes(m.from));
        return touch(p, 'Moves undone for the week of ' + boardWeek.slice(5));
      }
      case 'add-track':
        if (!p) return;
        p.tracks.push(T().normalizeTrack({ name: `Group ${p.tracks.length + 1}` }));
        return touch(p);
      case 'del-track':
        if (!p) return;
        p.tracks = p.tracks.filter((t) => t.id !== el.dataset.t);
        return touch(p, 'A group track was removed; its athletes follow the shared plan');
      case 'status': {
        if (!p) return;
        const s = el.dataset.s;
        if (s !== 'active' && !(await root.Dialogs.confirm(`${s === 'paused' ? 'Pause' : 'Archive'} “${p.name}”? Upcoming sessions nobody has started are removed; logged work stays.`, { title: s === 'paused' ? 'Pause plan' : 'Archive plan', ok: s === 'paused' ? 'Pause' : 'Archive' }))) return;
        p.status = s;
        p.syncHash = '';
        T().sync(st(), p, today(), { athleteById: ctx.athleteById });
        p.syncHash = T().planKey(st(), p);
        p.changes.push(T().normalizeChange({ by: ctx.coachName(), text: [s === 'active' ? 'Plan resumed' : s === 'paused' ? 'Plan paused' : 'Plan archived'] }));
        ctx.save();
        return ctx.render();
      }
      case 'delete': {
        if (!p || !(await root.Dialogs.confirm(`Delete “${p.name}”? Upcoming sessions nobody has started are removed; logged work stays.`, { title: 'Delete team plan', ok: 'Delete', danger: true }))) return;
        p.status = 'archived';
        T().sync(st(), p, today(), { athleteById: ctx.athleteById });
        st().assignments.forEach((x) => {
          if (x.teamPlanId === p.id) delete x.teamPlanId;
        });
        st().teamPlans = plans().filter((x) => x.id !== p.id);
        ctx.save();
        return ctx.go('plan', 'teams');
      }
      case 'note': {
        if (!p) return;
        const text = await root.Dialogs.prompt('A short note for athletes on this plan.', { title: 'Change note', multiline: true, maxlength: 300, required: true, ok: 'Add note' });
        if (!text) return;
        p.changes.push(T().normalizeChange({ by: ctx.coachName(), note: text, text: [] }));
        ctx.save();
        return ctx.render();
      }
      case 'send-note': {
        if (!p) return;
        const c = p.changes[Number(el.dataset.i)];
        if (!c) return;
        const msg = `${p.name} updated: ${[c.note, ...c.text].filter(Boolean).join('; ')}`.slice(0, 1000);
        for (const m of T().members(st(), p)) st().messages.push(C.normalizeMessage({ athleteId: m.athleteId, from: 'coach', text: msg }));
        c.sent = true;
        ctx.save();
        ctx.toast('Sent to everyone on the plan');
        return ctx.render();
      }
      case 'room-log':
        return roomLog(el.dataset.a);
      case 'room-day': {
        const input = $('[data-tp-room-date]');
        if (!input) return;
        roomDate = C.addDays(input.value, Number(el.dataset.d));
        return ctx.go('plan', 'room:' + input.dataset.tpRoomDate + ':' + roomDate, { replace: true });
      }
      case 'fullscreen': {
        const v = $('.weight-room');
        if (document.fullscreenElement) return document.exitFullscreen();
        if (v && v.requestFullscreen) v.requestFullscreen().catch(() => ctx.toast('Full screen is not available here'));
        return;
      }
      case 'print':
        return window.print();
      case 'new-season':
        return newSeason();
      case 'chain':
        return chain(el.dataset.id);
      case 'phase-del': {
        const s = seasonNow();
        if (!s) return;
        s.phases[Number(el.dataset.k)].entries.splice(Number(el.dataset.j), 1);
        ctx.save();
        return ctx.render();
      }
      case 'del-season': {
        const s = seasonNow();
        if (!s || !(await root.Dialogs.confirm('Delete this season plan? Team plans already made from it stay.', { title: 'Delete season plan', ok: 'Delete', danger: true }))) return;
        st().seasonPlans = st().seasonPlans.filter((x) => x.id !== s.id);
        ctx.save();
        return ctx.go('plan', 'teams');
      }
    }
  }

  function seasonNow() {
    const m = /^season:(.+)$/.exec(location.hash.replace(/^#plan\//, ''));
    return m ? (st().seasonPlans || []).find((x) => x.id === decodeURIComponent(m[1])) : null;
  }

  function onChange(e) {
    const t = e.target;
    if (!T() || !t.closest) return;
    const p = plan();
    if (t.matches('[data-tp-field]')) {
      const pl = planById(t.dataset.id);
      if (!pl) return;
      if (t.dataset.tpField === 'name' && t.value.trim()) pl.name = t.value.trim().slice(0, 80), ctx.save();
      if (t.dataset.tpField === 'start' && /^\d{4}-\d{2}-\d{2}$/.test(t.value) && e.type === 'change') {
        pl.start = t.value;
        pl.joined = {};
        pl.published = null;
        touch(pl, `Start date changed to ${t.value}`);
      }
      return;
    }
    if (e.type !== 'change') return;
    if (t.matches('[data-tp-aud]') && p) {
      if (t.dataset.tpAud === 'all') p.audience = { all: t.checked, groups: t.checked ? [] : p.audience.groups, athleteIds: [] };
      else {
        const g = new Set(p.audience.groups);
        t.checked ? g.add(t.value) : g.delete(t.value);
        p.audience = { all: false, groups: [...g], athleteIds: p.audience.athleteIds };
      }
      return touch(p);
    }
    if (t.matches('[data-tp-opt]') && p) {
      p.options[t.dataset.tpOpt] = t.checked;
      return touch(p);
    }
    if (t.matches('[data-tp-owner]') && p) {
      if (t.value) p.owners[t.dataset.tpOwner] = t.value;
      else delete p.owners[t.dataset.tpOwner];
      ctx.save();
      return;
    }
    if (t.matches('[data-tp-track]') && p) {
      const tr = p.tracks.find((x) => x.id === t.dataset.t);
      if (!tr) return;
      const k = t.dataset.tpTrack;
      if (k === 'name') tr.name = t.value.trim().slice(0, 40) || tr.name;
      if (k === 'group') {
        const g = new Set(tr.groups);
        t.checked ? g.add(t.value) : g.delete(t.value);
        tr.groups = [...g];
      }
      if (k === 'mode') Object.assign(tr, { mode: t.value, programId: '', extras: [], emphasis: '' });
      if (k === 'program') tr.programId = t.value;
      if (k === 'emphasis') {
        tr.emphasis = t.value;
        const sport = L() ? L().teamSport(st()) : 'other';
        tr.extras = t.value ? T().buildExtras(programOf(p.programId), t.value, { sport }) : [];
      }
      return touch(p, k === 'emphasis' && t.value ? `${tr.name}: ${T().EXTRAS[t.value].label.toLowerCase()} added` : k === 'program' ? `${tr.name} now follows its own program` : null);
    }
    if (t.matches('[data-tp-room-date]')) {
      roomDate = t.value;
      return ctx.go('plan', 'room:' + t.dataset.tpRoomDate + ':' + t.value, { replace: true });
    }
    const s = seasonNow();
    if (t.matches('[data-tp-season]') && s) {
      s.name = t.value.trim().slice(0, 80) || s.name;
      return ctx.save();
    }
    if (t.matches('[data-tp-phase]') && s) {
      const ph = s.phases[Number(t.dataset.k)];
      if (!ph) return;
      if (t.dataset.tpPhase === 'add' && t.value) ph.entries = [...ph.entries, t.value].slice(0, 8);
      else if (/^\d{4}-\d{2}-\d{2}$/.test(t.value)) ph[t.dataset.tpPhase] = t.value;
      ctx.save();
      return ctx.render();
    }
  }

  // Board drag and drop (desktop); taps open the move dialog.
  let dragFrom = null;
  function onDragStart(e) {
    const c = e.target.closest && e.target.closest('.tp-cell');
    if (!c) return;
    dragFrom = { from: c.dataset.from, lane: c.dataset.lane };
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', c.dataset.from);
  }
  function onDragOver(e) {
    const td = e.target.closest && e.target.closest('[data-tp-drop]');
    if (td && dragFrom && td.dataset.lane === dragFrom.lane) e.preventDefault();
  }
  function onDrop(e) {
    const td = e.target.closest && e.target.closest('[data-tp-drop]');
    const p = plan();
    if (!td || !dragFrom || !p || td.dataset.lane !== dragFrom.lane) return;
    e.preventDefault();
    const d = dragFrom;
    dragFrom = null;
    moveSession(p, d.from, td.dataset.tpDrop, d.lane);
  }

  // ---------- ownership in the program editor (idea 10) ----------

  // Block types the active staff member may not change in this program (owned by someone else in a team plan).
  function lockedTypes(programId) {
    const me = staffNow();
    if (!T() || !me || me.role === 'head') return [];
    const out = new Set();
    for (const p of plans()) {
      if (p.programId !== programId && !p.tracks.some((t) => t.programId === programId)) continue;
      for (const k of Object.keys(p.owners)) if (!T().canEdit(p, k, me)) out.add(k);
    }
    return [...out];
  }
  const ownerName = (programId, type) => {
    for (const p of plans()) {
      if ((p.programId === programId || p.tracks.some((t) => t.programId === programId)) && p.owners[type]) {
        const s = (st().staff || []).find((x) => x.id === p.owners[type]);
        if (s) return s.name;
      }
    }
    return '';
  };
  const plansUsing = (programId) => plans().filter((p) => p.status !== 'archived' && (p.programId === programId || p.tracks.some((t) => t.programId === programId)));

  function init(c) {
    ctx = c;
    C = c.C;
    document.addEventListener('click', onClick);
    document.addEventListener('change', onChange);
    document.addEventListener('input', onChange);
    document.addEventListener('dragstart', onDragStart);
    document.addEventListener('dragover', onDragOver);
    document.addEventListener('drop', onDrop);
  }

  root.TeamPlanUI = { init, view, create, autoSync, lockedTypes, ownerName, plansUsing };
})(window);
