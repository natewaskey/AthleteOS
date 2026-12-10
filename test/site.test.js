// Motiq 1.9 website: the live-content helpers, the sample week, the generated sport pages and the
// markup the Site editor depends on.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

function loadSite() {
  const win = {};
  const ctx = {
    window: win,
    document: { currentScript: null, body: { getAttribute: () => 'editor' } },
    location: { search: '' },
  };
  win.parent = win;
  vm.runInNewContext(read('site/site.js'), ctx);
  return win.MotiqSite;
}

test('md() makes bold, safe links and line breaks, and escapes everything else', () => {
  const { md } = loadSite();
  assert.strictEqual(md('Train **smarter**'), 'Train <b>smarter</b>');
  assert.match(md('[Sign in](./?start)'), /^<a href="\.\/\?start">Sign in<\/a>$/);
  assert.match(md('[Insta](https://instagram.com/x)'), /target="_blank"/);
  assert.match(md('[Insta](https://instagram.com/x)'), /rel="noopener/);
  assert.strictEqual(md('[bad](javascript:void0)'), 'bad');
  assert.doesNotMatch(md('[bad](javascript:alert(1))'), /<a/);
  assert.strictEqual(md('<script>x</script>'), '&lt;script&gt;x&lt;/script&gt;');
  assert.strictEqual(md('a\nb'), 'a<br/>b');
});

test('order() keeps the admin order, drops unknown sections and adds new built-in ones', () => {
  const { order } = loadSite();
  const ids = ['hero', 'try', 'faq'];
  assert.deepStrictEqual([...order(ids, null)], ids);
  assert.deepStrictEqual([...order(ids, [{ id: 'faq' }, { id: 'gone' }, { id: 'hero' }])], ['faq', 'hero', 'try']);
  assert.deepStrictEqual([...order(ids, [{ id: 'c-1' }, { id: 'hero' }])], ['c-1', 'hero', 'try', 'faq']);
});

test('sample week builds for every sport and stays the same each time', () => {
  const X = require('../site/sample.js');
  assert.ok(X.SPORTS.length >= 30);
  for (const sp of X.SPORTS) {
    const f = X.facts(sp.id);
    assert.ok(f.label && f.qualities.length && f.tests.length, sp.id);
  }
  // The real program builder needs the app's engines: only check it here when they load in Node.
  let ok = true;
  try {
    X.build({ sport: 'soccer', days: 3, phase: 'off', age: 16 });
  } catch {
    ok = false;
  }
  if (ok) {
    for (const sp of X.SPORTS) {
      const a = X.weekHTML(X.build({ sport: sp.id, days: 3, phase: 'in', age: 16 }));
      const b = X.weekHTML(X.build({ sport: sp.id, days: 3, phase: 'in', age: 16 }));
      assert.ok(a.length > 200, sp.id);
      assert.strictEqual(a, b, sp.id);
    }
  }
});

test('generated sport pages and sitemap are up to date (run node tools/build-site.js)', () => {
  const { files } = require('../tools/build-site.js');
  const out = files();
  assert.ok(Object.keys(out).length >= 33);
  for (const [f, body] of Object.entries(out)) assert.strictEqual(read(f), body, `${f} is stale`);
});

const PAGES = ['welcome.html', 'coaches/index.html', 'parents/index.html'];

test('editable text holds only bold, line breaks and links, so the editor can round-trip it', () => {
  for (const f of PAGES) {
    const html = read(f);
    const keys = new Set();
    for (const m of html.matchAll(/<(\w+)[^>]*\sdata-edit="([^"]+)"[^>]*>([\s\S]*?)<\/\1>/g)) {
      const [, , key, inner] = m;
      assert.ok(!keys.has(key), `${f}: ${key} used twice`);
      keys.add(key);
      const tags = [...inner.matchAll(/<\/?(\w+)/g)].map((t) => t[1].toLowerCase());
      for (const t of tags) assert.ok(['b', 'br', 'a'].includes(t), `${f}: ${key} has <${t}>`);
    }
    assert.ok(keys.size > 20, f);
  }
});

test('every page has what the site needs: language, one h1, its script, previews and filters', () => {
  for (const f of PAGES) {
    const html = read(f);
    assert.match(html, /<html lang="en"/, f);
    assert.strictEqual((html.match(/<h1[\s>]/g) || []).length, 1, f);
    assert.match(html, /site\/site\.js/, f);
    assert.match(html, /og:image" content="https:\/\/getmotiq\.app\/site\/og\/[\w-]+\.jpg"/, f);
    assert.match(html, /id="motiq-duo"/, f);
    assert.match(html, /class="mq-logo"/, f);
    assert.match(html, /favicon\.ico/, f);
    for (const m of html.matchAll(/<img\b[^>]*>/g)) assert.match(m[0], /\salt="/, `${f}: ${m[0].slice(0, 60)}`);
  }
  const home = read('welcome.html');
  for (const id of ['try', 'try-form', 'teamplans', 'pricing', 'about', 'updates', 'contact', 'beta', 'thanks', 'mcta']) assert.match(home, new RegExp(`id="${id}"`), id);
  assert.match(home, /data-photo="founder"/);
  assert.match(home, /data-list="quotes"/);
});

test('every link preview picture exists', () => {
  const pages = [...PAGES, ...Object.keys(require('../tools/build-site.js').files()).filter((f) => f.endsWith('.html'))];
  for (const f of pages) {
    const m = read(f).match(/og:image" content="https:\/\/getmotiq\.app\/([^"]+)"/);
    assert.ok(m, f);
    assert.ok(fs.existsSync(path.join(ROOT, m[1])), `${f}: ${m[1]} missing (run node tools/og-images.js)`);
  }
});

test('no made-up quotes: the quotes section ships empty and hidden', () => {
  const home = read('welcome.html');
  const sec = home.match(/<section id="quotes"[\s\S]*?<\/section>/)[0];
  assert.match(sec, /hidden/);
  assert.doesNotMatch(sec, /<blockquote/);
});

test('the Site editor only saves through admin functions, and the public ones are limited', () => {
  const sql = read('supabase/schema.sql');
  for (const fn of ['admin_site_save', 'admin_site_publish', 'admin_requests', 'admin_message_done', 'admin_site_stats']) {
    const body = sql.match(new RegExp(`function public\\.${fn}\\([\\s\\S]*?end \\$\\$;`))[0];
    assert.match(body, /admin_guard\(\)/, fn);
  }
  assert.match(sql, /grant execute on function public\.send_contact[^;]*to anon/);
  assert.match(sql, /grant execute on function public\.site_hit[^;]*to anon/);
  assert.match(sql, /grant execute on function public\.site_public[^;]*to anon/);
});
