/*
 * Sports-science screens: personal normal ranges, imported performance data (HRV, jumps, GPS,
 * bar speed), age band and growth tracking, CSV import, and the evidence behind exercises and scores.
 * Logic lives in science.js, importer.js and evidence.js.
 */
(function (root) {
  'use strict';

  let ctx = null;
  let C = null;
  let Sc = null;
  let E = null;
  let Imp = null;
  let pending = null; // parsed CSV awaiting confirmation
  const $ = (sel, el = document) => el.querySelector(sel);
  const esc = (s) => ctx.esc(s);
  const today = () => C.toISODate(new Date());
  const imperial = () => ctx.units() === 'imperial';
  const coach = () => ctx.role() === 'coach';
  const dlg = (html, o = {}) => Dialogs.html(html, { wide: true, ...o });

  // ---------- evidence ----------

  const gradeChip = (g) => (g && E.GRADES[g] ? `<span class="ev-grade ev-${g}" title="${esc(E.GRADES[g].desc)}">${g} · ${esc(E.GRADES[g].label)}</span>` : '');
  const SR = () => root.ScienceReview;
  // Review badge for a claim id ("Not yet reviewed", "Approved by …").
  function reviewBadge(id, updated) {
    if (!SR()) return '';
    const s = SR().statusOf(ctx.state(), { id, updated }, today());
    const cls = s.stale ? 'warn' : s.status === 'approved' ? 'good' : s.status === 'reviewed' ? 'cyan' : s.status === 'disputed' ? 'bad' : 'muted';
    const who = s.review && s.review.by ? ` by ${s.review.by}${s.review.cred ? ` (${s.review.cred})` : ''}` : '';
    return `<span class="ev-review ev-review-${cls}" title="${esc(s.label + who + (s.review ? ` on ${s.review.date}` : ''))}">${esc(s.stale ? 'Needs re-review' : s.label)}${s.status !== 'draft' && who ? esc(who) : ''}</span>`;
  }

  function refsList(refs) {
    return `<ul class="ev-refs">${refs.map((r) => `<li><strong>${r.link ? `<a href="${esc(r.link)}" target="_blank" rel="noopener">${esc(r.cite)}</a>` : esc(r.cite)}</strong>${r.source ? ` <span class="muted">· ${esc(r.source)}${r.kind ? ` · ${esc(r.kind)}` : ''}</span>` : ''}${r.finding ? `<div>${esc(r.finding)}</div>` : ''}</li>`).join('')}</ul>`;
  }

  // Collapsible "The science" block for the why dialogs.
  function scienceSection(keys) {
    const rules = keys.map((k) => E.forRule(k)).filter(Boolean);
    if (!rules.length) return '';
    return `<details class="ev-details"><summary>🔬 The science behind this</summary>
      ${rules.map((r) => `<div class="ev-rule"><div class="row" style="gap:.5rem;flex-wrap:wrap"><strong>${esc(r.label)}</strong>${gradeChip(r.grade)}${reviewBadge('rule.' + r.key, r.updated)}</div>${refsList(r.refs)}</div>`).join('')}
      <p class="hint">Evidence grades: A = meta-analyses or several trials, B = trials or cohorts, C = expert consensus, P = coaching practice. Summaries, not medical advice.</p></details>`;
  }

  function evidenceChip(name) {
    const ev = E.forExercise(name);
    return ev ? `<button type="button" class="ev-chip ev-${ev.grade}" data-sci="evidence" data-name="${esc(ev.name)}" title="Research: ${esc(ev.gradeInfo.label)}" aria-label="Research behind ${esc(ev.name)}">🔬 ${ev.grade}</button>` : '';
  }

  // The athlete this screen is about (a coach looking at the team gets no sport-specific line).
  const sportCtx = () => {
    try {
      const a = coach() ? null : ctx.me();
      return a && a.sport ? { sport: a.sport, position: a.position, label: (root.Core && root.Core.SPORT_INFO[a.sport] ? root.Core.SPORT_INFO[a.sport].label : a.sport) } : null;
    } catch {
      return null;
    }
  };
  const relChip = (r) => (r ? `<span class="rel-chip rel-${r.level}">${esc(r.label)}</span>` : '');
  const youthChip = (ev) => (ev.youth ? '<span class="chip small" title="At least one study behind this included teenage athletes">Studied in teens</span>' : '');

  function gradesRows(ev) {
    const sc = sportCtx();
    const rel = sc && root.Relevance ? root.Relevance.forSport(ev.name, sc.sport, sc.position) : null;
    return `<div class="ev-grades">
        <div class="ev-grade-row"><span class="ev-grade-k">Builds what it says</span>${gradeChip(ev.grade)}<span class="muted small">${esc(ev.quality)}</span></div>
        ${ev.transfer ? `<div class="ev-grade-row"><span class="ev-grade-k">Carries over to sport</span>${gradeChip(ev.transfer.grade)}<span class="muted small">${esc(ev.transfer.note)}</span></div>` : ''}
        ${rel ? `<div class="ev-grade-row"><span class="ev-grade-k">For ${esc(sc.label)}</span>${relChip(rel)}<span class="muted small">${esc(rel.why)}</span></div>` : ''}
      </div>`;
  }

  function evidenceBlock(name) {
    const ev = E.forExercise(name);
    if (!ev) return '';
    return `<div class="ev-block"><div class="row" style="gap:.5rem;flex-wrap:wrap"><h3 style="margin:0">🔬 Research</h3>${reviewBadge(ev.id, ev.updated)}${youthChip(ev)}</div>${gradesRows(ev)}${ev.family ? `<p class="muted small" style="margin:.3rem 0">Evidence for ${esc(ev.family.toLowerCase())}</p>` : ''}${refsList(ev.refs)}</div>`;
  }

  function openEvidence(name) {
    const ev = E.forExercise(name);
    if (!ev) return;
    const table = root.Relevance ? root.Relevance.table(ev.name) : [];
    return dlg(`<div class="eyebrow">Research</div><h2 id="app-dialog-title">${esc(ev.name)}</h2>
      <div class="row" style="gap:.5rem;margin:.3rem 0 .4rem;flex-wrap:wrap">${reviewBadge(ev.id, ev.updated)}${youthChip(ev)}</div>
      ${gradesRows(ev)}
      ${ev.family ? `<p class="small muted">No study tested this exact exercise, so this is the evidence for its family: <strong>${esc(ev.family)}</strong>.</p>` : ''}
      <h3 class="why-sub">What it builds</h3>
      ${refsList(ev.refs)}
      ${ev.transfer && ev.transfer.refs.length ? `<h3 class="why-sub">Carryover to sport</h3>${refsList(ev.transfer.refs.map((r) => ({ ...r, finding: '' })))}` : ''}
      ${table.length ? `<details class="ev-details"><summary>How much it matters, sport by sport</summary><ul class="rel-table">${table.map((t) => `<li><span>${esc(t.label)}</span>${relChip({ level: t.level, label: root.Relevance.LEVELS[t.level] })}</li>`).join('')}</ul></details>` : ''}
      <p class="hint">How grades work: A = two or more meta-analyses, systematic reviews or position stands agree. B = at least one randomised trial, cohort or systematic review. C = reviews or lab studies with few trials. P = coaching practice. Only peer-reviewed research counts, every paper has a DOI or PubMed ID, and each one is checked automatically on every update. Links open the paper.</p>
      <div class="dialog-actions"><button type="button" class="btn btn-ghost" data-sci="library">Evidence library</button><button type="button" class="btn btn-primary" data-dlg-cancel>Got it</button></div>`);
  }

  const AREA_LABEL = { program: 'Programming rules', warmup: 'Warm-ups', sport: 'Sport rules', scores: 'Scores and monitoring', camera: 'Camera measures', health: 'Health and return to sport' };
  let libTab = 'exercises';
  let libQuery = '';
  function libraryHtml() {
    const cov = E.coverage();
    const pct = (n) => Math.round((100 * n) / Math.max(1, cov.total));
    const C0 = ctx.C;
    const q = libQuery.trim().toLowerCase();
    let body = '';
    if (libTab === 'exercises') {
      const list = C0.EXERCISE_LIBRARY.filter((x) => !q || x.name.toLowerCase().includes(q)).slice(0, 80).map((x) => ({ x, ev: E.forExercise(x.name) }));
      body = `<label class="sr-only" for="ev-search">Search exercises</label><input id="ev-search" type="search" data-sci-search placeholder="Search ${cov.total} exercises" value="${esc(libQuery)}" style="width:100%;margin:.4rem 0" />
        ${list.map(({ x, ev }) => `<details class="ev-details"><summary>${esc(x.name)} ${gradeChip(ev.grade)} <span class="muted small">${esc(ev.family || ev.quality)}</span></summary>${refsList(ev.refs)}</details>`).join('') || '<p class="muted">No exercise matches.</p>'}
        ${!q && cov.total > 80 ? '<p class="hint">Showing 80. Search to find the rest.</p>' : ''}`;
    } else if (libTab === 'rules') {
      const byArea = {};
      for (const k of Object.keys(E.RULES)) (byArea[E.RULES[k].area] = byArea[E.RULES[k].area] || []).push(E.forRule(k));
      body = Object.entries(AREA_LABEL).filter(([a]) => byArea[a]).map(([a, l]) => `<h3 class="why-sub">${esc(l)}</h3>${byArea[a].filter((r) => !q || r.label.toLowerCase().includes(q)).map((r) => `<details class="ev-details"><summary>${esc(r.label)} ${gradeChip(r.grade)} ${reviewBadge('rule.' + r.key, r.updated)}</summary>${refsList(r.refs)}${r.changes.length ? `<p class="small muted">Changes: ${r.changes.map((c) => `${esc(c.date)} ${esc(c.what)}`).join('; ')}</p>` : ''}</details>`).join('')}`).join('')
        + `<details class="ev-details"><summary>${esc(E.PROGRAMMES.warmup.label)} ${gradeChip(E.PROGRAMMES.warmup.grade)}</summary>${refsList(E.PROGRAMMES.warmup.refs)}</details>`;
    } else {
      const S = root.Sources;
      const ids = E.sourceIds().sort((a, b) => S.short(a).localeCompare(S.short(b)));
      body = `<p class="small muted">${ids.length} sources. Each DOI and PubMed ID is checked against Crossref and PubMed automatically whenever the app changes.</p><ul class="ev-refs">${ids.map((id) => {
        const s = S.SOURCES[id];
        const l = S.link(id);
        return `<li><strong>${l ? `<a href="${esc(l)}" target="_blank" rel="noopener">${esc(S.short(id))}</a>` : esc(S.short(id))}</strong> <span class="muted">· ${esc(s.journal)} · ${esc(S.KIND_LABEL[s.kind] || '')}</span><div>${esc(s.title)}</div></li>`;
      }).join('')}</ul>`;
    }
    return `<div class="eyebrow">Evidence library</div><h2 id="app-dialog-title">The science behind Motiq</h2>
      <p class="muted" style="margin-top:.2rem">Where the scores, warnings and exercise choices come from. Every one of the ${cov.total} exercises has a graded source.</p>
      <div class="ev-coverage" role="img" aria-label="${pct(cov.A)}% grade A, ${pct(cov.B)}% B, ${pct(cov.C)}% C, ${pct(cov.P)}% coaching practice">${['A', 'B', 'C', 'P'].map((g) => `<span class="ev-bar ev-${g}" style="flex:${cov[g]}"></span>`).join('')}</div>
      <div class="row small" style="gap:.6rem;flex-wrap:wrap;margin:.3rem 0 .6rem">${['A', 'B', 'C', 'P'].map((g) => `${gradeChip(g)} <span class="muted">${cov[g]}</span>`).join(' ')}</div>
      <div class="segmented small-seg" role="tablist">${[['exercises', 'Exercises'], ['rules', 'Rules'], ['sources', 'Sources']].map(([k, l]) => `<button type="button" role="tab" data-sci="lib-tab" data-tab="${k}" aria-pressed="${libTab === k}">${l}</button>`).join('')}</div>
      <div data-lib-body>${body}</div>
      <p class="hint">Summaries, not medical advice. Each exercise has two grades: whether it builds what it says, and how well that carries over to sport. A = two or more meta-analyses, systematic reviews or position stands agree; B = at least one trial, cohort or systematic review; C = reviews or lab studies; P = coaching practice (said plainly instead of borrowing a citation).</p>
      <div class="dialog-actions">${coach() && root.ScienceReviewUI ? '<button type="button" class="btn btn-ghost" data-sci="review">Science review</button>' : ''}${root.ScienceReviewUI ? '<button type="button" class="btn btn-ghost" data-sci="our-science">How we check it</button>' : ''}<button type="button" class="btn btn-primary" data-dlg-cancel>Close</button></div>`;
  }
  function redrawLibrary() {
    const el = Dialogs.el && Dialogs.el();
    const box = el && el.querySelector('.app-dialog');
    if (box) box.innerHTML = libraryHtml();
  }
  function openLibrary() {
    return dlg(libraryHtml());
  }

  // ---------- personal baselines ----------

  const fmt = (b, v) => (v == null ? '—' : `${(+v).toFixed(b.digits)}${b.unit && !b.unit.startsWith('/') ? ' ' + b.unit : b.unit || ''}`);

  function baselineRows(a) {
    return Sc.baselines(a, today());
  }

  function rangeBar(b) {
    if (b.status === 'building') return `<div class="nr-bar building"><span>building · ${b.n}/5 days</span></div>`;
    // Map z from -3..3 onto the bar; the shaded middle third is the normal range (±1 SD).
    const pos = Math.max(2, Math.min(98, ((b.z + 3) / 6) * 100));
    return `<div class="nr-bar"><i class="nr-band"></i><b class="nr-dot ${b.status}" style="left:${pos}%"></b></div>`;
  }

  function baselineCard(a, { span = 'span-6' } = {}) {
    const rows = baselineRows(a);
    const label = { normal: 'Normal', better: 'Above normal', worse: 'Below normal' };
    const pill = (b) => (b.status === 'building' ? '' : `<span class="pill ${b.status === 'worse' ? 'warn' : b.status === 'better' ? 'good' : ''}">${b.status === 'worse' && !b.higher ? 'Higher than usual' : b.status === 'better' && !b.higher ? 'Lower than usual' : label[b.status]}</span>`);
    return `<section class="card ${span} nr-card"><div class="card-head"><h3>📏 Your normal ranges</h3><button class="btn btn-sm btn-ghost" data-sci="science" data-keys="baseline,hrv,wellness">Why?</button></div>
      <p class="muted small" style="margin:-.2rem 0 .6rem">Today compared with ${coach() ? 'their' : 'your'} own last 28 days, not anyone else’s. The shaded zone is ${coach() ? 'their' : 'your'} normal.</p>
      ${rows.length ? `<ul class="nr-list">${rows.map((b) => `<li><div class="nr-main"><strong>${esc(b.label)}</strong><span class="muted small">${fmt(b, b.value)}${b.status !== 'building' ? ` · normal ${fmt(b, b.low)}–${fmt(b, b.high).replace(/ \D+$/, '')}` : ''}</span></div>${pill(b)}${rangeBar(b)}</li>`).join('')}</ul>` : `<p class="muted" style="margin:0">Check in daily (or import device data) for a week and ${coach() ? 'their' : 'your'} normal ranges appear here.</p>`}
    </section>`;
  }

  // Rows for the readiness "why" dialog.
  function baselineWhy(a) {
    const rows = baselineRows(a).filter((b) => b.status !== 'building' && b.key !== 'readiness');
    if (!rows.length) return '';
    return `<h3 class="why-sub">Compared with your normal</h3><ul class="why-list">${rows
      .map((b) => `<li class="why-row tone-${b.status === 'worse' ? 'warn' : 'good'}"><div class="why-main"><strong>${esc(b.label)}</strong><span class="muted small">normal ${fmt(b, b.low)} – ${fmt(b, b.high)}</span></div><div class="why-val">${fmt(b, b.value)}</div></li>`)
      .join('')}</ul>`;
  }

  // ---------- performance data ----------

  function sparkBand(points, { low, high } = {}) {
    if (points.length < 2) return '';
    const W = 260, H = 54;
    const vals = points.map((p) => p.value).concat(low != null ? [low, high] : []);
    const min = Math.min(...vals) * 0.97, max = Math.max(...vals) * 1.03;
    const x = (i) => (i / (points.length - 1)) * W;
    const y = (v) => H - ((v - min) / (max - min || 1)) * H;
    const band = low != null ? `<rect x="0" y="${y(high)}" width="${W}" height="${Math.max(1, y(low) - y(high))}" class="spark-band"/>` : '';
    return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${band}<polyline points="${points.map((p, i) => `${x(i)},${y(p.value)}`).join(' ')}" class="spark-line"/><circle cx="${x(points.length - 1)}" cy="${y(points[points.length - 1].value)}" r="3" class="spark-dot"/></svg>`;
  }

  function performanceCard(a, { span = 'span-6' } = {}) {
    const t = today();
    const bl = Object.fromEntries(Sc.baselines(a, t).map((b) => [b.key, b]));
    const recent = (key) => Sc.series(a, key).filter((p) => C.daysBetween(p.date, t) < 28);
    const hrv = recent('hrv');
    const cmj = recent('cmj');
    const gps = Sc.gpsWeek(a, t);
    const vbt = Sc.vbtExercises(a).map((ex) => Sc.vbtProfile(a, ex, t)).filter(Boolean);
    const blocks = [];
    if (hrv.length >= 2) blocks.push(`<div class="pf-block"><div class="pf-head"><strong>HRV</strong><span class="muted small">${hrv[hrv.length - 1].value} ms${bl.hrv && bl.hrv.status !== 'building' ? ` · normal ${Math.round(bl.hrv.low)}–${Math.round(bl.hrv.high)}` : ''}</span></div>${sparkBand(hrv, bl.hrv && bl.hrv.low ? bl.hrv : {})}</div>`);
    if (cmj.length >= 2) blocks.push(`<div class="pf-block"><div class="pf-head"><strong>Jump height (CMJ)</strong><span class="muted small">${imperial() ? (cmj[cmj.length - 1].value / 2.54).toFixed(1) + ' in' : cmj[cmj.length - 1].value.toFixed(1) + ' cm'}${bl.cmj && bl.cmj.z != null ? ` · ${bl.cmj.z <= -1 ? '⚠️ below normal' : 'normal'}` : ''}</span></div>${sparkBand(cmj, bl.cmj && bl.cmj.low ? bl.cmj : {})}</div>`);
    if (gps) {
      const dist = (m) => (imperial() ? `${Math.round(m * 1.09361).toLocaleString()} yd` : `${Math.round(m).toLocaleString()} m`);
      const row = (label, k, f = dist) => (gps[k].week || gps[k].prev ? `<tr><td>${label}</td><td>${f(gps[k].week)}</td><td class="${gps[k].change >= 50 ? 'bad-t' : gps[k].change >= 30 ? 'warn-t' : ''}">${gps[k].change == null ? '—' : (gps[k].change > 0 ? '+' : '') + gps[k].change + '%'}</td></tr>` : '');
      blocks.push(`<div class="pf-block"><div class="pf-head"><strong>GPS · last 7 days</strong><span class="muted small">vs the week before</span></div><table class="pf-table"><tbody>${row('Total distance', 'gps_total')}${row('High-speed running', 'gps_hsr')}${row('Sprint distance', 'gps_sprint')}${row('Accelerations', 'gps_accel', (n) => n)}${row('Player load', 'player_load', (n) => n)}</tbody></table></div>`);
    }
    if (vbt.length) {
      const w = (kg) => (imperial() ? `${Math.round(kg / 0.45359237)} lb` : `${kg} kg`);
      blocks.push(`<div class="pf-block"><div class="pf-head"><strong>Bar speed · estimated max</strong><button class="btn btn-sm btn-ghost" data-sci="science" data-keys="vbt">Why?</button></div>
        <ul class="pf-vbt">${vbt.map((p) => `<li><span>${esc(p.exercise)}</span><span>${p.e1rm ? `<strong>${w(p.e1rm)}</strong> <span class="muted small">from ${p.points.length} loads · fit ${p.r2}</span>` : `<span class="muted small">need a cleaner profile (fit ${p.r2})</span>`}</span></li>`).join('')}</ul></div>`);
    }
    return `<section class="card ${span} pf-card"><div class="card-head"><h3>📡 Performance data</h3>${coach() ? '' : '<button class="btn btn-sm" data-sci="import">Import</button>'}</div>
      ${blocks.length ? blocks.join('') : `<p class="muted" style="margin:0 0 .6rem">Bring in HRV and sleep from a wearable, jump tests from a force plate or app, GPS from a vest, or bar speed from a velocity device, all via CSV.</p>${coach() ? '' : '<button class="btn btn-primary" data-sci="import">Import data</button>'}`}
    </section>`;
  }

  // ---------- age band & growth ----------

  function ageCard(a, { span = 'span-6', force = false } = {}) {
    const t = today();
    const band = Sc.ageBand(a, t);
    const mat = Sc.maturity(a, t);
    if (!band) return force ? `<section class="card ${span}"><div class="card-head"><h3>🎂 Age-based guidance</h3></div><p class="muted" style="margin:0 0 .6rem">Add a date of birth to get guidance for ${coach() ? 'their' : 'your'} age group (youth growth tracking, masters recovery).</p>${coach() ? '' : '<button class="btn btn-sm" data-tab-link="settings">Add date of birth</button>'}</section>` : '';
    if (band.key === 'adult' && !force) return '';
    const h = (cm) => (imperial() ? `${(cm / 2.54).toFixed(1)} in` : `${cm} cm`);
    const matHTML = mat
      ? `<div class="mat-box mat-${mat.status || 'unknown'}">
          <div class="row" style="gap:.5rem"><strong>Growth & maturity</strong>${mat.status ? `<span class="pill ${mat.status === 'circa' ? 'warn' : 'good'}">${{ pre: 'Before growth spurt', circa: 'In growth spurt', post: 'Past growth spurt' }[mat.status]}</span>` : ''}<div class="spacer"></div><button class="btn btn-sm btn-ghost" data-sci="science" data-keys="maturity">Why?</button></div>
          ${mat.status ? `<p style="margin:.4rem 0">${esc(Sc.MATURITY_TEXT[mat.status])}</p><p class="muted small" style="margin:0">${mat.offset != null ? `Peak growth age ≈ ${mat.aphv} (${mat.offset > 0 ? '+' : ''}${mat.offset} years from it).` : ''}${mat.velocity != null ? ` Growing ${mat.velocity} cm/year.` : ''}</p>` : `<p class="muted small" style="margin:.4rem 0">Add ${mat.missing.join(', ')} to estimate where ${coach() ? 'they are' : 'you are'} in the growth spurt.</p>`}
          <form class="growth-form row" data-sci-form="growth" data-athlete="${a.id}">
            <label>Height (${imperial() ? 'in' : 'cm'})<input name="height" type="number" step="0.1" min="30" required></label>
            <label>Sitting height (${imperial() ? 'in' : 'cm'})<input name="sitting" type="number" step="0.1" min="15"></label>
            <label>Weight (${imperial() ? 'lb' : 'kg'})<input name="weight" type="number" step="0.1" min="10"></label>
            <button class="btn btn-sm" type="submit">Log</button>
          </form>
          ${(a.growth || []).length ? `<p class="muted small" style="margin:.3rem 0 0">Last measured ${esc(ctx.fmtDate(a.growth[a.growth.length - 1].date))}: ${h(a.growth[a.growth.length - 1].heightCm)}. Measure every 3 months.</p>` : ''}
          ${!a.sex && !coach() ? '<p class="muted small" style="margin:.3rem 0 0">Set sex in Settings for the maturity estimate (it uses separate formulas).</p>' : ''}
        </div>`
      : '';
    return `<section class="card ${span} age-card"><div class="card-head"><h3>🎂 ${esc(band.label)}</h3><button class="btn btn-sm btn-ghost" data-sci="science" data-keys="${band.ref}">Why?</button></div>
      <ul class="age-focus">${band.focus.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>${matHTML}</section>`;
  }

  // ---------- CSV import ----------

  function importCard({ span = 'span-6', team = false } = {}) {
    return `<section class="card ${span} import-card"><div class="card-head"><h3>📥 Import ${team ? 'team ' : ''}data</h3></div>
      <p class="muted" style="margin-top:0">CSV from wearables (HRV, resting HR, sleep), force plates or jump apps (CMJ, RSI), GPS vests (distance, high-speed running, sprints, accelerations) or velocity devices (bar speed).${team ? ' Include a name column and rows go to the matching athlete.' : ''}</p>
      <div class="row"><button class="btn btn-primary" data-sci="import">Choose CSV file</button><button class="btn btn-ghost" data-sci="templates">Example formats</button></div></section>`;
  }

  function pickFile() {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.csv,text/csv,text/plain';
    inp.addEventListener('change', async () => {
      const f = inp.files[0];
      if (f) previewImport(await f.text(), f.name);
    });
    inp.click();
  }

  function previewImport(text, name) {
    const p = Imp.parse(text);
    if (p.error) return ctx.toast(p.error);
    const st = ctx.state();
    const names = [...new Set(p.rows.map((r) => r.athlete).filter(Boolean))];
    const matched = names.map((n) => [n, Imp.matchAthlete(st, n)]);
    pending = p;
    const target = coach() ? null : ctx.me();
    const kindLabel = { recovery: '💤 HRV / resting HR / sleep', jumps: '🦘 Jump tests', gps: '📡 GPS', velocity: '🏋️ Bar velocity' };
    const fieldLabel = { date: 'Date', athlete: 'Name', hrv: 'HRV', rhr: 'Resting HR', sleep: 'Sleep', cmj: 'CMJ', rsi: 'RSI', gps_total: 'Distance', gps_hsr: 'HSR', gps_sprint: 'Sprint', gps_accel: 'Accels', player_load: 'Player load', duration: 'Duration', rpe: 'RPE', exercise: 'Exercise', load: 'Load', velocity: 'Velocity' };
    return dlg(`<div class="eyebrow">Import preview · ${esc(name || 'pasted data')}</div><h2 id="app-dialog-title">${p.rows.length} row${p.rows.length === 1 ? '' : 's'} ready</h2>
      <div class="chips" style="margin:.4rem 0">${p.kinds.map((k) => `<span class="chip">${kindLabel[k]}</span>`).join('')}</div>
      <h3 class="why-sub">Columns we understood</h3>
      <div class="chips">${Object.entries(p.fields).map(([k, i]) => `<span class="chip">${esc(p.headers[i])} → <strong>${fieldLabel[k]}</strong></span>`).join('')}</div>
      ${p.headers.length > Object.keys(p.fields).length ? `<p class="muted small">Ignored: ${p.headers.filter((_, i) => !Object.values(p.fields).includes(i)).map(esc).join(', ')}</p>` : ''}
      ${names.length ? `<h3 class="why-sub">Athletes</h3><ul class="why-list">${matched.map(([n, a]) => `<li class="why-row tone-${a ? 'good' : 'warn'}"><div class="why-main"><strong>${esc(n)}</strong><span class="muted small">${a ? 'matched to ' + esc(ctx.athleteName(a)) : 'no match on the roster, skipped'}</span></div></li>`).join('')}</ul>` : `<p class="muted">No name column, so everything goes to <strong>${esc(target ? ctx.athleteName(target) : 'the selected athlete')}</strong>.</p>`}
      ${p.skipped ? `<p class="muted small">${p.skipped} row${p.skipped === 1 ? '' : 's'} skipped (no date or no usable values).</p>` : ''}
      ${!names.length && coach() ? `<label>Import for <select id="imp-target">${st.athletes.map((a) => `<option value="${a.id}">${esc(ctx.athleteName(a))}</option>`).join('')}</select></label>` : ''}
      <div class="dialog-actions"><button type="button" class="btn btn-ghost" data-dlg-cancel>Cancel</button><button type="button" class="btn btn-primary" data-sci="confirm-import">Import</button></div>`);
  }

  function confirmImport() {
    if (!pending) return;
    const sel = $('#imp-target');
    const athleteId = sel ? sel.value : coach() ? null : ctx.me().id;
    const res = Imp.apply(ctx.state(), pending, { athleteId });
    pending = null;
    ctx.save();
    Dialogs.close();
    ctx.toast(`Imported ${res.metrics} data points${res.workouts ? `, ${res.workouts} GPS session${res.workouts === 1 ? '' : 's'}` : ''}${res.unmatched.length ? ` · ${res.unmatched.length} name${res.unmatched.length === 1 ? '' : 's'} not matched` : ''}`);
    ctx.render();
  }

  function showTemplates() {
    const text = Object.entries(Imp.TEMPLATES).map(([k, v]) => `# ${k}\n${v}`).join('\n');
    return Dialogs.showText(text, { title: 'Example CSV formats', intro: 'Column names are matched loosely (e.g. “RMSSD”, “HRV (ms)” and “Average HRV” all work). Dates can be 2026-10-01 or 10/01/2026. Save one block as a .csv file, or export from your device and import as is.', rows: 14 });
  }

  // ---------- events ----------

  function onClick(e) {
    const el = e.target.closest('[data-sci]');
    if (!el) return;
    switch (el.dataset.sci) {
      case 'evidence':
        return openEvidence(el.dataset.name);
      case 'library':
        return openLibrary();
      case 'lib-tab':
        libTab = el.dataset.tab;
        return redrawLibrary();
      case 'science':
        return dlg(`<div class="eyebrow">The science</div><h2 id="app-dialog-title">Why we measure this</h2>${scienceSection(el.dataset.keys.split(',')).replace('<details class="ev-details">', '<details class="ev-details" open>')}<div class="dialog-actions"><button type="button" class="btn btn-ghost" data-sci="library">Full evidence library</button><button type="button" class="btn btn-primary" data-dlg-cancel>Got it</button></div>`);
      case 'import':
        return pickFile();
      case 'templates':
        return showTemplates();
      case 'confirm-import':
        return confirmImport();
    }
  }

  function onSubmit(e) {
    const f = e.target.closest('[data-sci-form="growth"]');
    if (!f) return;
    e.preventDefault();
    const a = ctx.athleteById(f.dataset.athlete);
    if (!a) return;
    const d = Object.fromEntries(new FormData(f));
    const len = (v) => (v === '' ? null : imperial() ? Number(v) * 2.54 : Number(v));
    const kg = (v) => (v === '' ? null : imperial() ? Number(v) * 0.45359237 : Number(v));
    const prev = (a.growth || [])[a.growth.length - 1];
    a.growth = (a.growth || []).filter((g) => g.date !== today()).concat({ date: today(), heightCm: +len(d.height).toFixed(1), sittingCm: d.sitting ? +len(d.sitting).toFixed(1) : prev ? prev.sittingCm : null, weightKg: d.weight ? +kg(d.weight).toFixed(1) : null });
    ctx.save();
    ctx.toast('Growth measurement logged');
    ctx.render();
  }

  function init(c) {
    ctx = c;
    C = c.C;
    Sc = root.Science;
    E = root.Evidence;
    Imp = root.Importer;
    document.addEventListener('click', onClick);
    document.addEventListener('input', (e) => {
      if (!e.target.matches || !e.target.matches('[data-sci-search]')) return;
      libQuery = e.target.value;
      const pos = e.target.selectionStart;
      redrawLibrary();
      const inp = document.querySelector('[data-sci-search]');
      if (inp) { inp.focus(); try { inp.setSelectionRange(pos, pos); } catch (_) { /* */ } }
    });
    document.addEventListener('submit', onSubmit, true);
  }

  root.ScienceUI = { init, gradeChip, reviewBadge, refsList, scienceSection, evidenceChip, evidenceBlock, openEvidence, openLibrary, baselineCard, baselineWhy, performanceCard, ageCard, importCard, previewImport };
})(window);
