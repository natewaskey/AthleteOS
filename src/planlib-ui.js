/*
 * Plan library and quick survey screens (Motiq 1.8). Routes live under the Plan tab:
 *   #plan/plans                 the library: recommended, filters, mix your own, my plans
 *   #plan/plan-entry:<id>       one plan: preview, customize, use for the team or start it
 *   #plan/plans-compare         two plans side by side
 *   #plan/quick-plan            the quick survey (#plan/quick-plan:<teamPlanId> re-takes it for a team plan,
 *                               #plan/quick-plan:p:<programId> for an athlete's own program)
 * Also the athlete cards: the team plan's three quick questions and recent change notes.
 * Logic is in planlib.js and survey.js. app.js calls PlanLibUI.init(ctx).
 */
(function (root) {
  'use strict';

  let ctx = null;
  let C = null;
  const L = () => root.PlanLib;
  const SV = () => root.Survey;
  const T = () => root.TeamPlan;
  const P = () => root.Program;
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
  const esc = (s) => ctx.esc(s);
  const today = () => C.toISODate(new Date());
  const st = () => ctx.state();
  const coach = () => ctx.role() === 'coach';
  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  // Filters (idea 14) and the plan being previewed.
  let f = { q: '', emphases: [], phase: '', days: '', maxMinutes: '', weeks: '', level: '', age: '', kit: '', audience: '', favorites: false, folder: '' };
  let showFilters = false;
  let compare = [];
  let tweak = null; // { id, days, minutes, weeks, kit, level, emphases } customizations on the preview
  let mix = { emphases: [{ key: 'speed', share: 60 }, { key: 'strength', share: 40 }], days: 3, minutes: 60, weeks: 6, kit: 'school', phase: 'off', level: 'any' };
  const cache = new Map();

  // Sport and level the library builds for: the team's (coach) or the athlete's own.
  function who() {
    if (coach()) {
      const s = L().teamSport(st());
      return { sport: s, position: '', ageGroup: undefined, ownerId: null };
    }
    const me = ctx.me();
    const age = C.ageOn ? C.ageOn(me, today()) : null;
    return { sport: me.sport || 'other', position: me.position || '', ageGroup: age && root.Sports ? root.Sports.ageGroup(age) || undefined : undefined, ownerId: me.id };
  }

  function entries() {
    return L().all(st(), { athleteId: coach() ? null : ctx.me().id });
  }

  // Build (and remember) the program for an entry with any tweaks.
  function built(entry, over = {}) {
    const w = who();
    const key = JSON.stringify([entry.id, entry.emphases, entry.days, entry.minutes, entry.weeks, entry.kit, entry.level, entry.phase, over, w]);
    if (cache.has(key)) return JSON.parse(JSON.stringify(cache.get(key)));
    let p;
    const saved = entry.programId && (st().programs || []).find((x) => x.id === entry.programId);
    if (saved && !Object.keys(over).length) p = P().normalizeProgram({ ...JSON.parse(JSON.stringify(saved)), id: undefined, libraryId: entry.id });
    else p = L().build(entry, { ...w, ...over, experience: over.level && over.level !== 'any' ? over.level : undefined });
    if (cache.size > 60) cache.clear();
    cache.set(key, p);
    return JSON.parse(JSON.stringify(p));
  }

  // ---------- views ----------

  function view(id) {
    if (!L()) return '';
    if (id === 'plans') return libraryView();
    if (id.startsWith('plan-entry:')) return entryView(id.slice(11));
    if (id === 'plans-compare') return compareView();
    if (id.startsWith('quick-plan')) return surveyView(id.slice(11));
    return libraryView();
  }

  const emChips = (e) => e.emphases.map((x) => `<span class="chip">${L().EMPHASES[x.key].icon} ${esc(L().EMPHASES[x.key].label)}${e.emphases.length > 1 ? ` ${x.share}%` : ''}</span>`).join('');
  const meta = (e) => `${e.days} days · ${e.minutes} min · ${e.weeks} wk · ${esc(L().KIT[e.kit])}${e.level !== 'any' ? ` · ${esc(L().LEVELS[e.level])}` : ''}`;

  function card(e) {
    const inCmp = compare.includes(e.id);
    return `<article class="card template-card lib-plan">
      <div class="row" style="flex-wrap:nowrap;align-items:flex-start"><div class="main" style="min-width:0;flex:1"><strong>${esc(e.name)}</strong>
        <div class="muted small">${esc(L().PHASES[e.phase])} · ${meta(e)}</div></div>
        <button class="btn-icon" data-pl="fav" data-id="${esc(e.id)}" aria-pressed="${!!e.favorite}" aria-label="${e.favorite ? 'Remove from favorites' : 'Add to favorites'}" title="Favorite">${e.favorite ? '★' : '☆'}</button></div>
      <div class="chips" style="margin:.4rem 0">${emChips(e)}${e.builtIn ? '' : '<span class="chip">Mine</span>'}${e.folder ? `<span class="chip">📁 ${esc(e.folder)}</span>` : ''}</div>
      <p class="small" style="margin:0">${esc(e.blurb)}</p>
      <div class="row" style="margin-top:auto;padding-top:.6rem">
        <button class="btn btn-sm btn-primary" data-tab-link-id="plan-entry:${esc(e.id)}">Preview</button>
        <label class="check small" style="margin:0"><input type="checkbox" data-pl="cmp" data-id="${esc(e.id)}" ${inCmp ? 'checked' : ''}/> Compare</label>
      </div></article>`;
  }

  function filtersHTML() {
    const sel = (k, label, opts) => `<label>${label} <select data-pl-f="${k}"><option value="">Any</option>${Object.entries(opts).map(([v, l]) => `<option value="${v}" ${String(f[k]) === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
    const folders = [...new Set(entries().map((e) => e.folder).filter(Boolean))];
    const active = ['phase', 'days', 'maxMinutes', 'weeks', 'level', 'age', 'kit', 'audience', 'folder'].filter((k) => f[k]).length + f.emphases.length + (f.favorites ? 1 : 0);
    return `<div class="row" style="gap:.5rem;margin-bottom:.5rem"><input type="search" class="ex-search" data-pl-f="q" value="${esc(f.q)}" placeholder="Search plans" aria-label="Search plans" style="flex:1;min-width:10rem"/>
        <button class="btn" data-pl="filters" aria-expanded="${showFilters}">Filters${active ? ` (${active})` : ''}</button>${active ? '<button class="btn btn-ghost" data-pl="clear">Clear</button>' : ''}</div>
      <div class="chip-row" style="margin-bottom:.5rem" role="group" aria-label="Emphasis">${Object.entries(L().EMPHASES).map(([k, v]) => `<button class="chip-toggle" data-pl="em" data-k="${k}" aria-pressed="${f.emphases.includes(k)}">${v.icon} ${esc(v.label)}</button>`).join('')}</div>
      ${showFilters ? `<div class="card" style="margin-bottom:.75rem"><div class="grid-4">
        ${sel('phase', 'Season', { off: 'Off-season', pre: 'Pre-season', in: 'In-season', post: 'Post-season' })}
        ${sel('days', 'Days a week', { 2: '2', 3: '3', 4: '4', 5: '5' })}
        ${sel('maxMinutes', 'Session length', { 30: 'Up to 30 min', 45: 'Up to 45 min', 60: 'Up to 60 min', 75: 'Up to 75 min' })}
        ${sel('weeks', 'Length', { short: '1-4 weeks', mid: '5-8 weeks', long: '9+ weeks' })}
        ${sel('level', 'Level', { beginner: 'Beginner', intermediate: 'Intermediate', advanced: 'Advanced' })}
        ${sel('age', 'Age group', L().AGES)}
        ${sel('kit', 'Equipment I have', L().KIT)}
        ${sel('audience', 'For', { team: 'A team', individual: 'One athlete' })}
        ${folders.length ? sel('folder', 'Folder', Object.fromEntries(folders.map((x) => [x, x]))) : ''}
        <label class="check" style="align-self:end"><input type="checkbox" data-pl-f="favorites" ${f.favorites ? 'checked' : ''}/> Favorites only</label>
      </div></div>` : ''}`;
  }

  function libraryView() {
    const all = entries();
    const list = L().filter(all, { ...f, sport: who().sport });
    const mine = all.filter((e) => !e.builtIn);
    const rec = L().recommend(st(), today(), { athleteId: coach() ? null : ctx.me().id, audience: coach() ? 'team' : 'individual', profile: profile() });
    const filtered = f.q || f.emphases.length || ['phase', 'days', 'maxMinutes', 'weeks', 'level', 'age', 'kit', 'audience', 'folder', 'favorites'].some((k) => f[k]);
    return `<button class="btn btn-sm btn-ghost" data-tab-link="plan" style="margin-bottom:.5rem">‹ ${coach() ? 'Training plan' : 'My plan'}</button>
      <div class="row" style="margin-bottom:.25rem"><h1 class="page-title" style="margin:0">Plan library</h1><div class="spacer"></div>
        ${coach() ? '<button class="btn" data-tab-link-id="teams">Team plans</button>' : ''}
        <button class="btn btn-primary" data-tab-link-id="quick-plan">⚡ Quick survey</button></div>
      <p class="muted" style="margin-top:0">${all.length} plans. Each one is rebuilt for ${coach() ? 'your team’s' : 'your'} sport (${esc((C.SPORT_INFO[who().sport] || {}).label || 'any sport')}), level and equipment when you open it, and you can change anything before using it.</p>
      ${!filtered ? `<section class="card" style="margin-bottom:1rem"><div class="card-head"><h3>Recommended now</h3><span class="muted small">${esc(rec.reasons.join(' '))}</span></div>
        <div class="analysis-grid">${rec.picks.map(card).join('')}</div></section>` : ''}
      ${filtersHTML()}
      ${compare.length ? `<div class="banner info-banner">Comparing: ${compare.map((id) => esc((L().byId(st(), id) || { name: id }).name)).join(' vs ')} ${compare.length === 2 ? '<button class="btn btn-sm btn-primary" data-tab-link-id="plans-compare">Compare</button>' : '<span class="muted small">Tick one more.</span>'} <button class="btn btn-sm btn-ghost" data-pl="cmp-clear">Clear</button></div>` : ''}
      <h2 class="section-title">${filtered ? `${list.length} match${list.length === 1 ? '' : 'es'}` : 'All plans'}</h2>
      ${list.length ? `<div class="analysis-grid">${list.map(card).join('')}</div>` : '<div class="card empty">No plans match. Try fewer filters, or mix your own below.</div>'}
      ${mixHTML()}
      ${mine.length && !filtered ? `<h2 class="section-title" style="margin-top:1.25rem">${coach() ? 'Your team’s plans' : 'My plans'}</h2><div class="analysis-grid">${mine.map(card).join('')}</div>` : ''}`;
  }

  // Mix your own (idea 13): up to three emphases with a share each.
  function mixHTML() {
    const opts = (cur) => Object.entries(L().EMPHASES).map(([k, v]) => `<option value="${k}" ${k === cur ? 'selected' : ''}>${v.icon} ${esc(v.label)}</option>`).join('');
    return `<section class="card" style="margin-top:1.25rem"><div class="card-head"><h3>Mix your own</h3><span class="muted small">Up to three emphases. Shares are the split of working time.</span></div>
      ${mix.emphases.map((x, i) => `<div class="row" style="gap:.5rem;margin-bottom:.4rem"><select data-pl-mix="key" data-i="${i}" aria-label="Emphasis ${i + 1}">${opts(x.key)}</select>
        <input type="range" min="10" max="100" step="5" value="${x.share}" data-pl-mix="share" data-i="${i}" aria-label="Share for emphasis ${i + 1}" style="flex:1"/><strong style="width:3rem;text-align:right">${x.share}%</strong>
        ${mix.emphases.length > 1 ? `<button class="btn btn-sm btn-ghost" data-pl="mix-del" data-i="${i}" aria-label="Remove">✕</button>` : ''}</div>`).join('')}
      ${mix.emphases.length < 3 ? '<button class="btn btn-sm" data-pl="mix-add">+ Add an emphasis</button>' : ''}
      <div class="grid-4" style="margin-top:.6rem">
        <label>Season <select data-pl-mix="phase">${Object.entries(L().PHASES).map(([k, v]) => `<option value="${k}" ${mix.phase === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
        <label>Days a week <select data-pl-mix="days">${[2, 3, 4, 5].map((n) => `<option ${mix.days === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
        <label>Minutes <select data-pl-mix="minutes">${[30, 45, 60, 75, 90].map((n) => `<option ${mix.minutes === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
        <label>Weeks <select data-pl-mix="weeks">${[2, 4, 6, 8, 10, 12].map((n) => `<option ${mix.weeks === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
        <label>Equipment <select data-pl-mix="kit">${Object.entries(L().KIT).map(([k, v]) => `<option value="${k}" ${mix.kit === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
        <label>Level <select data-pl-mix="level">${Object.entries(L().LEVELS).map(([k, v]) => `<option value="${k}" ${mix.level === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
      </div>
      <div class="row" style="margin-top:.6rem"><span class="muted small">${esc(L().mixText({ emphases: L().normalizeShares(mix.emphases) }))}</span><div class="spacer"></div><button class="btn btn-primary" data-pl="mix-go">Preview this mix</button></div></section>`;
  }

  function mixEntry() {
    const e = L().normalizeEntry({ ...mix, id: 'mix', name: `Custom: ${L().normalizeShares(mix.emphases).map((x) => L().EMPHASES[x.key].label).join(' + ')}`, blurb: 'Your own mix.' });
    e.builtIn = true;
    return e;
  }

  function entryOf(id) {
    if (id === 'mix') return mixEntry();
    return L().byId(st(), id, { athleteId: coach() ? null : ctx.me().id });
  }

  // Weekly volume bars (idea 15): total work sets per week, deload weeks lighter.
  function volumeSVG(o) {
    const max = Math.max(1, ...o.weeks.map((w) => w.total));
    const W = 320, H = 90, bw = Math.max(6, Math.min(36, (W - 10) / o.weeks.length - 6));
    return `<svg class="pl-vol" viewBox="0 0 ${W} ${H + 18}" role="img" aria-label="Work sets per week: ${o.weeks.map((w) => w.total).join(', ')}">
      ${o.weeks.map((w, i) => {
        const h = Math.max(2, (w.total / max) * H);
        const x = 5 + i * ((W - 10) / o.weeks.length) + 3;
        return `<rect x="${x}" y="${H - h}" width="${bw}" height="${h}" rx="3" fill="var(--accent)" opacity="${w.deload ? 0.4 : 0.9}"><title>Week ${w.week}: ${w.total} work sets${w.deload ? ' (lighter week)' : ''}</title></rect><text x="${x + bw / 2}" y="${H + 13}" text-anchor="middle" font-size="9" fill="var(--muted)">${w.week}</text>`;
      }).join('')}</svg>`;
  }

  function splitBar(split) {
    const COL = { speed: '#22c4a5', plyo: '#4fb3ff', power: '#7c5cff', strength: 'var(--accent)', core: '#f5b642', conditioning: '#ff6b8a', mobility: '#8a94a6' };
    const parts = Object.entries(split).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    return `<div class="pl-split" role="img" aria-label="${parts.map(([k, v]) => `${C.BLOCK_TYPES[k].label} ${v}%`).join(', ')}">${parts.map(([k, v]) => `<span style="flex:${v};background:${COL[k] || 'var(--muted)'}" title="${esc(C.BLOCK_TYPES[k].label)} ${v}%"></span>`).join('')}</div>
      <div class="chips small" style="margin-top:.3rem">${parts.map(([k, v]) => `<span><span class="pl-dot" style="background:${COL[k] || 'var(--muted)'}"></span>${esc(C.BLOCK_TYPES[k].label)} ${v}%</span>`).join('')}</div>`;
  }

  function entryView(id) {
    const e = entryOf(id);
    if (!e) return `<div class="card empty">Plan not found. <button class="btn" data-tab-link-id="plans">Plan library</button></div>`;
    if (!tweak || tweak.id !== id) tweak = { id, days: e.days, minutes: e.minutes, weeks: e.weeks, kit: e.kit, level: e.level, emphases: e.emphases.map((x) => ({ ...x })) };
    const over = {};
    for (const k of ['days', 'minutes', 'weeks', 'kit', 'level']) if (tweak[k] !== e[k]) over[k] = tweak[k];
    if (JSON.stringify(L().normalizeShares(tweak.emphases)) !== JSON.stringify(e.emphases)) over.emphases = L().normalizeShares(tweak.emphases);
    const p = built(e, over);
    const o = L().outline(p);
    const fit = L().sportFit(e, who().sport);
    const checks = P().checkProgram(p, coach() ? {} : { age: C.ageOn ? C.ageOn(ctx.me(), today()) : null });
    const changed = Object.keys(over).length > 0;
    const opts = (cur) => Object.entries(L().EMPHASES).map(([k, v]) => `<option value="${k}" ${k === cur ? 'selected' : ''}>${v.icon} ${esc(v.label)}</option>`).join('');
    return `<button class="btn btn-sm btn-ghost" data-tab-link-id="plans" style="margin-bottom:.5rem">‹ Plan library</button>
      <div class="row" style="align-items:flex-start;margin-bottom:.25rem"><div style="flex:1;min-width:14rem"><h1 class="page-title" style="margin:0">${esc(e.name)}</h1>
        <div class="muted small">${esc(L().PHASES[e.phase])} · ${meta({ ...e, ...tweak })}${changed ? ' · customized' : ''}</div></div>
        <div class="row">
          ${coach() ? `<button class="btn btn-primary" data-pl="team" data-id="${esc(id)}">Use for my team</button>` : `<button class="btn btn-primary" data-pl="start" data-id="${esc(id)}">Start this plan</button>`}
          <button class="btn" data-pl="edit" data-id="${esc(id)}">Edit exercises</button>
          <button class="btn" data-pl="save-mine" data-id="${esc(id)}">${e.builtIn ? 'Save as my version' : 'Save changes'}</button>
          ${!e.builtIn ? `<button class="btn btn-ghost btn-danger" data-pl="del-mine" data-id="${esc(id)}">Delete</button>` : ''}
        </div></div>
      <p>${esc(e.blurb)}</p>
      <div class="grid">
        <section class="card span-6"><div class="card-head"><h3>Where the time goes</h3></div>${splitBar(o.split)}
          <p class="small muted" style="margin-bottom:0">Week 1 working time by kind of work (warm-ups and cool-downs not counted).</p></section>
        <section class="card span-6"><div class="card-head"><h3>Work sets per week</h3></div>${volumeSVG(o)}
          <p class="small muted" style="margin:0">${o.weeks.some((w) => w.deload) ? 'Lighter bars are recovery weeks.' : 'Loads go up each week.'} About ${Math.round(o.weeks[0].minutes / p.sessions.length)} minutes a session.</p></section>
        <section class="card span-12"><div class="card-head"><h3>Customize</h3>${changed ? '<button class="btn btn-sm btn-ghost" data-pl="reset">Reset</button>' : ''}</div>
          ${tweak.emphases.map((x, i) => `<div class="row" style="gap:.5rem;margin-bottom:.4rem"><select data-pl-tw="key" data-i="${i}" aria-label="Emphasis ${i + 1}">${opts(x.key)}</select>
            <input type="range" min="10" max="100" step="5" value="${x.share}" data-pl-tw="share" data-i="${i}" aria-label="Share" style="flex:1"/><strong style="width:3rem;text-align:right">${x.share}%</strong>
            ${tweak.emphases.length > 1 ? `<button class="btn btn-sm btn-ghost" data-pl="tw-del" data-i="${i}" aria-label="Remove emphasis">✕</button>` : ''}</div>`).join('')}
          ${tweak.emphases.length < 3 ? '<button class="btn btn-sm" data-pl="tw-add">+ Add an emphasis</button>' : ''}
          <div class="grid-4" style="margin-top:.6rem">
            <label>Days a week <select data-pl-tw="days">${[1, 2, 3, 4, 5, 6].map((n) => `<option ${tweak.days === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
            <label>Minutes <select data-pl-tw="minutes">${[30, 45, 60, 75, 90].map((n) => `<option ${tweak.minutes === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
            <label>Weeks <select data-pl-tw="weeks">${[1, 2, 3, 4, 5, 6, 8, 10, 12, 16].map((n) => `<option ${tweak.weeks === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
            <label>Equipment <select data-pl-tw="kit">${Object.entries(L().KIT).map(([k, v]) => `<option value="${k}" ${tweak.kit === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
            <label>Level <select data-pl-tw="level">${Object.entries(L().LEVELS).map(([k, v]) => `<option value="${k}" ${tweak.level === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
          </div></section>
        <section class="card span-6"><div class="card-head"><h3>Fit for ${esc((C.SPORT_INFO[who().sport] || {}).label || 'your sport')}</h3></div>
          <ul class="small">${fit.lines.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>${fit.best.length ? `<p class="small muted" style="margin:0">Suits these sports best: ${esc(fit.best.join(', ').toLowerCase())}.</p>` : ''}</section>
        <section class="card span-6"><div class="card-head"><h3>Program checks</h3></div>${checks.length ? `<ul class="small">${checks.map((c) => `<li>${c.level === 'warn' ? '⚠️' : 'ℹ️'} ${esc(c.text)}</li>`).join('')}</ul><p class="small muted" style="margin:0">Fix these with one tap in Edit exercises.</p>` : '<p class="good-text small" style="margin:0">✓ All program checks pass for this sport, level and age.</p>'}</section>
        <section class="card span-12"><div class="card-head"><h3>Week 1</h3></div>
          ${o.sessions.map((s) => `<div class="prog-block"><div><strong>${DAYS[s.day]} · ${esc(s.name)}</strong> <span class="muted small">${s.minutes} min</span></div><ul class="small" style="margin:.2rem 0 .5rem">${s.blocks.map((b) => `<li>${esc(b)}</li>`).join('')}</ul></div>`).join('')}</section>
      </div>`;
  }

  function compareView() {
    const [a, b] = compare.map((id) => entryOf(id));
    if (!a || !b) return `<div class="card empty">Pick two plans to compare in the library. <button class="btn" data-tab-link-id="plans">Plan library</button></div>`;
    const pa = built(a), pb = built(b);
    const c = L().compareSpecs(a, b, pa, pb);
    const oa = L().outline(pa), ob = L().outline(pb);
    return `<button class="btn btn-sm btn-ghost" data-tab-link-id="plans" style="margin-bottom:.5rem">‹ Plan library</button>
      <h1 class="page-title">Compare plans</h1>
      <div class="table-wrap"><table class="compare-table"><thead><tr><th></th><th>${esc(a.name)}</th><th>${esc(b.name)}</th></tr></thead><tbody>
        ${c.rows.map((r) => `<tr><th>${esc(r[0])}</th><td>${esc(r[1])}</td><td>${esc(r[2])}</td></tr>`).join('')}
        <tr><th>Where the time goes</th><td>${splitBar(oa.split)}</td><td>${splitBar(ob.split)}</td></tr>
        <tr><th>Work sets per week</th><td>${volumeSVG(oa)}</td><td>${volumeSVG(ob)}</td></tr>
      </tbody></table></div>
      ${c.summary.length ? `<section class="card" style="margin-top:1rem"><h3>Biggest differences</h3><ul>${c.summary.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></section>` : ''}
      <div class="row" style="margin-top:1rem"><button class="btn btn-primary" data-tab-link-id="plan-entry:${esc(a.id)}">Open ${esc(a.name)}</button><button class="btn btn-primary" data-tab-link-id="plan-entry:${esc(b.id)}">Open ${esc(b.name)}</button></div>`;
  }

  // ---------- quick survey (ideas 21-26) ----------

  let ans = null;
  let ansFor = '';
  let surveyOpts = null;

  function profile() {
    if (coach()) return (st().team && st().team.planProfile) || null;
    const rec = (st().planAnswers || []).find((x) => x.id === 'profile:' + ctx.me().id);
    return rec ? rec.answers : null;
  }

  function startAnswers(target) {
    let base = profile();
    if (target) {
      const prog = target.startsWith('p:') ? (st().programs || []).find((p) => p.id === target.slice(2)) : (() => {
        const tp = (st().teamPlans || []).find((x) => x.id === target);
        return tp && (st().programs || []).find((p) => p.id === tp.programId);
      })();
      if (prog && prog.survey && prog.survey.answers) base = prog.survey.answers;
    }
    const me = coach() ? null : ctx.me();
    const a = SV().normalizeAnswers({ who: coach() ? 'team' : 'me', sport: who().sport, position: me ? me.position : '', ...(base || {}) });
    if (!base && me) a.experience = (root.BuilderPlus && root.BuilderPlus.LEVEL_OF[me.level]) || 'intermediate';
    return a;
  }

  function surveyView(target) {
    if (ansFor !== target || !ans) {
      ans = startAnswers(target);
      ansFor = target;
      surveyOpts = null;
    }
    const retake = !!target;
    const chips = (id, opts, multi = 0) => `<div class="chip-row" role="group">${Object.entries(opts).map(([v, l]) => {
      const on = multi ? (ans[id] || []).includes(v) : String(ans[id]) === String(v);
      const idx = multi && on ? (ans[id] || []).indexOf(v) + 1 : 0;
      return `<button type="button" class="chip-toggle" data-pl-sv="${id}" data-v="${esc(v)}" data-multi="${multi}" aria-pressed="${on}">${idx && id === 'goals' ? `<b>${idx}</b> ` : ''}${esc(l)}</button>`;
    }).join('')}</div>`;
    const Q = Object.fromEntries(SV().QUESTIONS.map((q) => [q.id, q]));
    const groups = [...new Set(st().athletes.flatMap((a) => a.groups || []))].sort();
    const step = (n, q, body) => `<section class="card sv-step"><div class="row" style="align-items:baseline;gap:.5rem"><span class="pill">${n}</span><h3 style="margin:0">${esc(q)}</h3></div>${body}</section>`;
    let n = 0;
    const steps = [
      coach() && !retake ? step(++n, Q.who.q, chips('who', Q.who.options) + (ans.who === 'group' && groups.length ? `<div class="chip-row" style="margin-top:.4rem">${groups.map((g) => `<button type="button" class="chip-toggle" data-pl-sv="group" data-v="${esc(g)}" aria-pressed="${ans.group === g}">${esc(g)}</button>`).join('')}</div>` : '')) : '',
      step(++n, Q.sport.q, `<select data-pl-sv-sel="sport" aria-label="Sport">${ctx.sportOptions(ans.sport)}</select>`),
      step(++n, Q.phase.q, chips('phase', Q.phase.options)),
      step(++n, Q.date.q, `<input type="date" data-pl-sv-sel="date" value="${ans.date}" min="${today()}" aria-label="Big date"/> <span class="muted small">${esc(Q.date.hint)}</span>`),
      step(++n, Q.goals.q, chips('goals', Object.fromEntries(SV().GOALS.map((k) => [k, `${L().EMPHASES[k].icon} ${L().EMPHASES[k].label}`])), 3)),
      step(++n, Q.days.q, chips('days', Q.days.options)),
      step(++n, Q.minutes.q, chips('minutes', Q.minutes.options)),
      step(++n, Q.kit.q, chips('kit', Q.kit.options)),
      step(++n, Q.experience.q, chips('experience', Q.experience.options)),
      step(++n, Q.areas.q, chips('areas', Object.fromEntries(SV().AREAS.map((k) => [k, C.BODY_AREA_LABEL[k]])), 6)),
    ].join('');
    return `<button class="btn btn-sm btn-ghost" data-tab-link-id="${retake ? (target.startsWith('p:') ? 'program:' + target.slice(2) : 'team:' + target) : 'plans'}" style="margin-bottom:.5rem">‹ Back</button>
      <h1 class="page-title" style="margin:0">${retake ? 'Re-take the survey' : 'Quick survey'}</h1>
      <p class="muted" style="margin-top:.25rem">${retake ? 'Change what’s different (season started, lost gym access, got hurt). The plan changes from today; everything already logged stays.' : 'About 8 taps. Motiq builds three versions with the built-in generator and saves your answers for next time.'}</p>
      <div class="sv-steps">${steps}</div>
      <div class="row" style="margin:1rem 0"><button class="btn btn-primary btn-lg" data-pl="sv-go">Show me 3 options</button></div>
      <div id="sv-options">${surveyOpts ? optionsHTML(target) : ''}</div>`;
  }

  function optionsHTML(target) {
    return `<h2 class="section-title">Pick one</h2><div class="analysis-grid">${surveyOpts.map((o, i) => {
      const lo = L().outline(o.program);
      return `<article class="card template-card"><div class="row"><strong>${esc(o.label)}</strong>${i === 0 ? '<span class="pill info">Recommended</span>' : ''}</div>
        <p class="small" style="margin:.3rem 0">${esc(o.blurb)}</p>
        <div class="muted small">${o.program.weeks} weeks · ${o.program.sessions.length} days · about ${Math.round(lo.weeks[0].minutes / o.program.sessions.length)} min</div>
        ${splitBar(lo.split)}
        <ol class="block-summary">${o.program.sessions.map((s) => `<li><strong>${DAYS[s.day]}</strong> <span class="muted">${esc(s.plan.name)}</span></li>`).join('')}</ol>
        <div class="row" style="margin-top:auto;padding-top:.6rem"><button class="btn btn-sm btn-primary" data-pl="sv-use" data-i="${i}">${target ? 'Use this from today' : coach() && ans.who !== 'me' ? 'Make it a team plan' : 'Use this'}</button><button class="btn btn-sm" data-pl="sv-edit" data-i="${i}">Edit exercises</button></div></article>`;
    }).join('')}</div>
    <section class="card" style="margin-top:1rem"><h3>Why this plan</h3><div class="table-wrap"><table><tbody>${SV().why(ans, surveyOpts[0].program, today()).map((w) => `<tr><th style="white-space:nowrap">${esc(w.answer)}</th><td>${esc(w.effect)}</td></tr>`).join('')}</tbody></table></div></section>`;
  }

  // Saved answers (idea 26).
  function saveProfile() {
    const a = SV().normalizeAnswers(ans);
    if (coach()) {
      st().team.planProfile = { ...a, at: Date.now() };
    } else {
      const id = 'profile:' + ctx.me().id;
      const list = (st().planAnswers = st().planAnswers || []);
      const rec = T().normalizeAnswer({ id, athleteId: ctx.me().id, kind: 'profile', answers: a });
      const i = list.findIndex((x) => x.id === id);
      if (i >= 0) list[i] = rec;
      else list.push(rec);
    }
  }

  async function useOption(i) {
    const o = surveyOpts && surveyOpts[i];
    if (!o) return;
    saveProfile();
    const target = ansFor;
    const prog = o.program;
    if (target && !target.startsWith('p:')) {
      // Re-take for a team plan (idea 25): replace the program in place; the team plan syncs from today.
      const tp = (st().teamPlans || []).find((x) => x.id === target);
      const cur = tp && (st().programs || []).find((p) => p.id === tp.programId);
      if (!cur) return;
      const keep = { id: cur.id, ownerId: cur.ownerId, createdAt: cur.createdAt };
      Object.keys(cur).forEach((k) => delete cur[k]);
      Object.assign(cur, P().normalizeProgram({ ...prog, ...keep }), keep);
      if (root.TeamPlanUI) root.TeamPlanUI.autoSync();
      ctx.save();
      ctx.toast('Plan updated from today. Logged sessions stay.');
      return ctx.go('plan', 'team:' + tp.id);
    }
    if (target && target.startsWith('p:')) {
      // Re-take for an athlete's own program: rebuild upcoming, untouched sessions from today.
      const cur = (st().programs || []).find((p) => p.id === target.slice(2));
      if (!cur) return;
      const keep = { id: cur.id, ownerId: cur.ownerId, createdAt: cur.createdAt };
      Object.keys(cur).forEach((k) => delete cur[k]);
      Object.assign(cur, P().normalizeProgram({ ...prog, ...keep }), keep);
      const me = ctx.me();
      const t = today();
      const untouched = (x) => x.programId === cur.id && x.athleteId === me.id && x.status === 'assigned' && x.date >= t && !x.startedAt && !Object.keys(x.progress || {}).length;
      const had = st().assignments.some(untouched);
      st().assignments = st().assignments.filter((x) => !untouched(x));
      if (had) st().assignments.push(...P().expandProgram(cur, t, [me.id], { coachNote: 'Self-programmed', assignedBy: 'athlete' }));
      ctx.save();
      ctx.toast(had ? 'Your plan is rebuilt from today. Logged sessions stay.' : 'Program updated');
      return ctx.go('plan', 'program:' + cur.id);
    }
    if (coach() && ans.who !== 'me') {
      if (!root.TeamPlanUI) return;
      const plan = await root.TeamPlanUI.create(prog, { libraryId: 'survey', name: prog.name });
      if (plan && ans.who === 'group' && ans.group) {
        plan.audience = { all: false, groups: [ans.group], athleteIds: [] };
        root.TeamPlanUI.autoSync();
        ctx.save();
        ctx.render();
      }
      return;
    }
    root.ProgramUI.openPreview(prog);
  }

  // ---------- athlete cards ----------

  // On the athlete's plan page: the team plan's three quick questions (idea 22) and recent change notes (idea 9).
  function athleteCards() {
    if (!T() || coach()) return '';
    const me = ctx.me();
    const t = today();
    const out = [];
    for (const p of st().teamPlans || []) {
      if (p.status !== 'active' || !p.options || !p.options.miniSurvey) continue;
      const tp = T().normalizeTeamPlan(p);
      if (!T().members(st(), tp).some((m) => m.athleteId === me.id)) continue;
      if ((st().planAnswers || []).some((x) => x.planId === p.id && x.athleteId === me.id && x.kind === 'mini')) continue;
      const draft = miniDraft[p.id] || {};
      out.push(`<section class="card span-12 mini-survey"><div class="card-head"><h3>3 quick questions for “${esc(p.name)}”</h3></div>
        <p class="muted small" style="margin-top:0">${esc(ctx.coachName())} will fit your copy of the team plan to your answers.</p>
        ${SV().MINI.map((q) => `<div style="margin:.4rem 0"><div class="small"><strong>${esc(q.q)}</strong></div><div class="chip-row">${Object.entries(q.options || Object.fromEntries(SV().AREAS.map((k) => [k, C.BODY_AREA_LABEL[k]]))).map(([v, l]) => {
          const on = q.multi ? (draft[q.id] || []).includes(v) : draft[q.id] === v;
          return `<button type="button" class="chip-toggle" data-pl-mini="${p.id}" data-q="${q.id}" data-v="${esc(v)}" data-multi="${q.multi ? 1 : 0}" aria-pressed="${on}">${esc(l)}</button>`;
        }).join('')}</div></div>`).join('')}
        <div class="row"><button class="btn btn-primary btn-sm" data-pl="mini-save" data-id="${p.id}">Send answers</button><span class="muted small">Nothing sore? Leave the last one empty.</span></div></section>`);
    }
    const notes = T().notesFor(st(), me.id, t);
    if (notes.length) out.push(`<section class="card span-12"><div class="card-head"><h3>Plan updates</h3></div><ul class="list">${notes.map((n) => `<li><strong>${esc(n.plan.name)}</strong> <span class="muted small">${new Date(n.change.at).toLocaleDateString([], { month: 'short', day: 'numeric' })}</span><div class="small">${esc([n.change.note, ...n.change.text].filter(Boolean).join(' · '))}</div></li>`).join('')}</ul></section>`);
    return out.join('');
  }
  const miniDraft = {};

  // ---------- events ----------

  async function onClick(e) {
    const mini = e.target.closest('[data-pl-mini]');
    if (mini) {
      const d = (miniDraft[mini.dataset.plMini] = miniDraft[mini.dataset.plMini] || {});
      const k = mini.dataset.q;
      if (mini.dataset.multi === '1') {
        const s = new Set(d[k] || []);
        s.has(mini.dataset.v) ? s.delete(mini.dataset.v) : s.add(mini.dataset.v);
        d[k] = [...s];
      } else d[k] = mini.dataset.v;
      return ctx.render();
    }
    const sv = e.target.closest('[data-pl-sv]');
    if (sv && ans) {
      const k = sv.dataset.plSv;
      const v = sv.dataset.v;
      const multi = Number(sv.dataset.multi);
      if (k === 'group') ans.group = v;
      else if (multi) {
        const cur = ans[k] || [];
        ans[k] = cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v].slice(-multi);
      } else ans[k] = ['days', 'minutes'].includes(k) ? Number(v) : v;
      surveyOpts = null;
      return rerenderKeep();
    }
    const el = e.target.closest('[data-pl]');
    if (!el || !L()) return;
    switch (el.dataset.pl) {
      case 'filters':
        showFilters = !showFilters;
        return ctx.render();
      case 'clear':
        f = { q: '', emphases: [], phase: '', days: '', maxMinutes: '', weeks: '', level: '', age: '', kit: '', audience: '', favorites: false, folder: '' };
        return ctx.render();
      case 'em':
        f.emphases = f.emphases.includes(el.dataset.k) ? f.emphases.filter((x) => x !== el.dataset.k) : [...f.emphases, el.dataset.k];
        return rerenderKeep();
      case 'fav': {
        const id = el.dataset.id;
        const mine = (st().planLibrary || []).find((x) => x.id === id);
        if (mine) mine.favorite = !mine.favorite;
        else {
          const favs = new Set((st().team.planFavorites || []).map(String));
          favs.has(id) ? favs.delete(id) : favs.add(id);
          st().team.planFavorites = [...favs].slice(0, 100);
        }
        ctx.save();
        return rerenderKeep();
      }
      case 'cmp-clear':
        compare = [];
        return ctx.render();
      case 'mix-add':
        mix.emphases.push({ key: Object.keys(L().EMPHASES).find((k) => !mix.emphases.some((x) => x.key === k)), share: 20 });
        return rerenderKeep();
      case 'mix-del':
        mix.emphases.splice(Number(el.dataset.i), 1);
        return rerenderKeep();
      case 'mix-go':
        tweak = null;
        return ctx.go('plan', 'plan-entry:mix');
      case 'tw-add':
        tweak.emphases.push({ key: Object.keys(L().EMPHASES).find((k) => !tweak.emphases.some((x) => x.key === k)), share: 20 });
        return rerenderKeep();
      case 'tw-del':
        tweak.emphases.splice(Number(el.dataset.i), 1);
        return rerenderKeep();
      case 'reset':
        tweak = null;
        return rerenderKeep();
      case 'team':
      case 'start':
      case 'edit': {
        const e2 = entryOf(el.dataset.id);
        if (!e2) return;
        const p = currentProgram(e2);
        if (el.dataset.pl === 'team') return root.TeamPlanUI && root.TeamPlanUI.create(p, { libraryId: e2.builtIn ? e2.id : '' });
        return root.ProgramUI.openPreview(p);
      }
      case 'save-mine': {
        const e2 = entryOf(el.dataset.id);
        if (!e2) return;
        const name = e2.builtIn ? await root.Dialogs.prompt('Name your version', { title: 'Save as my version', value: `${e2.name} (my version)`, required: true, ok: 'Save' }) : e2.name;
        if (!name) return;
        const folder = e2.builtIn ? await root.Dialogs.prompt('Folder (optional), e.g. Summer or Varsity', { title: 'Folder', value: e2.folder || '', ok: 'Save' }) : e2.folder;
        const lib = (st().planLibrary = st().planLibrary || []);
        const rec = L().normalizeEntry({ ...e2, ...tweak, emphases: L().normalizeShares(tweak.emphases), id: e2.builtIn ? undefined : e2.id, name, folder: folder || '', basedOn: e2.builtIn ? e2.id : e2.basedOn, ownerId: coach() ? null : ctx.me().id, by: coach() ? ctx.coachName() : ctx.athleteName(ctx.me()), programId: '' });
        const i = lib.findIndex((x) => x.id === rec.id);
        if (i >= 0) lib[i] = rec;
        else lib.push(rec);
        ctx.save();
        ctx.toast(coach() ? 'Saved to your team’s plan library' : 'Saved to your plans');
        tweak = null;
        return ctx.go('plan', 'plan-entry:' + rec.id);
      }
      case 'del-mine': {
        if (!(await root.Dialogs.confirm('Delete this plan from your library? Team plans already using it stay.', { title: 'Delete plan', ok: 'Delete', danger: true }))) return;
        st().planLibrary = (st().planLibrary || []).filter((x) => x.id !== el.dataset.id);
        ctx.save();
        return ctx.go('plan', 'plans');
      }
      case 'sv-go': {
        const btn = el;
        btn.disabled = true;
        btn.textContent = 'Building…';
        await new Promise((r) => setTimeout(r, 30));
        const w = who();
        surveyOpts = SV().options(ans, today()).map((o) => ({ ...o, program: SV().buildOption(o, ans, today(), { ...w, sport: ans.sport, ownerId: w.ownerId }) }));
        saveProfile();
        ctx.save();
        rerenderKeep();
        const box = $('#sv-options');
        if (box) box.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
      case 'sv-use':
        return useOption(Number(el.dataset.i));
      case 'sv-edit': {
        const o = surveyOpts && surveyOpts[Number(el.dataset.i)];
        if (o) saveProfile(), root.ProgramUI.openPreview(o.program);
        return;
      }
      case 'mini-save': {
        const id = el.dataset.id;
        const d = miniDraft[id] || {};
        if (!d.experience || !d.equipment) return ctx.toast('Answer the first two questions');
        const me = ctx.me();
        const rec = T().normalizeAnswer({ id: `mini:${id}:${me.id}`, athleteId: me.id, planId: id, kind: 'mini', experience: d.experience, equipment: d.equipment, areas: d.areas || [] });
        st().planAnswers = (st().planAnswers || []).filter((x) => x.id !== rec.id).concat(rec);
        ctx.save();
        ctx.toast('Thanks! Your coach’s plan will fit your answers.');
        return ctx.render();
      }
    }
  }

  function currentProgram(e) {
    const over = {};
    if (tweak && tweak.id === e.id) {
      for (const k of ['days', 'minutes', 'weeks', 'kit', 'level']) if (tweak[k] !== e[k]) over[k] = tweak[k];
      if (JSON.stringify(L().normalizeShares(tweak.emphases)) !== JSON.stringify(e.emphases)) over.emphases = L().normalizeShares(tweak.emphases);
    }
    const p = built(e, over);
    p.id = C.uid();
    p.createdAt = Date.now();
    return p;
  }

  function rerenderKeep() {
    const y = window.scrollY;
    ctx.render();
    window.scrollTo(0, y);
  }

  let qTimer = null;
  function onChange(e) {
    const t = e.target;
    if (!t.closest || !L()) return;
    if (t.matches('[data-pl-f]')) {
      const k = t.dataset.plF;
      if (k === 'q') {
        f.q = t.value;
        clearTimeout(qTimer);
        qTimer = setTimeout(() => {
          rerenderKeep();
          const s = $('[data-pl-f="q"]');
          if (s) (s.focus(), s.setSelectionRange(s.value.length, s.value.length));
        }, 250);
        return;
      }
      if (e.type !== 'change') return;
      f[k] = t.type === 'checkbox' ? t.checked : t.value;
      return rerenderKeep();
    }
    if (t.matches('[data-pl]') && t.dataset.pl === 'cmp' && e.type === 'change') {
      const id = t.dataset.id;
      compare = t.checked ? [...compare.filter((x) => x !== id), id].slice(-2) : compare.filter((x) => x !== id);
      return rerenderKeep();
    }
    if (t.matches('[data-pl-mix]')) {
      const k = t.dataset.plMix;
      if (k === 'share' && e.type === 'input') {
        mix.emphases[Number(t.dataset.i)].share = Number(t.value);
        t.nextElementSibling.textContent = t.value + '%';
        return;
      }
      if (e.type !== 'change') return;
      if (k === 'key') mix.emphases[Number(t.dataset.i)].key = t.value;
      else if (k === 'share') mix.emphases[Number(t.dataset.i)].share = Number(t.value);
      else mix[k] = ['days', 'minutes', 'weeks'].includes(k) ? Number(t.value) : t.value;
      return rerenderKeep();
    }
    if (t.matches('[data-pl-tw]') && tweak) {
      const k = t.dataset.plTw;
      if (k === 'share' && e.type === 'input') {
        tweak.emphases[Number(t.dataset.i)].share = Number(t.value);
        t.nextElementSibling.textContent = t.value + '%';
        return;
      }
      if (e.type !== 'change') return;
      if (k === 'key') tweak.emphases[Number(t.dataset.i)].key = t.value;
      else if (k === 'share') tweak.emphases[Number(t.dataset.i)].share = Number(t.value);
      else tweak[k] = ['days', 'minutes', 'weeks'].includes(k) ? Number(t.value) : t.value;
      return rerenderKeep();
    }
    if (t.matches('[data-pl-sv-sel]') && ans && e.type === 'change') {
      ans[t.dataset.plSvSel] = t.value;
      surveyOpts = null;
      return rerenderKeep();
    }
  }

  function init(c) {
    ctx = c;
    C = c.C;
    document.addEventListener('click', onClick);
    document.addEventListener('change', onChange);
    document.addEventListener('input', onChange);
  }

  root.PlanLibUI = { init, view, athleteCards };
})(window);
