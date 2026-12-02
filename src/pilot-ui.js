/*
 * Team › Test group (coach): everything for running a small pilot (ideas 17-23, 26 and the coach consent
 * override), plus the athlete's weekly 3-question feedback card on Today.
 * Logic lives in pilot.js. Browser only: window.PilotUI.
 */
(function (root) {
  'use strict';
  let ctx;
  const Pi = () => root.Pilot;
  const esc = (s) => ctx.esc(s);
  const today = () => ctx.C.toISODate(new Date());
  const APP = 'https://getmotiq.app/';
  const parentCodes = {}; // athleteId -> code, fetched on demand

  const cloud = () => {
    const Cl = root.Cloud;
    return Cl && Cl.enabled && Cl.enabled() && Cl.status().signedIn && Cl.status().team && Cl.status().team.role === 'coach' ? Cl : null;
  };
  const consents = () => (cloud() && cloud().consentsMap ? cloud().consentsMap() : {});
  const teamName = () => ctx.state().team.name || 'our team';

  function view() {
    const st = ctx.state();
    const t = today();
    const s = Pi().stats(st, t, { consents: consents() });
    const pilot = st.team.pilot || { on: false, start: null, end: null };
    const max = Math.max(1, ...s.weeks.map((w) => w.active));
    return `<h1 class="page-title">Test group</h1>
      <p class="muted" style="margin-top:0">Everything for running a small pilot: invites, parent consent, a quick start for your sport, weekly feedback and a clean finish.</p>
      <div class="grid">
        <section class="card span-12"><div class="card-head"><h3>Test group mode</h3>${pilot.on ? '<span class="pill good">On</span>' : '<span class="pill">Off</span>'}</div>
          <form id="pilot-mode" class="grid-2" onsubmit="return false">
            <label class="check" style="grid-column:1/-1"><input type="checkbox" name="on" ${pilot.on ? 'checked' : ''}/> <span>Ask athletes 3 quick questions each week and track how the pilot is going</span></label>
            <label>Starts <input type="date" name="start" value="${esc(pilot.start || t)}"/></label>
            <label>Ends <input type="date" name="end" value="${esc(pilot.end || ctx.C.addDays(t, 42))}"/></label>
          </form>
          <button class="btn btn-sm btn-primary" data-pilot="save-mode" style="margin-top:.5rem">Save</button>
        </section>

        <section class="card span-12"><div class="card-head"><h3>How it’s going</h3><span class="muted small">Last 7 days</span></div>
          <div class="stat-row">
            <div><span class="eyebrow">Active athletes</span><strong class="num">${s.active7}<small> / ${s.athletes}</small></strong></div>
            <div><span class="eyebrow">Check-in rate</span><strong class="num">${s.checkinRate}%</strong></div>
            <div><span class="eyebrow">Sessions done</span><strong class="num">${s.completed7}<small> / ${s.assigned7} assigned</small></strong></div>
            <div><span class="eyebrow">Form checks</span><strong class="num">${s.formChecks7}</strong><span class="muted small">${s.liveSets7} live sets</span></div>
            <div><span class="eyebrow">Tests logged</span><strong class="num">${s.tests7}</strong></div>
            <div><span class="eyebrow">Usefulness</span><strong class="num">${s.feedback.avgUseful != null ? s.feedback.avgUseful + '<small> / 5</small>' : '–'}</strong><span class="muted small">${s.feedback.thisWeek} answered this week</span></div>
          </div>
          <div class="pilot-weeks" aria-label="Active athletes per week">${s.weeks.map((w) => `<div><i style="height:${Math.round((w.active / max) * 100)}%"></i><span class="small muted">${esc(ctx.fmtDate(w.to, { month: 'short', day: 'numeric' }))}</span><b class="small">${w.active}</b></div>`).join('')}</div>
          ${s.feedback.recent.length ? `<h4 style="margin:1rem 0 .4rem">What athletes said</h4><ul class="list small">${s.feedback.recent.map((f) => `<li><div class="main"><strong>${esc(ctx.athleteName(f.athlete))}</strong> <span class="muted">· week of ${esc(ctx.fmtDate(f.week, { month: 'short', day: 'numeric' }))} · ${f.useful}/5</span>${f.confusing ? `<div>😕 ${esc(f.confusing)}</div>` : ''}${f.wish ? `<div>💡 ${esc(f.wish)}</div>` : ''}</div></li>`).join('')}</ul>` : `<p class="muted small">${pilot.on ? 'Weekly answers show up here.' : 'Turn on test group mode to collect weekly answers.'}</p>`}
        </section>

        ${quickStartCard()}
        ${invitesCard()}
        ${consentCard()}

        <section class="card span-6"><div class="card-head"><h3>Safer defaults for under-18s</h3><span class="pill good">Automatic</span></div>
          <ul class="small" style="margin:0;padding-left:1.1rem">${Pi().MINOR_DEFAULTS.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
          <p class="muted small">Athletes (with their parents) can change their own sharing settings later.</p></section>
        <section class="card span-6"><div class="card-head"><h3>Keeping the cloud awake</h3></div>
          <p class="small" style="margin-top:0">The free Supabase plan pauses after about a week with no use. A small scheduled job pings it every two days so a quiet week (or a holiday) can’t switch your team off. Upgrading to Supabase Pro removes pausing completely.</p></section>

        ${endCard()}
      </div>`;
  }

  // ---------- 22 ----------
  function quickStartCard() {
    const st = ctx.state();
    const sport = st.team.sport || '';
    return `<section class="card span-12"><div class="card-head"><h3>Team quick start</h3><span class="muted small">Any sport</span></div>
      <p class="muted small" style="margin-top:0">Pick your sport. Every athlete gets a starter program matched to their sport, position, age and level, and a testing day goes on the calendar for week one.</p>
      <form id="pilot-qs" class="grid-2" onsubmit="return false">
        <label>Sport <select name="sport"><option value="">Pick a sport</option>${ctx.sportOptions(sport)}</select></label>
        <label>Season <select name="phase"><option value="off">Off-season</option><option value="pre" selected>Pre-season</option><option value="in">In-season</option><option value="post">Post-season</option></select></label>
        <label>Days a week <select name="days">${[2, 3, 4].map((n) => `<option ${n === 3 ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
        <label>Minutes <select name="minutes">${[30, 45, 60, 75].map((n) => `<option ${n === 60 ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
        <label>Weeks <select name="weeks">${[4, 6, 8].map((n) => `<option ${n === 6 ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
        <label>Start <input type="date" name="start" value="${ctx.C.addDays(ctx.C.startOfWeek(today()), 7)}"/></label>
        <label class="check" style="grid-column:1/-1"><input type="checkbox" name="all" checked/> <span>Everyone on the roster plays this sport (positions still get their own programs)</span></label>
      </form>
      <button class="btn btn-sm btn-primary" data-pilot="quick-start" style="margin-top:.5rem">Build starter programs</button>
    </section>`;
  }

  // ---------- 19 ----------
  function invitesCard() {
    const signed = !!cloud();
    return `<section class="card span-6"><div class="card-head"><h3>Invite athletes</h3></div>
      <p class="muted small" style="margin-top:0">Paste names (one per line). Each athlete gets a personal code and a QR code on a printable sheet, with a letter for parents of under-18s.</p>
      <textarea id="pilot-names" rows="5" placeholder="Jordan Lee&#10;Sam Patel&#10;…" style="width:100%"></textarea>
      <label class="check small"><input type="checkbox" id="pilot-minors" checked/> <span>These athletes are under 18 (add parent letters)</span></label>
      <div class="row" style="gap:.4rem;flex-wrap:wrap;margin-top:.4rem">
        <button class="btn btn-sm btn-primary" data-pilot="add-invite" ${signed ? '' : 'disabled'}>Add and print invites</button>
        <button class="btn btn-sm" data-pilot="print-roster" ${signed ? '' : 'disabled'}>Print invites for everyone not signed in</button>
      </div>
      ${signed ? '' : '<p class="muted small">Sign in as the team’s coach (Settings › Account) to make invite codes.</p>'}
    </section>`;
  }

  // ---------- 20 ----------
  function consentCard() {
    const rows = Pi().consentRows(ctx.state(), consents(), today());
    const signed = !!cloud();
    const pill = { approved: 'good', attested: 'good', waiting: 'warn', 'no-code': 'warn' };
    return `<section class="card span-6"><div class="card-head"><h3>Parent consent</h3><span class="muted small">${rows.filter((r) => r.status === 'approved' || r.status === 'attested').length} of ${rows.length} done</span></div>
      ${rows.length ? `<ul class="list small">${rows.map((r) => `<li><div class="main"><strong>${esc(ctx.athleteName(r.athlete))}</strong>${r.age != null ? ` <span class="muted">· ${r.age}</span>` : ''}<div><span class="pill ${pill[r.status]}">${esc(Pi().STATUS[r.status])}</span>${r.at ? ` <span class="muted">${esc(new Date(r.at).toLocaleDateString())}</span>` : ''}${r.status === 'attested' && r.by ? `<div class="muted">${esc(r.by)}</div>` : ''}</div></div>
          ${signed ? `<div class="row" style="gap:.3rem;flex-wrap:wrap;justify-content:flex-end">
            ${r.status !== 'approved' ? `<button class="btn btn-sm" data-pilot="letter" data-id="${esc(r.athlete.id)}">${r.status === 'no-code' ? 'Parent letter' : 'Resend letter'}</button>` : ''}
            ${r.status === 'waiting' || r.status === 'no-code' ? (r.age == null || (r.age >= 13 && r.age < 18) ? `<button class="btn btn-sm btn-ghost" data-pilot="attest" data-id="${esc(r.athlete.id)}">Form on file</button>` : `<span class="muted" title="${esc(r.attest.reason)}">Parent must approve</span>`) : ''}
            ${r.status === 'attested' ? `<button class="btn btn-sm btn-ghost" data-pilot="unattest" data-id="${esc(r.athlete.id)}">Undo</button>` : ''}
          </div>` : ''}</li>`).join('')}</ul>` : '<p class="muted small">No athletes under 18 yet. When an athlete adds a birthday under 18, they show up here.</p>'}
      <p class="muted small">“Form on file” is for when a parent signed a paper or school consent form. It’s logged with your name and the date, the athlete and parent see it, a parent can withdraw it any time with their code, and it can’t be used for anyone under 13.</p>
    </section>`;
  }

  // ---------- 26 ----------
  function endCard() {
    const signed = !!cloud();
    return `<section class="card span-12"><div class="card-head"><h3>End of the pilot</h3></div>
      <p class="muted small" style="margin-top:0">Download a full copy first. Deleting removes the team, every athlete’s data, parent links and shared videos from the cloud, then clears this device. It can’t be undone.</p>
      <div class="row" style="gap:.4rem;flex-wrap:wrap">
        <button class="btn btn-sm" data-pilot="backup">⬇ Download everything (.json)</button>
        ${root.WorkbookUI ? '<button class="btn btn-sm" data-workbook="xlsx">⬇ Spreadsheet (.xlsx)</button>' : ''}
        <button class="btn btn-sm btn-danger" data-pilot="delete-team" ${signed ? '' : 'disabled'}>Delete the team’s data</button>
      </div></section>`;
  }

  // ---------- athlete: weekly feedback (23) ----------
  function feedbackCard(a) {
    if (!Pi() || !a || !Pi().feedbackDue(ctx.state(), a, today())) return '';
    const q = Pi().QUESTIONS;
    return `<section class="card span-12 pilot-fb"><div class="card-head"><h3>3 quick questions</h3><span class="muted small">Helps your coach improve the test group</span></div>
      <form id="pilot-fb" onsubmit="return false">
        <p style="margin:.2rem 0">${esc(q[0].text)}</p>
        <div class="segmented" role="radiogroup" aria-label="${esc(q[0].text)}">${q[0].scale.map((l, i) => `<label><input type="radio" name="useful" value="${i + 1}"/> ${i + 1}<span class="sr-only"> ${esc(l)}</span></label>`).join('')}</div>
        <div class="muted small row"><span>${esc(q[0].scale[0])}</span><div class="spacer"></div><span>${esc(q[0].scale[4])}</span></div>
        <label>${esc(q[1].text)}<textarea name="confusing" rows="2" maxlength="500"></textarea></label>
        <label>${esc(q[2].text)}<textarea name="wish" rows="2" maxlength="500"></textarea></label>
        <button class="btn btn-sm btn-primary" data-pilot="fb-send">Send</button>
      </form></section>`;
  }

  // ---------- actions ----------
  function openPrint(html) {
    if (root.Nav) return root.Nav.openReport(html, { title: 'Print sheet' });
    const w = window.open('', '_blank');
    if (!w) return ctx.toast('Allow pop-ups for Motiq to open the sheet.');
    w.document.open();
    w.document.write(html);
    w.document.close();
  }

  async function printInvites(athletes, minorsHint) {
    const Cl = cloud();
    if (!Cl) return;
    ctx.toast('Making invite codes…');
    await Cl.syncNow().catch(() => {}); // new roster cards must be online before their codes work
    const rows = [];
    for (const a of athletes) {
      const age = ctx.C.ageOn(a, today());
      const isMinor = age != null ? age < 18 : !!minorsHint;
      const code = await Cl.inviteCode(a.id).catch(() => null);
      if (!code) continue;
      const parentCode = isMinor ? (parentCodes[a.id] = parentCodes[a.id] || (await Cl.coachParentCode(a.id).catch(() => ''))) : '';
      rows.push({ name: a.name, code, parentCode, minor: isMinor });
    }
    if (!rows.length) return ctx.toast('Couldn’t make codes. Check your connection.');
    openPrint(Pi().inviteSheetHTML({ teamName: teamName(), coachName: ctx.coachName(), rows, appUrl: APP, qr: root.QR ? root.QR.svg : null }));
  }

  async function onClick(e) {
    const el = e.target.closest('[data-pilot]');
    if (!el) return;
    const st = ctx.state();
    const D = root.Dialogs;
    switch (el.dataset.pilot) {
      case 'save-mode': {
        const f = document.getElementById('pilot-mode');
        st.team.pilot = { on: f.on.checked, start: f.start.value || null, end: f.end.value || null };
        ctx.save();
        ctx.toast(f.on.checked ? 'Test group mode is on' : 'Test group mode is off');
        return ctx.render();
      }
      case 'quick-start': {
        const f = document.getElementById('pilot-qs');
        if (!f.sport.value) return ctx.toast('Pick your sport first');
        const n = st.athletes.filter((a) => a.name).length;
        if (!n) return ctx.toast('Add athletes first');
        if (D && !(await D.confirm(`Build ${f.weeks.value}-week starter programs for ${n} athletes and add a testing day? You can edit or remove them in Plan.`, { title: 'Team quick start', ok: 'Build programs' }))) return;
        try {
          const r = Pi().quickStart(st, { sport: f.sport.value, phase: f.phase.value, daysPerWeek: +f.days.value, minutes: +f.minutes.value, weeks: +f.weeks.value, start: f.start.value, setSport: f.all.checked ? 'all' : 'empty', today: today() });
          ctx.save();
          ctx.toast(`${r.programs.length} program${r.programs.length === 1 ? '' : 's'} · ${r.assignments.length} sessions · testing day ${ctx.fmtDate(r.event ? r.event.date : r.start, { month: 'short', day: 'numeric' })}`);
          return ctx.go('plan');
        } catch (err) {
          return ctx.toast(err.message);
        }
      }
      case 'add-invite': {
        const names = Pi().parseNames(document.getElementById('pilot-names').value);
        if (!names.length) return ctx.toast('Paste at least one name');
        const minors = document.getElementById('pilot-minors').checked;
        const existing = new Set(st.athletes.map((a) => a.name.trim().toLowerCase()));
        const added = names.filter((n) => !existing.has(n.toLowerCase())).map((name) => ctx.C.normalizeAthlete({ name, sport: st.team.sport || (st.athletes[0] && st.athletes[0].sport) || 'other' }));
        st.athletes.push(...added);
        ctx.save();
        const list = st.athletes.filter((a) => names.some((n) => n.toLowerCase() === a.name.trim().toLowerCase()));
        await printInvites(list, minors);
        return ctx.render();
      }
      case 'print-roster': {
        const Cl = cloud();
        const logins = Cl ? await Cl.logins().catch(() => []) : [];
        const claimed = new Set((logins || []).map((l) => l.athlete_id).filter(Boolean));
        const list = st.athletes.filter((a) => a.name && !claimed.has(a.id));
        if (!list.length) return ctx.toast('Everyone on the roster has signed in');
        return printInvites(list, document.getElementById('pilot-minors').checked);
      }
      case 'letter': {
        const a = ctx.athleteById(el.dataset.id);
        const Cl = cloud();
        if (!a || !Cl) return;
        try {
          parentCodes[a.id] = parentCodes[a.id] || (await Cl.coachParentCode(a.id));
        } catch (err) {
          return ctx.toast(err.message || 'Couldn’t get the parent code');
        }
        const text = Pi().parentLetter({ teamName: teamName(), coachName: ctx.coachName(), athleteName: a.name, parentCode: parentCodes[a.id], appUrl: APP });
        return D.showText(text, { title: `Letter for ${a.name}’s parent`, intro: 'Copy it into an email or text to the parent, or print it. The parent code is in step 2.', rows: 14 });
      }
      case 'attest': {
        const a = ctx.athleteById(el.dataset.id);
        const Cl = cloud();
        if (!a || !Cl) return;
        const ok = await D.html(`<h3 style="margin-top:0">Parent consent form on file</h3>
          <p>Use this only if ${esc(a.name)}’s parent or guardian signed a consent form (yours, or the school’s) that covers sharing training and health data with the coaching staff.</p>
          <ul class="small"><li>It’s logged with your name and today’s date.</li><li>${esc(a.name)} and their parent see that a coach recorded it.</li><li>A parent can withdraw it at any time with their parent code.</li><li>It can’t be used for athletes under 13.</li></ul>
          <label>Where is the form? <input id="attest-note" maxlength="200" placeholder="e.g. Signed school athletics form, Dec 1"/></label>
          <label class="check"><input type="checkbox" id="attest-ok" onchange="this.closest('.app-dialog').querySelector('[data-dlg-value=ok]').disabled=!this.checked"/> <span>I confirm a parent or guardian signed a consent form for ${esc(a.name)}</span></label>
          <div class="dialog-actions"><button type="button" class="btn" data-dlg-cancel>Cancel</button><button type="button" class="btn btn-primary" data-dlg-value="ok" disabled>Record it</button></div>`);
        if (ok !== 'ok') return;
        const note = (document.getElementById('attest-note') || {}).value || '';
        try {
          await Cl.attestConsent(a.id, true, ctx.coachName(), note);
          ctx.toast('Recorded. Their data will sync to you now.');
        } catch (err) {
          ctx.toast(err.message || 'Couldn’t record it');
        }
        return ctx.render();
      }
      case 'unattest': {
        const a = ctx.athleteById(el.dataset.id);
        const Cl = cloud();
        if (!a || !Cl || !(await D.confirm(`Remove the consent you recorded for ${a.name}? You’ll stop seeing their data until a parent approves.`, { ok: 'Remove' }))) return;
        try {
          await Cl.attestConsent(a.id, false);
          ctx.toast('Removed');
        } catch (err) {
          ctx.toast(err.message || 'Couldn’t remove it');
        }
        return ctx.render();
      }
      case 'backup': {
        const blob = new Blob([Pi().backup(st)], { type: 'application/json' });
        const fname = `${String(teamName()).toLowerCase().replace(/[^a-z0-9]+/g, '-')}-motiq-backup-${today()}.json`;
        if (root.Nav) {
          const r = await root.Nav.saveFile(blob, fname, 'application/json');
          return r === 'cancelled' ? undefined : ctx.toast(r === 'shared' ? 'Saved' : 'Downloaded');
        }
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `${String(teamName()).toLowerCase().replace(/[^a-z0-9]+/g, '-')}-motiq-backup-${today()}.json`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1500);
        return ctx.toast('Downloaded');
      }
      case 'delete-team': {
        const Cl = cloud();
        if (!Cl) return;
        const name = Cl.status().team.name || st.team.name || '';
        const typed = await D.prompt(`This permanently deletes ${name || 'the team'} from the cloud: every athlete’s data, parent links, the Sheets link and shared videos. Download a copy first. Type the team name to confirm.`, { title: 'Delete the team’s data?', placeholder: name, ok: 'Delete everything', required: true });
        if (!typed) return;
        if (typed.trim().toLowerCase() !== name.trim().toLowerCase()) return ctx.toast('The name didn’t match. Nothing was deleted.');
        try {
          const videos = await Cl.deleteTeam(typed.trim());
          ctx.wipeLocal();
          return ctx.toast(`Team deleted${videos ? ` (and ${videos} videos)` : ''}`);
        } catch (err) {
          return ctx.toast(err.message || 'Couldn’t delete. Nothing was changed on this device.');
        }
      }
      case 'fb-send': {
        const f = document.getElementById('pilot-fb');
        const useful = (f.querySelector('[name=useful]:checked') || {}).value;
        if (!useful) return ctx.toast('Pick a number for the first question');
        Pi().addFeedback(ctx.me(), { useful, confusing: f.confusing.value, wish: f.wish.value }, today());
        ctx.save();
        ctx.toast('Thanks! Your coach will see it.');
        return ctx.render();
      }
    }
  }

  function init(c) {
    ctx = c;
    document.addEventListener('click', onClick);
  }

  root.PilotUI = { init, view, feedbackCard };
})(window);
