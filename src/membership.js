/*
 * Athlete memberships (Motiq 2.0): Motiq Free and Motiq Pro.
 *
 * Free: FREE.formChecks form checks a calendar month and FREE.programs program the athlete builds
 * themselves. Pro: no limits. Athletes on a paid Team or School plan get Pro included, and anything a
 * coach assigns always works. Under 18s don't pay: a parent unlocks Pro from their parent account.
 *
 * Billing is OFF until app_config.billing_enabled is true (docs/BILLING.md). Until then, and whenever
 * the server can't be reached or nobody is signed in, the tier is 'full' and nothing is limited.
 * The server counts form checks (use_feature) and decides the tier (my_membership); this module shows
 * the result, the upgrade sheet and the Membership card.
 *
 * Browser: window.Membership. Node: require('./membership.js') for the pure parts.
 */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;

  // Founding beta prices. Stripe holds the real prices; keep these and welcome.html in step.
  const PRICES = {
    month: { label: '$9.99', per: 'month', note: 'Cancel any time' },
    year: { label: '$79', per: 'year', note: 'Save 34%' },
    season: { label: '$29', per: '4-month season', note: 'Paid once, doesn’t renew' },
  };
  const FREE = { formChecks: 3, programs: 1 };
  const RENEW = 'Monthly and yearly renew automatically at that price until cancelled; cancel any time in Settings › Membership › Manage billing. The season pass is paid once and doesn’t renew.';
  const COMPARE = [
    ['Sport-matched program builder', '1 program', 'Unlimited'],
    ['Form checker', '3 a month', 'Unlimited'],
    ['Logging, warm-ups, 3D demos', '✓', '✓'],
    ['Recovery check-ins and readiness', '✓', '✓'],
    ['Cloud autosave and export', '✓', '✓'],
    ['Anything your coach assigns', '✓', '✓'],
  ];

  // Pure rules, shared with the tests.
  const limited = (m, role) => !!m && m.billing === true && m.tier === 'free' && role === 'athlete';
  const formChecksLeft = (m) => Math.max(0, ((m && m.limits && m.limits.form_checks) ?? FREE.formChecks) - ((m && m.form_checks) || 0));
  const canFormCheck = (m, role) => !limited(m, role) || formChecksLeft(m) > 0;
  const programLimit = (m) => (m && m.limits && m.limits.programs) ?? FREE.programs;
  // ownProgramIds: programs the athlete built themselves. Re-saving one they have is always fine.
  const canSaveProgram = (m, role, ownProgramIds, id) => !limited(m, role) || ownProgramIds.includes(id) || ownProgramIds.length < programLimit(m);
  const tierName = (m) => (!m || !m.billing || m.tier === 'full' ? 'Everything included' : m.tier === 'pro' ? 'Motiq Pro' : 'Motiq Free');

  if (node) {
    module.exports = { PRICES, RENEW, FREE, COMPARE, limited, formChecksLeft, canFormCheck, canSaveProgram, programLimit, tierName };
    return;
  }

  let ctx = null;
  let cur = null; // my_membership() result, or null before the first answer
  let at = 0;
  let kids = null; // parent view: { [code]: { tier, paid_by_me, period, period_end } }
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const Cloud = () => root.Cloud;
  const signedIn = () => !!(Cloud() && Cloud().enabled && Cloud().enabled() && Cloud().status().signedIn);
  const role = () => (ctx && ctx.role ? ctx.role() : null);

  async function refresh() {
    if (!signedIn()) {
      cur = null;
      return cur;
    }
    try {
      cur = (await Cloud().api('/rest/v1/rpc/my_membership', { method: 'POST', body: {} })) || null;
    } catch {
      cur = null; // schema not updated yet, or offline: never block anyone
    }
    at = Date.now();
    return cur;
  }
  function current() {
    if (signedIn() && Date.now() - at > 5 * 60 * 1000) {
      at = Date.now();
      refresh().then(() => ctx && ctx.render && ctx.render());
    }
    return cur;
  }
  const isLimited = () => limited(current(), role());

  const minor = () => {
    const me = ctx && ctx.me && ctx.me();
    if (!me || !ctx.C || !ctx.C.ageOn) return false;
    const age = ctx.C.ageOn(me, ctx.C.toISODate(new Date()));
    return age != null && age < 18;
  };

  // ---------- gates used by the form checker and the program builder ----------

  // Before a form check starts. Shows the upgrade sheet and answers false when Free is used up.
  async function beforeFormCheck() {
    if (role() !== 'athlete' || !signedIn()) return true;
    await refresh();
    if (canFormCheck(cur, role())) return true;
    showUpgrade('form');
    return false;
  }
  // After a form check is saved: count it on the server.
  async function usedFormCheck() {
    if (role() !== 'athlete' || !signedIn()) return;
    try {
      const r = await Cloud().api('/rest/v1/rpc/use_feature', { method: 'POST', body: { f: 'form_check' } });
      if (cur && r && typeof r.used === 'number') cur.form_checks = r.used;
    } catch {
      /* offline: the next check re-reads the count */
    }
  }
  // Before an athlete saves a program they built. ownIds = ids of programs they already own.
  function allowProgram(ownIds, id) {
    if (canSaveProgram(current(), role(), ownIds, id)) return true;
    showUpgrade('program');
    return false;
  }

  // ---------- upgrade sheet ----------

  function compareTable() {
    return `<table class="compare mem-compare"><thead><tr><th scope="col"></th><th scope="col">Free</th><th scope="col">Pro</th></tr></thead><tbody>${COMPARE.map((r) => `<tr><th scope="row">${esc(r[0])}</th><td>${esc(r[1])}</td><td>${esc(r[2])}</td></tr>`).join('')}</tbody></table>`;
  }
  function priceButtons(attrs = '') {
    return `<div class="mem-prices">${Object.entries(PRICES)
      .map(([k, p]) => `<button type="button" class="mem-price ${k === 'year' ? 'best' : ''}" data-membership="buy" data-period="${k}" ${attrs}><b>${esc(p.label)}</b><span>per ${esc(p.per)}</span><small>${esc(p.note)}</small></button>`)
      .join('')}</div>`;
  }

  function upgradeHTML(reason) {
    const m = cur || {};
    const lim = (m.limits && m.limits.form_checks) || FREE.formChecks;
    const head =
      reason === 'form'
        ? `You’ve used your ${lim} free form checks this month`
        : reason === 'program'
          ? `Motiq Free includes ${programLimit(m)} program you build yourself`
          : 'Motiq Pro';
    const why =
      reason === 'form'
        ? 'They reset on the 1st. Pro gives you unlimited form checks, every rep scored and your rep next to the correct one.'
        : reason === 'program'
          ? 'Edit the one you have, or go Pro to build as many as you need: off-season, in-season, speed, return from injury.'
          : 'Unlimited form checks and programs, on top of everything in Free.';
    const kidPath = minor() || m.has_parent;
    const buy = !m.billing
      ? '<p class="muted small">Billing isn’t switched on yet, so everything is free during the beta.</p>'
      : kidPath
        ? `<div class="card" style="margin:.6rem 0"><h4 style="margin:0 0 .3rem">Ask a parent to unlock Pro</h4>
            <p class="small muted" style="margin:0 0 .5rem">Athletes under 18 don’t pay. Your parent or guardian signs in to Motiq with their own account, enters your parent code and taps <b>Unlock Pro</b>.</p>
            <button type="button" class="btn btn-primary btn-sm" data-membership="parent-code">Show my parent code</button><div data-mem-code class="small" style="margin-top:.5rem"></div></div>`
        : `${priceButtons()}<p class="muted small">${esc(RENEW)} You keep Pro to the end of what you paid for. Payments are handled by Stripe. Founding beta prices. By buying you agree to the <a href="terms.html" target="_blank" rel="noopener">Terms</a>.</p>`;
    return `<h2 id="app-dialog-title">${esc(head)}</h2><p class="muted">${esc(why)}</p>${compareTable()}${buy}
      <p class="small muted">On a team with a paid Team plan? Pro is included: ask your coach.</p>
      <div class="dialog-actions"><button type="button" class="btn" data-dlg-cancel>Not now</button></div>`;
  }
  function showUpgrade(reason) {
    if (!root.Dialogs) return ctx && ctx.toast && ctx.toast('That’s part of Motiq Pro.');
    root.Dialogs.html(upgradeHTML(reason), { wide: true });
  }

  // ---------- Settings card (athletes) ----------

  function card() {
    const m = current();
    const name = tierName(m);
    let line = 'Motiq is free while it’s in beta: every feature is included.';
    let buttons = '<button class="btn btn-sm" data-membership="show">See Pro</button>';
    if (m && m.billing && m.tier === 'free') {
      line = `${formChecksLeft(m)} of ${(m.limits && m.limits.form_checks) || FREE.formChecks} free form checks left this month. They reset on the 1st.`;
      buttons = '<button class="btn btn-sm btn-primary" data-membership="show">Go Pro</button>';
    } else if (m && m.billing && m.tier === 'pro') {
      const end = m.period_end ? new Date(m.period_end).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '';
      line =
        m.source === 'team'
          ? 'Included with your team’s plan.'
          : m.period === 'season'
            ? `Season pass, good through ${end}.`
            : m.paid_by_parent
              ? `Paid by your parent or guardian${end ? `. Renews ${end}` : ''}.`
              : `${m.status === 'past_due' ? 'Your last payment didn’t go through. Update your card to keep Pro.' : end ? `Renews ${end}.` : ''}`;
      buttons = m.source === 'membership' && !m.paid_by_parent ? '<button class="btn btn-sm" data-membership="portal">Manage billing</button>' : '';
    }
    return `<section class="card span-6"><div class="card-head"><h3>Membership</h3><span class="pill ${m && m.tier === 'free' ? '' : 'good'}">${esc(name)}</span></div>
      <p class="muted small" style="margin-top:0">${esc(line)}</p>
      <div class="row" style="gap:.4rem;flex-wrap:wrap">${buttons}</div></section>`;
  }

  // ---------- parents ----------

  function loadKids() {
    if (kids || !signedIn()) return;
    kids = {};
    Cloud()
      .api('/rest/v1/rpc/children_membership', { method: 'POST', body: {} })
      .then((rows) => {
        (rows || []).forEach((r) => (kids[r.code] = r));
        if (root.CloudUI && root.CloudUI.refresh) root.CloudUI.refresh();
        else if (ctx && ctx.render) ctx.render();
      })
      .catch(() => {});
  }
  // The Pro line under each athlete in a parent's list. Empty while billing is off.
  function parentRow(code) {
    loadKids();
    const k = kids && kids[code];
    if (!k || k.tier === 'full') return '';
    if (k.tier === 'pro')
      return `<div class="small" style="width:100%;margin-top:.3rem"><span class="pill good">Motiq Pro</span>${k.paid_by_me && k.period !== 'season' ? ` <button class="btn-link" data-membership="portal" data-code="${esc(code)}">Manage billing</button>` : ''}</div>`;
    return `<div class="small" style="width:100%;margin-top:.3rem">On Motiq Free · <button class="btn btn-sm btn-primary" data-membership="parent-show" data-code="${esc(code)}">Unlock Pro</button></div>`;
  }
  function parentSheet(code) {
    root.Dialogs.html(
      `<h2 id="app-dialog-title">Unlock Motiq Pro</h2><p class="muted">Unlimited form checks and programs for your athlete. You pay; they never see a card screen.</p>${compareTable()}${priceButtons(`data-code="${esc(code)}"`)}
      <p class="muted small">${esc(RENEW.replace('Settings › Membership › Manage billing', 'Your athletes › Manage billing'))} Payments are handled by Stripe. Founding beta prices. By buying you agree to the <a href="terms.html" target="_blank" rel="noopener">Terms</a>.</p>
      <div class="dialog-actions"><button type="button" class="btn" data-dlg-cancel>Not now</button></div>`,
      { wide: true }
    );
  }

  async function go(path, body) {
    try {
      const r = await Cloud().api('/functions/v1/billing' + path, { method: 'POST', body });
      if (r && r.url) location.href = r.url;
    } catch (e) {
      const msg = e && e.status === 503 ? 'Billing isn’t switched on yet.' : (e && e.status && e.status < 500 && e.message) || 'Couldn’t open billing. Try again.';
      if (ctx && ctx.toast) ctx.toast(msg);
    }
  }

  function init(c) {
    ctx = c;
    document.addEventListener('click', async (e) => {
      const el = e.target.closest && e.target.closest('[data-membership]');
      if (!el) return;
      const a = el.dataset.membership;
      if (a === 'show') {
        await refresh();
        return showUpgrade('show');
      }
      if (a === 'buy') return go('/pro/checkout', el.dataset.code ? { period: el.dataset.period, child: el.dataset.code } : { period: el.dataset.period, minor: minor() });
      if (a === 'portal') return go('/pro/portal', el.dataset.code ? { child: el.dataset.code } : {});
      if (a === 'parent-show') return parentSheet(el.dataset.code);
      if (a === 'parent-code') {
        const box = el.parentElement.querySelector('[data-mem-code]');
        try {
          const code = await Cloud().guardianCode();
          if (box) box.innerHTML = `Your parent code: <b style="font-size:1.2em;letter-spacing:.08em">${esc(code)}</b><br/>Your parent opens getmotiq.app, signs in, picks “I’m a parent” and enters it.`;
        } catch {
          if (box) box.textContent = 'Join your team as an athlete first, then try again.';
        }
      }
    });
    if (/billing=done/.test(location.hash)) setTimeout(() => refresh().then(() => ctx.render && ctx.render()), 600);
    refresh().then(() => ctx.render && ctx.render());
  }

  root.Membership = { PRICES, FREE, init, refresh, current, isLimited, beforeFormCheck, usedFormCheck, allowProgram, showUpgrade, card, parentRow };
})(typeof window !== 'undefined' ? window : globalThis);
