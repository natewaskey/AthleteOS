/*
 * Motiq training plans: coach workout builder + library, assigning to athletes,
 * week calendar with compliance, athlete workout session (log sets, rest timer),
 * and prescribed-vs-actual review. app.js calls PlanUI.init(ctx).
 */
(function (root) {
  'use strict';

  let ctx = null;
  let C = null;
  let draft = null; // workout being edited in the builder
  let weekStart = null; // coach calendar week (Monday ISO)
  let coachTab = 'calendar';
  let groupFilter = '';
  let restTimer = null;

  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
  const esc = (s) => ctx.esc(s);
  const today = () => C.toISODate(new Date());
  const templates = () => ctx.state().templates;
  const athleteMode = () => ctx.role() !== 'coach';
  // Coaches see the team library; athletes (and people training solo) see only workouts they built.
  const myTemplates = () => templates().filter((t) => (athleteMode() ? t.ownerId === ctx.me().id : !t.ownerId));
  const assignments = () => ctx.state().assignments;
  const Staff = () => root.StaffUI;

  // ---------- formatting ----------

  function fmtSec(s) {
    s = Math.round(s);
    if (s < 60) return `${s} s`;
    const m = Math.floor(s / 60), r = s % 60;
    return r ? `${m}:${String(r).padStart(2, '0')}` : `${m} min`;
  }

  const distUnit = () => (ctx.units() === 'metric' ? 'm' : 'yd');
  const mToDist = (m) => (ctx.units() === 'metric' ? m : m / 0.9144);
  const distToM = (v) => (ctx.units() === 'metric' ? Number(v) : Number(v) * 0.9144);
  const kgToW = (kg) => C.kgToDisplay(kg, ctx.units());
  const roundPlate = (kg) => {
    // Round to loadable plates: 5 lb or 2.5 kg.
    if (kg == null) return null;
    const step = ctx.units() === 'metric' ? 2.5 : 5;
    return Math.round(kgToW(kg) / step) * step;
  };

  function amountText(i) {
    const side = i.eachSide ? '/side' : '';
    if (i.measure === 'sec') return `${fmtSec(i.amount)}${side}`;
    if (i.measure === 'dist') return `${Math.round(mToDist(i.amount))} ${distUnit()}${side}`;
    return `${i.amount}${side}`;
  }

  function loadText(i, athlete) {
    if (i.loadType === 'weight' && i.loadValue != null) return `@ ${roundPlate(i.loadValue)} ${ctx.U().weight}`;
    if (i.loadType === 'pct' && i.loadValue != null) {
      const kg = athlete ? C.resolveLoadKg(i, athlete) : null;
      return `@ ${Math.round(i.loadValue)}%${kg ? ` (≈ ${roundPlate(kg)} ${ctx.U().weight})` : ''}`;
    }
    if (i.loadType === 'rpe' && i.loadValue != null) return `@ RPE ${Math.round(i.loadValue * 2) / 2}`;
    if (i.loadType === 'bw') return 'bodyweight';
    return '';
  }

  function prescription(i, athlete) {
    const parts = [`${i.sets} × ${amountText(i)}`];
    const load = loadText(i, athlete);
    if (load) parts.push(load);
    if (i.tempo) parts.push(`tempo ${i.tempo}`);
    if (i.restSec) parts.push(`rest ${fmtSec(i.restSec)}`);
    return parts.join(' · ');
  }

  const blockIcons = (plan) => [...new Set(plan.blocks.map((b) => C.BLOCK_TYPES[b.type].icon))].join(' ');
  const blockLabels = (plan) => [...new Set(plan.blocks.filter((b) => !['warmup', 'cooldown'].includes(b.type)).map((b) => C.BLOCK_TYPES[b.type].label))].join(' · ');

  const STATUS = {
    completed: { label: 'Done', cls: 'good' },
    skipped: { label: 'Skipped', cls: 'bad' },
    missed: { label: 'Missed', cls: 'warn' },
    today: { label: 'Today', cls: 'info' },
    upcoming: { label: 'Planned', cls: '' },
  };

  // ---------- athlete-facing pieces ----------

  function athleteAssignments(athleteId) {
    return assignments().filter((a) => a.athleteId === athleteId).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  }

  // Today's and recently missed sessions still to do.
  function dueNow(athleteId) {
    const t = today();
    // Today's session first, then anything missed in the last two days.
    return athleteAssignments(athleteId)
      .filter((a) => a.status === 'assigned' && a.date <= t && C.daysBetween(a.date, t) <= 2)
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  }

  function dueCount() {
    return ctx.role() === 'athlete' ? dueNow(ctx.me().id).filter((a) => a.date === today()).length : 0;
  }

  // Coaches can remove any session; athletes only sessions they scheduled themselves (coach sessions get "Skip").
  function canRemove(a) {
    return ctx.role() === 'coach' || a.assignedBy === 'athlete';
  }

  function assignmentRow(a, { showAthlete = false } = {}) {
    const st = C.assignmentStatus(a, today());
    const s = STATUS[st];
    const ath = showAthlete ? ctx.athleteById(a.athleteId) : null;
    return `<li class="clickable" data-plan-open="${a.id}">
      <div class="sport-dot" aria-hidden="true">${C.sportInfo(a.plan.logAs).icon}</div>
      <div class="main"><div class="title">${esc(a.plan.name)}</div>
        <div class="meta">${ath ? esc(ctx.athleteName(ath)) + ' · ' : ''}${esc(ctx.relDate(a.date))} · ${C.estimateMinutes(a.plan)} min · ${esc(blockLabels(a.plan) || 'Session')}</div></div>
      <span class="pill ${s.cls}">${s.label}</span>
      ${canRemove(a) ? `<button class="btn btn-sm btn-ghost btn-danger" data-plan-action="unassign" data-id="${a.id}" aria-label="Remove ${esc(a.plan.name)}" title="Remove">✕</button>` : ''}
    </li>`;
  }

  // Warm-up only, before practice or a game (idea 16).
  function warmupOnlyRow() {
    const W = root.Warmup;
    if (!W) return '';
    return `<div class="row warmup-only" style="gap:.4rem;flex-wrap:wrap;margin-top:.6rem;align-items:center"><span class="small muted">Warm-up only, before practice or a game:</span>${W.ORDER.map((k) => `<button type="button" class="btn btn-sm btn-ghost" data-plan-action="warmup-only" data-len="${k}">${W.LENGTHS[k].label}</button>`).join('')}</div>`;
  }

  // Card on the athlete's Today screen.
  function todayCard(athlete) {
    const due = dueNow(athlete.id);
    const next = athleteAssignments(athlete.id).find((a) => a.status === 'assigned' && a.date > today());
    if (!due.length && !next) return root.Warmup ? `<section class="card span-12 plan-today"><div class="card-head"><h3>Warm-up</h3></div>${warmupOnlyRow()}</section>` : '';
    return `<section class="card span-12 plan-today">
      <div class="card-head"><h3>Today’s training</h3><button class="btn btn-sm btn-ghost" data-tab-link="plan">Full plan</button></div>
      ${
        due.length
          ? due
              .map(
                (a) => `<div class="row plan-due">
                <div class="sport-dot lg" aria-hidden="true">${C.sportInfo(a.plan.logAs).icon}</div>
                <div class="main" style="min-width:0"><strong>${esc(a.plan.name)}</strong>${a.date < today() ? ` <span class="pill warn">from ${esc(ctx.relDate(a.date).toLowerCase())}</span>` : ''}
                  <div class="muted small">${C.estimateMinutes(a.plan)} min · ${blockIcons(a.plan)} ${esc(blockLabels(a.plan))}</div>
                  ${a.coachNote ? `<div class="small" style="margin-top:.25rem">“${esc(a.coachNote)}” <span class="muted">· ${esc(ctx.coachName())}</span></div>` : ''}</div>
                <div class="spacer"></div>
                <button class="btn btn-primary" data-plan-open="${a.id}">${a.startedAt ? 'Continue' : 'Start'}</button>
              </div>`
              )
              .join('')
          : `<p class="muted" style="margin:0">Nothing scheduled today. Next up: <strong>${esc(next.plan.name)}</strong> ${esc(ctx.relDate(next.date).toLowerCase())}.</p>`
      }
      ${warmupOnlyRow()}
    </section>`;
  }

  // One-line status for the coach's roster card.
  function todayLine(athleteId) {
    const a = assignments().find((x) => x.athleteId === athleteId && x.date === today());
    if (!a) return '';
    const st = C.assignmentStatus(a, today());
    const label = st === 'completed' ? '✓ done' : st === 'skipped' ? 'skipped' : a.startedAt ? 'in progress' : 'not started';
    return `<div class="small">📋 Today: <strong>${esc(a.plan.name)}</strong> <span class="muted">· ${label}</span></div>`;
  }

  // Missed / skipped sessions for the coach's "Needs attention" list.
  function alerts() {
    const t = today();
    return assignments()
      .filter((a) => C.daysBetween(a.date, t) >= 0 && C.daysBetween(a.date, t) <= 3)
      .map((a) => ({ a, st: C.assignmentStatus(a, t) }))
      .filter((x) => x.st === 'missed' || x.st === 'skipped')
      .map(({ a, st }) => ({ level: 'warn', athleteId: a.athleteId, text: `${st === 'missed' ? 'Missed' : 'Skipped'}: ${a.plan.name} (${ctx.relDate(a.date).toLowerCase()})${a.skipReason ? ` · “${a.skipReason}”` : ''}` }));
  }

  // ---------- views ----------

  function view(id) {
    if (id && (id === 'programs' || id.startsWith('program:'))) return root.ProgramUI.view(id);
    // Team plans, the plan library and the quick survey (teamplan-ui.js, planlib-ui.js).
    if (id && root.TeamPlanUI && (id === 'teams' || /^(team|room|season):/.test(id))) return root.TeamPlanUI.view(id);
    if (id && root.PlanLibUI && (id === 'plans' || id === 'plans-compare' || id.startsWith('plan-entry:') || id.startsWith('quick-plan'))) return root.PlanLibUI.view(id);
    if (id && id.startsWith('edit:')) return ctx.role() === 'coach' ? builderView(id) : notFound();
    if (id && id.startsWith('build:')) {
      const tid = id.slice(6);
      return !athleteMode() || tid === 'new' || myTemplates().some((t) => t.id === tid) ? builderView(tid) : notFound();
    }
    if (id && id.startsWith('a:')) return assignmentView(id.slice(2));
    return ctx.role() === 'coach' ? coachHome() : athleteHome();
  }

  const notFound = () => `<div class="card empty">Not found. <button class="btn" data-tab-link="plan">Back to plan</button></div>`;

  function athleteHome() {
    const me = ctx.me();
    const t = today();
    const list = athleteAssignments(me.id);
    const upcoming = list.filter((a) => a.date >= t && a.status === 'assigned');
    const past = list.filter((a) => a.date < t || a.status !== 'assigned').reverse();
    const c = C.compliance(assignments(), me.id, C.startOfWeek(t), C.addDays(C.startOfWeek(t), 6), t);
    const solo = ctx.solo && ctx.solo();
    return `<div class="row" style="margin-bottom:.25rem"><h1 class="page-title" style="margin:0">My plan</h1><div class="spacer"></div>
        <button class="btn" data-tab-link-id="programs">My programs</button>
        ${root.PlanLibUI ? '<button class="btn" data-tab-link-id="plans">Plan library</button><button class="btn" data-tab-link-id="quick-plan">⚡ Quick survey</button>' : ''}
        <button class="btn" data-plan-action="new-template">+ New workout</button>
        <button class="btn btn-primary" data-prog-action="new">✨ Build my program</button></div>
      <p class="muted" style="margin-top:0">${solo ? 'Workouts and programs you’ve built.' : `Workouts from ${esc(ctx.coachName())} and ones you’ve built.`}${c.due ? ` This week: ${c.done}/${c.due} done.` : ''}</p>
      <div class="grid">
        ${todayCard(me) ? todayCard(me) : ''}
        ${root.PlanLibUI ? root.PlanLibUI.athleteCards() : ''}
        ${Staff().athletePendingHTML()}
        <section class="card span-6"><div class="card-head"><h3>Coming up</h3></div>
          ${upcoming.length ? `<ul class="list">${upcoming.map((a) => assignmentRow(a)).join('')}</ul>` : '<p class="muted">Nothing scheduled yet.</p>'}</section>
        <section class="card span-6"><div class="card-head"><h3>Recent</h3></div>
          ${past.length ? `<ul class="list">${past.slice(0, 12).map((a) => assignmentRow(a)).join('')}</ul>` : '<p class="muted">No past sessions.</p>'}</section>
        <section class="card span-12"><div class="card-head"><h3>My workouts</h3><button class="btn btn-sm" data-plan-action="new-template">+ New workout</button></div>
          ${myTemplates().length ? libraryHTML() : '<p class="muted" style="margin:0">Build a workout from 100+ exercises (lifts, mobility, speed & agility, plyos, conditioning), then schedule it on any days you like.</p>'}</section>
      </div>`;
  }

  function coachHome() {
    const tps = (ctx.state().teamPlans || []).filter((p) => p.status === 'active');
    return `${Staff().banner()}<div class="row" style="margin-bottom:.75rem"><h1 class="page-title" style="margin:0">Training plan</h1><div class="spacer"></div>
        ${root.TeamPlanUI ? `<button class="btn" data-tab-link-id="teams">Team plans${tps.length ? ` (${tps.length})` : ''}</button><button class="btn" data-tab-link-id="plans">Plan library</button><button class="btn" data-tab-link-id="quick-plan">⚡ Quick survey</button>` : ''}
        <button class="btn" data-plan-action="new-template">+ New workout</button>
        <button class="btn btn-primary" data-plan-action="assign">${Staff().assignLabel('Assign workout')}</button></div>
      <div class="segmented" role="group" aria-label="View" style="margin-bottom:1rem">
        <button data-plan-action="coach-tab" data-tab-id="calendar" aria-pressed="${coachTab === 'calendar'}">Week calendar</button>
        <button data-plan-action="coach-tab" data-tab-id="library" aria-pressed="${coachTab === 'library'}">Workout library (${myTemplates().length})</button>
        <button data-plan-action="coach-tab" data-tab-id="programs" aria-pressed="${coachTab === 'programs'}">Programs (${ctx.state().programs.length})</button>
      </div>
      ${coachTab === 'calendar' ? calendarHTML() : coachTab === 'programs' ? root.ProgramUI.listHTML() : libraryHTML()}`;
  }

  function calendarHTML() {
    const t = today();
    if (!weekStart) weekStart = C.startOfWeek(t);
    const days = Array.from({ length: 7 }, (_, i) => C.addDays(weekStart, i));
    const allAthletes = ctx.state().athletes;
    const groups = [...new Set(allAthletes.flatMap((a) => a.groups))].sort();
    if (groupFilter && !groups.includes(groupFilter)) groupFilter = '';
    const athletes = groupFilter ? allAthletes.filter((a) => a.groups.includes(groupFilter)) : allAthletes;
    const end = days[6];
    const label = weekStart === C.startOfWeek(t) ? 'This week' : `${ctx.fmtDate(weekStart, { month: 'short', day: 'numeric' })} – ${ctx.fmtDate(end, { month: 'short', day: 'numeric' })}`;
    const teamC = athletes.reduce((acc, a) => {
      const c = C.compliance(assignments(), a.id, weekStart, end, t);
      return { due: acc.due + c.due, done: acc.done + c.done };
    }, { due: 0, done: 0 });
    return `<section class="card">
      <div class="row" style="margin-bottom:.75rem">
        <button class="btn btn-sm" data-plan-action="week" data-delta="-7" aria-label="Previous week">‹</button>
        <strong>${esc(label)}</strong>
        <button class="btn btn-sm" data-plan-action="week" data-delta="7" aria-label="Next week">›</button>
        ${weekStart !== C.startOfWeek(t) ? '<button class="btn btn-sm btn-ghost" data-plan-action="week" data-delta="0">Today</button>' : ''}
        ${groups.length ? `<select id="cal-group" aria-label="Filter by group" style="width:auto"><option value="">All athletes</option>${groups.map((g) => `<option ${g === groupFilter ? 'selected' : ''}>${esc(g)}</option>`).join('')}</select>` : ''}
        <div class="spacer"></div>
        <span class="muted small">${teamC.due ? `Team compliance: ${Math.round((teamC.done / teamC.due) * 100)}% (${teamC.done}/${teamC.due})` : 'No sessions due yet this week'}</span>
      </div>
      <div class="table-wrap"><table class="plan-cal">
        <thead><tr><th>Athlete</th>${days.map((d) => `<th class="${d === t ? 'is-today' : ''}">${esc(ctx.fmtDate(d, { weekday: 'short' }))}<div class="muted small">${esc(ctx.fmtDate(d, { month: 'numeric', day: 'numeric' }))}</div></th>`).join('')}</tr></thead>
        <tbody>${athletes
          .map((a) => {
            const c = C.compliance(assignments(), a.id, weekStart, end, t);
            return `<tr><th scope="row"><div class="row" style="flex-wrap:nowrap"><div class="avatar sm">${esc(initials(ctx.athleteName(a)))}</div><div style="min-width:0"><span class="ellipsis">${esc(ctx.athleteName(a))}</span>
                <div class="muted small">${c.due ? `${c.done}/${c.due} done` : '—'}</div></div></div></th>
              ${days
                .map((d) => {
                  const list = assignments().filter((x) => x.athleteId === a.id && x.date === d);
                  return `<td class="${d === t ? 'is-today' : ''}">${list
                    .map((x) => {
                      const st = C.assignmentStatus(x, t);
                      return `<button class="cal-chip ${st}" data-plan-open="${x.id}" title="${esc(x.plan.name)} · ${STATUS[st].label}">${esc(x.plan.name)}<small>${STATUS[st].label}</small></button>`;
                    })
                    .join('')}<button class="cal-add" data-plan-action="assign" data-athlete="${a.id}" data-date="${d}" aria-label="Assign to ${esc(ctx.athleteName(a))} on ${d}">+</button></td>`;
                })
                .join('')}</tr>`;
          })
          .join('')}</tbody>
      </table></div>
      <div class="cal-legend">${Object.entries(STATUS).map(([k, v]) => `<span><i class="cal-chip ${k}"></i>${v.label}</span>`).join('')}</div>
    </section>`;
  }

  function initials(name) {
    return (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('');
  }

  function libraryHTML() {
    const list = [...myTemplates()].sort((a, b) => b.createdAt - a.createdAt);
    if (!list.length) return `<div class="card empty">No workouts yet. <button class="btn btn-primary" data-plan-action="new-template">Build your first workout</button></div>`;
    return `<div class="analysis-grid">${list
      .map((tpl) => {
        const count = tpl.blocks.reduce((s, b) => s + b.items.length, 0);
        const used = assignments().filter((a) => a.templateId === tpl.id).length;
        return `<article class="card template-card">
          <div class="row" style="flex-wrap:nowrap"><div class="sport-dot" aria-hidden="true">${C.sportInfo(tpl.logAs).icon}</div>
            <div class="main" style="min-width:0"><strong>${esc(tpl.name)}</strong><div class="muted small">${C.estimateMinutes(tpl)} min · ${count} exercises${used ? ` · assigned ${used}×` : ''}</div></div></div>
          ${tpl.description ? `<p class="small" style="margin:.5rem 0 0">${esc(tpl.description)}</p>` : ''}
          <ol class="block-summary">${tpl.blocks.map((b) => `<li><span>${C.BLOCK_TYPES[b.type].icon}</span><strong>${esc(b.title || C.BLOCK_TYPES[b.type].label)}</strong> <span class="muted">${esc(b.items.map((i) => i.name).join(', '))}</span></li>`).join('')}</ol>
          <div class="row" style="margin-top:auto;padding-top:.6rem">
            <button class="btn btn-sm btn-primary" data-plan-action="assign" data-template="${tpl.id}">${athleteMode() ? 'Schedule' : 'Assign'}</button>
            <button class="btn btn-sm" data-plan-action="edit-template" data-id="${tpl.id}">Edit</button>
            <button class="btn btn-sm btn-ghost" data-plan-action="duplicate" data-id="${tpl.id}">Duplicate</button>
            <div class="spacer"></div>
            <button class="btn btn-sm btn-ghost btn-danger" data-plan-action="delete-template" data-id="${tpl.id}" aria-label="Delete">✕</button>
          </div>
        </article>`;
      })
      .join('')}</div>`;
  }

  // ---------- builder ----------

  // The workout being built is kept for this tab, so a refresh reopens it with every change.
  const DRAFT_KEY = 'athleteos:builder';
  function keepDraft() {
    try {
      if (draft && /#plan\/(build:|edit:)/.test(location.hash)) sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    } catch {}
  }
  function dropDraft() {
    draft = null;
    try {
      sessionStorage.removeItem(DRAFT_KEY);
    } catch {}
  }
  function loadDraft() {
    try {
      const d = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || 'null');
      const m = location.hash.match(/#plan\/(?:build:)?(.+)$/);
      if (d && m && d._editing === m[1]) draft = d;
      else sessionStorage.removeItem(DRAFT_KEY);
    } catch {}
  }

  function startDraft(id) {
    if (id.startsWith('edit:')) {
      const a = assignments().find((x) => x.id === id.slice(5));
      draft = a ? JSON.parse(JSON.stringify(a.plan)) : null;
      if (draft) draft._date = a.date;
    } else if (id === 'new') draft = C.normalizePlan({ name: '', blocks: [{ type: 'warmup', items: [] }, { type: 'strength', items: [] }] });
    else {
      const t = templates().find((x) => x.id === id);
      draft = t ? JSON.parse(JSON.stringify(t)) : null;
    }
    if (draft) draft._editing = id;
  }

  function builderView(id) {
    if (!draft || draft._editing !== id) startDraft(id);
    if (!draft) return notFound();
    const d = draft;
    const editing = id.startsWith('edit:');
    const athlete = editing ? ctx.athleteById((assignments().find((x) => x.id === id.slice(5)) || {}).athleteId) : null;
    return `<button class="btn btn-sm btn-ghost" data-plan-action="cancel-build" style="margin-bottom:.5rem">‹ ${athleteMode() ? 'My plan' : 'Training plan'}</button>
      <h1 class="page-title">${editing ? `Edit session${athlete ? ' · ' + esc(ctx.athleteName(athlete)) : ''}` : id === 'new' ? 'New workout' : 'Edit workout'}</h1>
      ${editing ? `<p class="muted" style="margin-top:0">Changes apply to this one session only. Your library workout stays as it is. <label class="inline-select">Date <input type="date" data-f="_date" value="${d._date}"/></label></p>` : ''}
      <form id="plan-builder" autocomplete="off">
        <section class="card" style="margin-bottom:1rem">
          <div class="grid-2">
            <label>Workout name <input data-f="name" value="${esc(d.name === 'Untitled workout' && id === 'new' ? '' : d.name)}" placeholder="e.g. Lower strength + plyos" maxlength="80" required /></label>
            <label>Log as <select data-f="logAs">${ctx.sportOptions(d.logAs)}</select></label>
          </div>
          <label>${athleteMode() ? 'Notes' : 'Notes for athletes'} <textarea data-f="description" rows="2" maxlength="500" placeholder="Purpose of the session, intent, anything to watch">${esc(d.description)}</textarea></label>
          <p class="muted small" style="margin:0">≈ ${C.estimateMinutes(C.normalizePlan(d))} min · ${d.blocks.reduce((s, b) => s + b.items.length, 0)} exercises</p>
        </section>
        ${d.blocks.map((b, bi) => blockEditor(b, bi, d.blocks.length)).join('')}
        <section class="card add-block">
          <h3>Add a block</h3>
          <div class="row">${Object.entries(C.BLOCK_TYPES).map(([k, v]) => `<button type="button" class="btn btn-sm" data-plan-action="add-block" data-type="${k}">${v.icon} ${esc(v.label)}</button>`).join('')}</div>
        </section>
        <div class="builder-actions">
          <button type="button" class="btn btn-ghost" data-plan-action="cancel-build">Cancel</button>
          <div class="spacer"></div>
          <button type="button" class="btn" data-plan-action="save-template">Save</button>
          <button type="button" class="btn btn-primary" data-plan-action="save-template" data-then="assign">${athleteMode() ? 'Save & schedule' : 'Save & assign'}</button>
        </div>
      </form>`;
  }

  function blockEditor(b, bi, count) {
    const info = C.BLOCK_TYPES[b.type];
    const lib = C.EXERCISE_LIBRARY.filter((x) => x.block === b.type);
    const used = new Set(b.items.map((i) => i.name.toLowerCase()));
    return `<section class="card block-card" data-block="${bi}">
      <div class="row block-head">
        <span class="block-icon" aria-hidden="true">${info.icon}</span>
        <select data-b="${bi}" data-bf="type" aria-label="Block type" style="width:auto">${Object.entries(C.BLOCK_TYPES).map(([k, v]) => `<option value="${k}" ${k === b.type ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select>
        <input data-b="${bi}" data-bf="title" value="${esc(b.title)}" placeholder="Block title (optional)" maxlength="60" style="flex:1;min-width:8rem" />
        <button type="button" class="btn btn-sm btn-ghost" data-plan-action="move-block" data-b="${bi}" data-dir="-1" ${bi === 0 ? 'disabled' : ''} aria-label="Move block up">↑</button>
        <button type="button" class="btn btn-sm btn-ghost" data-plan-action="move-block" data-b="${bi}" data-dir="1" ${bi === count - 1 ? 'disabled' : ''} aria-label="Move block down">↓</button>
        <button type="button" class="btn btn-sm btn-ghost btn-danger" data-plan-action="remove-block" data-b="${bi}" aria-label="Remove block">✕</button>
      </div>
      <datalist id="lib-${b.type}">${lib.map((x) => `<option value="${esc(x.name)}">`).join('')}</datalist>
      <div class="item-list">${b.items.map((it, ii) => itemEditor(it, bi, ii, b.items.length, b.type)).join('') || '<p class="muted small" style="margin:.25rem 0">No exercises yet. Tap one below or add your own.</p>'}</div>
      <div class="quick-add">
        ${lib.filter((x) => !used.has(x.name.toLowerCase())).slice(0, 10).map((x) => `<button type="button" class="chip" data-plan-action="add-item" data-b="${bi}" data-name="${esc(x.name)}">+ ${esc(x.name)}</button>`).join('')}
        <button type="button" class="chip chip-custom" data-plan-action="add-item" data-b="${bi}" data-name="">+ Custom / search…</button>
      </div>
    </section>`;
  }

  function itemEditor(it, bi, ii, count, blockType) {
    const k = `data-b="${bi}" data-i="${ii}"`;
    const amount = it.measure === 'dist' ? +mToDist(it.amount).toFixed(1) : it.amount;
    const loadVal = it.loadType === 'weight' && it.loadValue != null ? +kgToW(it.loadValue).toFixed(1) : it.loadValue ?? '';
    const libItem = C.libraryEntry(it.name);
    return `<div class="item-row">
      <div class="item-main">
        <input ${k} data-f="group" value="${esc(it.group)}" placeholder="SS" title="Superset group, e.g. A1 / A2" class="group-in" aria-label="Superset group" maxlength="3" />
        <input ${k} data-f="name" value="${esc(it.name)}" list="lib-${blockType}" placeholder="Exercise name" aria-label="Exercise" class="name-in" />
        ${libItem && libItem.form ? '<span class="pill info" title="Athletes can check their form on this lift">📐</span>' : ''}
        ${root.HowTo && root.HowTo.lookup(it.name) ? `<button type="button" class="btn btn-sm btn-ghost" data-plan-action="howto" data-name="${esc(it.name)}" aria-label="How to do ${esc(it.name)}" title="Demo and coaching cues">▶</button>` : ''}
        <div class="item-move">
          <button type="button" class="btn btn-sm btn-ghost" data-plan-action="move-item" ${k} data-dir="-1" ${ii === 0 ? 'disabled' : ''} aria-label="Move up">↑</button>
          <button type="button" class="btn btn-sm btn-ghost" data-plan-action="move-item" ${k} data-dir="1" ${ii === count - 1 ? 'disabled' : ''} aria-label="Move down">↓</button>
          <button type="button" class="btn btn-sm btn-ghost btn-danger" data-plan-action="remove-item" ${k} aria-label="Remove">✕</button>
        </div>
      </div>
      <div class="item-fields">
        <label>Sets <input type="number" min="1" ${k} data-f="sets" value="${it.sets}" /></label>
        <label>${it.measure === 'sec' ? 'Seconds' : it.measure === 'dist' ? `Distance (${distUnit()})` : 'Reps'} <input type="number" min="0" step="any" ${k} data-f="amount" value="${amount}" /></label>
        <label>Measure <select ${k} data-f="measure">${Object.entries(C.MEASURES).map(([m, l]) => `<option value="${m}" ${m === it.measure ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <label>Load <select ${k} data-f="loadType">${Object.entries(C.LOAD_TYPES).map(([m, l]) => `<option value="${m}" ${m === it.loadType ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        ${['weight', 'pct', 'rpe'].includes(it.loadType) ? `<label>${it.loadType === 'weight' ? ctx.U().weight : it.loadType === 'pct' ? '% 1RM' : 'RPE'} <input type="number" min="0" step="any" ${k} data-f="loadValue" value="${loadVal}" /></label>` : ''}
        <label>Rest (s) <input type="number" min="0" step="5" ${k} data-f="restSec" value="${it.restSec}" /></label>
        <label>Tempo <input ${k} data-f="tempo" value="${esc(it.tempo)}" placeholder="3-1-1" maxlength="12" /></label>
        <label class="check"><input type="checkbox" ${k} data-f="eachSide" ${it.eachSide ? 'checked' : ''} /> Each side</label>
      </div>
      <input ${k} data-f="notes" value="${esc(it.notes)}" placeholder="Coaching notes (optional)" maxlength="300" class="notes-in" aria-label="Notes" />
    </div>`;
  }

  function readField(el) {
    const f = el.dataset.f;
    if (el.type === 'checkbox') return el.checked;
    if (f === 'amount') {
      const item = draft.blocks[el.dataset.b].items[el.dataset.i];
      return item.measure === 'dist' ? distToM(el.value) : Number(el.value);
    }
    if (f === 'loadValue') {
      const item = draft.blocks[el.dataset.b].items[el.dataset.i];
      return el.value === '' ? null : item.loadType === 'weight' ? C.displayToKg(el.value, ctx.units()) : Number(el.value);
    }
    if (['sets', 'restSec'].includes(f)) return Number(el.value);
    return el.value;
  }

  function onBuilderInput(e) {
    const el = e.target;
    if (!draft || !el.closest('#plan-builder')) return;
    if (el.dataset.bf) {
      draft.blocks[el.dataset.b][el.dataset.bf] = el.value;
      if (el.dataset.bf === 'type' && e.type === 'change') rerenderBuilder();
      return;
    }
    if (!el.dataset.f) return;
    if (el.dataset.i == null) {
      draft[el.dataset.f] = el.value;
      return;
    }
    const item = draft.blocks[el.dataset.b].items[el.dataset.i];
    const f = el.dataset.f;
    item[f] = readField(el);
    // Picking a library exercise fills in its default prescription.
    if (f === 'name' && e.type === 'change' && item._fresh) {
      const lib = C.libraryEntry(item.name);
      if (lib) {
        Object.assign(item, C.normalizePlanItem({ name: lib.name, group: item.group }), { id: item.id });
        delete item._fresh;
        rerenderBuilder();
      }
    }
    if (e.type === 'change' && ['measure', 'loadType'].includes(f)) {
      if (f === 'loadType' && ['none', 'bw'].includes(item.loadType)) item.loadValue = null;
      rerenderBuilder();
    }
  }

  function rerenderBuilder() {
    const y = window.scrollY;
    ctx.render();
    window.scrollTo(0, y);
  }

  function saveDraft() {
    if (draft._editing && draft._editing.startsWith('edit:')) {
      const a = assignments().find((x) => x.id === draft._editing.slice(5));
      if (!a) return null;
      for (const b of draft.blocks) b.items = b.items.filter((i) => i.name.trim());
      const plan = C.normalizePlan({ ...draft, id: a.plan.id });
      const date = /^\d{4}-\d{2}-\d{2}$/.test(draft._date || '') ? draft._date : a.date;
      const msg = C.normalizeMessage({ athleteId: a.athleteId, from: 'coach', text: `I updated your session “${plan.name}” (${ctx.relDate(date).toLowerCase()}).` });
      const res = Staff().submit({ kind: 'edit', title: `Edit: ${plan.name}`, assignmentId: a.id, plan, date, messages: [msg] });
      if (res === 'blocked') return null;
      ctx.save();
      dropDraft();
      return { assignment: a, pending: res === 'pending' };
    }
    const name = (draft.name || '').trim();
    if (!name) {
      ctx.toast('Give the workout a name');
      const n = $('#plan-builder [data-f="name"]');
      if (n) n.focus();
      return null;
    }
    for (const b of draft.blocks) b.items = b.items.filter((i) => i.name.trim());
    const plan = C.normalizePlan({ ...draft, id: draft._editing === 'new' ? undefined : draft._editing, ownerId: athleteMode() ? ctx.me().id : null });
    const list = templates();
    const idx = list.findIndex((t) => t.id === plan.id);
    if (idx >= 0) list[idx] = plan;
    else list.push(plan);
    ctx.save();
    dropDraft();
    return plan;
  }

  // ---------- assignment view: athlete session / coach review ----------

  function assignmentView(id) {
    const a = assignments().find((x) => x.id === id);
    if (!a) return notFound();
    const athlete = ctx.athleteById(a.athleteId);
    const coach = ctx.role() === 'coach';
    const st = C.assignmentStatus(a, today());
    const doing = !coach && a.status === 'assigned';
    const s = STATUS[st];
    let n = 0;
    const Pg = root.Program;
    const injuries = Pg.activeInjuries(ctx.state(), a.athleteId);
    const todayCheck = athlete && athlete.checkins.find((c) => c.date === today());
    const readiness = todayCheck ? C.readiness(todayCheck, athlete.checkins, athlete.workouts, today()) : null;
    const flagCtx = { painAreas: todayCheck ? C.painAreas(todayCheck) : [], soreAreas: todayCheck ? Object.keys(todayCheck.soreAreas).filter((k) => todayCheck.soreAreas[k] >= 2) : [], injuries };
    let adjustHTML = '';
    const schedule = root.Calendar && athlete ? root.Calendar.gameContext(ctx.state(), athlete, a.date) : null;
    const gameNear = schedule && (schedule.today || schedule.tomorrow || schedule.yesterday);
    if (doing && a.date <= today() && !a.adjusted) {
      if (!todayCheck && a.date === today() && !gameNear) {
        adjustHTML = `<div class="banner info-banner">💡 Do today’s check-in first and Motiq will tailor this session to how you feel. <button class="btn btn-sm" data-action="open-checkin">Check in</button></div>`;
      } else {
        const BP = root.BuilderPlus;
        const adj = BP ? BP.daily(ctx.state(), athlete, a, { readiness, checkin: todayCheck, injuries, schedule, today: today() }) : Pg.suggestAdjustment({ plan: a.plan, readiness, checkin: todayCheck, injuries, schedule });
        if (adj.level !== 'none' || adj.flags.length || adj.boost > 1) {
          adjustHTML = `<section class="card adjust-card ${adj.level}">
            <div class="row"><strong>${adj.level === 'recover' ? '🛑 Recovery recommended' : adj.level === 'reduce' ? '⚠️ Suggested adjustments for today' : adj.boost > 1 && !adj.flags.length ? '🚀 You’re ready for a bit more today' : '⚠️ Heads up'}</strong></div>
            <ul class="small">${adj.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}
              ${adj.loadScale < 1 ? `<li>Loads ${Math.round((1 - adj.loadScale) * 100)}% lighter${adj.dropSets ? ` and ${adj.dropSets} fewer set${adj.dropSets > 1 ? 's' : ''} on main work` : ''}.</li>` : ''}
              ${adj.flags.filter((f) => f.level === 'bad').map((f) => `<li><strong>${esc(f.name)}</strong>: ${esc(f.reason)}${f.alternatives[0] ? ` → swap for <strong>${esc(f.alternatives[0])}</strong>` : ''}</li>`).join('')}
              ${adj.boost > 1 ? '<li>Main lifts 2–3% heavier today.</li>' : ''}</ul>
            ${adj.changes && adj.changes.length ? `<details class="small"><summary>What changes (${adj.changes.length})</summary><ul>${adj.changes.map((c) => `<li>${esc(c)}</li>`).join('')}</ul></details>` : ''}
            <div class="row"><button class="btn btn-primary btn-sm" data-plan-action="apply-adjust" data-id="${a.id}">Apply adjustments</button><button class="btn btn-sm btn-ghost" data-plan-action="keep-plan" data-id="${a.id}">Keep as planned</button></div>
          </section>`;
        }
      }
    }
    const adjustedNote = a.adjusted && a.adjusted.level && a.adjusted.level !== 'kept'
      ? `<div class="banner info-banner">🔧 Auto-adjusted (${({ recover: 'recovery', deload: 'recovery week', ease: 'lighter', progress: 'progressed', maintain: 'tweaked', none: 'tweaked' })[a.adjusted.level] || 'reduced'})${a.adjusted.reasons.length ? `: ${esc(a.adjusted.reasons.join(' '))}` : ''}${a.adjusted.changes && a.adjusted.changes.length ? `<details class="small"><summary>What changed</summary><ul>${a.adjusted.changes.map((c) => `<li>${esc(c)}</li>`).join('')}</ul></details>` : ''}</div>`
      : '';
    const fittedNote = a.fitted && a.fitted.length ? `<div class="banner info-banner">🎯 Fitted to ${coach && athlete ? esc(ctx.athleteName(athlete)) : 'you'}: ${esc(a.fitted.join(' · '))}</div>` : '';
    return `<button class="btn btn-sm btn-ghost" data-tab-link="plan" style="margin-bottom:.5rem">‹ ${coach ? 'Training plan' : 'My plan'}</button>
      <div class="row" style="margin-bottom:.75rem">
        <div class="sport-dot lg" aria-hidden="true">${C.sportInfo(a.plan.logAs).icon}</div>
        <div><h1 class="page-title" style="margin:0">${esc(a.plan.name)}</h1>
          <div class="muted">${coach && athlete ? esc(ctx.athleteName(athlete)) + ' · ' : ''}${esc(ctx.fmtDate(a.date, { weekday: 'long', month: 'short', day: 'numeric' }))} · ≈ ${C.estimateMinutes(a.plan)} min</div>${ctx.solo && ctx.solo() ? '' : Staff().prescribedLine(a)}</div>
        <span class="pill ${s.cls}">${s.label}</span>
        <div class="spacer"></div>
        ${root.Shell && !(ctx.solo && ctx.solo()) ? root.Shell.linkButton('plan/a:' + a.id) : ''}
        ${doing ? `<span class="muted small" id="session-clock">${a.startedAt ? '' : 'Not started'}</span><button class="btn btn-primary" data-plan-action="focus" data-id="${a.id}">▶ Focus mode</button>${a.assignedBy === 'athlete' ? '' : `<button class="btn btn-ghost" data-plan-action="skip" data-id="${a.id}">Skip</button>`}` : ''}
        ${!coach && canRemove(a) ? `<button class="btn btn-ghost btn-danger" data-plan-action="unassign" data-id="${a.id}">Remove</button>` : ''}
        ${a.programId && canRemove(a) && assignments().some((x) => x.programId === a.programId && x.athleteId === a.athleteId && x.status === 'assigned' && x.date >= today()) ? `<button class="btn btn-ghost btn-danger" data-plan-action="unassign-program" data-id="${a.id}">Remove rest of program</button>` : ''}
        ${coach ? `${a.status === 'assigned' ? `<button class="btn" data-plan-action="edit-session" data-id="${a.id}">✎ Edit session</button>` : ''}<button class="btn" data-open-thread="${a.athleteId}">Message</button><button class="btn btn-ghost btn-danger" data-plan-action="unassign" data-id="${a.id}">Remove</button>` : ''}
      </div>
      ${injuries.length ? `<div class="banner warn">🩹 ${injuries.map((j) => `${esc(j.label)} (${j.status})${j.restrictions.length ? ': ' + j.restrictions.map((r) => Pg.RESTRICTIONS[r].label.toLowerCase()).join(', ') : ''}`).join(' · ')}</div>` : ''}
      ${adjustHTML}${adjustedNote}${fittedNote}
      ${a.plan.description ? `<p class="muted" style="margin-top:0">${esc(a.plan.description)}</p>` : ''}
      ${a.coachNote ? `<div class="cue coach"><div class="small"><strong>${esc(ctx.coachName())}</strong></div>${esc(a.coachNote)}</div>` : ''}
      ${a.status === 'skipped' ? `<div class="banner warn">Skipped${a.skipReason ? `: “${esc(a.skipReason)}”` : ''}</div>` : ''}
      ${
        a.result
          ? `<div class="card result-card"><div class="row"><strong>✓ Completed ${esc(ctx.relTime(a.result.completedAt))}</strong><div class="spacer"></div><span class="muted">${a.result.duration} min${C.estimateMinutes(a.plan) ? ` (planned ${C.estimateMinutes(a.plan)})` : ''} · RPE ${a.result.rpe}${a.result.feel && root.Feedback ? ` · ${esc(root.Feedback.FEELS[a.result.feel].toLowerCase())}` : ''} · load ${a.result.duration * a.result.rpe} AU</span></div>${a.result.note ? `<p style="margin:.4rem 0 0">“${esc(a.result.note)}”</p>` : ''}</div>`
          : ''
      }
      ${doing ? warmupPicker(a, athlete) : ''}
      <div class="session">${a.plan.blocks
        .map(
          (b) => `<section class="card session-block">
          <h3>${C.BLOCK_TYPES[b.type].icon} ${esc(b.title || C.BLOCK_TYPES[b.type].label)}</h3>
          ${b.items.map((i) => sessionItem(a, b, i, athlete, doing, ++n, flagCtx)).join('')}
        </section>`
        )
        .join('')}</div>
      ${
        doing
          ? `<section class="card finish-card"><h3>Finish session</h3>
            <form data-plan-submit="complete" data-id="${a.id}">
              <div class="grid-3">
                <label>Duration (min) <input type="number" name="duration" min="1" value="${a.startedAt ? Math.max(5, Math.round((Date.now() - a.startedAt) / 60000)) : C.estimateMinutes(a.plan)}" /></label>
                <label>Session effort (RPE) <select name="rpe">${[...Array(10)].map((_, k) => `<option value="${k + 1}" ${k + 1 === 7 ? 'selected' : ''}>${k + 1}</option>`).join('')}</select></label>
                <fieldset class="span-all feel-pick"><legend>Compared with the plan, it was…</legend>${Object.entries(root.Feedback ? root.Feedback.FEELS : {}).map(([k, v]) => `<label class="day-pick"><input type="radio" name="feel" value="${k}" ${k === 'right' ? 'checked' : ''}/><span>${esc(v)}</span></label>`).join('')}</fieldset>
                <label class="span-all">How did it go? <input name="note" maxlength="500" placeholder="Anything your coach should know" /></label>
              </div>
              <button class="btn btn-primary" type="submit">Complete workout</button>
            </form></section>`
          : ''
      }`;
  }

  // Warm-up length picker (ideas 13-15): Quick, Standard or Full, with the coach's minimum and the weekly prevention target.
  function warmupPicker(a, athlete) {
    const W = root.Warmup;
    if (!W || !a.plan.blocks.some((b) => b.type === 'warmup')) return '';
    const pol = ctx.state().policy || {};
    const ath = athlete || ctx.me();
    const cur = a.warmupLength || 'standard';
    const minIdx = W.ORDER.indexOf(pol.warmupMin || 'quick');
    const wk = W.weekPrevention(ath, today(), pol);
    const info = a.warmupInfo || {};
    const wb = a.plan.blocks.find((b) => b.type === 'warmup');
    return `<section class="card warmup-pick" aria-label="Warm-up length">
      <div class="row" style="gap:.6rem;flex-wrap:wrap;align-items:center"><strong>Warm-up</strong><span class="muted small">${W.minutes(wb)} min · ${wb.items.length} exercises</span><div class="spacer"></div>
        <div class="segmented small-seg" role="group" aria-label="Warm-up length">${W.ORDER.map((k, i) => `<button type="button" data-plan-action="warmup-len" data-id="${a.id}" data-len="${k}" aria-pressed="${cur === k}" ${i < minIdx ? 'disabled title="Your coach set a longer minimum"' : ''}>${W.LENGTHS[k].label}</button>`).join('')}</div></div>
      <p class="small muted" style="margin:.4rem 0 0">${esc(W.LENGTHS[cur].desc)}${info.dropped && info.dropped.length ? ` Left out today: ${esc(info.dropped.join(', '))}.` : ''}${cur === 'quick' && pol.lockPrevention !== false ? ' Your injury-prevention exercises stay in.' : ''}</p>
      ${wk.target ? `<p class="small" style="margin:.3rem 0 0">Full prevention warm-ups this week: <strong>${wk.done} of ${wk.target}</strong>${wk.done < wk.target ? ' <button type="button" class="link-btn" data-sci="science" data-keys="warmup.preventionDose,warmup.length">why it matters</button>' : ' ✓'}</p>` : ''}
    </section>`;
  }

  function sessionItem(a, b, i, athlete, doing, n, flagCtx = {}) {
    const prog = a.progress[i.id] || { sets: [] };
    const lib = C.libraryEntry(i.name);
    const withWeight = i.measure === 'reps' && (['weight', 'pct', 'rpe'].includes(i.loadType) || ['strength', 'power'].includes(b.type)) && i.loadType !== 'bw';
    const doneCount = prog.sets.filter((s) => s.done).length;
    // Next weight from last session's numbers (reps hit, RPE, live form score) beats the calendar step.
    const sug = athlete && a.status !== 'completed' && a.status !== 'skipped' && root.Autoreg ? root.Autoreg.suggestLoad(ctx.state(), athlete, i, a.date) : null;
    const pre = i.loadType === 'pct' || i.loadType === 'weight' ? roundPlate(sug ? sug.kg : C.resolveLoadKg(i, athlete)) : null;
    const complete = doneCount >= i.sets;
    let setsHTML = '';
    if (withWeight) {
      setsHTML = `<div class="set-table">${Array.from({ length: i.sets }, (_, k) => {
        const s = prog.sets[k] || {};
        const reps = s.reps ?? i.amount;
        const w = s.weightKg != null ? +kgToW(s.weightKg).toFixed(1) : pre ?? '';
        return `<div class="set-row ${s.done ? 'done' : ''}"><span class="muted small">Set ${k + 1}</span>
          <label><input type="number" min="0" data-set="${k}" data-item="${i.id}" data-sf="reps" value="${reps}" ${doing ? '' : 'disabled'} aria-label="Reps set ${k + 1}"/><small>reps</small></label>
          <label><input type="number" min="0" step="any" data-set="${k}" data-item="${i.id}" data-sf="weight" value="${w}" ${doing ? '' : 'disabled'} aria-label="Weight set ${k + 1}"/><small>${ctx.U().weight}</small></label>
          <label class="set-rpe"><select data-set="${k}" data-item="${i.id}" data-sf="rpe" ${doing ? '' : 'disabled'} aria-label="Effort (RPE) set ${k + 1}" title="How hard was it? 10 = no reps left, 8 = 2 left"><option value="">RPE</option>${[6, 7, 7.5, 8, 8.5, 9, 9.5, 10].map((v) => `<option value="${v}" ${s.rpe === v ? 'selected' : ''}>${v}</option>`).join('')}</select><small>RPE</small></label>
          ${doing ? `<button class="set-check" data-plan-action="toggle-set" data-assign="${a.id}" data-item="${i.id}" data-set="${k}" aria-pressed="${!!s.done}" aria-label="Set ${k + 1} done">✓</button>` : `<span class="set-check static" aria-hidden="true">${s.done ? '✓' : ''}</span>`}</div>`;
      }).join('')}</div>`;
    } else {
      setsHTML = `<div class="set-bubbles">${Array.from({ length: i.sets }, (_, k) => {
        const s = prog.sets[k] || {};
        return doing
          ? `<button class="set-bubble" data-plan-action="toggle-set" data-assign="${a.id}" data-item="${i.id}" data-set="${k}" aria-pressed="${!!s.done}" aria-label="Set ${k + 1} done">${s.done ? '✓' : k + 1}</button>`
          : `<span class="set-bubble ${s.done ? 'on' : ''}">${s.done ? '✓' : k + 1}</span>`;
      }).join('')}</div>`;
    }
    const actual = !doing && prog.sets.some((s) => s.done)
      ? `<div class="small actual">Did: ${
          withWeight
            ? prog.sets.filter((s) => s.done).map((s) => `${s.reps ?? '?'}${s.weightKg ? '×' + roundPlate(s.weightKg) : ''}`).join(', ') + (prog.sets.some((s) => s.done && s.weightKg) ? ` ${ctx.U().weight}` : '')
            : `${doneCount}/${i.sets} sets`
        }</div>`
      : !doing && a.status !== 'assigned'
        ? '<div class="small actual muted">Not logged</div>'
        : '';
    const flag = a.status === 'assigned' ? root.Program.conflict(i.name, flagCtx) : null;
    const barbell = root.Program.meta(i.name).equipment.includes('barbell');
    const plateW = doing && barbell && withWeight ? (prog.sets.filter((x) => x.weightKg).slice(-1)[0] ? roundPlate(prog.sets.filter((x) => x.weightKg).slice(-1)[0].weightKg) : pre) : null;
    return `<div class="session-item ${complete ? 'complete' : ''} ${flag ? 'flag-' + flag.level : ''}">
      <div class="row" style="flex-wrap:nowrap;align-items:flex-start">
        <span class="item-num">${i.group ? esc(i.group) : n}</span>
        ${root.ExerciseDemo && root.ExerciseDemo.thumb ? root.ExerciseDemo.thumb(i.name, 'item-thumb') : ''}
        <div class="main" style="min-width:0"><strong>${esc(i.name)}</strong>${root.ScienceUI ? ' ' + root.ScienceUI.evidenceChip(i.name) : ''}
          <div class="small">${esc(prescription(i, athlete))}</div>
          ${i.notes ? `<div class="muted small">${esc(i.notes)}</div>` : ''}
          ${i.swapReason && i.swappedFrom ? `<div class="small"><span class="pill ${/pain/i.test(i.swapReason) ? 'warn' : 'info'}">⇄ Swapped from ${esc(i.swappedFrom)}: ${esc(i.swapReason.toLowerCase())}</span></div>` : i.why && ctx.role() === 'athlete' ? `<div class="muted small prog-why">${esc(i.why)}</div>` : ''}
          ${i.formFix && i.formFix.kind === 'hold' ? `<div class="small"><span class="pill hold" title="Comes off when a re-check passes">🔒 Weight held: work on ${esc(i.formFix.labels.join(', ').toLowerCase())}</span></div>` : ''}
          ${sug ? `<div class="small"><span class="pill next-load ${sug.change}" title="${esc(sug.reason)}">${{ up: '▲', same: '＝', down: '▼' }[sug.change]} ${roundPlate(sug.kg)} ${ctx.U().weight} today</span> <span class="muted">${esc(sug.reason)}</span></div>` : ''}
          ${flag ? `<div class="small flag-note">${flag.level === 'bad' ? '⛔' : '⚠️'} ${esc(flag.reason)}</div>` : ''}
          ${actual}</div>
        <div class="item-tools">
          <button class="btn btn-sm btn-ghost" data-plan-action="howto" data-name="${esc(i.name)}" aria-label="How to do ${esc(i.name)}" title="Demo and coaching cues">${root.HowTo && root.HowTo.lookup(i.name) ? '▶' : 'ⓘ'}</button>
          ${doing ? `<button class="btn btn-sm btn-ghost" data-plan-action="swap" data-assign="${a.id}" data-item="${i.id}" aria-label="Swap ${esc(i.name)}">⇄</button>` : ''}
          ${lib && lib.form && ctx.role() === 'athlete' ? `<button class="btn btn-sm" data-plan-action="form-check" data-exercise="${lib.form}" title="Film this exercise and get your form score">📷 Check form</button>` : ''}
        </div>
      </div>
      ${setsHTML}
      ${plateW ? root.LiveUI.plateHTML(plateW) : ''}
    </div>`;
  }

  function rerenderKeepScroll() {
    const y = window.scrollY;
    ctx.render();
    window.scrollTo(0, y);
  }

  function saveSetInputs(a) {
    // Pull typed reps/weights into progress so they survive re-renders.
    $$('[data-set][data-sf]').forEach((el) => {
      const p = (a.progress[el.dataset.item] = a.progress[el.dataset.item] || { sets: [], note: '' });
      const k = Number(el.dataset.set);
      const s = (p.sets[k] = p.sets[k] || { reps: null, weightKg: null, done: false });
      if (el.dataset.sf === 'reps') s.reps = el.value === '' ? null : Number(el.value);
      else if (el.dataset.sf === 'rpe') s.rpe = el.value === '' ? null : Number(el.value);
      else s.weightKg = el.value === '' ? null : C.displayToKg(el.value, ctx.units());
    });
  }

  function findItem(a, itemId) {
    for (const b of a.plan.blocks) for (const i of b.items) if (i.id === itemId) return i;
    return null;
  }

  const REST_KEY = 'athleteos:rest';

  // endAt: resume a timer that was running before the page was refreshed.
  function startRest(sec, label, endAt = null) {
    stopRest();
    if (!sec && !endAt) return;
    const el = document.createElement('div');
    el.id = 'rest-timer';
    el.setAttribute('role', 'status');
    document.body.append(el);
    const end = endAt || Date.now() + sec * 1000;
    try {
      sessionStorage.setItem(REST_KEY, JSON.stringify({ end, label: label || '' }));
    } catch {}
    const tick = () => {
      const left = Math.max(0, Math.round((end - Date.now()) / 1000));
      el.innerHTML = `<span>⏱ Rest${label ? ` · ${esc(label)}` : ''}</span><strong>${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}</strong><button class="btn btn-sm" data-plan-action="stop-rest">Skip</button>`;
      if (!left) {
        if (root.Motion) root.Motion.haptic('set');
        else if (navigator.vibrate) navigator.vibrate([150, 80, 150]);
        el.classList.add('done');
        el.querySelector('span').textContent = '✅ Rest done, next set!';
        clearInterval(restTimer);
        try {
          sessionStorage.removeItem(REST_KEY);
        } catch {}
        restTimer = setTimeout(stopRest, 4000);
      }
    };
    tick();
    restTimer = setInterval(tick, 500);
  }

  function stopRest() {
    clearInterval(restTimer);
    clearTimeout(restTimer);
    restTimer = null;
    const el = $('#rest-timer');
    if (el) el.remove();
    try {
      sessionStorage.removeItem(REST_KEY);
    } catch {}
  }

  function restoreRest() {
    try {
      const r = JSON.parse(sessionStorage.getItem(REST_KEY) || 'null');
      if (r && r.end > Date.now()) startRest(0, r.label, r.end);
      else sessionStorage.removeItem(REST_KEY);
    } catch {}
  }

  // ---------- assign dialog ----------

  let dialog = null;

  function openAssign({ templateId = null, athleteId = null, date = null } = {}) {
    if (!myTemplates().length) {
      ctx.toast('Build a workout first');
      return ctx.go('plan', 'build:new');
    }
    const self = athleteMode();
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.id = 'assign-dialog';
      document.body.append(dialog);
      dialog.addEventListener('click', (e) => {
        if (e.target === dialog || e.target.closest('[data-close]')) dialog.close();
      });
      dialog.addEventListener('submit', onAssignSubmit);
    }
    const athletes = ctx.state().athletes;
    const d = date || today();
    const dow = (C.parseISODate(d).getDay() + 6) % 7;
    dialog.innerHTML = `<form id="assign-form" method="dialog">
      <div class="row"><h2 style="margin:0">${self ? 'Schedule workout' : 'Assign workout'}</h2><div class="spacer"></div><button type="button" class="btn btn-sm btn-ghost" data-close aria-label="Close">✕</button></div>
      <label style="margin-top:1rem">Workout <select name="template" required>${[...myTemplates()].sort((a, b) => a.name.localeCompare(b.name)).map((t) => `<option value="${t.id}" ${t.id === templateId ? 'selected' : ''}>${esc(t.name)} · ${C.estimateMinutes(t)} min</option>`).join('')}</select></label>
      <fieldset ${self ? 'hidden' : ''}><legend>Athletes</legend>
        <label class="check"><input type="checkbox" data-all ${athleteId ? '' : 'checked'} /> <strong>Whole team</strong></label>
        ${[...new Set(athletes.flatMap((a) => a.groups))].sort().map((g) => `<button type="button" class="chip" data-group-pick="${esc(g)}">${esc(g)} only</button>`).join(' ')}
        <div class="athlete-pick">${(self ? [ctx.me()] : athletes).map((a) => `<label class="check"><input type="checkbox" name="athlete" value="${a.id}" ${self || !athleteId || a.id === athleteId ? 'checked' : ''} /> ${esc(ctx.athleteName(a))} <span class="muted small">· ${esc(C.sportInfo(a.sport).label)}</span></label>`).join('')}</div>
      </fieldset>
      <div class="grid-2">
        <label>Starting <input type="date" name="date" value="${d}" required /></label>
        <label>For <select name="weeks">${[1, 2, 3, 4, 6, 8].map((w) => `<option value="${w}">${w} week${w > 1 ? 's' : ''}</option>`).join('')}</select></label>
      </div>
      <fieldset><legend>Repeat on</legend><div class="row">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((n, i) => `<label class="day-pick"><input type="checkbox" name="dow" value="${i}" ${i === dow ? 'checked' : ''} /><span>${n}</span></label>`).join('')}</div>
        <p class="hint" style="margin:.4rem 0 0">Leave just the starting day ticked for a one-off session.</p></fieldset>
      ${self ? '<input type="hidden" name="note" value=""/><input type="checkbox" name="notify" hidden/>' : `<label>Note to athletes (optional) <input name="note" maxlength="500" placeholder="e.g. Film your last squat set for a form check" /></label>
      <label class="check"><input type="checkbox" name="notify" checked /> Message athletes about it</label>`}
      <p class="muted small" id="assign-summary"></p>
      <div class="dialog-actions"><button type="button" class="btn btn-ghost" data-close>Cancel</button><button class="btn btn-primary" type="submit">${Staff().assignLabel(self ? 'Schedule' : 'Assign')}</button></div>
    </form>`;
    const form = $('#assign-form', dialog);
    const sync = () => {
      const ids = $$('input[name=athlete]:checked', form).length;
      const dates = assignDates(form).length;
      $('[data-all]', form).checked = ids === athletes.length;
      $('#assign-summary', form).textContent = self ? `${dates} session${dates === 1 ? '' : 's'}` : `${ids * dates} session${ids * dates === 1 ? '' : 's'} (${ids} athlete${ids === 1 ? '' : 's'} × ${dates} date${dates === 1 ? '' : 's'})`;
    };
    form.addEventListener('change', (e) => {
      if (e.target.matches('[data-all]')) $$('input[name=athlete]', form).forEach((c) => (c.checked = e.target.checked));
      sync();
    });
    form.addEventListener('click', (e) => {
      const g = e.target.closest('[data-group-pick]');
      if (!g) return;
      for (const a of athletes) form.querySelector(`input[name=athlete][value="${a.id}"]`).checked = a.groups.includes(g.dataset.groupPick);
      sync();
    });
    sync();
    dialog.showModal();
  }

  function assignDates(form) {
    const start = form.date.value;
    if (!start) return [];
    const days = $$('input[name=dow]:checked', form).map((c) => Number(c.value));
    const weeks = Number(form.weeks.value) || 1;
    const out = [];
    const monday = C.startOfWeek(start);
    for (let w = 0; w < weeks; w++) for (const d of days) {
      const date = C.addDays(monday, w * 7 + d);
      if (date >= start) out.push(date);
    }
    if (!out.length) out.push(start);
    return [...new Set(out)].sort();
  }

  function onAssignSubmit(e) {
    if (e.target.id !== 'assign-form') return;
    e.preventDefault();
    const form = e.target;
    const tpl = templates().find((t) => t.id === form.template.value);
    const self = athleteMode();
    const ids = self ? [ctx.me().id] : $$('input[name=athlete]:checked', form).map((c) => c.value);
    if (!tpl || !ids.length) return ctx.toast('Pick a workout and at least one athlete');
    const dates = assignDates(form);
    const note = form.note.value.trim();
    const list = [];
    const messages = [];
    for (const athleteId of ids) {
      for (const date of dates) {
        list.push(C.normalizeAssignment({ athleteId, templateId: tpl.id, date, plan: JSON.parse(JSON.stringify(tpl)), coachNote: note, assignedBy: self ? 'athlete' : 'coach' }));
      }
      if (!self && form.notify.checked) {
        const when = dates.length === 1 ? ctx.relDate(dates[0]).toLowerCase() : `${dates.length} sessions starting ${ctx.relDate(dates[0]).toLowerCase()}`;
        messages.push(C.normalizeMessage({ athleteId, from: 'coach', text: `New workout assigned: ${tpl.name} (${when}).${note ? ' ' + note : ''} Open the Plan tab to start.` }));
      }
    }
    const res = Staff().submit({ title: tpl.name, assignments: list, messages });
    if (res === 'blocked') return;
    ctx.save();
    dialog.close();
    if (res === 'pending') return ctx.go(self ? 'plan' : 'approvals');
    ctx.toast(`${self ? 'Scheduled' : 'Assigned'} ${ids.length * dates.length} session${ids.length * dates.length === 1 ? '' : 's'}`);
    if (!self) {
      coachTab = 'calendar';
      weekStart = C.startOfWeek(dates[0]);
    }
    ctx.go('plan');
  }

  // ---------- events ----------

  async function onClick(e) {
    const link = e.target.closest('[data-tab-link-id]');
    if (link) return ctx.go('plan', link.dataset.tabLinkId);
    const el = e.target.closest('[data-plan-action]');
    const open = e.target.closest('[data-plan-open]');
    // A button inside a row (e.g. ✕) wins over opening the row.
    if (open && !(el && open.contains(el))) return ctx.go('plan', 'a:' + open.dataset.planOpen);
    if (!el) return;
    const act = el.dataset.planAction;
    const state = ctx.state();
    switch (act) {
      case 'coach-tab':
        coachTab = el.dataset.tabId;
        return ctx.render();
      case 'week':
        weekStart = Number(el.dataset.delta) === 0 ? C.startOfWeek(today()) : C.addDays(weekStart || C.startOfWeek(today()), Number(el.dataset.delta));
        return ctx.render();
      case 'assign':
        return openAssign({ templateId: el.dataset.template, athleteId: el.dataset.athlete, date: el.dataset.date });
      case 'new-template':
        dropDraft();
        return ctx.go('plan', 'build:new');
      case 'edit-template':
        dropDraft();
        return ctx.go('plan', 'build:' + el.dataset.id);
      case 'duplicate': {
        const t = templates().find((x) => x.id === el.dataset.id);
        if (!t) return;
        templates().push(C.normalizePlan({ ...JSON.parse(JSON.stringify(t)), id: undefined, name: t.name + ' (copy)', createdAt: Date.now() }));
        ctx.save();
        return ctx.render();
      }
      case 'delete-template': {
        const t = templates().find((x) => x.id === el.dataset.id);
        if (!t || !(await Dialogs.confirm(`Delete “${t.name}” from your library? Sessions already assigned keep their copy.`, { title: 'Delete workout?', ok: 'Delete', danger: true }))) return;
        state.templates = templates().filter((x) => x.id !== t.id);
        ctx.save();
        return ctx.render();
      }
      case 'cancel-build': {
        const back = draft && draft._editing && draft._editing.startsWith('edit:') ? 'a:' + draft._editing.slice(5) : null;
        dropDraft();
        return ctx.go('plan', back);
      }
      case 'add-block':
        draft.blocks.push(C.normalizePlanBlock({ type: el.dataset.type, items: [] }));
        return rerenderBuilder();
      case 'remove-block':
        if (draft.blocks[el.dataset.b].items.length && !(await Dialogs.confirm('Remove this block and its exercises?', { title: 'Remove block?', ok: 'Remove', danger: true }))) return;
        draft.blocks.splice(Number(el.dataset.b), 1);
        return rerenderBuilder();
      case 'move-block': {
        const i = Number(el.dataset.b), j = i + Number(el.dataset.dir);
        [draft.blocks[i], draft.blocks[j]] = [draft.blocks[j], draft.blocks[i]];
        return rerenderBuilder();
      }
      case 'add-item': {
        const b = draft.blocks[el.dataset.b];
        const item = C.normalizePlanItem({ name: el.dataset.name }, b.type);
        if (!el.dataset.name) item._fresh = true;
        b.items.push(item);
        rerenderBuilder();
        if (!el.dataset.name) {
          const inputs = $$(`[data-b="${el.dataset.b}"][data-f="name"]`);
          if (inputs.length) inputs[inputs.length - 1].focus();
        }
        return;
      }
      case 'remove-item':
        draft.blocks[el.dataset.b].items.splice(Number(el.dataset.i), 1);
        return rerenderBuilder();
      case 'move-item': {
        const items = draft.blocks[el.dataset.b].items;
        const i = Number(el.dataset.i), j = i + Number(el.dataset.dir);
        [items[i], items[j]] = [items[j], items[i]];
        return rerenderBuilder();
      }
      case 'save-template': {
        const plan = saveDraft();
        if (!plan) return;
        if (plan.assignment) {
          if (plan.pending) return ctx.go('approvals');
          ctx.toast('Session updated');
          return ctx.go('plan', 'a:' + plan.assignment.id);
        }
        ctx.toast('Workout saved');
        if (!athleteMode()) coachTab = 'library';
        ctx.go('plan');
        if (el.dataset.then === 'assign') openAssign({ templateId: plan.id });
        return;
      }
      case 'warmup-len': {
        const a = assignments().find((x) => x.id === el.dataset.id);
        const W = root.Warmup;
        if (!a || !W) return;
        const ath = ctx.athleteById(a.athleteId) || ctx.me();
        const pol = ctx.state().policy || {};
        const len = W.effective(el.dataset.len, pol);
        if (len !== el.dataset.len) ctx.toast(`Your coach set the shortest warm-up to ${W.LENGTHS[len].label}`);
        const wb = a.plan.blocks.find((b) => b.type === 'warmup');
        if (!a.warmupOriginal && wb) a.warmupOriginal = JSON.parse(JSON.stringify(wb));
        const r = W.apply(a.plan, len, { sport: ath.sport, position: ath.position, lockPrevention: pol.lockPrevention !== false, original: a.warmupOriginal });
        a.plan = r.plan;
        a.warmupLength = len;
        a.warmupInfo = { dropped: r.dropped, added: r.added, prevention: r.prevention };
        if (ath && ctx.role() === 'athlete') ath.warmupPref = len;
        ctx.save();
        const y = window.scrollY;
        ctx.render();
        window.scrollTo(0, y);
        return;
      }
      case 'warmup-only': {
        const W = root.Warmup;
        const ath = ctx.me();
        if (!W || !ath) return;
        const len = W.effective(el.dataset.len || ath.warmupPref || 'standard', ctx.state().policy);
        const plan = W.standalone(ath.sport, len, { position: ath.position });
        const a = C.normalizeAssignment({ athleteId: ath.id, date: today(), plan, assignedBy: 'athlete', warmupLength: len, warmupOnly: true, warmupInfo: { dropped: [], added: [], prevention: len === 'full' } });
        ctx.state().assignments.push(a);
        ctx.save();
        return ctx.go('plan', 'a:' + a.id);
      }
      case 'toggle-set': {
        const a = assignments().find((x) => x.id === el.dataset.assign);
        if (!a) return;
        saveSetInputs(a);
        if (!a.startedAt) a.startedAt = Date.now();
        const item = findItem(a, el.dataset.item);
        const p = (a.progress[item.id] = a.progress[item.id] || { sets: [], note: '' });
        const k = Number(el.dataset.set);
        const s = (p.sets[k] = p.sets[k] || { reps: item.measure === 'reps' ? item.amount : null, weightKg: null, done: false });
        s.done = !s.done;
        ctx.save();
        if (s.done && root.Motion) root.Motion.haptic('set');
        if (s.done && item.restSec && k < item.sets - 1) startRest(item.restSec, item.name);
        const y = window.scrollY;
        ctx.render();
        window.scrollTo(0, y);
        return;
      }
      case 'stop-rest':
        return stopRest();
      case 'skip': {
        const a = assignments().find((x) => x.id === el.dataset.id);
        const solo = ctx.solo && ctx.solo();
        const reason = await Dialogs.prompt(solo ? 'Reason (optional, for your own records)' : 'Why are you skipping? Your coach will see this.', { title: `Skip “${a ? a.plan.name : 'session'}”?`, ok: 'Skip session', placeholder: 'e.g. sick, game ran late, sore knee', multiline: true });
        if (reason === null || !a) return;
        a.status = 'skipped';
        a.skipReason = reason.trim();
        if (!solo) state.messages.push(C.normalizeMessage({ athleteId: a.athleteId, from: 'athlete', text: `Skipping “${a.plan.name}” (${ctx.relDate(a.date).toLowerCase()})${a.skipReason ? `: ${a.skipReason}` : '.'}` }));
        ctx.save();
        stopRest();
        ctx.toast(solo ? 'Session skipped' : 'Session skipped. Your coach has been told.');
        return ctx.go('plan');
      }
      case 'unassign': {
        const a = assignments().find((x) => x.id === el.dataset.id);
        if (!a || !canRemove(a)) return;
        const coach = ctx.role() === 'coach';
        if (!(await Dialogs.confirm(`Remove “${a.plan.name}” (${ctx.relDate(a.date).toLowerCase()}) from ${coach ? `${ctx.athleteName(ctx.athleteById(a.athleteId) || {})}’s` : 'your'} plan?`, { title: 'Remove session?', ok: 'Remove', danger: true }))) return;
        state.assignments = assignments().filter((x) => x.id !== a.id);
        const wid = a.result && a.result.workoutId;
        const ath = ctx.athleteById(a.athleteId);
        if (wid && ath && ath.workouts.some((w) => w.id === wid) && (await Dialogs.confirm('This session was completed. Also delete the workout it logged from training history?', { title: 'Delete the logged workout too?', ok: 'Delete workout', cancel: 'Keep workout', danger: true }))) {
          C.deleteWorkout(state, a.athleteId, wid);
        }
        ctx.save();
        stopRest();
        ctx.toast('Session removed');
        return ctx.go('plan');
      }
      case 'unassign-program': {
        const a = assignments().find((x) => x.id === el.dataset.id);
        if (!a || !canRemove(a)) return;
        const rest = assignments().filter((x) => x.programId === a.programId && x.athleteId === a.athleteId && x.status === 'assigned' && x.date >= today());
        if (!(await Dialogs.confirm(`Remove ${rest.length} upcoming session${rest.length === 1 ? '' : 's'} from this program? Completed sessions are kept.`, { title: 'Remove rest of program?', ok: 'Remove', danger: true }))) return;
        const ids = new Set(rest.map((x) => x.id));
        state.assignments = assignments().filter((x) => !ids.has(x.id));
        ctx.save();
        stopRest();
        ctx.toast(`${rest.length} session${rest.length === 1 ? '' : 's'} removed`);
        return ctx.go('plan');
      }
      case 'form-check':
        return ctx.openAnalyze({ exercise: el.dataset.exercise });
      case 'howto':
        return root.LiveUI.openHowTo(el.dataset.name);
      case 'swap': {
        const a = assignments().find((x) => x.id === el.dataset.assign);
        const item = a && findItem(a, el.dataset.item);
        if (!item) return;
        saveSetInputs(a);
        return root.LiveUI.openSwap({ assignment: a, item, athlete: ctx.me(), onDone: (from, to, reason) => {
          // Pain is something the coach should hear about straight away.
          if (reason === 'pain' && ctx.state().messages) ctx.state().messages.push(C.normalizeMessage({ athleteId: ctx.me().id, from: 'athlete', text: `⇄ Swapped ${from} for ${to} today because of pain or discomfort.` }));
          ctx.save();
          ctx.toast(`Swapped ${from} → ${to}`);
          rerenderKeepScroll();
        } });
      }
      case 'focus': {
        const a = assignments().find((x) => x.id === el.dataset.id);
        if (!a) return;
        saveSetInputs(a);
        return root.LiveUI.openFocus({ assignment: a, athlete: ctx.me(), render: rerenderKeepScroll });
      }
      case 'apply-adjust': {
        const a = assignments().find((x) => x.id === el.dataset.id);
        const athlete = a && ctx.athleteById(a.athleteId);
        if (!a) return;
        const ck = athlete.checkins.find((c) => c.date === today());
        const schedule = root.Calendar ? root.Calendar.gameContext(ctx.state(), athlete, a.date) : null;
        const opts = { readiness: ck ? C.readiness(ck, athlete.checkins, athlete.workouts, today()) : null, checkin: ck, injuries: root.Program.activeInjuries(ctx.state(), a.athleteId), schedule };
        if (root.BuilderPlus) root.BuilderPlus.applyDaily(a, root.BuilderPlus.daily(ctx.state(), athlete, a, { ...opts, today: today() }));
        else root.Program.applyAdjustment(a, root.Program.suggestAdjustment({ plan: a.plan, ...opts }));
        ctx.save();
        ctx.toast('Session adjusted for today');
        return rerenderKeepScroll();
      }
      case 'keep-plan': {
        const a = assignments().find((x) => x.id === el.dataset.id);
        if (!a) return;
        a.adjusted = { level: 'kept', at: Date.now(), reasons: [] };
        ctx.save();
        return rerenderKeepScroll();
      }
      case 'edit-session':
        dropDraft();
        return ctx.go('plan', 'edit:' + el.dataset.id);
    }
  }

  async function onSubmit(e) {
    if (e.target.id === 'plan-builder') return e.preventDefault(); // Enter in a field shouldn't reload the page
    const f = e.target.closest('[data-plan-submit]');
    if (!f) return;
    e.preventDefault();
    const a = assignments().find((x) => x.id === f.dataset.id);
    if (!a) return;
    saveSetInputs(a);
    const done = Object.values(a.progress).reduce((s, p) => s + p.sets.filter((x) => x.done).length, 0);
    if (!done && !(await Dialogs.confirm('No sets are ticked off. Complete the workout anyway?', { title: 'Complete workout?', ok: 'Complete' }))) return;
    const res = { rpe: Number(f.rpe.value), duration: Number(f.duration.value), note: f.note.value.trim(), feel: (f.querySelector('[name=feel]:checked') || {}).value || null };
    const w = C.normalizeWorkout(C.workoutFromAssignment(a, res));
    ctx.me().workouts.push(w);
    if (ctx.onWorkoutLogged) ctx.onWorkoutLogged(ctx.me(), w);
    a.status = 'completed';
    a.result = { ...res, completedAt: Date.now(), workoutId: w.id };
    // Warm-up log for the weekly prevention target (warmup.js).
    if (a.plan.blocks.some((b) => b.type === 'warmup')) {
      const me = ctx.me();
      me.warmupLog = (me.warmupLog || []).concat({ date: today(), length: a.warmupLength || 'standard', prevention: !!(a.warmupInfo ? a.warmupInfo.prevention : a.warmupLength === 'full') }).slice(-1000);
    }
    ctx.save();
    stopRest();
    if (root.Motion) root.Motion.haptic('done');
    ctx.toast(`Workout complete · ${C.sessionLoad(w)} AU logged 💪`);
    ctx.go('plan', 'a:' + a.id);
  }

  function onInput(e) {
    if (e.target.id === 'cal-group' && e.type === 'change') {
      groupFilter = e.target.value;
      return ctx.render();
    }
    onBuilderInput(e);
    keepDraft();
    // Keep typed set values without re-rendering.
    const el = e.target;
    if (el.dataset && el.dataset.sf && e.type === 'change') {
      const holder = location.hash.match(/#plan\/a:(.+)$/);
      const a = holder && assignments().find((x) => x.id === holder[1]);
      if (a) {
        saveSetInputs(a);
        ctx.save();
      }
    }
  }

  // Session clock for an in-progress workout.
  function mount() {
    keepDraft();
    const clock = $('#session-clock');
    if (!clock) return;
    const m = location.hash.match(/#plan\/a:(.+)$/);
    const a = m && assignments().find((x) => x.id === m[1]);
    if (!a || !a.startedAt) return;
    const tick = () => {
      if (!clock.isConnected) return clearInterval(iv);
      const s = Math.round((Date.now() - a.startedAt) / 1000);
      clock.textContent = `⏱ ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    };
    const iv = setInterval(tick, 1000);
    tick();
  }

  function init(c) {
    ctx = c;
    C = c.C;
    loadDraft();
    document.addEventListener('click', onClick);
    document.addEventListener('submit', onSubmit);
    document.addEventListener('input', onInput);
    document.addEventListener('change', onInput);
  }

  function reset() {
    dropDraft();
    weekStart = null;
    stopRest();
  }

  root.PlanUI = { init, view, todayCard, todayLine, alerts, dueCount, mount, reset, openAssign, prescription, startRest, restoreRest };
})(window);
