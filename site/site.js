/*
 * Motiq website (Motiq 1.9): runs on the home page, the coach and parent pages and the sport pages.
 *   1. Live content: the page ships with its own text. If the admin published changes in the Site editor
 *      (site-editor.html), they're fetched (rpc site_public) and applied over it: text marked data-edit,
 *      photos, quotes, What's new, FAQ, social links, section order and visibility, and custom sections.
 *      The last version is kept on the device so a repeat visit shows it straight away.
 *   2. Preview: inside the Site editor (?preview), the editor posts the draft here instead; clicking edited
 *      text tells the editor which field to open.
 *   3. Page behaviour: audience tabs, clips that play only on screen, the body figure that lights up as you
 *      scroll, the 3D motion demo, invite-only buttons, the invite form and its thank-you, the contact form,
 *      the pricing switch, the phone-size invite bar and share buttons.
 *   4. Counts: one anonymous "view" per page per visit, plus button counts (rpc site_hit). No cookies, no IP,
 *      nothing that identifies a person.
 * Pure helpers for tests: window.MotiqSite.md(), .order().
 */
(function () {
  'use strict';
  var CFG = window.CLOUD_CONFIG || {};
  var ROOT = (function () {
    var s = document.currentScript && document.currentScript.src;
    return s ? s.replace(/site\/site\.js(\?.*)?$/, '') : './';
  })();
  var PAGE = document.body.getAttribute('data-page') || 'home';
  var PREVIEW = /[?&]preview\b/.test(location.search) && window.parent !== window;
  var KEY = 'motiq:site';
  var still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  // The editor's tiny markup: **bold**, [text](link), and line breaks.
  function md(s) {
    var out = esc(s);
    out = out.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
    out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (m, t, u) {
      var url = u.replace(/&amp;/g, '&');
      if (!/^(https?:\/\/|mailto:|\/|#|\.\.?\/)/i.test(url) && !/^[\w-]+\.html/.test(url)) return t;
      var ext = /^https?:/i.test(url);
      return '<a href="' + esc(url) + '"' + (ext ? ' target="_blank" rel="noopener"' : '') + '>' + t + '</a>';
    });
    return out.replace(/\n/g, '<br/>');
  }
  function safeUrl(u) {
    u = String(u || '').trim();
    return /^https:\/\//i.test(u) ? u : '';
  }
  function api(path, body) {
    if (!CFG.url) return Promise.reject(new Error('offline'));
    return fetch(CFG.url + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', apikey: CFG.key, Authorization: 'Bearer ' + CFG.key },
      body: body ? JSON.stringify(body) : undefined,
    }).then(function (r) {
      if (!r.ok) return r.text().then(function (t) { var m = ''; try { m = JSON.parse(t).message; } catch (e) {} throw new Error(m || 'HTTP ' + r.status); });
      return r.status === 204 ? null : r.text().then(function (t) { return t ? JSON.parse(t) : null; });
    });
  }
  // Section order: the saved layout first, then any section it doesn't know (added in a later update) next to
  // the section it followed by default.
  function order(defaultIds, layout) {
    var known = {};
    var out = [];
    (layout || []).forEach(function (x) { if (x && x.id && !known[x.id]) { known[x.id] = 1; out.push(x.id); } });
    out = out.filter(function (id) { return defaultIds.indexOf(id) >= 0 || /^c-/.test(id); });
    defaultIds.forEach(function (id, i) {
      if (known[id]) return;
      var prev = i ? defaultIds[i - 1] : null;
      var at = prev ? out.indexOf(prev) : -1;
      out.splice(at + 1, 0, id);
      known[id] = 1;
    });
    return out;
  }

  window.MotiqSite = { md: md, order: order };
  if (PAGE === 'editor') return; // the Site editor only borrows md() and order()

  function hit(event) {
    if (PREVIEW || !CFG.url) return;
    api('/rest/v1/rpc/site_hit', { p_page: PAGE, p_event: event || 'view' }).catch(function () {});
  }
  window.MotiqHit = hit;

  // ---------- 1. live content ----------
  var main = document.querySelector('main');
  var defaults = { text: {}, lists: {}, order: [] };
  [].forEach.call(document.querySelectorAll('[data-edit]'), function (el) { defaults.text[el.getAttribute('data-edit')] = el.innerHTML; });
  [].forEach.call(document.querySelectorAll('[data-list]'), function (el) { defaults.lists[el.getAttribute('data-list')] = el.innerHTML; });
  if (main) defaults.order = [].slice.call(main.children);

  var PHOTO_STYLES = { duotone: 1, tint: 1, original: 1 };
  function photoHTML(p, cls) {
    if (!p || !safeUrl(p.url)) return '';
    return '<img class="' + (cls || '') + ' ph-' + (PHOTO_STYLES[p.style] ? p.style : 'duotone') + '" src="' + esc(p.url) + '" alt="' + esc(p.alt || '') + '" loading="lazy" decoding="async" />';
  }
  function youtubeId(u) {
    var m = String(u || '').match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([\w-]{6,20})/);
    return m ? m[1] : '';
  }
  function customHTML(c) {
    var id = 'c-' + String(c.id || '').replace(/[^\w-]/g, '').slice(0, 30);
    var head = (c.eyebrow ? '<div class="eyebrow">' + esc(c.eyebrow) + '</div>' : '') + (c.title ? '<h2>' + md(c.title) + '</h2>' : '') + (c.body ? '<p class="sub">' + md(c.body) + '</p>' : '');
    var inner = '';
    if (c.type === 'text') {
      var pic = photoHTML(c.photo, 'cimg');
      inner = pic ? '<div class="split' + (c.side === 'left' ? ' flip' : '') + '"><div>' + head + '</div><div class="cpic">' + pic + '</div></div>' : head;
    } else if (c.type === 'cards') {
      inner = head + '<div class="grid3">' + (c.cards || []).slice(0, 9).map(function (k) { return '<div class="card"><h3>' + esc(k.title) + '</h3><p>' + md(k.body) + '</p></div>'; }).join('') + '</div>';
    } else if (c.type === 'video') {
      var yt = youtubeId(c.youtube);
      var v = yt
        ? '<div class="yt"><iframe src="https://www.youtube-nocookie.com/embed/' + esc(yt) + '" title="' + esc(c.title || 'Video') + '" loading="lazy" allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowfullscreen></iframe></div>'
        : safeUrl(c.video) ? '<video controls preload="none" playsinline src="' + esc(c.video) + '"' + (c.photo && safeUrl(c.photo.url) ? ' poster="' + esc(c.photo.url) + '"' : '') + '></video>' : '';
      inner = head + '<div class="demo" style="margin-top:24px">' + v + '</div>';
    } else if (c.type === 'quote') {
      inner = '<figure class="bigquote"><blockquote>' + md(c.quote || '') + '</blockquote><figcaption>' + esc(c.name || '') + (c.role ? ' · ' + esc(c.role) : '') + '</figcaption></figure>';
    }
    return '<section id="' + id + '" class="custom">' + inner + '</section>';
  }

  function quoteHTML(q) {
    return '<figure class="card quote"><blockquote>' + md(q.text) + '</blockquote><figcaption><b>' + esc(q.name) + '</b>' + [q.role, q.sport].filter(Boolean).map(function (x) { return ' · ' + esc(x); }).join('') + '</figcaption></figure>';
  }
  function updateHTML(u) {
    var d = u.date ? new Date(u.date + 'T12:00:00') : null;
    var when = d && !isNaN(d) ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
    return '<article class="card upd">' + photoHTML(u.photo, 'upimg') + '<time' + (u.date ? ' datetime="' + esc(u.date) + '"' : '') + '>' + esc(when) + '</time><h3>' + esc(u.title) + '</h3><p>' + md(u.body) + '</p></article>';
  }
  function faqHTML(f) {
    return '<details><summary>' + esc(f.q) + '</summary><p>' + md(f.a) + '</p></details>';
  }
  var SOCIAL = {
    instagram: ['Instagram', 'https://instagram.com/', '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r=".6"/>'],
    tiktok: ['TikTok', 'https://www.tiktok.com/@', '<path d="M14 3v11.5a3.5 3.5 0 1 1-3-3.46"/><path d="M14 3c.5 2.6 2.4 4.4 5 4.6"/>'],
    youtube: ['YouTube', 'https://www.youtube.com/@', '<rect x="2.5" y="6" width="19" height="12" rx="4"/><path d="M10 9.5v5l4.5-2.5z"/>'],
    x: ['X', 'https://x.com/', '<path d="M4 4l16 16M20 4L4 20"/>'],
    facebook: ['Facebook', 'https://www.facebook.com/', '<path d="M15 3h-2a4 4 0 0 0-4 4v3H7v4h2v7h4v-7h3l1-4h-4V7a1 1 0 0 1 1-1h2z"/>'],
  };
  function socialHTML(social) {
    return Object.keys(SOCIAL).map(function (k) {
      var v = String((social || {})[k] || '').trim();
      if (!v) return '';
      var url = /^https:\/\//i.test(v) ? v : SOCIAL[k][1] + v.replace(/^@/, '').replace(/[^\w.\-]/g, '');
      return '<a class="soc" href="' + esc(url) + '" target="_blank" rel="noopener" aria-label="Motiq on ' + SOCIAL[k][0] + '"><svg viewBox="0 0 24 24" aria-hidden="true">' + SOCIAL[k][2] + '</svg></a>';
    }).join('');
  }

  function apply(doc) {
    doc = doc && typeof doc === 'object' ? doc : {};
    var text = doc.text || {};
    [].forEach.call(document.querySelectorAll('[data-edit]'), function (el) {
      var k = el.getAttribute('data-edit');
      el.innerHTML = Object.prototype.hasOwnProperty.call(text, k) && typeof text[k] === 'string' ? md(text[k]) : defaults.text[k];
    });
    // Photos: a slot shows the uploaded photo, or its built-in look (founder monogram) when there's none.
    var photos = doc.photos || {};
    [].forEach.call(document.querySelectorAll('[data-photo]'), function (el) {
      var p = photos[el.getAttribute('data-photo')];
      var html = photoHTML(p);
      if (!el.hasAttribute('data-default')) el.setAttribute('data-default', el.innerHTML);
      el.innerHTML = html || el.getAttribute('data-default');
      el.classList.toggle('has-photo', !!el.querySelector('img'));
      if (el.hasAttribute('data-photo-optional')) el.hidden = !html;
    });
    // Lists: the admin's list replaces the page's own when there is one.
    function list(name, items, fn, keep) {
      var el = document.querySelector('[data-list="' + name + '"]');
      if (!el) return null;
      if (!Array.isArray(items)) { el.innerHTML = defaults.lists[name]; return el.children.length; }
      var shown = items.filter(keep);
      el.innerHTML = shown.map(fn).join('');
      return shown.length;
    }
    var nq = list('quotes', doc.quotes, quoteHTML, function (q) { return q && q.ok && q.show !== false && q.text && q.name; });
    list('updates', doc.updates, updateHTML, function (u) { return u && u.show !== false && u.title; });
    list('faq', doc.faq, faqHTML, function (f) { return f && f.show !== false && f.q; });
    var soc = socialHTML(doc.social);
    [].forEach.call(document.querySelectorAll('[data-social]'), function (el) { el.innerHTML = soc; el.hidden = !soc; });

    // Sections: order, hidden ones, custom ones. The quotes section stays hidden until it has a real quote.
    if (main && PAGE === 'home') {
      [].forEach.call(main.querySelectorAll('section.custom'), function (s) { s.remove(); });
      var custom = {};
      (doc.custom || []).forEach(function (c) { if (c && c.id) custom['c-' + String(c.id).replace(/[^\w-]/g, '').slice(0, 30)] = c; });
      var byId = {};
      var ids = [];
      defaults.order.forEach(function (el) { if (el.tagName === 'SECTION' && el.id) { byId[el.id] = el; ids.push(el.id); } });
      var hidden = {};
      (doc.layout || []).forEach(function (x) { if (x && x.show === false) hidden[x.id] = 1; });
      var seq = order(ids, doc.layout);
      seq.forEach(function (id) {
        var el = byId[id];
        if (!el && custom[id]) {
          var t = document.createElement('div');
          t.innerHTML = customHTML(custom[id]);
          el = t.firstChild;
        }
        if (!el) return;
        main.appendChild(el);
        el.hidden = !!hidden[id] || (id === 'quotes' && !nq);
      });
      // Nav links to hidden sections go too.
      [].forEach.call(document.querySelectorAll('nav.links a[href^="#"]'), function (a) {
        var s = document.getElementById(a.getAttribute('href').slice(1));
        a.hidden = !!(s && s.hidden);
      });
    } else {
      var qs = document.getElementById('quotes');
      if (qs) qs.hidden = !nq;
    }
    document.dispatchEvent(new CustomEvent('motiq:content'));
  }
  window.MotiqSite.apply = apply;

  function load() {
    var cached = null;
    try { cached = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) {}
    apply(cached);
    if (!CFG.url) return;
    api('/rest/v1/rpc/site_public', {})
      .then(function (doc) {
        var s = JSON.stringify(doc || null);
        if (s === JSON.stringify(cached || null)) return;
        try { doc ? localStorage.setItem(KEY, s) : localStorage.removeItem(KEY); } catch (e) {}
        apply(doc);
      })
      .catch(function () {});
  }

  if (PREVIEW) {
    apply(null);
    document.documentElement.classList.add('is-preview');
    window.addEventListener('message', function (e) {
      if (e.origin !== location.origin || !e.data || e.data.type !== 'motiq-site-preview') return;
      apply(e.data.doc);
      if (e.data.focus) {
        var t = document.querySelector('[data-edit="' + String(e.data.focus).replace(/"/g, '') + '"]') || document.getElementById(e.data.focus);
        if (t) { t.scrollIntoView({ block: 'center' }); t.classList.add('flash'); setTimeout(function () { t.classList.remove('flash'); }, 1200); }
      }
    });
    document.addEventListener('click', function (e) {
      var t = e.target.closest('[data-edit],[data-photo],[data-list]');
      var a = e.target.closest('a,button,summary');
      if (t) {
        e.preventDefault();
        var key = t.getAttribute('data-edit') || (t.hasAttribute('data-photo') ? 'photo:' + t.getAttribute('data-photo') : 'list:' + t.getAttribute('data-list'));
        window.parent.postMessage({ type: 'motiq-site-pick', key: key }, location.origin);
      } else if (a && a.tagName === 'A' && !/^#/.test(a.getAttribute('href') || '')) e.preventDefault(); // stay inside the preview
    }, true);
    window.parent.postMessage({ type: 'motiq-site-ready', page: PAGE }, location.origin);
  } else {
    load();
    try {
      if (!sessionStorage.getItem('motiq:seen:' + PAGE)) { sessionStorage.setItem('motiq:seen:' + PAGE, '1'); hit('view'); }
    } catch (e) { hit('view'); }
  }

  // ---------- 3. page behaviour ----------

  // Body figure: each area lights on the cool scale as the section scrolls up the screen, top to bottom.
  var box = document.getElementById('bodybox');
  if (box) {
    var stops = [[59, 107, 255], [0, 200, 255], [127, 141, 255], [176, 123, 255], [217, 139, 255]];
    var heat = function (t) { var x = Math.max(0, Math.min(1, t)) * 4, i = Math.min(3, Math.floor(x)), f = x - i; return 'rgb(' + stops[i].map(function (v, k) { return Math.round(v + (stops[i + 1][k] - v) * f); }).join(',') + ')'; };
    var parts = [].slice.call(box.querySelectorAll('svg > *'));
    parts.forEach(function (el) {
      el.classList.add('a');
      var e = parseFloat(el.getAttribute('data-e') || '0');
      if (e > 0) el.style.setProperty('--c', heat(e));
      if (el.getAttribute('data-flag')) el.classList.add('flag');
    });
    var tops = parts.map(function (el) { var b = el.getBBox ? el.getBBox() : { y: 0 }; return b.y; });
    var max = Math.max.apply(null, tops.concat([1]));
    var lit = function (p) {
      parts.forEach(function (el, i) { var on = parseFloat(el.getAttribute('data-e') || '0') > 0 && p >= tops[i] / max * 0.85; el.classList.toggle('on', on); });
      box.classList.toggle('lit', p >= 0.9);
    };
    if (still || !('IntersectionObserver' in window)) lit(1);
    else {
      var ticking = false;
      var onScroll = function () {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(function () {
          ticking = false;
          var r = box.getBoundingClientRect(), vh = innerHeight;
          var p = (vh * 0.9 - r.top) / (r.height * 0.9);
          if (p >= 1) { lit(1); removeEventListener('scroll', onScroll); return; }
          lit(Math.max(0, p));
        });
      };
      addEventListener('scroll', onScroll, { passive: true });
      onScroll();
    }
  }

  // Clips play only while on screen (saves battery and data); reduced motion leaves them on the poster.
  var vids = [].slice.call(document.querySelectorAll('video[autoplay],video[data-autoplay]'));
  vids.forEach(function (v) { if (still) { v.removeAttribute('autoplay'); v.pause(); } });
  if (!still && 'IntersectionObserver' in window) {
    var vio = new IntersectionObserver(function (es) { es.forEach(function (x) { var v = x.target; if (x.isIntersecting) { if (v.preload === 'none') v.preload = 'auto'; var p = v.play(); if (p && p.catch) p.catch(function () {}); } else v.pause(); }); }, { threshold: 0.25 });
    vids.forEach(function (v) { vio.observe(v); });
  }
  [].forEach.call(document.querySelectorAll('video[controls]'), function (v) { v.addEventListener('play', function () { if (!v.dataset.counted) { v.dataset.counted = 1; hit('demo_play'); } }); });

  // Tabs (audience on the home page), with arrow keys.
  [].forEach.call(document.querySelectorAll('[role=tablist]'), function (list) {
    var tabs = [].slice.call(list.querySelectorAll('[role=tab]'));
    function pick(t, focus) {
      tabs.forEach(function (b) {
        var on = b === t;
        b.setAttribute('aria-selected', String(on));
        b.tabIndex = on ? 0 : -1;
        var p = document.getElementById(b.getAttribute('aria-controls'));
        if (p) p.hidden = !on;
      });
      if (focus) t.focus();
    }
    tabs.forEach(function (b, i) {
      b.addEventListener('click', function () { pick(b); });
      b.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); pick(tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length], true); }
      });
    });
  });

  // Real-motion demo: the app's own demo player, loaded only when the section comes near the screen.
  var stage = document.getElementById('motion-stage');
  if (stage) {
    var mid = 'flying', started = false, view = null, t0 = performance.now(), visible = false;
    var c3 = document.getElementById('motion-3d'), c2 = document.getElementById('motion-2d'), ph = stage.querySelector('.ph');
    var chips = [].slice.call(document.querySelectorAll('#motion [data-mid]'));
    var loadJS = function (src) { return new Promise(function (ok, bad) { var s = document.createElement('script'); s.src = ROOT + src; s.onload = ok; s.onerror = bad; document.head.appendChild(s); }); };
    var frameIt = function () { var D3 = window.Demo3D; if (view && D3 && D3.fit) { var fit = D3.fit(mid); if (fit) view.frameTo(fit.c, fit.size); } };
    var tick = function (now) {
      if (visible) {
        var ED = window.ExerciseDemo, spec = ED && ED.DEMOS[mid];
        if (spec) { var f = ED.frame(mid, ((now - t0) / 1000) % spec.sec); if (view) view.show(window.Demo3D.build(f)); else ED.draw(c2, f, { big: true }); }
      }
      requestAnimationFrame(tick);
    };
    var start = function () {
      if (started) return;
      started = true;
      document.documentElement.dataset.theme = 'dark';
      loadJS('src/mocap-data.js').then(function () { return loadJS('src/exercise-demo.js'); }).then(function () { return loadJS('src/demo3d.js'); }).then(function () {
        window.__motionMode = 'pending';
        var D3 = window.Demo3D;
        var go3d = D3 && D3.supported && D3.supported();
        return (go3d ? D3.load().then(function () { view = D3.viewer(c3, { figure: true, auto: !still }); c3.hidden = false; frameIt(); window.__motionMode = '3d'; }) : Promise.reject()).catch(function () {
          view = null; c2.hidden = false; window.__motionMode = '2d';
          stage.style.setProperty('--surface-2', 'transparent'); stage.style.setProperty('--text', '#eaf0ff'); stage.style.setProperty('--muted', '#8d98bd'); stage.style.setProperty('--border', 'rgba(255,255,255,.25)');
        });
      }).then(function () { ph.hidden = true; requestAnimationFrame(tick); }).catch(function () { ph.textContent = 'Open the app to see the demos'; });
    };
    chips.forEach(function (b) {
      b.addEventListener('click', function () {
        mid = b.getAttribute('data-mid'); t0 = performance.now();
        chips.forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
        document.getElementById('motion-name').textContent = b.textContent;
        frameIt();
      });
    });
    if ('IntersectionObserver' in window) new IntersectionObserver(function (es) { es.forEach(function (x) { visible = x.isIntersecting; if (visible) start(); }); }, { rootMargin: '400px 0px' }).observe(stage);
    else { visible = true; start(); }
  }

  // Invite-only: the page starts with the invite buttons; if the app is open to everyone, swap to "Start free".
  if (CFG.url && !PREVIEW) {
    api('/rest/v1/app_config?select=invite_only')
      .then(function (rows) {
        if (!rows || !rows[0] || rows[0].invite_only !== false) return;
        [].forEach.call(document.querySelectorAll('[data-locked]'), function (el) { el.hidden = true; });
        [].forEach.call(document.querySelectorAll('[data-open]'), function (el) { el.hidden = false; });
        [].forEach.call(document.querySelectorAll('[data-open-label]'), function (el) { el.textContent = el.getAttribute('data-open-label'); });
      })
      .catch(function () {});
  }

  function share(btn, path, title) {
    var url = location.origin + '/' + path.replace(/^\//, '');
    hit('share');
    if (navigator.share) { navigator.share({ title: title, url: url }).catch(function () {}); return; }
    var done = function () { var old = btn.textContent; btn.textContent = 'Link copied'; setTimeout(function () { btn.textContent = old; }, 2200); };
    if (navigator.clipboard) navigator.clipboard.writeText(url).then(done, function () { prompt('Copy this link', url); });
    else prompt('Copy this link', url);
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-share]');
    if (b && !PREVIEW) { e.preventDefault(); share(b, b.getAttribute('data-share'), b.getAttribute('data-share-title') || 'Motiq'); }
  });

  var validEmail = function (v) { return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v); };

  // Invite request -> waitlist table (join_waitlist), then a thank-you with what happens next.
  var form = document.getElementById('join');
  if (form) {
    var msg = document.getElementById('j-msg');
    var role = form.getAttribute('data-role');
    if (role) document.getElementById('j-role').value = role;
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var email = document.getElementById('j-email').value.trim();
      if (!validEmail(email)) { msg.className = 'form-msg err'; msg.textContent = 'Enter a valid email so we can send your invite.'; document.getElementById('j-email').focus(); return; }
      if (!CFG.url) { msg.className = 'form-msg err'; msg.textContent = 'Sign-ups are offline right now. Please try again later.'; return; }
      var btn = form.querySelector('button[type=submit]'); btn.disabled = true; msg.className = 'form-msg'; msg.textContent = 'Sending…';
      var name = document.getElementById('j-name').value.trim();
      api('/rest/v1/rpc/join_waitlist', { p_email: email, p_name: name, p_team: document.getElementById('j-team').value, p_role: document.getElementById('j-role').value, p_sport: document.getElementById('j-sport').value, p_team_size: document.getElementById('j-size').value })
        .then(function () {
          hit('invite');
          var thanks = document.getElementById('thanks');
          form.reset(); msg.textContent = '';
          if (thanks) {
            var who = document.getElementById('thanks-name');
            if (who) who.textContent = name ? ', ' + name.split(/\s+/)[0] : '';
            form.hidden = true; thanks.hidden = false; thanks.focus();
          } else { msg.className = 'form-msg ok'; msg.textContent = 'You’re on the list. We’ll email your invite code soon.'; }
        })
        .catch(function () { msg.className = 'form-msg err'; msg.textContent = 'That didn’t go through. Check your connection and try again.'; })
        .then(function () { btn.disabled = false; });
    });
    var again = document.getElementById('thanks-again');
    if (again) again.addEventListener('click', function () { document.getElementById('thanks').hidden = true; form.hidden = false; document.getElementById('j-email').focus(); });
  }

  // Contact form -> contact_messages (send_contact). Shows in Admin › Requests & messages.
  var cform = document.getElementById('contact-form');
  if (cform) {
    var cmsg = document.getElementById('c-msg');
    cform.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var email = document.getElementById('c-email').value.trim();
      var text = document.getElementById('c-text').value.trim();
      if (!validEmail(email)) { cmsg.className = 'form-msg err'; cmsg.textContent = 'Enter a valid email so we can write back.'; document.getElementById('c-email').focus(); return; }
      if (text.length < 2) { cmsg.className = 'form-msg err'; cmsg.textContent = 'Write a message first.'; document.getElementById('c-text').focus(); return; }
      if (!CFG.url) { cmsg.className = 'form-msg err'; cmsg.textContent = 'Messages are offline right now. Please try again later.'; return; }
      var btn = cform.querySelector('button[type=submit]'); btn.disabled = true; cmsg.className = 'form-msg'; cmsg.textContent = 'Sending…';
      api('/rest/v1/rpc/send_contact', { p_email: email, p_message: text, p_name: document.getElementById('c-name').value.trim(), p_role: document.getElementById('c-role').value, p_page: PAGE })
        .then(function () { hit('contact'); cform.reset(); cmsg.className = 'form-msg ok'; cmsg.textContent = 'Thanks, your message is in. We’ll reply by email.'; })
        .catch(function (e) { cmsg.className = 'form-msg err'; cmsg.textContent = /too many/i.test(e.message) ? e.message : 'That didn’t go through. Check your connection and try again.'; })
        .then(function () { btn.disabled = false; });
    });
  }

  // Pricing: monthly or per season.
  [].forEach.call(document.querySelectorAll('[data-bill]'), function (b) {
    b.addEventListener('click', function () {
      var mode = b.getAttribute('data-bill');
      [].forEach.call(document.querySelectorAll('[data-bill]'), function (x) { x.setAttribute('aria-pressed', String(x === b)); });
      [].forEach.call(document.querySelectorAll('[data-price-' + mode + ']'), function (el) { el.innerHTML = el.getAttribute('data-price-' + mode); });
    });
  });

  // Phone-size invite bar: shows after the hero, hides near the invite form.
  var bar = document.getElementById('mcta');
  var hero = document.querySelector('.hero');
  var beta = document.getElementById('beta');
  if (bar && hero && 'IntersectionObserver' in window) {
    var pastHero = false, nearForm = false;
    var set = function () { bar.classList.toggle('show', pastHero && !nearForm); };
    new IntersectionObserver(function (es) { pastHero = !es[0].isIntersecting && es[0].boundingClientRect.top < 0; set(); }).observe(hero);
    if (beta) new IntersectionObserver(function (es) { nearForm = es[0].isIntersecting; set(); }, { rootMargin: '0px 0px 200px 0px' }).observe(beta);
  }
})();
