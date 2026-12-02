/*
 * Coach spreadsheet screens (ideas 12-16): the "Spreadsheet" card on Performance › Reports, the one-tap
 * "Export to spreadsheet" button on the team page, and the Google Sheets live link.
 * Browser only: window.WorkbookUI.
 */
(function (root) {
  'use strict';
  let ctx;
  const W = () => root.Workbook;
  const esc = (s) => ctx.esc(s);
  const today = () => ctx.C.toISODate(new Date());
  let link = { loaded: false, token: null, updatedAt: null, busy: false, error: '' };

  const cloud = () => {
    const Cl = root.Cloud;
    return Cl && Cl.enabled && Cl.enabled() && Cl.status().signedIn && Cl.status().team && Cl.status().team.role === 'coach' ? Cl : null;
  };
  const sheetURL = (token) => `${(root.CLOUD_CONFIG || {}).url}/functions/v1/sheet?t=${token}`;

  function card() {
    const st = ctx.state();
    const groups = [...new Set(st.athletes.flatMap((a) => a.groups || []))].sort();
    const from = ctx.C.addDays(today(), -90);
    return `<section class="card span-12" id="workbook-card"><div class="card-head"><h3>Spreadsheet</h3><span class="muted small">Excel, Numbers or Google Sheets</span></div>
      <p class="muted small" style="margin-top:0">One file with a Summary tab plus Sets, Sessions, Form scores, Jumps, Sprints, All tests and PRs.</p>
      <form id="workbook-form" class="grid-2" onsubmit="return false">
        <label>From <input type="date" name="from" value="${from}"/></label>
        <label>To <input type="date" name="to" value="${today()}"/></label>
        <label>Who <select name="who"><option value="">Whole team (${st.athletes.length})</option>
          ${groups.map((g) => `<option value="g:${esc(g)}">Group: ${esc(g)}</option>`).join('')}
          ${st.athletes.map((a) => `<option value="a:${esc(a.id)}">${esc(ctx.athleteName(a))}</option>`).join('')}</select></label>
        <label>Units <select name="units"><option value="imperial" ${ctx.units() !== 'metric' ? 'selected' : ''}>lb, in, ft</option><option value="metric" ${ctx.units() === 'metric' ? 'selected' : ''}>kg, cm, m</option></select></label>
        <label class="check" style="grid-column:1/-1"><input type="checkbox" name="health"/> <span>Include wellness and pain (adults, and minors whose parent has consented)</span></label>
      </form>
      <div class="row" style="gap:.4rem;flex-wrap:wrap;margin-top:.5rem">
        <button class="btn btn-primary btn-sm" data-workbook="xlsx">⬇ Download spreadsheet (.xlsx)</button>
        <button class="btn btn-sm" data-workbook="csv">⬇ One table (.csv)</button>
      </div>
      ${sheetsBlock()}
    </section>`;
  }

  function sheetsBlock() {
    const Cl = cloud();
    if (!Cl) return `<details class="small" style="margin-top:.75rem"><summary>Google Sheets live link</summary><p class="muted">Sign in as the team’s coach to make a private link that keeps a Google Sheet up to date.</p></details>`;
    if (!link.loaded && !link.busy) loadLink();
    const formula = link.token ? `=IMPORTDATA("${sheetURL(link.token)}")` : '';
    return `<details class="small" style="margin-top:.75rem" ${link.token ? 'open' : ''}><summary>Google Sheets live link</summary>
      <p class="muted">A private link to your team’s training data (sessions, lifts, tests, form scores). It never includes wellness, pain or body weight. It refreshes each time you open Motiq as the coach. Anyone with the link can see the data, so keep it in a sheet only your staff can open.</p>
      ${link.error ? `<p class="pain-text">${esc(link.error)}</p>` : ''}
      ${link.token
        ? `<p>Paste this into cell A1 of a new Google Sheet:</p><input class="mono" readonly value="${esc(formula)}" style="width:100%" data-workbook-select/>
          <p class="muted">Last updated ${link.updatedAt ? esc(new Date(link.updatedAt).toLocaleString()) : 'just now'}.</p>
          <div class="row" style="gap:.4rem;flex-wrap:wrap"><button class="btn btn-sm" data-workbook="copy">Copy formula</button><button class="btn btn-sm" data-workbook="push">Update now</button><button class="btn btn-sm btn-ghost" data-workbook="revoke">Turn off link</button></div>`
        : `<button class="btn btn-sm" data-workbook="make" ${link.busy ? 'disabled' : ''}>Make a live link</button>`}
    </details>`;
  }

  function opts() {
    const f = document.getElementById('workbook-form');
    const o = { units: ctx.units(), today: today() };
    if (!f) return o;
    o.from = f.from.value || undefined;
    o.to = f.to.value || undefined;
    o.units = f.units.value;
    o.includeHealth = f.health.checked;
    const who = f.who.value;
    if (who.startsWith('g:')) o.group = who.slice(2);
    if (who.startsWith('a:')) o.athleteIds = [who.slice(2)];
    return o;
  }

  function download(name, data, type) {
    if (root.Nav) return root.Nav.saveFile(data, name, type);
    const blob = new Blob([data], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
  const slug = (s) => String(s || 'team').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'team';

  function exportXlsx(o = opts()) {
    const st = ctx.state();
    download(`${slug(st.team.name)}-motiq-${today()}.xlsx`, W().xlsx(W().sheets(st, o)), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    ctx.toast('Spreadsheet downloaded');
  }

  // Training data for the live link: everyone on the team, last 365 days, never health data.
  const linkCSV = () => W().longCSV(ctx.state(), { from: ctx.C.addDays(today(), -365), units: ctx.units() });

  async function loadLink() {
    const Cl = cloud();
    if (!Cl) return;
    link.busy = true;
    try {
      const rows = await Cl.api(`/rest/v1/sheet_links?team_id=eq.${Cl.status().team.id}&select=token,updated_at`);
      const r = Array.isArray(rows) && rows[0];
      link = { loaded: true, token: r ? r.token : null, updatedAt: r ? r.updated_at : null, busy: false, error: '' };
      if (r && Date.now() - new Date(r.updated_at).getTime() > 30 * 60 * 1000) push(true);
    } catch (e) {
      link = { loaded: true, token: null, busy: false, error: /sheet_links/.test(String(e && e.message)) ? 'The live link needs the latest database update (re-run schema.sql).' : '' };
    }
    rerender();
  }

  async function push(quiet) {
    const Cl = cloud();
    if (!Cl) return;
    link.busy = true;
    try {
      const rows = await Cl.api('/rest/v1/sheet_links?on_conflict=team_id&select=token,updated_at', { method: 'POST', body: { team_id: Cl.status().team.id, csv: linkCSV(), updated_at: new Date().toISOString() }, prefer: 'resolution=merge-duplicates,return=representation' });
      const r = Array.isArray(rows) ? rows[0] : rows;
      link = { loaded: true, token: r.token, updatedAt: r.updated_at, busy: false, error: '' };
      if (!quiet) ctx.toast('Live link updated');
    } catch (e) {
      link.busy = false;
      link.error = 'Couldn’t update the live link. Check your connection, or re-run schema.sql if this is new.';
    }
    rerender();
  }

  async function revoke() {
    const Cl = cloud();
    if (!Cl) return;
    if (root.Dialogs && !(await root.Dialogs.confirm('Turn off the link? Any Google Sheet using it stops updating. You can make a new link later.', { ok: 'Turn off' }))) return;
    try {
      await Cl.api(`/rest/v1/sheet_links?team_id=eq.${Cl.status().team.id}`, { method: 'DELETE', prefer: 'return=minimal' });
      link = { loaded: true, token: null, updatedAt: null, busy: false, error: '' };
      ctx.toast('Link turned off');
    } catch {
      ctx.toast('Couldn’t turn the link off. Try again.');
    }
    rerender();
  }

  function rerender() {
    if (document.getElementById('workbook-card')) ctx.render();
  }

  // Refresh the live link quietly when a coach opens the app (at most every 30 minutes).
  function autoRefresh() {
    if (cloud() && !link.loaded) loadLink();
  }

  function onClick(e) {
    const el = e.target.closest('[data-workbook]');
    if (!el) return;
    const act = el.dataset.workbook;
    if (act === 'xlsx') return exportXlsx();
    if (act === 'quick') return exportXlsx({ units: ctx.units(), today: today(), from: ctx.C.addDays(today(), -90) });
    if (act === 'csv') {
      download(`${slug(ctx.state().team.name)}-motiq-${today()}.csv`, W().longCSV(ctx.state(), opts()), 'text/csv');
      return ctx.toast('Downloaded');
    }
    if (act === 'make' || act === 'push') return push(false);
    if (act === 'revoke') return revoke();
    if (act === 'copy') {
      const f = `=IMPORTDATA("${sheetURL(link.token)}")`;
      if (navigator.clipboard) navigator.clipboard.writeText(f).then(() => ctx.toast('Copied'), () => ctx.toast('Select the box and copy'));
      return;
    }
  }

  function init(c) {
    ctx = c;
    document.addEventListener('click', onClick);
    document.addEventListener('focusin', (e) => e.target.matches && e.target.matches('[data-workbook-select]') && e.target.select());
  }

  root.WorkbookUI = { init, card, exportXlsx, autoRefresh };
})(window);
