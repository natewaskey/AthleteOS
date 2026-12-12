/*
 * End-to-end tests: a real browser uses the app the way a person would.
 * Run with `npm run e2e` (needs Playwright + Chromium; CI installs them).
 * Network calls to Supabase and Google Fonts are blocked so results don't depend on the internet.
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { chromium } = require('playwright');

let server, base, browser;

test.before(async () => {
  const mod = await import('./server.mjs');
  ({ server, url: base } = await mod.start());
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
});
test.after(async () => {
  if (browser) await browser.close();
  if (server) server.close();
});

// A fresh page with no saved data; collects any crash so each test can assert none happened.
async function fresh({ offlineCloud = true, viewport = { width: 1280, height: 860 }, acceptTerms = true } = {}) {
  const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
  // Invite-only starts locked until the server says otherwise; these tests use the app without an account.
  await context.addInitScript(() => {
    try {
      if (localStorage.getItem('motiq:invite-only') == null) localStorage.setItem('motiq:invite-only', '0');
    } catch {}
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  if (offlineCloud) await page.route(/supabase\.co|fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await page.goto(base + '?start');
  await page.waitForFunction(() => window.__booted === true || document.querySelector('#view').textContent.length > 0);
  // First-visit tips cover buttons; mark them all seen so clicks land.
  await page.evaluate(() => window.Tours && localStorage.setItem('athleteos:tours', JSON.stringify(Object.fromEntries(Object.keys(window.Tours.TOURS).map((k) => [k, 1])))));
  // Terms accepted on this device (the age and consent step has its own test).
  if (acceptTerms) await page.evaluate(() => window.Legal && localStorage.setItem('motiq:legal', JSON.stringify({ version: window.Legal.VERSION, acceptedAt: Date.now() })));
  return { context, page, errors };
}
const text = (page) => page.locator('#view').innerText();
async function soloAthlete(page) {
  await page.click('text=Continue without an account');
  await page.click('[data-mode=solo]');
}
async function demoTeam(page) {
  await page.click('[data-action=load-sample]');
  await page.waitForFunction(() => (JSON.parse(localStorage.getItem('athleteos:v1') || '{}').athletes || []).length > 1);
}
async function visit(page, route) {
  await page.evaluate((r) => { location.hash = r; }, route);
  await page.waitForTimeout(250);
  return text(page);
}

test('opens on the sign-in screen without errors', async () => {
  const { context, page, errors } = await fresh();
  const t = await text(page);
  assert.match(t, /Sign in/);
  assert.match(t, /Continue without an account/);
  assert.deepStrictEqual(errors, []);
  await context.close();
});

test('legal pages are reachable from the sign-in screen', async () => {
  const { context, page, errors } = await fresh();
  for (const [link, heading] of [['Privacy', /Privacy policy/i], ['Terms', /Terms of use/i]]) {
    const href = await page.locator(`a:has-text("${link}")`).first().getAttribute('href');
    assert.ok(href, `${link} link exists`);
    const res = await page.request.get(new URL(href, base).href);
    assert.strictEqual(res.status(), 200);
    assert.match(await res.text(), heading);
  }
  assert.deepStrictEqual(errors, []);
  await context.close();
});

test('age and consent step: under 13 is stopped, 13+ continues; trust center opens', async () => {
  const { context, page, errors } = await fresh({ acceptTerms: false });
  await page.click('text=Continue without an account');
  await page.click('[data-mode=solo]');
  await page.waitForSelector('#legal-gate');
  const y = new Date().getFullYear();
  await page.selectOption('#g-dob-m', '1');
  await page.selectOption('#g-dob-y', String(y - 10));
  await page.check('#legal-gate [name=agree]');
  await page.check('#legal-gate [name=health]');
  await page.click('#legal-gate [type=submit]');
  assert.match(await text(page), /13 and older/);
  await page.selectOption('#g-dob-y', String(y - 16));
  await page.check('#legal-gate [name=agree]');
  await page.check('#legal-gate [name=health]');
  await page.click('#legal-gate [type=submit]');
  await page.waitForSelector('#legal-gate', { state: 'detached' });
  const legal = await page.evaluate(() => JSON.parse(localStorage.getItem('athleteos:v1')).settings.legal);
  assert.ok(legal.acceptedAt && legal.minor === true);
  assert.match(await visit(page, 'trust'), /Trust center/);
  assert.deepStrictEqual(errors, []);
  await context.close();
});

test('solo athlete builds a program and starts it', async () => {
  const { context, page, errors } = await fresh();
  await soloAthlete(page);
  await visit(page, 'plan');
  await page.click('[data-prog-action=new]');
  await page.selectOption('select[name=goal]', { index: 0 });
  await page.selectOption('select[name=sport]', 'basketball');
  await page.selectOption('select[name=daysPerWeek]', '3');
  await page.click('button:has-text("Generate program")');
  await page.waitForSelector('[data-prog-action=save]', { timeout: 15000 });
  const preview = await text(page);
  assert.match(preview, /Week|Day|Session/i);
  await page.click('[data-prog-action=save]');
  await page.click('[data-prog-action=assign]');
  await page.waitForTimeout(500);
  // Starting a program may open a scheduling dialog; confirm it if so.
  const confirm = page.locator('dialog[open] button.btn-primary');
  if (await confirm.count()) await confirm.first().click();
  await page.waitForTimeout(500);
  const plans = await page.evaluate(() => JSON.parse(localStorage.getItem('athleteos:v1')).assignments.length);
  assert.ok(plans > 0, 'sessions were scheduled');
  assert.deepStrictEqual(errors, []);
  await context.close();
});

test('athlete logs a workout and it shows in history', async () => {
  const { context, page, errors } = await fresh();
  await soloAthlete(page);
  await visit(page, 'history');
  await page.click('#view [data-action=open-log]');
  await page.fill('#workout-form [name=title]', 'E2E lift');
  await page.fill('#workout-form [name=duration]', '45');
  await page.click('#workout-form button[type=submit]');
  await page.waitForTimeout(400);
  await visit(page, 'history');
  assert.match(await text(page), /E2E lift/);
  assert.deepStrictEqual(errors, []);
  await context.close();
});

test('every coach and athlete page opens on the demo team', async () => {
  const { context, page, errors } = await fresh();
  await demoTeam(page);
  for (const role of ['coach', 'athlete']) {
    await page.evaluate((r) => {
      const s = JSON.parse(localStorage.getItem('athleteos:v1'));
      s.session.role = r;
      localStorage.setItem('athleteos:v1', JSON.stringify(s));
    }, role);
    await page.reload();
    await page.waitForTimeout(400);
    const routes = await page.$$eval('#tabs [data-tab], #more-panel [data-tab]', (els) => [...new Set(els.map((e) => e.dataset.tab))]);
    assert.ok(routes.length >= 5, `${role} has sections`);
    for (const r of routes) {
      const t = await visit(page, r);
      assert.ok(t.trim().length > 20, `${role} page ${r} has content`);
    }
  }
  assert.deepStrictEqual(errors, []);
  await context.close();
});

test('a demo form check opens with its score and faults', async () => {
  const { context, page, errors } = await fresh();
  await demoTeam(page);
  await visit(page, 'form');
  const first = page.locator('#view [data-tab-link^="form/"], #view a[href^="#form/"], #view [data-form-open]').first();
  if (await first.count()) {
    await first.click();
  } else {
    const id = await page.evaluate(() => JSON.parse(localStorage.getItem('athleteos:v1')).analyses[0].id);
    await visit(page, 'form/' + id);
  }
  await page.waitForTimeout(400);
  assert.match(await text(page), /score|rep/i);
  assert.deepStrictEqual(errors, []);
  await context.close();
});

test('form checker: review queue, rep timeline, printable report, fast mode setting', async () => {
  const { context, page, errors } = await fresh();
  await demoTeam(page);
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('athleteos:v1'));
    s.session.role = 'coach';
    localStorage.setItem('athleteos:v1', JSON.stringify(s));
  });
  await page.reload();
  await page.waitForTimeout(300);
  await visit(page, 'form');
  await page.waitForSelector('.review-queue', { timeout: 15000 }); // demo checks are scored on first open
  const queue = page.locator('.review-queue');
  await queue.locator('[data-form-open]').first().click();
  await page.waitForSelector('#form-detail .score-card', { timeout: 15000 });
  // Result page: the answer up top, the rest in tabs.
  await page.click('[data-form-action=tab][data-ftab=charts]');
  const body = await text(page);
  assert.match(body, /Rep by rep/i, 'rep timeline shows');
  // One top fix leads, with a button that jumps to the rep that shows it.
  if (await page.locator('.top-fix').count()) {
    assert.match(await page.locator('.top-fix').innerText(), /Fix this first/i);
    const show = page.locator('.top-fix [data-form-action=show-fix]');
    if (await show.count()) await show.click();
  }
  await page.click('.menu-more > summary');
  const [popup] = await Promise.all([context.waitForEvent('page'), page.click('[data-form-action=report]')]);
  await popup.waitForLoadState();
  assert.match(await popup.content(), /Form report/);
  await popup.close();
  await visit(page, 'settings');
  assert.ok(await page.locator('[data-formplus=fast]').count(), 'fast mode setting');
  await page.evaluate(() => { const d = document.querySelector('[data-formplus=fast]').closest('details'); if (d) d.open = true; });
  await page.selectOption('[data-formplus=fast]', 'on');
  const v = await page.evaluate(() => JSON.parse(localStorage.getItem('athleteos:v1')).settings.fastMode);
  assert.strictEqual(v, 'on');
  assert.deepStrictEqual(errors, []);
  await context.close();
});

async function asRole(page, role) {
  await page.evaluate((r) => {
    const s = JSON.parse(localStorage.getItem('athleteos:v1'));
    s.session.role = r;
    localStorage.setItem('athleteos:v1', JSON.stringify(s));
  }, role);
  await page.reload();
  await page.waitForTimeout(300);
}

test('coach tools: today card, reports, exports, announcements answered by an athlete', async () => {
  const { context, page, errors } = await fresh();
  await demoTeam(page);
  await asRole(page, 'coach');
  await visit(page, 'team');
  assert.ok(await page.locator('.command-center').count(), 'Today card on the coach home');
  const reports = await visit(page, 'reports');
  assert.match(reports, /Testing report/);
  assert.match(reports, /Speed profiles/);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-teamplus=csv][data-kind=roster]')]);
  assert.match(dl.suggestedFilename(), /roster.*\.csv$/);
  const [popup] = await Promise.all([context.waitForEvent('page'), page.click('[data-teamplus=team-pdf]')]);
  await popup.waitForLoadState();
  assert.match(await popup.content(), /Team report/);
  await popup.close();
  await visit(page, 'messages');
  await page.fill('#announce-form [name=text]', 'Are you coming Saturday?');
  await page.fill('#announce-form [name=options]', 'Yes\nNo');
  await page.click('#announce-form [type=submit]');
  assert.match(await text(page), /0 of \d+ answered/);
  await asRole(page, 'athlete');
  await visit(page, 'today');
  await page.click('[data-teamplus=answer][data-choice="0"]');
  const answers = await page.evaluate(() => JSON.parse(localStorage.getItem('athleteos:v1')).announcements.filter((x) => x.kind === 'answer').length);
  assert.strictEqual(answers, 1);
  assert.match(await visit(page, 'speed'), /Speed profile/);
  assert.deepStrictEqual(errors, []);
  await context.close();
});

test('works on a phone-sized screen', async () => {
  const { context, page, errors } = await fresh({ viewport: { width: 390, height: 844 } });
  await demoTeam(page);
  assert.ok(await page.locator('#bottombar .tab-item').count() >= 4, 'bottom tabs show');
  await page.click('[data-action=open-more]');
  assert.ok(await page.locator('#more-sheet:not([hidden])').count(), 'More sheet opens');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 1, `no sideways scrolling (overflow ${overflow}px)`);
  assert.deepStrictEqual(errors, []);
  await context.close();
});

test('the app still opens offline after the first visit', async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route(/supabase\.co|fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await page.goto(base + '?start');
  await page.evaluate(() => navigator.serviceWorker && navigator.serviceWorker.ready);
  await page.reload();
  await page.evaluate(() => navigator.serviceWorker && navigator.serviceWorker.ready);
  await page.waitForTimeout(1500);
  await context.setOffline(true);
  await page.reload();
  await page.waitForTimeout(800);
  assert.match(await text(page), /Motiq|Sign in|Welcome/);
  assert.deepStrictEqual(errors, []);
  await context.close();
});

test('builder: equipment setup, compare versions, swap an exercise, share and import a code', async () => {
  const { context, page, errors } = await fresh();
  await soloAthlete(page);
  await visit(page, 'plan');
  await page.click('[data-prog-action=new]');
  await page.click('[data-prog-action=equip-profile][data-id="preset:hotel"]');
  assert.strictEqual(await page.locator('input[name=equipment][value=barbell]').isChecked(), false, 'hotel setup unticks the barbell');
  await page.click('button:has-text("Generate program")');
  await page.waitForSelector('[data-prog-action=compare]', { timeout: 15000 });
  await page.click('[data-prog-action=compare]');
  assert.match(await text(page), /This version vs another version/);
  await page.click('[data-prog-action=compare-use]');
  await page.locator('[data-prog-action=swap-item]').first().click();
  await page.locator('#app-dialog .swap-opt').first().click();
  await page.click('[data-prog-action=save]');
  await page.click('[data-prog-action=share-code]');
  const code = await page.locator('#app-dialog textarea').inputValue();
  assert.match(code, /^MOTIQ1\./);
  await page.keyboard.press('Escape');
  await visit(page, 'plan/programs');
  await page.click('[data-prog-action=import-code]');
  await page.fill('#app-dialog textarea, #app-dialog input', code);
  await page.click('#app-dialog [data-dlg-ok]');
  await page.waitForSelector('[data-prog-action=save]');
  assert.match(await text(page), /Shared by|weeks/);
  assert.deepStrictEqual(errors, []);
  await context.close();
});

test('lift profiles open from Progress on the demo team', async () => {
  const { context, page, errors } = await fresh();
  await demoTeam(page);
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('athleteos:v1'));
    s.session.role = 'athlete';
    localStorage.setItem('athleteos:v1', JSON.stringify(s));
  });
  await page.reload();
  await visit(page, 'lifts');
  const tile = page.locator('[data-lifts=open]').first();
  if (await tile.count()) {
    await tile.click();
    assert.match(await text(page), /estimated max now/i);
  } else assert.match(await text(page), /Lifts/);
  assert.deepStrictEqual(errors, []);
  await context.close();
});

test('accuracy update: more data points, camera accuracy page, coach filming setup', async () => {
  const { context, page, errors } = await fresh();
  await demoTeam(page);
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('athleteos:v1'));
    s.session.role = 'coach';
    localStorage.setItem('athleteos:v1', JSON.stringify(s));
  });
  await page.reload();
  await page.waitForTimeout(300);
  const id = await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('athleteos:v1')); return (s.analyses.find((a) => a.exercise === 'squat') || s.analyses[0]).id; });
  await visit(page, 'form/' + id);
  await page.waitForSelector('#form-detail .score-card', { timeout: 15000 });
  assert.ok(await page.locator('.trust').count(), 'trust labels on checks');
  await page.click('[data-form-action=tab][data-ftab=data]');
  assert.match(await text(page), /More data points/);
  await page.click('[data-form-action=tab][data-ftab=checks]');
  await page.click('[data-val=open]');
  await page.waitForSelector('text=How accurate is the camera?');
  await page.click('[data-val=lab]');
  await page.waitForSelector('text=correct', { timeout: 15000 });
  await page.keyboard.press('Escape');
  await visit(page, 'form');
  await page.click('[data-form-action=coach-film]');
  await page.waitForSelector('[data-coach-film]');
  assert.ok(await page.locator('[data-coach-film] input[name=who]').count() > 1);
  assert.deepStrictEqual(errors, []);
  await context.close();
});


test('ways out: back gesture, ✕ on pop-ups, back link on sub-pages, no trap on relaunch', async () => {
  const { context, page, errors } = await fresh({ viewport: { width: 390, height: 664 } });
  await demoTeam(page);
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('athleteos:v1'));
    s.session.role = 'athlete';
    localStorage.setItem('athleteos:v1', JSON.stringify(s));
  });
  await page.reload();
  await page.waitForTimeout(500);
  await page.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close()));
  const hash = () => page.evaluate(() => location.hash);
  // Pages are history entries: back returns to the page before.
  await page.click('#bottombar [data-tab=plan]');
  await page.waitForTimeout(300);
  await page.evaluate(() => (location.hash = 'plan/programs'));
  await page.waitForTimeout(300);
  assert.ok(await page.locator('#view button:has-text("‹")').count(), 'sub-page has a back link');
  await page.goBack();
  await page.waitForTimeout(300);
  assert.strictEqual(await hash(), '#plan');
  // A pop-up closes with the back gesture, and its ✕ stays on screen.
  await page.evaluate(() => document.getElementById('workout-dialog').showModal());
  await page.waitForTimeout(200);
  assert.ok(await page.locator('#workout-dialog .dlg-x').isVisible(), 'pop-up has a close button');
  await page.goBack();
  await page.waitForTimeout(300);
  assert.strictEqual(await page.locator('dialog[open]').count(), 0, 'back closed the pop-up');
  assert.strictEqual(await hash(), '#plan', 'and stayed on the page');
  await page.evaluate(() => document.getElementById('workout-dialog').showModal());
  await page.waitForTimeout(200);
  await page.click('#workout-dialog .dlg-x');
  await page.waitForTimeout(300);
  assert.strictEqual(await page.locator('dialog[open]').count(), 0, '✕ closed the pop-up');
  // Relaunching on a half-finished screen with an unsaved workout: the parent page opens and the workout is offered, not forced.
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('athleteos:v1'));
    localStorage.setItem('athleteos:log-draft', JSON.stringify({ at: Date.now(), athleteId: s.session.athleteId, f: { title: 'Half typed', sport: 'strength' }, ex: [] }));
  });
  await page.goto(base + '?start#plan/program:new');
  await page.waitForTimeout(800);
  assert.strictEqual(await hash(), '#plan');
  assert.strictEqual(await page.locator('dialog[open]').count(), 0, 'no pop-up forced open');
  await page.click('#draft-banner [data-draft=open]');
  await page.waitForTimeout(300);
  assert.strictEqual(await page.inputValue('#workout-form [name=title]'), 'Half typed');
  assert.deepStrictEqual(errors, []);
  await context.close();
});
// ---------- Motiq 1.6: invite-only and the admin page (the Supabase API is faked here) ----------
async function fakeCloud(page, rpc) {
  const calls = [];
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await page.route(/supabase\.co/, (r) => {
    const u = new URL(r.request().url());
    const m = u.pathname.match(/\/rpc\/(\w+)/);
    calls.push(m ? m[1] : u.pathname);
    const json = (b) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(b) });
    if (u.pathname.endsWith('/app_config')) return json([{ invite_only: true }]);
    if (m && m[1] in rpc) return json(rpc[m[1]]);
    if (m && m[1].startsWith('admin_')) return json(null);
    return json([]);
  });
  return calls;
}
const signedIn = (team) => JSON.stringify({ auth: { access_token: 't', refresh_token: 'r', expires_at: Date.now() + 36e5, email: 'me@example.com', userId: 'u1', name: 'Pat' }, ...(team ? { team } : {}) });

test('invite-only: no "continue without an account", the demo still works', async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await fakeCloud(page, {});
  await page.goto(base + '?start');
  await page.waitForSelector('text=Motiq is invite-only right now');
  assert.equal(await page.locator('[data-cloud=skip-login]').count(), 0);
  await page.click('[data-action=load-sample]');
  await page.waitForFunction(() => (JSON.parse(localStorage.getItem('athleteos:v1') || '{}').athletes || []).length > 1);
  assert.deepStrictEqual(errors, []);
  await context.close();
});

test('invite-only: an account without an invite can only enter a code or ask for one', async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, serviceWorkers: 'block' });
  await context.addInitScript((v) => localStorage.getItem('athleteos:cloud') || localStorage.setItem('athleteos:cloud', v), signedIn());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await fakeCloud(page, { my_access: { invite_only: true, allowed: false }, memberships: [] });
  await page.goto(base + '?start');
  await page.waitForSelector('text=Have an invite code?');
  assert.equal(await page.locator('[data-cloud=start-coach]').count(), 0);
  assert.equal(await page.locator('[data-cloud=start-solo]').count(), 0);
  assert.ok(await page.locator('[data-cloud-form=join]').count(), 'can still join a team with its code');
  assert.ok(await page.locator('[data-cloud-form=parent-code]').count(), 'parents can still approve');
  assert.deepStrictEqual(errors, []);
  await context.close();
});

test('admin page: only for the admin, and the support view asks why', async () => {
  for (const admin of [false, true]) {
    const { context, page, errors } = await fresh();
    await soloAthlete(page).catch(() => {});
    await page.evaluate((v) => localStorage.setItem('athleteos:cloud', v), signedIn({ id: 't1', name: 'Hawks', role: 'athlete', solo: true }));
    await page.unrouteAll();
    const calls = await fakeCloud(page, {
      is_admin: admin,
      my_access: { invite_only: true, allowed: true },
      admin_overview: { accounts: 3, signups_by_week: [{ week: '2026-11-30', n: 2 }], invite_only: true, invites: 1 },
      admin_teams: [{ id: 't9', name: 'Valley', solo: false, coaches: ['c@x.co'], athletes: 2, logins: 2, join_code: 'AAA', staff_code: 'BBB' }],
      admin_invites: { invite_only: true, invites: [{ email: 'coach@x.co', note: '', created_at: new Date().toISOString() }], waiting: [{ email: 'new@x.co', created_at: new Date().toISOString() }] },
      admin_requests: { requests: [{ email: 'ask@x.co', name: 'Pat', role: 'coach', sport: 'soccer', created_at: new Date().toISOString(), invited: false, signed_up: false }], messages: [{ id: 5, email: 'mom@x.co', name: 'Lee', role: 'parent', page: 'parents', message: 'Is video private?', created_at: new Date().toISOString(), handled_at: null }] },
      admin_site_stats: { days: 30, rows: [{ day: '2026-12-09', page: 'home', event: 'view', n: 12 }], requests: 1, messages: 1 },
      admin_invite_add: 1,
      admin_message_done: null,
      admin_support_records: { team: 'Valley', expires_at: new Date(Date.now() + 36e5).toISOString(), hidden: 1, records: [{ coll: 'athletes', id: 'a1', data: { name: 'Sam', checkins: [] } }] },
    });
    await page.reload();
    await page.waitForTimeout(600);
    await visit(page, 'settings');
    await page.waitForTimeout(400);
    assert.equal(await page.locator('.admin-card').count(), admin ? 1 : 0, `admin card ${admin}`);
    const t = await visit(page, 'admin');
    if (!admin) {
      await page.waitForSelector('text=only for the Motiq admin');
      assert.ok(!calls.some((c) => c.startsWith('admin_')), 'no admin calls for others');
    } else {
      await page.waitForSelector('.admin-tiles');
      await page.click('[data-admin=tab][data-k=invites]');
      await page.waitForSelector('text=coach@x.co');
      assert.match(await text(page), /Signed in without an invite/);
      await page.click('[data-admin=tab][data-k=teams]');
      await page.click('[data-admin=support][data-id=t9]');
      await page.fill('#app-dialog textarea', 'Coach reported a sync bug');
      await page.click('[data-dlg-ok]');
      await page.waitForSelector('.admin-banner');
      assert.match(await text(page), /Read-only/);
      assert.ok(calls.includes('admin_support_open') && calls.includes('admin_support_records'));
      await page.click('[data-admin=support-close]');
      await page.waitForSelector('.admin-tabs');
      await page.click('[data-admin=tab][data-k=requests]');
      await page.waitForSelector('text=Is video private?');
      await page.click('[data-admin=message-done][data-id="5"]');
      await page.click('[data-admin=request-invite][data-email="ask@x.co"]');
      await page.waitForTimeout(300);
      assert.ok(calls.includes('admin_message_done') && calls.includes('admin_invite_add'));
      await page.click('[data-admin=tab][data-k=website]');
      await page.waitForSelector('a[href="site-editor.html"]');
      void t;
    }
    assert.deepStrictEqual(errors, []);
    await context.close();
  }
});

test('admin account sees "You’re an admin" on the start screen', async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, serviceWorkers: 'block' });
  await context.addInitScript((v) => localStorage.getItem('athleteos:cloud') || localStorage.setItem('athleteos:cloud', v), signedIn());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await fakeCloud(page, { my_access: { invite_only: true, allowed: true }, is_admin: true, memberships: [] });
  await page.goto(base + '?start');
  await page.waitForSelector('.admin-note');
  assert.match(await text(page), /You’re an admin/);
  assert.ok(await page.locator('[data-cloud=start-coach]').count(), 'admin can set up a team');
  assert.deepStrictEqual(errors, []);
  await context.close();
});

test('form checker 1.7: front and centre, check from any exercise, tabbed results, team board', async () => {
  const { context, page, errors } = await fresh({ viewport: { width: 390, height: 844 } });
  await demoTeam(page);
  await visit(page, 'today');
  await page.waitForSelector('.tile-form');
  // Check my form from the Today hero: three steps, Auto-detect when no exercise is given.
  await page.click('.tile-form [data-form-action=new]');
  await page.waitForSelector('#analyze-form .check-steps');
  assert.match(await page.locator('[data-ex-picked]').innerText(), /Auto-detect|Squat|Lunge|Deadlift|Bench|Press/);
  await page.click('#analyze-dialog [data-close]');
  // From the exercise library, the exercise comes filled in.
  await visit(page, 'library');
  const btn = page.locator('.lib-card [data-form-action=new]').first();
  const want = await btn.getAttribute('data-exercise');
  await btn.click();
  await page.waitForSelector('#analyze-form');
  assert.equal(await page.evaluate(() => document.querySelector('#analyze-form').exercise.value), want);
  await page.click('#analyze-dialog [data-close]');
  // Result page: score and the one fix first, the rest in tabs.
  const id = await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('athleteos:v1')); return (s.analyses.find((a) => a.exercise === 'squat') || s.analyses[0]).id; });
  await visit(page, 'form/' + id);
  await page.waitForSelector('#form-detail .score-card', { timeout: 15000 });
  assert.ok(await page.locator('.form-tabs [data-ftab]').count() === 5, 'five tabs');
  assert.ok(await page.locator('[data-tab-panel=charts][hidden]').count(), 'charts start folded away');
  await page.click('[data-form-action=tab][data-ftab=charts]');
  assert.ok(await page.locator('#form-chart svg').isVisible());
  // Coach: team form board and standards.
  await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('athleteos:v1')); s.session.role = 'coach'; localStorage.setItem('athleteos:v1', JSON.stringify(s)); });
  await page.reload();
  await page.waitForTimeout(300);
  await visit(page, 'form');
  await page.waitForSelector('.team-board', { timeout: 15000 });
  await page.locator('.team-board [data-form-open]').first().click();
  await page.waitForSelector('#form-detail .score-card', { timeout: 15000 });
  const std = page.locator('[data-form-action=standard][data-level=strict]').first();
  if (await std.count()) {
    await std.click();
    await page.waitForTimeout(300);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('athleteos:v1')).coach.formStandards);
    assert.ok(saved && Object.keys(saved).length, 'team standard saved');
  }
  assert.deepStrictEqual(errors, []);
  await context.close();
});

// ---------- website (Motiq 1.9) ----------
async function site(path, viewport = { width: 1280, height: 860 }) {
  const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route(/supabase\.co|fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await page.goto(base + path);
  return { context, page, errors };
}

test('website: home page builds a sample week and runs a sample form check', async () => {
  const { context, page, errors } = await site('welcome.html');
  await page.locator('#try').scrollIntoViewIfNeeded();
  await page.waitForSelector('#try .day', { timeout: 15000 });
  await page.locator('#try-form').scrollIntoViewIfNeeded();
  await page.locator('#try-form [data-sample]').first().click();
  await page.waitForSelector('#try-form .fc-score', { timeout: 15000 });
  assert.match(await page.locator('#try-form').innerText(), /Fix this first/i);
  assert.ok((await page.evaluate(() => document.documentElement.scrollWidth)) <= 1280);
  assert.deepStrictEqual(errors, []);
  await context.close();
});

test('website: coach, parent and sport pages load cleanly on a phone', async () => {
  for (const p of ['coaches/', 'parents/', 'sports/', 'sports/soccer/']) {
    const { context, page, errors } = await site(p, { width: 390, height: 844 });
    await page.waitForLoadState('load');
    assert.ok((await page.evaluate(() => document.documentElement.scrollWidth)) <= 390, p);
    assert.deepStrictEqual(errors, [], p);
    await context.close();
  }
});

test('website: the Site editor asks for an admin sign-in', async () => {
  const { context, page, errors } = await site('site-editor.html');
  await page.waitForSelector('text=/sign in/i');
  assert.deepStrictEqual(errors, []);
  await context.close();
});

test('memberships: Free limits show the upgrade sheet once billing is on; under 18s ask a parent', async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await context.addInitScript(() => localStorage.getItem('motiq:invite-only') == null && localStorage.setItem('motiq:invite-only', '0'));
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const mm = { billing: true, tier: 'free', form_checks: 3, limits: { form_checks: 3, programs: 1 }, has_parent: false };
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await page.route(/supabase\.co/, (r) => {
    const u = new URL(r.request().url());
    const m = u.pathname.match(/\/rpc\/(\w+)/);
    const json = (b) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(b) });
    if (m && m[1] === 'my_membership') return json(mm);
    if (m && m[1] === 'my_access') return json({ invite_only: false, allowed: true });
    return json([]);
  });
  await page.goto(base + '?start');
  await page.evaluate(() => window.Tours && localStorage.setItem('athleteos:tours', JSON.stringify(Object.fromEntries(Object.keys(window.Tours.TOURS).map((k) => [k, 1])))));
  await page.evaluate(() => window.Legal && localStorage.setItem('motiq:legal', JSON.stringify({ version: window.Legal.VERSION, acceptedAt: Date.now() })));
  await soloAthlete(page);
  const aid = await page.evaluate(() => JSON.parse(localStorage.getItem('athleteos:v1')).athletes[0].id);
  await page.evaluate((a) => localStorage.setItem('athleteos:cloud', JSON.stringify({ auth: { access_token: 't', refresh_token: 'r', expires_at: Date.now() + 36e5, email: 'me@example.com', userId: 'u1', name: 'Pat' }, team: { id: 't1', name: '', role: 'athlete', athleteId: a, solo: true } })), aid);
  await page.reload();
  await page.waitForFunction(() => window.Membership && window.Cloud && window.Cloud.status().signedIn);
  assert.match(await visit(page, 'settings'), /Motiq Free[\s\S]*0 of 3 free form checks left/);
  assert.strictEqual(await page.evaluate(() => window.Membership.beforeFormCheck()), false, 'form check is stopped at the limit');
  await page.waitForSelector('dialog[open] [data-membership=buy][data-period=season]');
  assert.match(await page.locator('dialog[open]').innerText(), /used your 3 free form checks/);
  await page.click('dialog[open] [data-dlg-cancel]');
  assert.strictEqual(await page.evaluate(() => window.Membership.allowProgram(['p1'], 'p1')), true, 'editing their one program is fine');
  assert.strictEqual(await page.evaluate(() => window.Membership.allowProgram(['p1'], 'p2')), false);
  await page.click('dialog[open] [data-dlg-cancel]');
  mm.has_parent = true;
  await page.evaluate(() => window.Membership.beforeFormCheck());
  await page.waitForSelector('dialog[open] [data-membership=parent-code]');
  assert.equal(await page.locator('dialog[open] [data-membership=buy]').count(), 0, 'no checkout for athletes a parent manages');
  await page.click('dialog[open] [data-dlg-cancel]');
  mm.billing = false;
  mm.tier = 'full';
  assert.strictEqual(await page.evaluate(() => window.Membership.beforeFormCheck()), true, 'nothing is limited while billing is off');
  assert.deepStrictEqual(errors, []);
  await context.close();
});

test('website: pricing shows Free, Motiq Pro founding prices and the waitlist', async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route(/supabase\.co|fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  await page.goto(base + 'welcome.html');
  const p = page.locator('#pricing');
  assert.match(await p.innerText(), /Founding beta pricing[\s\S]*\$9\.99/);
  await page.click('#pricing [data-bill=season]');
  assert.match(await p.locator('.hot .price').innerText(), /\$29/);
  assert.equal(await p.locator('a[href="#beta"]').count(), 1);
  assert.deepStrictEqual(errors, []);
  await context.close();
});
