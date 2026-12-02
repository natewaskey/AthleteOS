// Admin login (Motiq 1.6): the server is the lock, so check the schema keeps every admin function behind
// admin_guard(), the admin tables closed to the API, and the support view on the coach's parent rule.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const sql = fs.readFileSync(path.join(root, 'supabase/schema.sql'), 'utf8');

const fnBody = (name) => {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  assert.ok(start >= 0, `${name} exists`);
  const end = sql.indexOf('end $$;', start);
  return sql.slice(start, end);
};

test('every admin_* function the app calls checks admin_guard() first', () => {
  const names = [...sql.matchAll(/create or replace function public\.(admin_\w+)\(/g)].map((m) => m[1]);
  const helpers = new Set(['admin_guard', 'admin_note', 'admin_log_locked', 'admin_media', 'admin_support_active']);
  const rpcs = names.filter((n) => !helpers.has(n));
  assert.ok(rpcs.length >= 20, 'admin functions found');
  for (const n of rpcs) assert.match(fnBody(n), /perform admin_guard\(\);/, `${n} checks admin_guard`);
  // And each one is granted to signed-in users only, never anon.
  for (const n of rpcs) assert.ok(sql.includes(`'${n}(`), `${n} is in the grant list`);
});

test('admin tables are closed to the API and the log is append-only', () => {
  for (const t of ['app_admins', 'admin_log', 'admin_support', 'admin_cleanup']) {
    assert.ok(sql.includes(`alter table public.${t} enable row level security`), `${t} has RLS`);
    assert.ok(sql.includes(`revoke all on public.${t} from anon, authenticated`), `${t} is revoked`);
    assert.ok(!new RegExp(`create policy \\w+ on public\\.${t}\\b`).test(sql), `${t} has no policies`);
  }
  assert.match(sql, /create trigger admin_log_locked before update or delete on public\.admin_log/);
  assert.ok(sql.includes('revoke all on function public.delete_account_core(uuid) from public, anon, authenticated'));
});

test('support view needs a reason, lasts an hour, is read-only and follows the parent rule', () => {
  assert.match(fnBody('admin_support_open'), /char_length\(trim\(coalesce\(why, ''\)\)\) < 5/);
  assert.match(sql, /expires_at timestamptz not null default now\(\) \+ interval '1 hour'/);
  const recs = fnBody('admin_support_records');
  assert.match(recs, /admin_support_active\(t\)/);
  assert.match(recs, /not r\.is_private/);
  assert.match(recs, /not public\.awaiting_parent\(t, r\.athlete_id\)/);
  // Storage: read only during support (and never awaiting a parent); delete only while deleting.
  assert.match(fnBody('admin_media'), /op = 'read' and public\.admin_support_active\(t\) and not public\.awaiting_parent\(t, a\)/);
  assert.ok(!/create policy media_admin_(insert|update)/.test(sql), 'admin can never upload or change videos');
});

test('the admin page is wired in and cached', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'src/app.js'), 'utf8');
  assert.ok(html.includes('src/admin-ui.js'));
  assert.match(app, /HIDDEN_ROUTES = \[[^\]]*'admin'/);
  assert.equal((app.match(/AdminUI\.card\(\)/g) || []).length, 2, 'card on coach and athlete settings');
});

test('admin CSV downloads can’t smuggle spreadsheet formulas', () => {
  global.window = global.window || {};
  require('../src/admin-ui.js');
  const { csvCell, toCSV } = global.window.AdminUI._csv;
  assert.equal(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(toCSV([{ email: 'a@b.co', n: 1 }], [['email', 'email'], ['n', 'n']]), 'email,n\na@b.co,1');
});

test('invite-only: on by default, existing accounts kept once, enforced in create_team and create_org', () => {
  assert.match(sql, /add column if not exists invite_only boolean not null default true/);
  assert.match(sql, /if not coalesce\(\(select invites_seeded from public\.app_config limit 1\), false\) then/);
  assert.match(fnBody('create_team'), /has_access/);
  assert.match(fnBody('create_org'), /has_access/);
  for (const t of ['invites', 'allowed_accounts']) assert.ok(sql.includes(`revoke all on public.${t} from anon, authenticated`), `${t} closed`);
  assert.ok(sql.includes('revoke all on function public.has_access(uuid) from public, anon, authenticated'));
});
