/*
 * Site editor (Motiq 1.9, ideas 21-27): the admin changes the website without code.
 *   Text      every piece of text marked data-edit on the home, coach and parent pages (found by reading the
 *             pages themselves, so new text shows up here automatically). **bold** and [link](https://...) work.
 *   Photos    profile photo and a wide photo, cropped here, uploaded to the public "site" bucket, shown with a
 *             cool duotone, a cool tint, or as taken.
 *   Quotes    only shown on the site once "I have permission" is ticked.
 *   What's new, FAQ, social links, sections (show, hide, reorder, add text/cards/video/quote sections).
 *   History   every publish is kept; any version can be previewed and restored.
 *   Visits    anonymous page views and button counts (site_stats).
 * Everything autosaves to the draft (admin_site_save) as you type; nothing is live until Publish.
 * The preview on the right is the real page with ?preview, fed the draft with postMessage.
 */
(function () {
  'use strict';
  var Cloud = window.Cloud;
  var md = window.MotiqSite.md;
  var orderOf = window.MotiqSite.order;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return [].slice.call((r || document).querySelectorAll(s)); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var rpc = function (name, body) { return Cloud.api('/rest/v1/rpc/' + name, { method: 'POST', body: body || {} }); };
  var uid = function () { return Math.random().toString(36).slice(2, 9); };
  var clone = function (x) { return JSON.parse(JSON.stringify(x)); };
  var BACKUP = 'motiq:site-draft';

  var PAGES = [
    { id: 'home', label: 'Home page', url: 'welcome.html' },
    { id: 'coaches', label: 'Coach page', url: 'coaches/' },
    { id: 'parents', label: 'Parent page', url: 'parents/' },
  ];
  var PHOTO_SLOTS = [
    { id: 'founder', label: 'Your profile photo', where: 'About section, in a glowing circle', w: 1200, h: 1200 },
    { id: 'banner', label: 'Wide photo', where: 'Under the About section, e.g. you coaching at practice', w: 1800, h: 788 },
  ];
  var STYLES = [['duotone', 'Cool duotone (recommended)'], ['tint', 'Cool tint'], ['original', 'Original colors']];
  var SOCIAL = [['instagram', 'Instagram'], ['tiktok', 'TikTok'], ['youtube', 'YouTube'], ['x', 'X'], ['facebook', 'Facebook']];
  var TEMPLATES = {
    text: { label: 'Text and photo', make: function () { return { type: 'text', eyebrow: '', title: 'New section', body: 'Write something here.', side: 'right' }; } },
    cards: { label: 'Cards', make: function () { return { type: 'cards', title: 'New section', body: '', cards: [{ title: 'First card', body: 'Text' }, { title: 'Second card', body: 'Text' }, { title: 'Third card', body: 'Text' }] }; } },
    video: { label: 'Video', make: function () { return { type: 'video', title: 'New video', body: '', youtube: '' }; } },
    quote: { label: 'Big quote', make: function () { return { type: 'quote', quote: 'A real quote goes here.', name: '', role: '' }; } },
  };
  var EVENTS = [['view', 'Page views'], ['invite', 'Invite requests'], ['contact', 'Messages'], ['sample_week', 'Sample weeks built'], ['sample_form', 'Sample form checks'], ['sport_open', 'Sports opened'], ['demo_play', 'Demo plays'], ['share', 'Links shared']];

  // ---------- state ----------
  var doc = {};          // the draft
  var live = null;       // the published version
  var info = null;       // admin_site(): history etc.
  var defaults = { fields: [], updates: [], faq: [], sections: [] };
  var view = 'text:home';
  var device = 'desktop';
  var undo = [];
  var lastUndoKey = '', lastUndoAt = 0;
  var saveTimer = 0, saving = false, saveAgain = false, savedAt = null, saveErr = '';
  var previewDoc = null; // a version being looked at from History

  // ---------- reading the pages ----------
  function htmlToMd(html) {
    var d = document.createElement('div');
    d.innerHTML = html;
    var walk = function (n) {
      if (n.nodeType === 3) return n.nodeValue.replace(/\s+/g, ' ');
      if (n.nodeType !== 1) return '';
      var t = n.tagName, inner = [].map.call(n.childNodes, walk).join('');
      if (t === 'BR') return '\n';
      if (t === 'B' || t === 'STRONG') return '**' + inner + '**';
      if (t === 'A') return '[' + inner + '](' + n.getAttribute('href') + ')';
      return inner;
    };
    return walk(d).replace(/ *\n */g, '\n').trim();
  }
  function readPage(p) {
    return fetch(p.url, { cache: 'no-store' }).then(function (r) { return r.text(); }).then(function (html) {
      var dom = new DOMParser().parseFromString(html, 'text/html');
      $$('[data-edit]', dom).forEach(function (el) {
        var sec = el.closest('section[id]');
        var group = sec ? sec.getAttribute('data-name') || (($('h2', sec) || {}).textContent || sec.id) : 'Top of the page';
        var key = el.getAttribute('data-edit');
        var def = htmlToMd(el.innerHTML);
        defaults.fields.push({ page: p.id, key: key, label: el.getAttribute('data-label') || label(key), group: group, def: def, long: /^(P|LI|SPAN)$/.test(el.tagName) && def.length > 60 || el.tagName === 'P' });
      });
      if (p.id !== 'home') return;
      defaults.updates = $$('[data-list="updates"] article', dom).map(function (a) { return { id: uid(), date: ($('time', a) || {}).getAttribute ? $('time', a).getAttribute('datetime') : '', title: $('h3', a).textContent, body: htmlToMd($('p', a).innerHTML), show: true }; });
      defaults.faq = $$('[data-list="faq"] details', dom).map(function (d) { return { id: uid(), q: $('summary', d).textContent, a: htmlToMd($('p', d).innerHTML), show: true }; });
      defaults.sections = $$('main > section[id]', dom).map(function (s) { return { id: s.id, name: s.getAttribute('data-name') || s.id }; });
    });
  }
  function label(key) {
    var k = key.split('.').pop().replace(/-/g, ' ');
    var map = { eyebrow: 'Small label above the title', title: 'Title', sub: 'Intro', lead: 'Intro', note: 'Small note' };
    if (map[k]) return map[k];
    return k.replace(/^([a-z]+)(\d+)( title)?$/, function (m, a, n, t) { return (t ? 'Title of ' : '') + a.replace(/^t$/, 'item').replace(/^s$/, 'step').replace(/^c$/, 'card').replace(/^p$/, 'part').replace(/^v$/, 'value') + ' ' + n; }).replace(/^./, function (c) { return c.toUpperCase(); });
  }

  // ---------- saving ----------
  function snapshot(key) {
    var now = Date.now();
    if (key && key === lastUndoKey && now - lastUndoAt < 1500) { lastUndoAt = now; return; }
    lastUndoKey = key || ''; lastUndoAt = now;
    undo.push(JSON.stringify(doc));
    if (undo.length > 80) undo.shift();
    $('[data-act=undo]').disabled = false;
  }
  var dirty = false;
  function changed(key, opts) {
    dirty = true;
    try { localStorage.setItem(BACKUP, JSON.stringify({ at: Date.now(), doc: doc })); } catch (e) {}
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 700);
    status();
    preview(opts && opts.focus);
  }
  function save() {
    if (saving) { saveAgain = true; return; }
    saving = true; saveErr = ''; status();
    rpc('admin_site_save', { p_doc: doc })
      .then(function (at) { savedAt = at || new Date().toISOString(); if (!saveAgain) dirty = false; try { localStorage.removeItem(BACKUP); } catch (e) {} })
      .catch(function (e) { saveErr = e.message || 'Couldn’t save'; setTimeout(save, 5000); })
      .then(function () { saving = false; if (saveAgain) { saveAgain = false; save(); } status(); });
  }
  var same = function (a, b) { return JSON.stringify(a || {}) === JSON.stringify(b || {}); };
  function status() {
    var el = $('#ed-status');
    var unpub = !same(doc, live);
    el.className = 'ed-status' + (saveErr ? ' err' : unpub ? ' draft' : ' ok');
    el.textContent = saveErr ? 'Not saved: ' + saveErr + '. Retrying…' : saving ? 'Saving…' : unpub ? 'Draft saved · not published yet' : live ? 'Everything is published' : 'Nothing published yet';
    $('[data-act=publish]').disabled = !unpub || !!saveErr;
  }

  // ---------- preview ----------
  var frame = null, frameReady = false, framePage = '';
  function pageOfView() { var m = view.match(/^text:(\w+)/); return m ? m[1] : view === 'sections' || view === 'quotes' || view === 'updates' || view === 'faq' || view === 'photos' || view === 'social' || view === 'history' ? 'home' : 'home'; }
  function preview(focus) {
    if (!frame) return;
    var p = pageOfView();
    if (framePage !== p) {
      framePage = p; frameReady = false;
      frame.src = PAGES.find(function (x) { return x.id === p; }).url + '?preview';
      frame.dataset.focus = focus || '';
      return;
    }
    if (frameReady) frame.contentWindow.postMessage({ type: 'motiq-site-preview', doc: previewDoc || doc, focus: focus || '' }, location.origin);
  }
  window.addEventListener('message', function (e) {
    if (e.origin !== location.origin || !e.data) return;
    if (e.data.type === 'motiq-site-ready') { frameReady = true; var f = frame && frame.dataset.focus; preview(f); if (frame) frame.dataset.focus = ''; }
    if (e.data.type === 'motiq-site-pick') pick(e.data.key);
  });
  // A click in the preview opens the field it belongs to.
  function pick(key) {
    if (/^photo:/.test(key)) return go('photos');
    if (/^list:/.test(key)) { var l = key.slice(5); return go(l === 'quotes' ? 'quotes' : l === 'updates' ? 'updates' : 'faq'); }
    var f = defaults.fields.find(function (x) { return x.key === key && x.page === framePage; }) || defaults.fields.find(function (x) { return x.key === key; });
    if (!f) return;
    go('text:' + f.page, function () { var t = $('[data-field="' + f.page + '|' + key + '"]'); if (t) { t.scrollIntoView({ block: 'center' }); t.focus(); } });
  }

  // ---------- layout ----------
  function shell() {
    var nav = [
      ['Pages', PAGES.map(function (p) { return ['text:' + p.id, p.label]; })],
      ['Content', [['photos', 'Photos'], ['quotes', 'Quotes'], ['updates', 'What’s new'], ['faq', 'FAQ'], ['social', 'Social links']]],
      ['Layout', [['sections', 'Sections']]],
      ['Publishing', [['history', 'History'], ['visits', 'Visits']]],
    ];
    $('#ed').innerHTML = '<nav class="ed-nav" aria-label="Editor">' + nav.map(function (g) { return '<div class="ed-navg"><b>' + g[0] + '</b>' + g[1].map(function (i) { return '<button type="button" data-go="' + i[0] + '">' + esc(i[1]) + '</button>'; }).join('') + '</div>'; }).join('') +
      '<a class="ed-navlink" href="./?start#admin">Invite requests and messages are in Admin › Requests</a></nav>' +
      '<main class="ed-main" id="ed-main" tabindex="-1"></main>' +
      '<aside class="ed-preview"><div class="ed-pv-bar"><span>Preview</span><div class="seg2"><button type="button" data-dev="desktop" aria-pressed="true">Computer</button><button type="button" data-dev="phone" aria-pressed="false">Phone</button></div></div><div class="ed-pv-wrap" data-dev="desktop"><iframe id="ed-frame" title="Preview of the website with your changes"></iframe></div><p class="ed-hint">Click any text in the preview to edit it.</p></aside>';
    frame = $('#ed-frame');
  }
  function go(v, after) {
    view = v;
    previewDoc = null;
    $$('[data-go]').forEach(function (b) { b.setAttribute('aria-current', String(b.getAttribute('data-go') === v)); });
    render();
    preview();
    $('#ed-main').scrollTop = 0;
    if (after) setTimeout(after, 60);
  }
  function render() {
    var m = $('#ed-main');
    var parts = view.split(':');
    m.innerHTML = parts[0] === 'text' ? textView(parts[1]) : ({ photos: photosView, quotes: quotesView, updates: updatesView, faq: faqView, social: socialView, sections: sectionsView, history: historyView, visits: visitsView, custom: function () { return customView(parts[1]); } }[parts[0]] || function () { return ''; })();
    $$('textarea', m).forEach(grow);
    if (view === 'visits') loadVisits();
  }
  function grow(t) { t.style.height = 'auto'; t.style.height = Math.min(600, t.scrollHeight + 2) + 'px'; }

  // ---------- text ----------
  var textOf = function (page, key) { var t = doc.text || {}; var k = page === 'home' ? key : key; return Object.prototype.hasOwnProperty.call(t, k) ? t[k] : null; };
  function textView(page) {
    var fields = defaults.fields.filter(function (f) { return f.page === page; });
    var groups = [];
    fields.forEach(function (f) { var g = groups.find(function (x) { return x.name === f.group; }); if (!g) groups.push(g = { name: f.group, items: [] }); g.items.push(f); });
    var p = PAGES.find(function (x) { return x.id === page; });
    return '<h1>' + esc(p.label) + ' text</h1><p class="muted">Type over anything. Use <code>**bold**</code> for the bright part of a title and <code>[link text](https://…)</code> for a link. A change shows in the preview straight away and saves as a draft.</p>' +
      groups.map(function (g) {
        return '<details class="ed-group" open><summary>' + esc(g.name) + '</summary>' + g.items.map(function (f) {
          var v = textOf(page, f.key), cur = v == null ? f.def : v;
          var id = 'f-' + page + '-' + f.key.replace(/\W/g, '-');
          return '<div class="ed-field' + (v != null ? ' changed' : '') + '"><label for="' + id + '">' + esc(f.label) + (v != null ? ' <span class="tag">Changed</span>' : '') + '</label>' +
            '<textarea id="' + id + '" rows="' + (f.long ? 3 : 1) + '" data-field="' + esc(page + '|' + f.key) + '">' + esc(cur) + '</textarea>' +
            (v != null ? '<button type="button" class="link" data-reset="' + esc(f.key) + '">Back to the original</button>' : '') + '</div>';
        }).join('') + '</details>';
      }).join('');
  }

  // ---------- photos ----------
  function photoCard(slot, p, extra) {
    return '<div class="ed-photo card"><div class="thumb ' + (p ? '' : 'empty') + '" style="aspect-ratio:' + slot.w + '/' + slot.h + '">' + (p ? '<img src="' + esc(p.url) + '" alt="" class="' + (p.style === 'original' ? '' : 'ph-' + p.style) + '"/>' : '<span>No photo yet</span>') + '</div>' +
      '<div><h3>' + esc(slot.label) + '</h3><p class="muted">' + esc(slot.where) + '</p>' +
      '<div class="row"><label class="btn"><input type="file" accept="image/*" hidden data-upload="' + esc(slot.path) + '"/>' + (p ? 'Replace photo' : 'Upload photo') + '</label>' + (p ? '<button class="btn ghost" type="button" data-photo-remove="' + esc(slot.path) + '">Remove</button>' : '') + '</div>' +
      (p ? '<label class="lbl">Look <select data-photo-style="' + esc(slot.path) + '">' + STYLES.map(function (s) { return '<option value="' + s[0] + '"' + (p.style === s[0] ? ' selected' : '') + '>' + s[1] + '</option>'; }).join('') + '</select></label>' +
        '<label class="lbl">Describe the photo (for screen readers) <input data-photo-alt="' + esc(slot.path) + '" value="' + esc(p.alt || '') + '" maxlength="160" placeholder="e.g. Nate coaching at practice"/></label>' : '') + (extra || '') + '</div></div>';
  }
  function photosView() {
    var ph = doc.photos || {};
    return '<h1>Photos</h1><p class="muted">Upload any normal photo. You’ll crop it here, and the site adds the cool duotone so it matches the app. Tips: shoulders up, face a window, plain darker background, at least 1200 pixels. Don’t use photos where your athletes can be recognised unless their parents said yes in writing.</p>' +
      PHOTO_SLOTS.map(function (s) { return photoCard(Object.assign({ path: 'photos.' + s.id }, s), ph[s.id]); }).join('');
  }
  function getPath(path) { var o = doc; var ks = path.split('.'); for (var i = 0; i < ks.length; i++) { if (o == null) return undefined; o = o[ks[i]]; } return o; }
  function setPath(path, v) {
    var ks = path.split('.'), o = doc;
    for (var i = 0; i < ks.length - 1; i++) { var k = ks[i]; var next = ks[i + 1]; if (o[k] == null) o[k] = /^\d+$/.test(next) ? [] : {}; o = o[k]; }
    if (v === undefined) { if (Array.isArray(o)) o.splice(Number(ks[ks.length - 1]), 1); else delete o[ks[ks.length - 1]]; } else o[ks[ks.length - 1]] = v;
  }
  function slotFor(path) {
    var m = path.match(/^photos\.(\w+)$/);
    if (m) return PHOTO_SLOTS.find(function (s) { return s.id === m[1]; });
    if (/^updates\./.test(path)) return { w: 1600, h: 1000 };
    if (/^custom\./.test(path)) return { w: 1600, h: 1200 };
    return { w: 1600, h: 1200 };
  }

  // Crop: drag to move, slider to zoom; the result is a JPEG at the slot's size.
  function crop(file, slot) {
    return new Promise(function (done, fail) {
      var img = new Image();
      img.onload = function () {
        var dlg = $('#ed-dialog');
        dlg.innerHTML = '<h2>Crop your photo</h2><p class="muted">Drag to move it, use the slider to zoom.</p><div class="crop"><canvas width="' + Math.min(720, slot.w) + '" height="' + Math.round(Math.min(720, slot.w) * slot.h / slot.w) + '"></canvas></div><label class="lbl">Zoom <input type="range" min="1" max="3" step="0.01" value="1"/></label><div class="row end"><button class="btn ghost" type="button" data-c="cancel">Cancel</button><button class="btn primary" type="button" data-c="ok">Use this photo</button></div>';
        var cv = $('canvas', dlg), g = cv.getContext('2d'), z = $('input[type=range]', dlg);
        var base = Math.max(cv.width / img.width, cv.height / img.height), zoom = 1, ox = 0, oy = 0;
        var clamp = function () { var s = base * zoom, w = img.width * s, h = img.height * s; ox = Math.min(0, Math.max(cv.width - w, ox)); oy = Math.min(0, Math.max(cv.height - h, oy)); };
        var center = function () { var s = base * zoom; ox = (cv.width - img.width * s) / 2; oy = (cv.height - img.height * s) / 2; };
        var draw = function () { clamp(); var s = base * zoom; g.fillStyle = '#000'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(img, ox, oy, img.width * s, img.height * s); };
        center(); draw();
        z.addEventListener('input', function () { var cx = cv.width / 2, cy = cv.height / 2, s0 = base * zoom; var ix = (cx - ox) / s0, iy = (cy - oy) / s0; zoom = Number(z.value); var s1 = base * zoom; ox = cx - ix * s1; oy = cy - iy * s1; draw(); });
        var drag = null;
        cv.addEventListener('pointerdown', function (e) { drag = { x: e.clientX, y: e.clientY, ox: ox, oy: oy }; cv.setPointerCapture(e.pointerId); });
        cv.addEventListener('pointermove', function (e) { if (!drag) return; var k = cv.width / cv.clientWidth; ox = drag.ox + (e.clientX - drag.x) * k; oy = drag.oy + (e.clientY - drag.y) * k; draw(); });
        cv.addEventListener('pointerup', function () { drag = null; });
        dlg.onclick = function (e) {
          var c = e.target.getAttribute && e.target.getAttribute('data-c');
          if (c === 'cancel') { dlg.close(); fail(new Error('cancel')); }
          if (c === 'ok') {
            var out = document.createElement('canvas'); out.width = slot.w; out.height = slot.h;
            var k = slot.w / cv.width, s = base * zoom * k;
            var og = out.getContext('2d'); og.imageSmoothingQuality = 'high'; og.drawImage(img, ox * k, oy * k, img.width * s, img.height * s);
            out.toBlob(function (b) { dlg.close(); b ? done(b) : fail(new Error('Couldn’t read that photo')); }, 'image/jpeg', 0.86);
          }
        };
        dlg.showModal();
      };
      img.onerror = function () { fail(new Error('That file isn’t a photo this browser can open. Try a JPEG or PNG.')); };
      img.src = URL.createObjectURL(file);
    });
  }
  function upload(path, file) {
    var slot = slotFor(path);
    var isVideo = /^video\//.test(file.type);
    var go2 = isVideo ? Promise.resolve(file) : crop(file, slot);
    return go2.then(function (blob) {
      toast(isVideo ? 'Uploading video… (this can take a minute)' : 'Uploading photo…');
      var name = (isVideo ? 'video/' : 'photos/') + path.replace(/\W+/g, '-') + '-' + Date.now() + (isVideo ? '.mp4' : '.jpg');
      return Cloud.uploadSite(name, blob, isVideo ? 'video/mp4' : 'image/jpeg');
    }).then(function (url) {
      snapshot();
      ensureList(path);
      if (isVideo) setPath(path, url);
      else { var old = getPath(path) || {}; setPath(path, { url: url, style: old.style || 'duotone', alt: old.alt || '' }); }
      toast(isVideo ? 'Video uploaded.' : 'Photo uploaded.');
      changed(); render();
    }).catch(function (e) { if (e.message !== 'cancel') toast(e.message || 'Upload failed', true); });
  }

  // ---------- lists: quotes, updates, faq ----------
  function listOf(name) {
    if (!Array.isArray(doc[name])) doc[name] = name === 'quotes' ? [] : clone(defaults[name]);
    return doc[name];
  }
  function moveBtns(name, i, n) {
    return '<div class="row tight"><button class="btn ghost sm" type="button" data-move="' + name + '" data-i="' + i + '" data-d="-1"' + (i ? '' : ' disabled') + ' aria-label="Move up">↑</button><button class="btn ghost sm" type="button" data-move="' + name + '" data-i="' + i + '" data-d="1"' + (i < n - 1 ? '' : ' disabled') + ' aria-label="Move down">↓</button><button class="btn ghost sm danger" type="button" data-del="' + name + '" data-i="' + i + '">Delete</button></div>';
  }
  var inp = function (path, v, attrs) { return '<input data-path="' + esc(path) + '" value="' + esc(v == null ? '' : v) + '" ' + (attrs || '') + '/>'; };
  var area = function (path, v, rows) { return '<textarea data-path="' + esc(path) + '" rows="' + (rows || 3) + '">' + esc(v == null ? '' : v) + '</textarea>'; };
  var check = function (path, v, text) { return '<label class="chk"><input type="checkbox" data-path="' + esc(path) + '"' + (v ? ' checked' : '') + '/> <span>' + text + '</span></label>'; };
  function quotesView() {
    var l = Array.isArray(doc.quotes) ? doc.quotes : [];
    return '<h1>Quotes</h1><p class="muted">Real quotes from coaches, athletes and parents in your test group. Use first names only. A quote shows on the site only when its permission box is ticked; for anyone under 18, get a parent’s OK too. The section stays hidden until there’s at least one.</p>' +
      '<button class="btn primary" type="button" data-add="quotes">Add a quote</button>' +
      l.map(function (q, i) {
        return '<div class="card ed-item"><label class="lbl">Quote ' + area('quotes.' + i + '.text', q.text, 3) + '</label><div class="grid2"><label class="lbl">First name ' + inp('quotes.' + i + '.name', q.name, 'maxlength="40"') + '</label><label class="lbl">Role <select data-path="quotes.' + i + '.role">' + ['Coach', 'Athlete', 'Parent', 'Athletic director', 'Trainer'].map(function (r) { return '<option' + (q.role === r ? ' selected' : '') + '>' + r + '</option>'; }).join('') + '</select></label><label class="lbl">Sport (optional) ' + inp('quotes.' + i + '.sport', q.sport, 'maxlength="40"') + '</label></div>' +
          check('quotes.' + i + '.ok', q.ok, 'I have permission to share this (and a parent’s OK if they’re under 18)') + check('quotes.' + i + '.show', q.show !== false, 'Show on the site') + (q.ok ? '' : '<p class="warn">Hidden until the permission box is ticked.</p>') + moveBtns('quotes', i, l.length) + '</div>';
      }).join('');
  }
  function updatesView() {
    var l = Array.isArray(doc.updates) ? doc.updates : defaults.updates;
    return '<h1>What’s new</h1><p class="muted">Short updates shown on the home page, newest first. Add a screenshot if you like.</p><button class="btn primary" type="button" data-add="updates">Write an update</button>' +
      l.map(function (u, i) {
        var p = 'updates.' + i;
        return '<div class="card ed-item"><div class="grid2"><label class="lbl">Date <input type="date" data-path="' + p + '.date" value="' + esc(u.date || '') + '"/></label><label class="lbl">Title ' + inp(p + '.title', u.title, 'maxlength="80"') + '</label></div><label class="lbl">Text ' + area(p + '.body', u.body, 3) + '</label>' +
          '<div class="row">' + (u.photo ? '<img class="mini" src="' + esc(u.photo.url) + '" alt=""/>' : '') + '<label class="btn ghost sm"><input type="file" accept="image/*" hidden data-upload="' + p + '.photo"/>' + (u.photo ? 'Replace picture' : 'Add a picture') + '</label>' + (u.photo ? '<button class="btn ghost sm" type="button" data-photo-remove="' + p + '.photo">Remove picture</button>' : '') + '</div>' +
          check(p + '.show', u.show !== false, 'Show on the site') + moveBtns('updates', i, l.length) + '</div>';
      }).join('');
  }
  function faqView() {
    var l = Array.isArray(doc.faq) ? doc.faq : defaults.faq;
    return '<h1>FAQ</h1><p class="muted">Questions on the home page. Answers can use **bold** and [links](https://…).</p><button class="btn primary" type="button" data-add="faq">Add a question</button>' +
      l.map(function (f, i) { var p = 'faq.' + i; return '<div class="card ed-item"><label class="lbl">Question ' + inp(p + '.q', f.q, 'maxlength="140"') + '</label><label class="lbl">Answer ' + area(p + '.a', f.a, 3) + '</label>' + check(p + '.show', f.show !== false, 'Show on the site') + moveBtns('faq', i, l.length) + '</div>'; }).join('');
  }
  function socialView() {
    var s = doc.social || {};
    return '<h1>Social links</h1><p class="muted">Add a handle (like @getmotiq) or a full link. Icons show in the About section, Contact and the footer; empty ones stay hidden.</p><div class="card ed-item">' +
      SOCIAL.map(function (x) { return '<label class="lbl">' + x[1] + ' ' + inp('social.' + x[0], s[x[0]], 'maxlength="120" placeholder="@handle or https://…"') + '</label>'; }).join('') + '</div>';
  }

  // ---------- sections ----------
  function layoutList() {
    var ids = defaults.sections.map(function (s) { return s.id; });
    var seq = orderOf(ids, doc.layout);
    var hidden = {};
    (doc.layout || []).forEach(function (x) { if (x.show === false) hidden[x.id] = 1; });
    var custom = {};
    (doc.custom || []).forEach(function (c) { custom['c-' + c.id] = c; });
    return seq.filter(function (id) { return ids.indexOf(id) >= 0 || custom[id]; }).map(function (id) {
      var d = defaults.sections.find(function (s) { return s.id === id; });
      return { id: id, name: d ? d.name : (custom[id].title || TEMPLATES[custom[id].type].label), custom: custom[id] || null, show: !hidden[id] };
    });
  }
  function saveLayout(list) { doc.layout = list.map(function (x) { return { id: x.id, show: x.show }; }); }
  function sectionsView() {
    var l = layoutList();
    return '<h1>Sections</h1><p class="muted">Turn sections on or off and change their order on the home page. Add your own section from a template. The top of the page (headline and numbers) always stays first.</p>' +
      '<div class="row">' + Object.keys(TEMPLATES).map(function (k) { return '<button class="btn" type="button" data-addsec="' + k + '">+ ' + TEMPLATES[k].label + '</button>'; }).join('') + '</div>' +
      '<ol class="ed-secs">' + l.map(function (s, i) {
        return '<li class="' + (s.show ? '' : 'off') + '"><label class="switch"><input type="checkbox" data-secshow="' + esc(s.id) + '"' + (s.show ? ' checked' : '') + '/><span></span><b>' + esc(s.name) + '</b>' + (s.custom ? ' <span class="tag">Yours</span>' : '') + (s.id === 'quotes' ? ' <span class="muted small">(shows once a quote is ready)</span>' : '') + '</label>' +
          '<div class="row tight">' + (s.custom ? '<button class="btn ghost sm" type="button" data-go="custom:' + esc(s.custom.id) + '">Edit</button>' : '') + '<button class="btn ghost sm" type="button" data-secmove="' + i + '" data-d="-1"' + (i ? '' : ' disabled') + ' aria-label="Move ' + esc(s.name) + ' up">↑</button><button class="btn ghost sm" type="button" data-secmove="' + i + '" data-d="1"' + (i < l.length - 1 ? '' : ' disabled') + ' aria-label="Move ' + esc(s.name) + ' down">↓</button></div></li>';
      }).join('') + '</ol>';
  }
  function customView(id) {
    var i = (doc.custom || []).findIndex(function (c) { return c.id === id; });
    if (i < 0) return '<p>That section was deleted. <button class="btn" type="button" data-go="sections">Back to sections</button></p>';
    var c = doc.custom[i], p = 'custom.' + i;
    var out = '<button class="btn ghost sm" type="button" data-go="sections">‹ Sections</button><h1>' + esc(TEMPLATES[c.type].label) + ' section</h1>';
    if (c.type !== 'quote') out += '<div class="card ed-item"><label class="lbl">Small label above the title (optional) ' + inp(p + '.eyebrow', c.eyebrow, 'maxlength="40"') + '</label><label class="lbl">Title ' + inp(p + '.title', c.title, 'maxlength="120"') + '</label><label class="lbl">Text ' + area(p + '.body', c.body, 4) + '</label></div>';
    if (c.type === 'text') out += photoCard({ label: 'Photo (optional)', where: 'Beside the text', w: 1600, h: 1200, path: p + '.photo' }, c.photo, '<label class="lbl">Photo on the <select data-path="' + p + '.side"><option value="right"' + (c.side !== 'left' ? ' selected' : '') + '>right</option><option value="left"' + (c.side === 'left' ? ' selected' : '') + '>left</option></select></label>');
    if (c.type === 'cards') out += (c.cards || []).map(function (k, j) { return '<div class="card ed-item"><label class="lbl">Card ' + (j + 1) + ' title ' + inp(p + '.cards.' + j + '.title', k.title, 'maxlength="80"') + '</label><label class="lbl">Text ' + area(p + '.cards.' + j + '.body', k.body, 2) + '</label><button class="btn ghost sm danger" type="button" data-del="' + p + '.cards" data-i="' + j + '">Delete card</button></div>'; }).join('') + ((c.cards || []).length < 9 ? '<button class="btn" type="button" data-add="' + p + '.cards">Add a card</button>' : '');
    if (c.type === 'video') out += '<div class="card ed-item"><label class="lbl">YouTube link ' + inp(p + '.youtube', c.youtube, 'placeholder="https://youtube.com/watch?v=…"') + '</label><p class="muted">Or upload an MP4 (50 MB at most). A YouTube link wins if both are set.</p><div class="row"><label class="btn ghost"><input type="file" accept="video/mp4" hidden data-upload="' + p + '.video"/>' + (c.video ? 'Replace video' : 'Upload video') + '</label>' + (c.video ? '<span class="muted small">Video uploaded</span><button class="btn ghost sm" type="button" data-photo-remove="' + p + '.video">Remove video</button>' : '') + '</div></div>';
    if (c.type === 'quote') out += '<div class="card ed-item"><label class="lbl">Quote ' + area(p + '.quote', c.quote, 3) + '</label><div class="grid2"><label class="lbl">Name ' + inp(p + '.name', c.name, 'maxlength="60"') + '</label><label class="lbl">Role ' + inp(p + '.role', c.role, 'maxlength="60"') + '</label></div><p class="muted">Only use a real quote, with the person’s permission.</p></div>';
    return out + '<button class="btn ghost danger" type="button" data-delsec="' + esc(c.id) + '">Delete this section</button>';
  }

  // ---------- history ----------
  function historyView() {
    var h = (info && info.history) || [];
    return '<h1>History</h1><p class="muted">Every time you publish, that version is kept. Look at any of them in the preview, or bring one back into your draft and publish it again.</p>' +
      (same(doc, live) ? '' : '<div class="card ed-item"><b>Your draft has changes that aren’t live.</b><div class="row"><button class="btn primary" type="button" data-act="publish">Publish now</button><button class="btn ghost danger" type="button" data-act="discard">Throw away draft changes</button></div></div>') +
      (h.length ? '<ol class="ed-hist">' + h.map(function (v, i) { return '<li><div><b>Version ' + v.id + '</b>' + (i === 0 ? ' <span class="tag">Live</span>' : '') + '<div class="muted small">' + esc(new Date(v.published_at).toLocaleString()) + (v.note ? ' · ' + esc(v.note) : '') + '</div></div><div class="row tight"><button class="btn ghost sm" type="button" data-hist-view="' + v.id + '">Preview</button>' + (i === 0 ? '' : '<button class="btn ghost sm" type="button" data-hist-restore="' + v.id + '">Restore</button>') + '</div></li>'; }).join('') + '</ol>' : '<p class="muted">Nothing published yet. The site shows its built-in text until you publish.</p>');
  }

  // ---------- visits ----------
  var stats = null;
  function visitsView() {
    if (!stats) return '<h1>Visits</h1><p class="muted"><span class="spinner"></span>Loading…</p>';
    if (stats.error) return '<h1>Visits</h1><p class="warn">' + esc(stats.error) + '</p>';
    var rows = stats.rows || [];
    var sum = function (ev, days) { var cut = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10); return rows.filter(function (r) { return r.event === ev && r.day > cut; }).reduce(function (a, r) { return a + r.n; }, 0); };
    var days = [];
    for (var d = 29; d >= 0; d--) { var iso = new Date(Date.now() - d * 864e5).toISOString().slice(0, 10); days.push({ day: iso, n: rows.filter(function (r) { return r.event === 'view' && r.day === iso; }).reduce(function (a, r) { return a + r.n; }, 0) }); }
    var max = Math.max.apply(null, days.map(function (x) { return x.n; }).concat([1]));
    var pages = {};
    rows.filter(function (r) { return r.event === 'view'; }).forEach(function (r) { pages[r.page] = (pages[r.page] || 0) + r.n; });
    var v30 = sum('view', 30), i30 = sum('invite', 30);
    return '<h1>Visits</h1><p class="muted">Counted without cookies or anything that identifies a person: one view per page per visit, plus button presses. Your own visits count too.</p>' +
      '<div class="ed-tiles">' + EVENTS.map(function (e) { return '<div class="card"><b>' + sum(e[0], 30).toLocaleString() + '</b><span>' + e[1] + ' · 30 days</span><small>' + sum(e[0], 7).toLocaleString() + ' in 7 days</small></div>'; }).join('') +
      '<div class="card"><b>' + (v30 ? Math.round(i30 / v30 * 1000) / 10 : 0) + '%</b><span>Visits that requested an invite</span></div></div>' +
      '<h2>Page views per day</h2><div class="ed-bars" role="img" aria-label="Page views for each of the last 30 days">' + days.map(function (x) { return '<i style="height:' + Math.max(2, x.n / max * 100) + '%" title="' + x.day + ': ' + x.n + '"></i>'; }).join('') + '</div>' +
      '<h2>Views by page</h2><table class="ed-table"><tbody>' + Object.keys(pages).sort(function (a, b) { return pages[b] - pages[a]; }).map(function (p) { return '<tr><td>' + esc(p) + '</td><td>' + pages[p].toLocaleString() + '</td></tr>'; }).join('') + '</tbody></table>';
  }
  function loadVisits() {
    if (stats && !stats.loading) return;
    if (stats && stats.loading) return;
    stats = { loading: true };
    rpc('admin_site_stats', { p_days: 60 }).then(function (s) { stats = s || { rows: [] }; }).catch(function (e) { stats = { error: e.message }; }).then(function () { if (view === 'visits') render(); });
  }

  // ---------- events ----------
  var toastTimer = 0;
  function toast(t, bad) {
    var el = $('.ed-toast') || document.body.appendChild(Object.assign(document.createElement('div'), { className: 'ed-toast', role: 'status' }));
    el.textContent = t; el.classList.toggle('bad', !!bad); el.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { el.classList.remove('show'); }, 3500);
  }
  function ensureList(path) { var n = String(path).split('.')[0]; if (n === 'updates' || n === 'faq') listOf(n); }
  function onInput(e) {
    var t = e.target;
    // Checkboxes, menus and files answer on "change" only (they fire "input" too).
    if (e.type === 'input' && (t.type === 'checkbox' || t.type === 'file' || t.tagName === 'SELECT')) return;
    if (t.tagName === 'TEXTAREA') grow(t);
    var f = t.getAttribute('data-field');
    if (f) {
      var parts = f.split('|'), key = parts[1];
      var def = defaults.fields.find(function (x) { return x.page === parts[0] && x.key === key; });
      snapshot(f);
      doc.text = doc.text || {};
      if (def && t.value.trim() === def.def) delete doc.text[key]; else doc.text[key] = t.value;
      var box = t.closest('.ed-field');
      box.classList.toggle('changed', key in doc.text);
      return changed(f, { focus: key });
    }
    var p = t.getAttribute('data-path');
    if (p) {
      snapshot(p);
      ensureList(p);
      setPath(p, t.type === 'checkbox' ? t.checked : t.value);
      if (e.type === 'change' && t.type === 'checkbox') render();
      return changed(p);
    }
    var st = t.getAttribute('data-photo-style'), al = t.getAttribute('data-photo-alt');
    if (st || al) {
      snapshot(st || al);
      var o = getPath(st || al);
      if (o) { if (st) o.style = t.value; else o.alt = t.value; }
      if (st) render();
      return changed();
    }
    if (t.hasAttribute('data-secshow')) {
      snapshot();
      var l = layoutList(); var it = l.find(function (x) { return x.id === t.getAttribute('data-secshow'); }); it.show = t.checked; saveLayout(l);
      t.closest('li').classList.toggle('off', !t.checked);
      return changed(null, { focus: it.id });
    }
    if (t.hasAttribute('data-upload') && t.files && t.files[0]) { upload(t.getAttribute('data-upload'), t.files[0]); t.value = ''; }
  }
  function onClick(e) {
    var b = e.target.closest('button,[data-go]');
    if (!b) return;
    var a;
    if ((a = b.getAttribute('data-go'))) return go(a);
    if ((a = b.getAttribute('data-dev'))) { device = a; $$('[data-dev]', $('.ed-pv-bar')).forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); }); $('.ed-pv-wrap').setAttribute('data-dev', a); return; }
    if ((a = b.getAttribute('data-reset'))) { snapshot(); delete doc.text[a]; changed(null, { focus: a }); return render(); }
    if ((a = b.getAttribute('data-add'))) {
      snapshot();
      if (a === 'quotes' || a === 'updates' || a === 'faq') {
        var l = listOf(a);
        var item = a === 'quotes' ? { id: uid(), text: '', name: '', role: 'Coach', sport: '', ok: false, show: true } : a === 'updates' ? { id: uid(), date: new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10), title: '', body: '', show: true } : { id: uid(), q: '', a: '', show: true };
        l.unshift(item);
      } else { var arr = getPath(a) || []; arr.push({ title: 'New card', body: '' }); setPath(a, arr); }
      changed(); render();
      var first = $('#ed-main input:not([type=checkbox]):not([type=file]), #ed-main textarea'); if (first && a !== 'custom') first.focus();
      return;
    }
    if (b.hasAttribute('data-move')) { snapshot(); var nm = b.getAttribute('data-move'), i = +b.getAttribute('data-i'), d = +b.getAttribute('data-d'), L = listOf(nm); var x = L.splice(i, 1)[0]; L.splice(i + d, 0, x); changed(); return render(); }
    if (b.hasAttribute('data-del')) {
      var dn = b.getAttribute('data-del'), di = +b.getAttribute('data-i');
      if (!confirm('Delete this? You can undo it before you publish.')) return;
      snapshot(); var DL = /^(quotes|updates|faq)$/.test(dn) ? listOf(dn) : getPath(dn); DL.splice(di, 1); changed(); return render();
    }
    if ((a = b.getAttribute('data-photo-remove'))) { snapshot(); ensureList(a); setPath(a, undefined); changed(); return render(); }
    if ((a = b.getAttribute('data-addsec'))) {
      snapshot();
      var c = Object.assign({ id: uid() }, TEMPLATES[a].make());
      doc.custom = doc.custom || [];
      doc.custom.push(c);
      var LL = layoutList(); var at = LL.findIndex(function (x) { return x.id === 'faq'; }); var me = LL.findIndex(function (x) { return x.id === 'c-' + c.id; });
      var it2 = LL.splice(me, 1)[0]; LL.splice(at < 0 ? LL.length : at, 0, it2); saveLayout(LL);
      changed(null, { focus: 'c-' + c.id });
      return go('custom:' + c.id);
    }
    if (b.hasAttribute('data-secmove')) { snapshot(); var SL = layoutList(), si = +b.getAttribute('data-secmove'), sd = +b.getAttribute('data-d'); var s = SL.splice(si, 1)[0]; SL.splice(si + sd, 0, s); saveLayout(SL); changed(null, { focus: s.id }); return render(); }
    if ((a = b.getAttribute('data-delsec'))) {
      if (!confirm('Delete this section? You can undo it before you publish.')) return;
      snapshot(); doc.custom = (doc.custom || []).filter(function (c) { return c.id !== a; }); doc.layout = (doc.layout || []).filter(function (x) { return x.id !== 'c-' + a; }); changed(); return go('sections');
    }
    if ((a = b.getAttribute('data-hist-view'))) { return rpc('admin_site_version', { p_id: +a }).then(function (d) { previewDoc = d || {}; preview(); toast('Showing version ' + a + ' in the preview. Your draft is unchanged.'); }); }
    if ((a = b.getAttribute('data-hist-restore'))) {
      if (!confirm('Replace your draft with version ' + a + '? Publish afterwards to make it live.')) return;
      return rpc('admin_site_version', { p_id: +a }).then(function (d) { snapshot(); doc = d || {}; previewDoc = null; changed(); render(); toast('Version ' + a + ' is now your draft. Publish to make it live.'); });
    }
    if ((a = b.getAttribute('data-act'))) {
      if (a === 'undo') { if (!undo.length) return; doc = JSON.parse(undo.pop()); lastUndoKey = ''; $('[data-act=undo]').disabled = !undo.length; changed(); return render(); }
      if (a === 'discard') { if (!confirm('Throw away every change since the last publish?')) return; snapshot(); doc = clone(live || {}); changed(); return render(); }
      if (a === 'publish') return publish();
    }
  }
  function publish() {
    var dlg = $('#ed-dialog');
    dlg.innerHTML = '<h2>Publish your changes?</h2><p class="muted">They go live on getmotiq.app for everyone within a few seconds. You can bring back an earlier version from History at any time.</p><label class="lbl">What changed (optional) <input id="pub-note" maxlength="200" placeholder="e.g. Added my photo and two quotes"/></label><div class="row end"><button class="btn ghost" type="button" data-c="no">Cancel</button><button class="btn primary" type="button" data-c="yes">Publish</button></div>';
    dlg.onclick = function (e) {
      var c = e.target.getAttribute && e.target.getAttribute('data-c');
      if (c === 'no') dlg.close();
      if (c !== 'yes') return;
      e.target.disabled = true;
      clearTimeout(saveTimer);
      rpc('admin_site_save', { p_doc: doc })
        .then(function () { return rpc('admin_site_publish', { p_note: $('#pub-note').value }); })
        .then(function (id) { live = clone(doc); dlg.close(); toast('Published version ' + id + '. It’s live now.'); return refreshInfo(); })
        .catch(function (err) { e.target.disabled = false; toast(err.message || 'Couldn’t publish', true); });
    };
    dlg.showModal();
  }
  function refreshInfo() { return rpc('admin_site').then(function (s) { info = s; status(); if (view === 'history') render(); }); }

  // ---------- start ----------
  function gate(msg, btn) { $('#ed').innerHTML = '<div class="ed-gate"><p>' + msg + '</p>' + (btn || '') + '</div>'; $('#ed-status').textContent = ''; }
  function start() {
    if (!Cloud || !Cloud.enabled()) return gate('The cloud isn’t set up for this copy of Motiq.');
    if (!Cloud.status().signedIn) return gate('Sign in to Motiq with your admin account first.', '<a class="btn primary" href="./?start">Sign in</a>');
    rpc('is_admin').then(function (ok) {
      if (ok !== true) return gate('Only the Motiq admin can edit the website.', '<a class="btn" href="/">Back to the website</a>');
      return Promise.all([rpc('admin_site'), rpc('site_public'), Promise.all(PAGES.map(readPage))]).then(function (r) {
        info = r[0] || {};
        live = r[1] || null;
        doc = info.draft && Object.keys(info.draft).length ? info.draft : clone(live || {});
        // A draft typed while offline (or before a save finished) is newer than the server's: keep it.
        try {
          var b = JSON.parse(localStorage.getItem(BACKUP) || 'null');
          if (b && b.doc && (!info.draft_updated_at || b.at > Date.parse(info.draft_updated_at)) && !same(b.doc, doc)) { doc = b.doc; setTimeout(save, 100); }
        } catch (e) {}
        shell();
        go('text:home');
        status();
      });
    }).catch(function (e) {
      gate(/schema|does not exist|function/i.test(e.message) ? 'The database needs the latest update first: run supabase/schema.sql in the Supabase SQL editor, then reload this page.' : 'Couldn’t load the editor: ' + esc(e.message) + '.', '<button class="btn" type="button" onclick="location.reload()">Try again</button>');
    });
  }
  document.addEventListener('input', onInput);
  document.addEventListener('change', function (e) { if (e.target.type === 'checkbox' || e.target.tagName === 'SELECT' || e.target.type === 'file' || e.target.type === 'date') onInput(e); });
  document.addEventListener('click', onClick);
  document.addEventListener('keydown', function (e) { if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) { e.preventDefault(); $('[data-act=undo]').click(); } });
  addEventListener('beforeunload', function (e) { if (dirty || saving) { e.preventDefault(); e.returnValue = ''; } });
  window.SiteEditor = { htmlToMd: htmlToMd, label: label, _doc: function () { return doc; } };
  start();
})();
