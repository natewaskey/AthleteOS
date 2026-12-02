const test = require('node:test');
const assert = require('node:assert');
const Nav = require('../src/nav.js');

test('close controls are recognised by their label', () => {
  for (const l of ['✕', '×', 'Close', 'Cancel', 'Done', '‹ Programs', 'Close comparison', 'Not now']) assert.ok(Nav.isCloseLabel(l), l);
  for (const l of ['Save', 'Generate program', 'Next ›', 'Delete']) assert.ok(!Nav.isCloseLabel(l), l);
});

test('iPhone and iPad are detected (iPadOS reports a Mac with touch)', () => {
  assert.ok(Nav.isIOS('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', 'iPhone', 5));
  assert.ok(Nav.isIOS('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 5));
  assert.ok(!Nav.isIOS('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 0));
  assert.ok(!Nav.isIOS('Mozilla/5.0 (Linux; Android 14)', 'Linux armv8l', 5));
});

test('files go through the share sheet on iPhone and in the installed app', () => {
  assert.strictEqual(Nav.saveMode({ ios: true, standalone: true, canShareFiles: true }), 'share');
  assert.strictEqual(Nav.saveMode({ ios: false, standalone: true, canShareFiles: true }), 'share');
  assert.strictEqual(Nav.saveMode({ ios: true, standalone: false, canShareFiles: false }), 'download');
  assert.strictEqual(Nav.saveMode({ ios: false, standalone: false, canShareFiles: true }), 'download');
});

test('opening the app fresh leaves half-finished screens for their parent page', () => {
  assert.deepStrictEqual(Nav.coldStartRoute('plan', 'program:new'), { tab: 'plan', id: null });
  assert.deepStrictEqual(Nav.coldStartRoute('plan', 'program:preview'), { tab: 'plan', id: null });
  assert.deepStrictEqual(Nav.coldStartRoute('plan', 'build:new'), { tab: 'plan', id: null });
  assert.deepStrictEqual(Nav.coldStartRoute('plan', 'build:new', { hasDraft: true }), { tab: 'plan', id: 'build:new' });
  assert.deepStrictEqual(Nav.coldStartRoute('plan', 'program:abc123'), { tab: 'plan', id: 'program:abc123' });
  assert.deepStrictEqual(Nav.coldStartRoute('team', 'a1'), { tab: 'team', id: 'a1' });
  assert.deepStrictEqual(Nav.coldStartRoute('today', undefined), { tab: 'today', id: null });
});
