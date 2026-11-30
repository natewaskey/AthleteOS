/*
 * Coach screens for checking the science: the Science review page (status per claim, reviewer, notes, CSV export,
 * change log), reference ("golden") programs, the data a coach can add to make Motiq more accurate, and the
 * "How we check it" (Our science) page. Logic lives in science-review.js and evidence.js.
 */
(function (root) {
  'use strict';

  let ctx = null;
  const esc = (s) => ctx.esc(s);
  const today = () => ctx.C.toISODate(new Date());
  const SR = () => root.ScienceReview;
  const E = () => root.Evidence;
  const UI = () => root.ScienceUI;
  const st = () => ctx.state();
  let filter = { kind: 'all', status: 'todo', q: '' };

  function redraw(html) {
    const el = Dialogs.el && Dialogs.el();
    const box = el && el.querySelector('.app-dialog');
    if (box) box.innerHTML = html;
  }
  const open = (html) => Dialogs.html(html, { wide: true });

  function me() {
    const s = ctx.activeStaff ? ctx.activeStaff() : null;
    const C = ctx.C;
    const cert = s && (s.certs || []).find((c) => C.certStatus(c, today()).state === 'verified');
    return { name: (s && s.name) || ctx.coachName(), cred: cert ? String(C.CERTIFICATIONS[cert.type] || cert.type).split(' · ')[0] : '', head: !s || s.role === 'head' };
  }

  // ---------- Science review ----------

  function reviewHtml() {
    const sum = SR().summary(st(), today());
    const claims = E().claims();
    const q = filter.q.trim().toLowerCase();
    const rows = claims.map((c) => ({ c, s: SR().statusOf(st(), c, today()) })).filter(({ c, s }) =>
      (filter.kind === 'all' || c.kind === filter.kind)
      && (filter.status === 'all' || (filter.status === 'todo' ? s.status === 'draft' || s.stale : s.status === filter.status))
      && (!q || c.label.toLowerCase().includes(q)));
    const done = sum.reviewed + sum.approved - sum.stale;
    const kinds = Object.keys(sum.byKind);
    const who = me();
    return `<div class="eyebrow">Coach tools</div><h2 id="app-dialog-title">Science review</h2>
      <p class="muted" style="margin-top:.2rem">Every exercise, rule and number claim in Motiq, with its sources. Anyone qualified can mark a claim reviewed; the head coach approves. Unreviewed items say so in the app. Reviews expire after a year, or sooner if the claim changes.</p>
      <div class="sr-stats">
        <div><strong>${done}</strong><span>of ${sum.total} checked</span></div>
        <div><strong>${sum.approved}</strong><span>approved</span></div>
        <div><strong>${sum.stale}</strong><span>need re-review</span></div>
        <div><strong>${sum.disputed}</strong><span>disputed</span></div>
      </div>
      <div class="sr-kinds">${kinds.map((k) => `<div class="sr-kind"><span>${esc(SR().KIND_LABEL[k] || k)}</span><div class="sr-meter" role="img" aria-label="${sum.byKind[k].done} of ${sum.byKind[k].total}"><i style="width:${Math.round((100 * sum.byKind[k].done) / sum.byKind[k].total)}%"></i></div><span class="muted small">${sum.byKind[k].done}/${sum.byKind[k].total}</span></div>`).join('')}</div>
      <div class="row" style="gap:.5rem;flex-wrap:wrap;margin:.8rem 0 .4rem">
        <select data-srv-filter="kind" aria-label="Type"><option value="all">All types</option>${kinds.map((k) => `<option value="${k}" ${filter.kind === k ? 'selected' : ''}>${esc(SR().KIND_LABEL[k] || k)}</option>`).join('')}</select>
        <select data-srv-filter="status" aria-label="Status">${[['todo', 'To do'], ['all', 'Any status'], ['reviewed', 'Reviewed'], ['approved', 'Approved'], ['disputed', 'Disputed']].map(([v, l]) => `<option value="${v}" ${filter.status === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <input type="search" data-srv-filter="q" placeholder="Search" value="${esc(filter.q)}" aria-label="Search claims" style="flex:1;min-width:8rem" />
      </div>
      <p class="small muted">Reviewing as <strong>${esc(who.name)}</strong>${who.cred ? ` (${esc(who.cred)})` : ' (no verified certification on file)'}. ${rows.length} shown.</p>
      <div class="sr-list">${rows.slice(0, 60).map(({ c, s }) => `<details class="ev-details" data-claim="${esc(c.id)}"><summary>${esc(c.label)} ${UI().gradeChip(c.grade)} ${UI().reviewBadge(c.id, c.updated)}</summary>
          ${UI().refsList(c.refs.map((r) => E().expand(r)))}
          ${s.review && s.review.note ? `<p class="small"><strong>Note:</strong> ${esc(s.review.note)}</p>` : ''}
          <label class="small" style="display:block;margin-top:.5rem">Note (optional) <input data-srv-note maxlength="500" value="${esc((s.review && s.review.note) || '')}" placeholder="e.g. Agree; for HS athletes keep the lower end" style="width:100%" /></label>
          <div class="row" style="gap:.4rem;margin-top:.5rem;flex-wrap:wrap">
            <button type="button" class="btn btn-sm" data-srv="set" data-status="reviewed">Mark reviewed</button>
            ${who.head ? '<button type="button" class="btn btn-sm btn-primary" data-srv="set" data-status="approved">Approve</button>' : ''}
            <button type="button" class="btn btn-sm btn-ghost" data-srv="set" data-status="disputed">Dispute</button>
            ${s.status !== 'draft' ? '<button type="button" class="btn btn-sm btn-ghost" data-srv="set" data-status="draft">Reset</button>' : ''}
          </div></details>`).join('') || '<p class="muted">Nothing here. Change the filters to see more.</p>'}
        ${rows.length > 60 ? `<p class="hint">Showing 60 of ${rows.length}. Filter by type to see the rest.</p>` : ''}</div>
      ${changelogHtml()}
      <div class="dialog-actions"><button type="button" class="btn btn-ghost" data-srv="csv">Export for a reviewer (CSV)</button><button type="button" class="btn btn-ghost" data-srv="golden">Reference programs</button><button type="button" class="btn btn-ghost" data-srv="data">Make it more accurate</button><button type="button" class="btn btn-primary" data-dlg-cancel>Done</button></div>`;
  }

  function changelogHtml() {
    const log = SR().changelog();
    return `<details class="ev-details"><summary>Change log</summary>${log.length ? `<ul class="ev-refs">${log.slice(0, 30).map((c) => `<li><strong>${esc(c.date)}</strong> · ${esc(c.label)}<div>${esc(c.what)}${c.why ? ` <span class="muted">${esc(c.why)}</span>` : ''}</div></li>`).join('')}</ul>` : `<p class="small muted">No rule changes since the library was last checked on ${esc(E().LIBRARY_UPDATED)}. When a rule changes, it's listed here with the date, what changed and the study behind it.</p>`}</details>`;
  }

  // ---------- reference programs ----------

  function goldenHtml() {
    const list = (st().science && st().science.golden) || [];
    const progs = (st().programs || []).filter((p) => p && p.sessions && p.sessions.length);
    return `<div class="eyebrow">Coach tools</div><h2 id="app-dialog-title">Reference programs</h2>
      <p class="muted" style="margin-top:.2rem">Save programs you wrote as the reference for a sport, goal and level. Motiq builds its own program for the same athlete and shows how close it gets, so the builder is measured against your coaching.</p>
      ${list.length ? list.map((g) => {
        const r = SR().compare(g);
        return `<details class="ev-details"><summary><strong>${esc(g.name)}</strong> <span class="muted small">${esc(ctx.C.sportInfo(g.input.sport).label)} · ${esc(g.input.goal)} · ${esc(g.input.experience)}</span> <span class="ev-grade ${r.score >= 80 ? 'ev-A' : r.score >= 60 ? 'ev-B' : 'ev-C'}">${r.score}% match</span></summary>
          <p class="small muted">${r.overlap}% of exercises in common.</p>
          ${r.diffs.length ? `<ul class="ev-refs">${r.diffs.map((d) => `<li>${esc(d.text)}</li>`).join('')}</ul>` : '<p class="small">No meaningful differences.</p>'}
          <div class="row" style="gap:.4rem;margin-top:.5rem"><button type="button" class="btn btn-sm btn-ghost" data-srv="golden-del" data-id="${esc(g.id)}">Remove</button></div></details>`;
      }).join('') : '<p class="small muted">No reference programs yet.</p>'}
      ${progs.length ? `<form data-srv-form="golden" class="card" style="margin-top:.8rem;padding:.8rem"><strong>Add one of your programs</strong>
        <div class="grid" style="gap:.5rem;margin-top:.5rem">
          <label>Program <select name="program">${progs.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select></label>
          <label>Sport <select name="sport">${ctx.sportOptions ? ctx.sportOptions('baseball') : '<option value="baseball">Baseball</option>'}</select></label>
          <label>Position <input name="position" placeholder="e.g. hitter, pitcher" maxlength="40" /></label>
          <label>Goal <select name="goal">${Object.entries(root.Program.GOALS).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select></label>
          <label>Level <select name="experience"><option value="beginner">Beginner</option><option value="intermediate" selected>Intermediate</option><option value="advanced">Advanced</option></select></label>
          <label>Age <input name="age" type="number" min="8" max="80" value="16" /></label>
        </div><button class="btn btn-primary btn-sm" style="margin-top:.6rem">Save as reference</button></form>` : '<p class="hint">Write or assign a program first (Train › Programs), then come back to save it as a reference.</p>'}
      <div class="dialog-actions"><button type="button" class="btn btn-ghost" data-srv="review">Science review</button><button type="button" class="btn btn-primary" data-dlg-cancel>Done</button></div>`;
  }

  // ---------- data from the coach ----------

  function dataHtml() {
    const d = SR().dataProgress(st());
    return `<div class="eyebrow">Coach tools</div><h2 id="app-dialog-title">Make Motiq more accurate</h2>
      <p class="muted" style="margin-top:.2rem">None of this is required, but each one makes the numbers and programs fit your athletes better.</p>
      <ul class="sr-data">${d.map((x) => `<li class="${x.done ? 'done' : ''}"><i aria-hidden="true">${x.done ? '✓' : ''}</i><div><strong>${esc(x.label)}</strong><span class="muted small">${esc(x.why)}</span><div class="sr-meter"><i style="width:${Math.min(100, Math.round((100 * x.have) / x.want))}%"></i></div><span class="small">${x.have} of ${x.want}</span></div>${x.id === 'golden' ? '<button type="button" class="btn btn-sm" data-srv="golden">Add</button>' : x.id === 'reference' || x.id === 'labels' ? '<button type="button" class="btn btn-sm" data-srv="validation">Open</button>' : ''}</li>`).join('')}</ul>
      <p class="hint">Test results come from Progress › Tests and Testing day. Labels come from the ✓ / ✗ buttons on each form-check result.</p>
      <div class="dialog-actions"><button type="button" class="btn btn-primary" data-dlg-cancel>Done</button></div>`;
  }

  // ---------- how we check it ----------

  function ourScienceHtml() {
    const cov = E().coverage();
    const sum = SR().summary(st(), today());
    const S = root.Sources;
    const reviewers = [...new Map(Object.values((st().science && st().science.reviews) || {}).filter((r) => r.status === 'approved' || r.status === 'reviewed').map((r) => [r.by + r.cred, r])).values()];
    const V = root.Validation;
    const val = V ? V.summary(st()) : null;
    return `<div class="eyebrow">Our science</div><h2 id="app-dialog-title">How Motiq checks itself</h2>
      <h3 class="why-sub">1. Every claim has a source</h3>
      <p>All ${cov.total} exercises and every programming, warm-up, sport and camera rule link to research: ${Object.keys(S.SOURCES).length} papers, position stands and guidelines. Each is graded A (strong) to C (emerging). Where no study exists, it says <em>coaching practice</em> instead of borrowing a citation.</p>
      <h3 class="why-sub">2. Citations are checked by machine</h3>
      <p>Each DOI is looked up on Crossref and each PubMed ID on PubMed every time the app changes. A wrong author, year or title stops the update.</p>
      <h3 class="why-sub">3. The numbers are tested</h3>
      <p>Every program the builder can make (over 4,000 sport, goal, level and age combinations) is checked against published limits: jump contacts, sprint volume, youth loading, rest, weekly sets and progression.</p>
      <h3 class="why-sub">4. People review it</h3>
      <p>${sum.reviewed + sum.approved} of ${sum.total} claims reviewed${reviewers.length && (ctx.role() === 'coach' || (st().science && st().science.publish)) ? ` by ${reviewers.map((r) => esc(r.by + (r.cred ? ` (${r.cred})` : ''))).join(', ')}` : ''}. Reviews expire after a year.</p>
      <h3 class="why-sub">5. The camera is measured against people and devices</h3>
      <p>${val && val.labels.n ? `Coaches marked ${val.labels.n} form checks right or wrong; the camera agreed ${val.labels.pct}% of the time. Checks under 80% agreement are labelled Beta.` : 'Coaches mark form-check results right or wrong, and camera numbers are compared with jump mats, goniometers and bar-speed devices. Checks under 80% agreement are labelled Beta.'}</p>
      <h3 class="why-sub">6. Every number says how it was made</h3>
      <p>${root.Trust ? Object.values(root.Trust.LEVELS).map((l) => `<strong>${esc(l.label)}</strong>: ${esc(l.text)}`).join(' ') : ''}</p>
      ${ctx.role() === 'coach' && me().head ? `<label class="check" style="margin-top:.5rem"><input type="checkbox" data-srv-publish ${st().science && st().science.publish ? 'checked' : ''}/> Show my team who reviewed the science (names and credentials)</label>` : ''}
      <p class="hint">Motiq gives training guidance, not medical advice.</p>
      <div class="dialog-actions">${ctx.role() === 'coach' ? '<button type="button" class="btn btn-ghost" data-srv="review">Science review</button>' : ''}<button type="button" class="btn btn-ghost" data-srv="validation">Camera accuracy</button><button type="button" class="btn btn-ghost" data-sci="library">Evidence library</button><button type="button" class="btn btn-primary" data-dlg-cancel>Close</button></div>`;
  }

  // ---------- events ----------

  function onClick(e) {
    const a = e.target.closest('[data-srv], [data-sci="review"], [data-sci="our-science"]');
    if (!a) return;
    const act = a.dataset.srv || a.dataset.sci;
    const isOpen = Dialogs.isOpen && Dialogs.isOpen();
    const show = (html) => (isOpen ? redraw(html) : open(html));
    switch (act) {
      case 'review':
        return show(reviewHtml());
      case 'our-science':
        return show(ourScienceHtml());
      case 'golden':
        return show(goldenHtml());
      case 'data':
        return show(dataHtml());
      case 'validation':
        return root.ValidationUI ? root.ValidationUI.open(isOpen) : null;
      case 'csv': {
        const text = SR().csv(st(), today());
        if (ctx.download) ctx.download(text, `motiq-science-review-${today()}.csv`);
        else Dialogs.showText(text, { title: 'Science review (CSV)', rows: 12 });
        return;
      }
      case 'set': {
        const box = a.closest('[data-claim]');
        const who = me();
        if (a.dataset.status === 'approved' && !who.head) return ctx.toast('Only the head coach can approve');
        SR().setReview(st(), box.dataset.claim, { status: a.dataset.status, by: who.name, cred: who.cred, note: box.querySelector('[data-srv-note]').value }, today());
        ctx.save();
        ctx.toast(a.dataset.status === 'draft' ? 'Reset to not reviewed' : `Marked ${a.dataset.status}`);
        return redraw(reviewHtml());
      }
      case 'golden-del':
        st().science.golden = st().science.golden.filter((g) => g.id !== a.dataset.id);
        ctx.save();
        return redraw(goldenHtml());
    }
  }

  function onChange(e) {
    if (e.target.matches && e.target.matches('[data-srv-publish]')) {
      const s = st();
      s.science = s.science || ctx.C.normalizeScience();
      s.science.publish = e.target.checked;
      ctx.save();
      return ctx.toast(e.target.checked ? 'Your team can see who reviewed the science' : 'Reviewer names hidden from your team');
    }
    const f = e.target.closest && e.target.closest('[data-srv-filter]');
    if (!f) return;
    filter[f.dataset.srvFilter] = f.value;
    const pos = f.selectionStart;
    redraw(reviewHtml());
    if (f.dataset.srvFilter === 'q') {
      const inp = document.querySelector('[data-srv-filter="q"]');
      if (inp) { inp.focus(); try { inp.setSelectionRange(pos, pos); } catch (_) { /* */ } }
    }
  }

  function onSubmit(e) {
    const f = e.target.closest('[data-srv-form="golden"]');
    if (!f) return;
    e.preventDefault();
    const d = Object.fromEntries(new FormData(f));
    const p = (st().programs || []).find((x) => x.id === d.program);
    if (!p) return;
    st().science = st().science || ctx.C.normalizeScience();
    st().science.golden.push(SR().goldenFrom(p, { name: p.name, by: me().name, sport: d.sport, position: d.position, goal: d.goal, experience: d.experience, age: Number(d.age) }));
    ctx.save();
    ctx.toast('Saved as a reference program');
    redraw(goldenHtml());
  }

  function init(c) {
    ctx = c;
    document.addEventListener('click', onClick);
    document.addEventListener('change', onChange);
    document.addEventListener('input', (e) => e.target.matches && e.target.matches('[data-srv-filter="q"]') && onChange(e));
    document.addEventListener('submit', onSubmit, true);
  }

  root.ScienceReviewUI = { init, reviewHtml, goldenHtml, dataHtml, ourScienceHtml };
})(window);
