/*
 * Admin page (Motiq 1.6). Only shows for an account listed in app_admins on the server; every call below
 * is checked there again (supabase/schema.sql, "Motiq 1.6: admin login"), so nothing here is a lock.
 *   Settings › Admin card     card()   (empty for everyone else)
 *   #admin                    view()   overview, teams, accounts, parent consent, requests & messages, website, feedback & errors,
 *                                      invites + invite codes, admin log, and the read-only support view of one team
 * Limits: no athlete health data or videos outside a support view. A support view needs a reason, lasts one
 * hour, is read-only, follows the parent-consent rule and is logged.
 * Browser: window.AdminUI.
 */
(function (root) {
  'use strict';
  let ctx = null;
  const esc = (s) => ctx.esc(s);

  const SECTIONS = [
    ['overview', 'Overview'],
    ['invites', 'Invites'],
    ['teams', 'Teams'],
    ['accounts', 'Accounts'],
    ['consent', 'Parent consent'],
    ['requests', 'Requests & messages'],
    ['website', 'Website'],
    ['inbox', 'Feedback & errors'],
    ['pilot', 'Invite codes'],
    ['log', 'Admin log'],
  ];
  const RPC = { overview: 'admin_overview', invites: 'admin_invites', teams: 'admin_teams', accounts: 'admin_accounts', consent: 'admin_consents', requests: 'admin_requests', website: 'admin_site_stats', inbox: 'admin_inbox', pilot: 'admin_pilot', log: 'admin_log_list' };

  // admin: null = not checked yet for this login, true/false after; checkedFor = the user id it was checked for.
  let admin = null;
  let checkedFor = '';
  let checking = false;
  let section = 'overview';
  const data = {}; // section -> { loading, value, error }
  let support = null; // { teamId, teamName, loading, value, error }
  let filter = '';

  const Cloud = () => root.Cloud;
  const signedIn = () => !!(Cloud() && Cloud().enabled && Cloud().enabled() && Cloud().status().signedIn);
  const rpc = (name, body = {}) => Cloud().api('/rest/v1/rpc/' + name, { method: 'POST', body });

  // ---------- who is admin ----------
  async function check() {
    if (!signedIn()) {
      admin = false;
      checkedFor = '';
      return false;
    }
    const uid = Cloud().status().userId || Cloud().status().email || '?';
    if (checkedFor === uid && admin !== null) return admin;
    if (checking) return admin;
    checking = true;
    try {
      admin = (await rpc('is_admin')) === true;
    } catch {
      admin = false; // older database without the admin functions, or offline
    }
    checking = false;
    checkedFor = uid;
    if (!admin) reset();
    ctx.render();
    return admin;
  }
  function reset() {
    for (const k of Object.keys(data)) delete data[k];
    support = null;
  }
  const needsCheck = () => signedIn() && checkedFor !== (Cloud().status().userId || Cloud().status().email || '?');

  function card() {
    if (needsCheck()) check();
    if (!admin || !signedIn()) return '';
    return `<section class="card span-6 admin-card"><div class="card-head"><h3>You’re an admin</h3><span class="pill info">Only you</span></div>
      <p class="small" style="margin-top:0">Signed in as <strong>${esc(Cloud().status().email)}</strong>. Only admin accounts can see this card or open the Admin page, and every check happens on the server.</p>
      <p class="muted small">Invites, every team and account, parent consent, website requests and messages, the Site editor, feedback, error reports and invite codes. Everything you do there is logged.</p>
      <button class="btn btn-primary btn-sm" data-tab-link="admin">Open admin</button>
    </section>`;
  }

  // ---------- helpers ----------
  const when = (iso) => (iso ? ctx.relTime(new Date(iso).getTime()) : '–');
  const day = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '–');
  const n = (v) => (v == null ? '–' : Number(v).toLocaleString());
  const matches = (...vals) => !filter || vals.some((v) => String(v == null ? '' : v).toLowerCase().includes(filter));
  const searchBox = (ph) => `<input type="search" class="admin-search" data-admin-filter placeholder="${esc(ph)}" value="${esc(filter)}" aria-label="${esc(ph)}" />`;

  function load(key, force) {
    const d = data[key];
    if (!force && d && (d.loading || d.value !== undefined || d.error)) return;
    data[key] = { loading: true };
    rpc(RPC[key])
      .then((value) => (data[key] = { loading: false, value }))
      .catch((e) => (data[key] = { loading: false, error: e && e.message ? e.message : 'Couldn’t load this.' }))
      .then(() => ctx.render());
  }

  function wrap(key, body) {
    const d = data[key];
    if (!d || d.loading) return '<div class="card empty"><div class="spinner"></div>Loading…</div>';
    if (d.error) return `<div class="card empty"><p>${esc(d.error)}</p><p class="muted small">If this is new, the database may need the latest schema.sql.</p><button class="btn" data-admin="reload">Try again</button></div>`;
    return body(d.value);
  }

  // ---------- page ----------
  function view() {
    const back = '<button class="btn btn-sm btn-ghost" data-tab-link="settings" style="margin-bottom:.5rem">‹ Settings</button>';
    if (!signedIn()) return `${back}<h1 class="page-title">Admin</h1><div class="card empty"><p>Sign in with your Motiq account to use the admin page.</p></div>`;
    if (needsCheck() || admin === null) {
      check();
      return `${back}<h1 class="page-title">Admin</h1><div class="card empty"><div class="spinner"></div>Checking…</div>`;
    }
    if (!admin) return `${back}<h1 class="page-title">Admin</h1><div class="card empty"><p>This page is only for the Motiq admin.</p></div>`;
    if (support) return '<button class="btn btn-sm btn-ghost" data-admin="support-close" style="margin-bottom:.5rem">‹ Admin</button>' + supportView();
    if (RPC[section]) load(section);
    const body = { overview, invites, teams, accounts, consent, requests, website, inbox, pilot, log }[section]();
    return `${back}<div class="row" style="justify-content:space-between;align-items:center;gap:.5rem;flex-wrap:wrap"><h1 class="page-title" style="margin:0">Admin</h1>
        <button class="btn btn-sm btn-ghost" data-admin="reload" title="Load again">↻ Refresh</button></div>
      <p class="muted small">Signed in as ${esc(Cloud().status().email)}. Everything you open or change here goes in the admin log.</p>
      <div class="chip-row admin-tabs" role="tablist" aria-label="Admin sections">${SECTIONS.map(([k, l]) => `<button class="chip-toggle" role="tab" data-admin="tab" data-k="${k}" aria-pressed="${section === k}" aria-selected="${section === k}">${esc(l)}</button>`).join('')}</div>
      <div class="admin-body">${body}</div>`;
  }

  function overview() {
    return wrap('overview', (o) => {
      const tile = (v, l, sub = '') => `<div class="card admin-tile"><div class="stat">${n(v)}</div><div class="muted small">${esc(l)}${sub ? `<br>${esc(sub)}` : ''}</div></div>`;
      const weeks = o.signups_by_week || [];
      const max = Math.max(1, ...weeks.map((w) => w.n));
      return `<div class="admin-tiles">
          ${tile(o.accounts, 'Accounts', `+${n(o.new_accounts_7d)} this week`)}
          ${tile(o.teams, 'Teams', `${n(o.solo)} training on their own`)}
          ${tile(o.athletes, 'Athletes on teams')}
          ${tile(o.coaches, 'Coaches')}
          ${tile(o.active_7d, 'Active in 7 days', `${n(o.active_30d)} in 30 days`)}
          ${tile(o.signins_7d, 'Signed in this week')}
          ${tile(o.consent_waiting, 'Waiting on a parent')}
          ${tile(o.waitlist, 'Invite requests')}
          ${tile(o.feedback_open, 'Open feedback')}
          ${tile(o.errors_open_7d, 'New errors (7 days)')}
        </div>
        <section class="card"><div class="card-head"><h3>New accounts per week</h3></div>
          <div class="admin-bars" role="img" aria-label="New accounts per week for the last 12 weeks">${weeks.map((w) => `<div class="admin-bar" title="Week of ${esc(w.week)}: ${w.n}"><span style="height:${Math.round((w.n / max) * 100)}%"></span><em>${w.n}</em><small>${esc(w.week.slice(5))}</small></div>`).join('')}</div>
        </section>
        <section class="card"><div class="card-head"><h3>Switches</h3></div>
          <p class="small">Invite-only: <strong>${o.invite_only === false ? 'Off (anyone can sign up)' : 'On'}</strong> · ${n(o.invites)} emails invited${o.not_let_in ? ` · <strong>${n(o.not_let_in)}</strong> signed in without an invite` : ''} · Paid plans: <strong>${o.billing_enabled ? 'On' : 'Off (everyone has full access)'}</strong></p>
          <button class="btn btn-sm" data-admin="tab" data-k="invites">Invites</button>
        </section>`;
    });
  }

  function teams() {
    return wrap('teams', (list) => {
      const rows = list.filter((t) => matches(t.name, t.org, (t.coaches || []).join(' '), t.join_code));
      return `<section class="card"><div class="card-head"><h3>Teams (${list.filter((t) => !t.solo).length}) and solo spaces (${list.filter((t) => t.solo).length})</h3></div>
        ${searchBox('Search teams, coaches or codes')}
        <p class="muted small">You see totals here. To look inside a team, use <strong>Support view</strong>: you’ll be asked why, it’s read-only, it closes after an hour, and it’s logged.</p>
        <div class="table-wrap"><table class="team-table admin-table"><thead><tr><th>Team</th><th>Coaches</th><th>Athletes</th><th>Logins</th><th>Last active</th><th>Codes</th><th></th></tr></thead><tbody>
        ${rows.map((t) => `<tr><td><strong>${esc(t.name || (t.solo ? 'Solo' : 'Team'))}</strong>${t.solo ? ' <span class="pill">Solo</span>' : ''}${t.org ? `<div class="muted small">${esc(t.org)}</div>` : ''}<div class="muted small">Made ${esc(day(t.created_at))}${t.plan && t.plan !== 'free' ? ' · ' + esc(t.plan) : ''}</div></td>
          <td class="small">${(t.coaches || []).map(esc).join('<br>') || '–'}</td><td class="num">${n(t.athletes)}</td><td class="num">${n(t.logins)}</td><td class="small">${esc(when(t.last_active))}</td>
          <td class="small mono">${t.solo ? '–' : `Athletes ${esc(t.join_code)}<br>Staff ${esc(t.staff_code)}`}</td>
          <td><div class="row admin-actions"><button class="btn btn-sm" data-admin="support" data-id="${esc(t.id)}" data-name="${esc(t.name)}">Support view</button>
            ${t.solo ? '' : `<button class="btn btn-sm btn-ghost" data-admin="codes" data-id="${esc(t.id)}" data-name="${esc(t.name)}">New codes</button>`}
            <button class="btn btn-sm btn-ghost btn-danger" data-admin="delete-team" data-id="${esc(t.id)}" data-name="${esc(t.name)}">Delete</button></div></td></tr>`).join('') || '<tr><td colspan="7" class="muted">No teams match.</td></tr>'}
        </tbody></table></div></section>`;
    });
  }

  function accounts() {
    return wrap('accounts', (list) => {
      const rows = list.filter((u) => matches(u.email, (u.teams || []).map((t) => t.team).join(' ')));
      return `<section class="card"><div class="card-head"><h3>Accounts (${list.length})</h3><button class="btn btn-sm btn-ghost" data-admin="csv" data-k="accounts">Download CSV</button></div>
        ${searchBox('Search email or team')}
        <div class="table-wrap"><table class="team-table admin-table"><thead><tr><th>Email</th><th>Teams</th><th>Signed up</th><th>Last sign-in</th><th></th></tr></thead><tbody>
        ${rows.map((u) => `<tr><td><strong>${esc(u.email || '(no email)')}</strong>${u.admin ? ' <span class="pill info">Admin</span>' : ''}${u.pilot ? ' <span class="pill">Pilot</span>' : ''}<div class="muted small">${esc(u.provider === 'google' ? 'Google' : u.provider === 'email' ? 'Email and password' : u.provider || '')}${u.parent_of ? ` · parent of ${u.parent_of}` : ''}</div></td>
          <td class="small">${(u.teams || []).map((t) => `${esc(t.team || 'Team')} <span class="muted">(${esc(t.role)})</span>`).join('<br>') || '<span class="muted">None</span>'}</td>
          <td class="small">${esc(day(u.created_at))}</td><td class="small">${esc(when(u.last_sign_in_at))}</td>
          <td>${u.admin ? '' : `<button class="btn btn-sm btn-ghost btn-danger" data-admin="delete-account" data-id="${esc(u.id)}" data-email="${esc(u.email)}">Delete</button>`}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No accounts match.</td></tr>'}
        </tbody></table></div></section>`;
    });
  }

  function consent() {
    return wrap('consent', (list) => {
      const pill = (s) => (s === 'approved' ? '<span class="pill good">Approved</span>' : s === 'waiting' ? '<span class="pill warn">Waiting on parent</span>' : '<span class="pill">Not started</span>');
      const rows = list.filter((c) => matches(c.team, c.athlete, c.status, c.recorded_by));
      return `<section class="card"><div class="card-head"><h3>Parent consent (${list.length})</h3><button class="btn btn-sm btn-ghost" data-admin="csv" data-k="consent">Download CSV</button></div>
        <p class="muted small">Every athlete under 18 (from the birthday on their coach’s roster) and every parent link. “Not started” means no parent code has been made yet, so their coach can still see their data.</p>
        ${searchBox('Search team, athlete or status')}
        <div class="table-wrap"><table class="team-table admin-table"><thead><tr><th>Athlete</th><th>Team</th><th>Age</th><th>Status</th><th>How</th><th>When</th></tr></thead><tbody>
        ${rows.map((c) => `<tr><td>${esc(c.athlete || '(no name)')}</td><td class="small">${esc(c.team)}</td><td class="num">${c.age == null ? '–' : c.age}</td><td>${pill(c.status)}</td>
          <td class="small">${c.status === 'approved' ? (c.method === 'coach' ? `Coach recorded a signed form${c.recorded_by ? ` (${esc(c.recorded_by)})` : ''}${c.note ? `<div class="muted">${esc(c.note)}</div>` : ''}` : `Parent approved${c.guardian_name ? ': ' + esc(c.guardian_name) : ''}${c.recorded_by ? ` (${esc(c.recorded_by)})` : ''}`) : '–'}</td>
          <td class="small">${esc(day(c.consent_at))}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Nobody here yet.</td></tr>'}
        </tbody></table></div></section>`;
    });
  }

  function requests() {
    return wrap('requests', (v) => {
      const reqs = (v.requests || []).filter((w) => matches(w.email, w.name, w.team, w.sport, w.role));
      const msgs = (v.messages || []).filter((m) => matches(m.email, m.name, m.message, m.role, m.page));
      const open = (v.messages || []).filter((m) => !m.handled_at).length;
      const status = (w) => (w.signed_up ? '<span class="pill good">Signed up</span>' : w.invited ? '<span class="pill info">Invited</span>' : `<button class="btn btn-sm btn-primary" data-admin="request-invite" data-email="${esc(w.email)}" data-name="${esc(w.name || '')}">Invite</button>`);
      return `${searchBox('Search names, emails, teams, sports or messages')}
        <section class="card"><div class="card-head"><h3>Messages (${open} open)</h3></div>
          <p class="muted small">Sent from the contact form on the website. Reply by email, then mark it done.</p>
          <ul class="list admin-list">${msgs.map((m) => `<li class="admin-item ${m.handled_at ? 'done' : ''}"><div class="main">
            <div class="small muted">${esc(m.name || 'No name')} · <a href="mailto:${esc(m.email)}">${esc(m.email)}</a>${m.role ? ' · ' + esc(m.role) : ''}${m.page ? ' · from ' + esc(m.page) : ''} · ${esc(when(m.created_at))}</div>
            <p style="margin:.2rem 0;white-space:pre-wrap">${esc(m.message)}</p></div>
            <button class="btn btn-sm ${m.handled_at ? 'btn-ghost' : ''}" data-admin="message-done" data-id="${m.id}" data-done="${m.handled_at ? '0' : '1'}">${m.handled_at ? 'Reopen' : 'Mark done'}</button></li>`).join('') || '<li class="muted">No messages yet.</li>'}</ul></section>
        <section class="card"><div class="card-head"><h3>Invite requests (${(v.requests || []).length})</h3><div class="row" style="gap:.3rem"><button class="btn btn-sm btn-ghost" data-admin="invite-message">Copy invite message</button><button class="btn btn-sm btn-ghost" data-admin="csv" data-k="requests">Download CSV</button></div></div>
          <p class="muted small">People who asked for an invite on the website. “Invite” adds them to the invite list. Motiq doesn’t send emails yet, so let them know yourself.</p>
          <div class="table-wrap"><table class="team-table admin-table"><thead><tr><th>Name</th><th>Email</th><th>Team</th><th>Role</th><th>Sport</th><th>Size</th><th>Asked</th><th>Status</th></tr></thead><tbody>
          ${reqs.map((w) => `<tr><td>${esc(w.name || '–')}</td><td class="small"><a href="mailto:${esc(w.email)}">${esc(w.email)}</a></td><td class="small">${esc(w.team || '–')}</td><td class="small">${esc(w.role || '–')}</td><td class="small">${esc(w.sport || '–')}</td><td class="small">${esc(w.team_size || '–')}</td><td class="small">${esc(day(w.created_at))}</td><td>${status(w)}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">Nobody yet.</td></tr>'}
          </tbody></table></div></section>`;
    });
  }

  function website() {
    return wrap('website', (v) => {
      const rows = v.rows || [];
      const sum = (ev) => rows.filter((r) => r.event === ev).reduce((a, r) => a + r.n, 0);
      const tile = (val, l) => `<div class="card admin-tile"><div class="stat">${n(val)}</div><div class="muted small">${esc(l)}</div></div>`;
      return `<section class="card"><div class="card-head"><h3>Site editor</h3><span class="pill info">Only you</span></div>
          <p class="small">Change the words, photos, quotes, What’s new posts, FAQ, social links and sections on getmotiq.app. Changes save as a draft while you type and go live when you press Publish. Every publish can be undone.</p>
          <a class="btn btn-primary btn-sm" href="site-editor.html">Open the Site editor</a>
        </section>
        <div class="admin-tiles">
          ${tile(sum('view'), `Page views, last ${v.days || 30} days`)}
          ${tile(v.requests, 'Invite requests')}
          ${tile(v.messages, 'Messages')}
          ${tile(sum('sample_week') + sum('sample_form'), 'Tried a sample')}
        </div>
        <p class="muted small">Visits are counted without cookies and without storing who visited. More detail is under Visits in the Site editor.</p>`;
    });
  }

  function inbox() {
    return wrap('inbox', (v) => {
      const kinds = { bug: '🐞 Bug', idea: '💡 Idea', love: '❤️ Love', other: 'Other' };
      const item = (x, kind, title, body) => `<li class="admin-item ${x.resolved_at ? 'done' : ''}"><div class="main">
          <div class="small muted">${title} · ${esc(when(x.created_at))}${x.email ? ' · ' + esc(x.email) : ''}${x.route ? ' · #' + esc(x.route) : ''}${x.version ? ' · v' + esc(x.version) : ''}</div>
          ${body}</div>
          <button class="btn btn-sm ${x.resolved_at ? 'btn-ghost' : ''}" data-admin="resolve" data-kind="${kind}" data-id="${x.id}" data-done="${x.resolved_at ? '0' : '1'}">${x.resolved_at ? 'Reopen' : 'Mark done'}</button></li>`;
      const fb = (v.feedback || []).filter((x) => matches(x.message, x.email, x.kind));
      const er = (v.errors || []).filter((x) => matches(x.message, x.email, x.route, x.stack));
      return `${searchBox('Search feedback and errors')}
        <section class="card"><div class="card-head"><h3>Feedback (${(v.feedback || []).filter((x) => !x.resolved_at).length} open)</h3></div>
          <ul class="list admin-list">${fb.map((x) => item(x, 'feedback', esc(kinds[x.kind] || x.kind) + (x.role ? ' · ' + esc(x.role) : ''), `<p style="margin:.2rem 0;white-space:pre-wrap">${esc(x.message)}</p>`)).join('') || '<li class="muted">Nothing here.</li>'}</ul></section>
        <section class="card"><div class="card-head"><h3>Error reports (${(v.errors || []).filter((x) => !x.resolved_at).length} open)</h3></div>
          <ul class="list admin-list">${er.map((x) => item(x, 'error', 'Error', `<p style="margin:.2rem 0"><strong>${esc(x.message)}</strong></p>${x.stack ? `<details><summary class="small">Details</summary><pre class="admin-pre">${esc(x.stack)}${x.user_agent ? '\n\n' + esc(x.user_agent) : ''}</pre></details>` : ''}`)).join('') || '<li class="muted">Nothing here.</li>'}</ul></section>`;
    });
  }

  function invites() {
    return wrap('invites', (v) => {
      const on = v.invite_only !== false;
      const rows = (v.invites || []).filter((i) => matches(i.email, i.note));
      const status = (i) => (i.teams ? '<span class="pill good">On a team</span>' : i.signed_up ? '<span class="pill info">Signed up</span>' : '<span class="pill">Not yet</span>');
      return `<section class="card"><div class="card-head"><h3>Invite-only</h3><span class="pill ${on ? 'warn' : ''}">${on ? 'On' : 'Off'}</span></div>
          <p class="small">${on ? 'Only these people get in: emails on the list below, anyone joining a team with its code, parents with a parent code, people with an invite code, and everyone who had an account before invite-only started. Everyone else sees “Motiq is invite-only right now”.' : 'Anyone can create an account and use Motiq.'}</p>
          <button class="btn btn-sm" data-admin="invite-only" data-on="${on ? '0' : '1'}">${on ? 'Turn invite-only off' : 'Turn invite-only on'}</button>
        </section>
        <section class="card"><div class="card-head"><h3>Invited emails (${(v.invites || []).length})</h3><div class="row" style="gap:.3rem"><button class="btn btn-sm btn-ghost" data-admin="invite-message">Copy invite message</button><button class="btn btn-sm btn-primary" data-admin="invite-add">Invite people</button></div></div>
          <p class="muted small">Motiq doesn’t send emails yet, so let them know yourself. “Copy invite message” gives you a message with the link.</p>
          ${searchBox('Search invited emails')}
          <div class="table-wrap"><table class="team-table admin-table"><thead><tr><th>Email</th><th>Note</th><th>Status</th><th>Invited</th><th></th></tr></thead><tbody>
          ${rows.map((i) => `<tr><td>${esc(i.email)}</td><td class="small">${esc(i.note || '–')}</td><td>${status(i)}${i.last_sign_in_at ? `<div class="muted small">Last in ${esc(when(i.last_sign_in_at))}</div>` : ''}</td><td class="small">${esc(day(i.created_at))}</td>
            <td><button class="btn btn-sm btn-ghost btn-danger" data-admin="invite-remove" data-email="${esc(i.email)}">Remove</button></td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nobody invited yet.</td></tr>'}
          </tbody></table></div></section>
        ${on && (v.waiting || []).length ? `<section class="card"><div class="card-head"><h3>Signed in without an invite (${v.waiting.length})</h3></div>
          <p class="muted small">These accounts exist but can’t use Motiq yet. Invite one to let them in.</p>
          <ul class="list admin-list">${v.waiting.map((w) => `<li class="admin-item"><div class="main">${esc(w.email)} <span class="muted small">· ${esc(when(w.created_at))}</span></div><button class="btn btn-sm" data-admin="invite-one" data-email="${esc(w.email)}">Let in</button></li>`).join('')}</ul></section>` : ''}`;
    });
  }

  function pilot() {
    return wrap('pilot', (p) => `      <section class="card"><div class="card-head"><h3>Invite codes</h3><button class="btn btn-sm btn-primary" data-admin="add-code">New code</button></div>
        <p class="muted small">A code you can give a whole group. Someone who signs in without an invite enters it on the first screen and they’re in. ${n(p.members)} accounts have used one.</p>
        <div class="table-wrap"><table class="team-table admin-table"><thead><tr><th>Code</th><th>Note</th><th>Used</th><th>Made</th><th></th></tr></thead><tbody>
        ${(p.codes || []).map((c) => `<tr><td class="mono"><strong>${esc(c.code)}</strong></td><td class="small">${esc(c.note || '–')}</td><td class="num">${c.uses} of ${c.max_uses}${c.uses >= c.max_uses ? ' <span class="pill">Full or stopped</span>' : ''}</td><td class="small">${esc(day(c.created_at))}</td>
          <td>${c.uses < c.max_uses ? `<button class="btn btn-sm btn-ghost" data-admin="stop-code" data-code="${esc(c.code)}">Stop</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">No codes yet.</td></tr>'}
        </tbody></table></div></section>
      <section class="card"><div class="card-head"><h3>Paid plans</h3><span class="pill">${p.billing_enabled ? 'On' : 'Off'}</span></div>
        <p class="small muted">Stays off until Stripe is set up. While it’s off, every team has full access.</p></section>`);
  }

  function log() {
    return wrap('log', (list) => {
      const rows = list.filter((l) => matches(l.action, l.target, l.reason, l.admin_email));
      return `<section class="card"><div class="card-head"><h3>Admin log</h3><button class="btn btn-sm btn-ghost" data-admin="csv" data-k="log">Download CSV</button></div>
        <p class="muted small">Every admin page you open and every change you make. It can’t be edited or deleted.</p>
        ${searchBox('Search the log')}
        <div class="table-wrap"><table class="team-table admin-table"><thead><tr><th>When</th><th>What</th><th>Which</th><th>Reason</th><th>By</th></tr></thead><tbody>
        ${rows.map((l) => `<tr><td class="small" title="${esc(new Date(l.at).toLocaleString())}">${esc(when(l.at))}</td><td>${esc(l.action === 'view' ? 'Opened' : l.action)}</td><td class="small">${esc(l.target)}</td><td class="small">${esc(l.reason || '')}</td><td class="small">${esc(l.admin_email)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nothing yet.</td></tr>'}
        </tbody></table></div></section>`;
    });
  }

  // ---------- support view (read-only) ----------
  function supportView() {
    const s = support;
    const head = (extra = '') => `<div class="row" style="justify-content:space-between;align-items:center;gap:.5rem;flex-wrap:wrap"><h1 class="page-title" style="margin:0">Support view: ${esc(s.teamName || 'Team')}</h1>
      <button class="btn btn-sm" data-admin="support-close">Close support view</button></div>${extra}`;
    if (s.loading) return head() + '<div class="card empty"><div class="spinner"></div>Loading…</div>';
    if (s.error) return head() + `<div class="card empty"><p>${esc(s.error)}</p></div>`;
    const v = s.value;
    const recs = v.records || [];
    const byColl = {};
    for (const r of recs) (byColl[r.coll] = byColl[r.coll] || []).push(r);
    const athletes = (byColl.athletes || []).map((r) => ({ id: r.id, ...(r.data || {}) }));
    const analyses = (byColl.analyses || []).map((r) => ({ id: r.id, ...(r.data || {}) }));
    const injuries = (byColl.injuries || []).map((r) => ({ id: r.id, ...(r.data || {}) }));
    const mins = Math.max(0, Math.round((new Date(v.expires_at).getTime() - Date.now()) / 60000));
    const banner = `<div class="banner warn admin-banner" role="note">Read-only. Opened for: “${esc(s.reason || '')}”. Closes in about ${mins} min. Everything you open is logged.${v.hidden ? ` ${v.hidden} athlete${v.hidden === 1 ? ' is' : 's are'} hidden until a parent approves.` : ''}</div>`;
    const last = (arr, k = 5) => (Array.isArray(arr) ? arr.slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))).slice(0, k) : []);
    const athleteCard = (a) => {
      const ck = last(a.checkins);
      const wk = last(a.workouts);
      const forms = analyses.filter((x) => x.athleteId === a.id).slice(-5).reverse();
      const inj = injuries.filter((x) => x.athleteId === a.id);
      return `<section class="card span-6"><div class="card-head"><h3>${esc(a.name || 'Athlete')}</h3><span class="muted small">${esc(a.sport || '')}${a.position ? ' · ' + esc(a.position) : ''}${a.birthdate ? ' · born ' + esc(a.birthdate.slice(0, 4)) : ''}</span></div>
        <p class="small"><strong>Check-ins:</strong> ${(a.checkins || []).length} · <strong>Workouts:</strong> ${(a.workouts || []).length} · <strong>Form checks:</strong> ${forms.length ? analyses.filter((x) => x.athleteId === a.id).length : 0}${inj.length ? ` · <strong>Injuries:</strong> ${inj.length}` : ''}</p>
        ${ck.length ? `<div class="small"><strong>Last check-ins</strong><ul class="admin-mini">${ck.map((c) => `<li>${esc(c.date)}: sleep ${esc(c.sleep)}h, soreness ${esc(c.soreness)}/5${c.note ? ` · “${esc(c.note)}”` : ''}</li>`).join('')}</ul></div>` : ''}
        ${wk.length ? `<div class="small"><strong>Last workouts</strong><ul class="admin-mini">${wk.map((w) => `<li>${esc(w.date)}: ${esc(w.title || w.name || w.type || 'Session')}${w.rpe ? ` · RPE ${esc(w.rpe)}` : ''}${w.minutes || w.duration ? ` · ${esc(w.minutes || w.duration)} min` : ''}</li>`).join('')}</ul></div>` : ''}
        ${forms.length ? `<div class="small"><strong>Form checks</strong><ul class="admin-mini">${forms.map((f) => `<li>${esc(f.date || (f.ts ? new Date(f.ts).toLocaleDateString() : ''))} ${esc(f.exercise || f.name || '')}${f.score != null ? ` · score ${esc(f.score)}` : ''}${f.cloud && f.cloud.video ? ` <button class="btn btn-sm btn-ghost" data-admin="video" data-path="${esc(f.cloud.video)}">Watch video</button>` : ''}</li>`).join('')}</ul></div>` : ''}
        <details><summary class="small">All saved data for this athlete</summary><pre class="admin-pre">${esc(JSON.stringify(a, null, 2).slice(0, 20000))}</pre></details>
      </section>`;
    };
    const other = Object.keys(byColl).filter((k) => k !== 'athletes');
    return `${head(banner)}
      <div id="admin-video"></div>
      <div class="grid">${athletes.map(athleteCard).join('') || '<div class="card empty span-12"><p>No athletes to show.</p></div>'}</div>
      <section class="card"><div class="card-head"><h3>Team records</h3></div>
        <p class="muted small">Everything else the team has synced (plans, messages, events and so on). Private notes are never shown.</p>
        ${other.map((k) => `<details><summary>${esc(k)} (${byColl[k].length})</summary><pre class="admin-pre">${esc(JSON.stringify(byColl[k].map((r) => r.data), null, 2).slice(0, 40000))}</pre></details>`).join('') || '<p class="muted">Nothing else.</p>'}
      </section>`;
  }

  async function openSupport(id, name) {
    const why = root.Dialogs
      ? await root.Dialogs.prompt(`Why do you need to look inside ${name || 'this team'}? This is saved in the admin log.`, { title: 'Open support view', placeholder: 'e.g. Coach says check-ins aren’t syncing', required: true, multiline: true, ok: 'Open for 1 hour' })
      : null;
    if (!why || why.trim().length < 5) return why == null ? null : ctx.toast('Write a short reason first.');
    support = { teamId: id, teamName: name, reason: why.trim(), loading: true };
    ctx.render();
    try {
      await rpc('admin_support_open', { t: id, why: why.trim() });
      support.value = await rpc('admin_support_records', { t: id });
      support.teamName = support.value.team || name;
    } catch (e) {
      support.error = e && e.message ? e.message : 'Couldn’t open the support view.';
    }
    support.loading = false;
    ctx.render();
  }

  async function closeSupport() {
    const s = support;
    support = null;
    ctx.render();
    if (s) rpc('admin_support_close', { t: s.teamId }).catch(() => {});
  }

  async function playVideo(path) {
    const s = support;
    if (!s) return;
    try {
      await rpc('admin_support_video', { t: s.teamId, path });
      const blob = await Cloud().downloadMedia(path);
      if (!blob) return ctx.toast('That video isn’t available (it may be waiting on a parent, or was deleted).');
      const box = document.getElementById('admin-video');
      if (!box) return;
      const url = URL.createObjectURL(blob);
      box.innerHTML = `<section class="card"><div class="card-head"><h3>Video</h3><button class="btn btn-sm btn-ghost" data-admin="video-close">Close</button></div><video controls playsinline src="${url}" style="width:100%;max-height:60vh;border-radius:10px;background:#000"></video></section>`;
      box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) {
      ctx.toast(e && e.message ? e.message : 'Couldn’t open the video.');
    }
  }

  // ---------- deleting ----------
  // Videos go first (Storage files can't be removed from SQL); the server only allows it for what's being deleted.
  const removeFiles = (files) => (files && files.length ? Cloud().removeMedia(files) : Promise.resolve(0));

  async function deleteTeam(id, name) {
    const typed = root.Dialogs ? await root.Dialogs.prompt(`This deletes “${name}” for everyone: every athlete’s data, videos, messages and logins on that team. It can’t be undone. Type the team name to confirm.`, { title: 'Delete team', placeholder: name, required: true, ok: 'Delete team' }) : null;
    if (!typed) return;
    try {
      const files = await rpc('admin_delete_team_start', { t: id, confirm_name: typed });
      await removeFiles(files);
      await rpc('admin_delete_team_finish', { t: id });
      ctx.toast(`Deleted ${name}`);
    } catch (e) {
      return ctx.toast(e && e.message ? e.message : 'Couldn’t delete it.');
    }
    delete data.teams;
    delete data.overview;
    delete data.accounts;
    ctx.render();
  }

  async function deleteAccount(id, email) {
    const typed = root.Dialogs ? await root.Dialogs.prompt(`This deletes ${email}’s login and their data. Teams where they’re the only coach are deleted with everything in them. It can’t be undone. Type their email to confirm.`, { title: 'Delete account', placeholder: email, required: true, ok: 'Delete account' }) : null;
    if (!typed) return;
    try {
      const files = await rpc('admin_delete_account_start', { uid: id, confirm_email: typed });
      await removeFiles(files);
      await rpc('admin_delete_account_finish', { uid: id, confirm_email: typed });
      ctx.toast(`Deleted ${email}`);
    } catch (e) {
      return ctx.toast(e && e.message ? e.message : 'Couldn’t delete it.');
    }
    delete data.accounts;
    delete data.teams;
    delete data.overview;
    ctx.render();
  }

  // ---------- CSV ----------
  const csvCell = (v) => {
    const s = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    const safe = /^[=+\-@\t\r]/.test(s) ? "'" + s : s; // no spreadsheet formulas
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  function toCSV(rows, cols) {
    return [cols.map((c) => c[1]).join(','), ...rows.map((r) => cols.map((c) => csvCell(typeof c[0] === 'function' ? c[0](r) : r[c[0]])).join(','))].join('\n');
  }
  const CSV = {
    accounts: [['email'], ['created_at', 'signed_up'], ['last_sign_in_at', 'last_sign_in'], ['provider'], [(u) => (u.teams || []).map((t) => `${t.team} (${t.role})`).join('; '), 'teams']],
    consent: [['athlete'], ['team'], ['age'], ['status'], ['method'], ['guardian_name', 'parent'], ['recorded_by'], ['consent_at']],
    requests: [['created_at', 'asked'], ['name'], ['email'], ['team'], ['role'], ['sport'], ['team_size'], [(w) => (w.signed_up ? 'signed up' : w.invited ? 'invited' : 'not yet'), 'status']],
    log: [['at', 'when'], ['action'], ['target'], ['reason'], ['admin_email', 'by']],
  };
  function downloadCSV(key) {
    const d = data[key];
    const list = d && (Array.isArray(d.value) ? d.value : key === 'requests' && d.value ? d.value.requests : null);
    if (!list) return;
    const cols = CSV[key].map((c) => [c[0], c[1] || c[0]]);
    const blob = new Blob([toCSV(list, cols)], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `motiq-${key}-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    rpc('admin_log_list', { n: 1 }).catch(() => {}); // keeps the session fresh; the section open was logged already
  }

  async function addInvites(emails, note) {
    try {
      const added = await rpc('admin_invite_add', { emails, note: note || '' });
      ctx.toast(added === 1 ? '1 person invited' : `${added} people invited`);
      load('invites', true);
      delete data.overview;
    } catch (err) {
      ctx.toast(err.message);
    }
  }

  // ---------- events ----------
  async function onClick(e) {
    const el = e.target.closest('[data-admin]');
    if (!el) return;
    const k = el.dataset.admin;
    switch (k) {
      case 'tab':
        section = el.dataset.k;
        filter = '';
        return ctx.render();
      case 'reload':
        if (RPC[section]) load(section, true);
        return ctx.render();
      case 'support':
        return openSupport(el.dataset.id, el.dataset.name);
      case 'support-close':
        return closeSupport();
      case 'video':
        return playVideo(el.dataset.path);
      case 'video-close': {
        const box = document.getElementById('admin-video');
        if (box) box.innerHTML = '';
        return;
      }
      case 'codes':
        if (root.Dialogs && !(await root.Dialogs.confirm(`Make new join codes for ${el.dataset.name}? The old codes stop working. People already on the team stay on it.`, { ok: 'Make new codes' }))) return;
        try {
          await rpc('admin_new_codes', { t: el.dataset.id });
          ctx.toast('New codes made');
          load('teams', true);
        } catch (err) {
          ctx.toast(err.message);
        }
        return;
      case 'delete-team':
        return deleteTeam(el.dataset.id, el.dataset.name);
      case 'delete-account':
        return deleteAccount(el.dataset.id, el.dataset.email);
      case 'resolve':
        try {
          await rpc('admin_resolve', { kind: el.dataset.kind, item: Number(el.dataset.id), done: el.dataset.done === '1' });
          load('inbox', true);
        } catch (err) {
          ctx.toast(err.message);
        }
        return;
      case 'invite-only':
        if (el.dataset.on === '0' && !(await root.Dialogs.confirm('Anyone will be able to create an account and use Motiq, including making teams.', { title: 'Turn invite-only off?', ok: 'Turn it off' }))) return;
        try {
          await rpc('admin_set_invite_only', { on_off: el.dataset.on === '1' });
          ctx.toast(el.dataset.on === '1' ? 'Invite-only is on' : 'Invite-only is off');
          load('invites', true);
          delete data.overview;
        } catch (err) {
          ctx.toast(err.message);
        }
        return;
      case 'add-code': {
        if (!root.Dialogs) return;
        const code = await root.Dialogs.prompt('Code people will type (letters and numbers). Leave blank for a random one.', { title: 'New invite code', placeholder: 'e.g. SPRING2027' });
        if (code == null) return;
        const note = await root.Dialogs.prompt('Who is it for?', { title: 'Note', placeholder: 'e.g. Varsity baseball test group' });
        if (note == null) return;
        const uses = await root.Dialogs.prompt('How many accounts can use it?', { title: 'Uses', value: '20', type: 'number' });
        if (uses == null) return;
        try {
          const made = await rpc('admin_add_code', { c: code, note, max_uses: Math.round(Number(uses)) || 20 });
          root.Dialogs.showText(String(made), { title: 'Invite code made', intro: 'People enter this after they sign in (“Have an invite code?”).', rows: 1 });
          load('pilot', true);
        } catch (err) {
          ctx.toast(err.message);
        }
        return;
      }
      case 'stop-code':
        if (!(await root.Dialogs.confirm(`Stop ${el.dataset.code}? Accounts that already used it keep their access.`, { ok: 'Stop code' }))) return;
        try {
          await rpc('admin_stop_code', { c: el.dataset.code });
          load('pilot', true);
        } catch (err) {
          ctx.toast(err.message);
        }
        return;
      case 'csv':
        return downloadCSV(el.dataset.k);
      case 'invite-add': {
        const list = await root.Dialogs.prompt('Emails to invite, one per line or separated by commas. They sign in with that email or with Google.', { title: 'Invite people', multiline: true, required: true, maxlength: 5000, placeholder: 'coach@school.org' });
        if (!list) return;
        const note = await root.Dialogs.prompt('Note for yourself (optional)', { title: 'Who are they?', placeholder: 'e.g. Lincoln HS coaches' });
        if (note == null) return;
        return addInvites(list.split(/[\s,;]+/).filter(Boolean), note);
      }
      case 'request-invite':
        await addInvites([el.dataset.email], el.dataset.name ? `Website request: ${el.dataset.name}` : 'Website request');
        return load('requests', true);
      case 'message-done':
        try {
          await rpc('admin_message_done', { p_id: Number(el.dataset.id), p_done: el.dataset.done === '1' });
          load('requests', true);
        } catch (err) {
          ctx.toast(err.message);
        }
        return;
      case 'invite-one':
        return addInvites([el.dataset.email], 'Let in from admin');
      case 'invite-remove':
        if (!(await root.Dialogs.confirm(`Remove ${el.dataset.email} from the invite list? If they’re not on a team and have no invite code, they lose access.`, { ok: 'Remove', danger: true }))) return;
        try {
          await rpc('admin_invite_remove', { p_email: el.dataset.email });
          load('invites', true);
        } catch (err) {
          ctx.toast(err.message);
        }
        return;
      case 'invite-message': {
        const link = location.origin + location.pathname.replace(/[^/]*$/, '') + '?start';
        root.Dialogs.showText(`You’re invited to try Motiq, the training app for athletes and coaches.\n\nOpen ${link} and create an account with this email address (or sign in with Google using it). Coaches: tap “I’m a coach” to set up your team.`, { title: 'Invite message', intro: 'Copy this into a text or email.', rows: 6 });
        return;
      }
    }
  }

  function onInput(e) {
    if (!e.target.matches || !e.target.matches('[data-admin-filter]')) return;
    filter = e.target.value.trim().toLowerCase();
    const pos = e.target.selectionStart;
    ctx.render();
    const box = document.querySelector('[data-admin-filter]');
    if (box) {
      box.focus();
      try {
        box.setSelectionRange(pos, pos);
      } catch {}
    }
  }

  function init(c) {
    ctx = c;
    document.addEventListener('click', onClick);
    document.addEventListener('input', onInput);
  }

  // Signed out or switched account: forget everything.
  function onStatus(s) {
    const uid = s && s.signedIn ? s.userId || s.email || '?' : '';
    if (uid !== checkedFor) {
      admin = null;
      checkedFor = '';
      reset();
    }
  }

  root.AdminUI = { init, card, view, onStatus, isAdmin: () => !!admin, _csv: { toCSV, csvCell } };
})(window);
