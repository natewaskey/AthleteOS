/*
 * Try Motiq without signing up (Motiq 1.9, ideas 1, 2 and 12). Everything runs in the visitor's browser with
 * the app's own code, loaded only when one of these sections comes near the screen:
 *   #try        Build my sample week: sport, position, days, season and level -> the real program builder's
 *               first week (site/sample.js -> Program.generateProgram).
 *   #try-form   Sample form check: a simulated athlete with a built-in fault, analysed by the same engine the
 *               phone runs (Movement.simulate + Movement.analyze), drawn as a skeleton with the result and the
 *               "Fix this first" card.
 *   [data-sport] links in the sports grid open a quick view (what the sport asks, injuries, tests, a sample
 *               week) with a link to the sport's own page.
 */
(function () {
  'use strict';
  var ROOT = (function () {
    var s = document.currentScript && document.currentScript.src;
    return s ? s.replace(/site\/try\.js(\?.*)?$/, '') : './';
  })();
  var hit = function (e) { if (window.MotiqHit) window.MotiqHit(e); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var loaded = {};
  function js(src) {
    if (!loaded[src]) loaded[src] = new Promise(function (ok, bad) { var s = document.createElement('script'); s.src = ROOT + src; s.onload = ok; s.onerror = function () { bad(new Error('Couldn’t load ' + src)); }; document.head.appendChild(s); });
    return loaded[src];
  }
  function seq(list) { return list.reduce(function (p, s) { return p.then(function () { return js(s); }); }, Promise.resolve()); }
  var builder = function () { return seq(['src/exercises-recovery.js', 'src/exercises-plus.js', 'src/core.js', 'src/sports.js', 'src/prevention.js', 'src/recovery.js', 'src/program.js', 'site/sample.js']); };
  function near(el, fn) {
    if (!el) return;
    if (!('IntersectionObserver' in window)) return fn();
    var io = new IntersectionObserver(function (es) { if (es.some(function (x) { return x.isIntersecting; })) { io.disconnect(); fn(); } }, { rootMargin: '600px 0px' });
    io.observe(el);
  }

  // ---------- 1. sample week ----------
  var tw = document.getElementById('try');
  if (tw) {
    var f = tw.querySelector('form');
    var out = tw.querySelector('.try-out');
    var posSel = f.querySelector('[name=position]');
    var sportSel = f.querySelector('[name=sport]');
    var first = true;
    var want = (location.search.match(/[?&]sport=([\w-]+)/) || [])[1];
    if (want && sportSel.querySelector('option[value="' + want + '"]')) {
      sportSel.value = want;
      var w = out.querySelector('.try-wait');
      if (w) w.lastChild.textContent = 'Building a sample ' + sportSel.options[sportSel.selectedIndex].text.toLowerCase() + ' week…';
    }
    var fillPositions = function () {
      var S = window.SiteSample;
      if (!S) return;
      var ps = S.facts(sportSel.value).positions;
      posSel.innerHTML = '<option value="">' + (ps.length ? 'Any position' : 'No positions') + '</option>' + ps.map(function (p) { return '<option value="' + esc(p.id) + '">' + esc(p.label) + '</option>'; }).join('');
      posSel.disabled = !ps.length;
    };
    var run = function () {
      out.setAttribute('aria-busy', 'true');
      return builder().then(function () {
        var S = window.SiteSample;
        if (posSel.options.length <= 1 && !posSel.disabled) fillPositions();
        var v = function (n) { var el = f.querySelector('[name=' + n + ']:checked') || f.querySelector('[name=' + n + ']'); return el ? el.value : ''; };
        var prog = S.build({ sport: sportSel.value, position: posSel.value, days: v('days'), phase: v('phase'), level: v('level'), age: Number(v('age')) || 16 });
        var desc = String(prog.description || '').split(/(?<=\.)\s/).slice(0, 2).join(' ');
        out.innerHTML = '<div class="try-head"><div><h3>' + esc(prog.name) + '</h3><p>' + esc(desc) + '</p></div><span class="pill">Week 1 of ' + prog.weeks + '</span></div>' + S.weekHTML(prog) +
          '<p class="note">Built just now by Motiq’s program builder from what you picked. In the app it also uses your maxes, soreness, schedule and equipment, and adjusts every day. Hover or tap an exercise to see why it’s there.</p>';
        out.removeAttribute('aria-busy');
        if (!first) hit('sample_week');
        first = false;
      }).catch(function () { out.innerHTML = '<p class="note">The sample builder couldn’t load. Check your connection and try again.</p>'; out.removeAttribute('aria-busy'); });
    };
    sportSel.addEventListener('change', function () { builder().then(function () { fillPositions(); run(); }); });
    f.addEventListener('change', function (e) { if (e.target !== sportSel) run(); });
    f.addEventListener('submit', function (e) { e.preventDefault(); run(); });
    near(tw, function () { builder().then(function () { fillPositions(); run(); }); });
  }

  // ---------- 2. sample form check ----------
  var SAMPLES = {
    'squat-side': { ex: 'squat', o: { depth: -50 }, label: 'Squat, side view' },
    'squat-front': { ex: 'squat', o: { view: 'front', valgus: 0.06 }, label: 'Squat, front view' },
    deadlift: { ex: 'deadlift', o: { torso: 20 }, label: 'Deadlift' },
    lunge: { ex: 'lunge', o: { lean: 30 }, label: 'Lunge' },
    jump: { ex: 'jumpsquat', o: { stiff: true, short: true }, label: 'Jump squat' },
  };
  var BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28], [27, 29], [29, 31], [27, 31], [28, 30], [30, 32], [28, 32]];
  var JOINT = { hip: [23, 24], knee: [25, 26], ankle: [27, 28], heel: [29, 30], shoulder: [11, 12], elbow: [13, 14], wrist: [15, 16] };
  var tf = document.getElementById('try-form');
  if (tf) {
    var cv = tf.querySelector('canvas');
    var res = tf.querySelector('.fc-result');
    var chips = [].slice.call(tf.querySelectorAll('[data-sample]'));
    var cur = null, raf = 0, t0 = 0;
    var draw = function (now) {
      raf = requestAnimationFrame(draw);
      if (!cur) return;
      var dpr = Math.min(2, window.devicePixelRatio || 1);
      var W = cv.clientWidth, H = cv.clientHeight;
      if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
      var g = cv.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);
      var fr = cur.sim.frames;
      var i = Math.max(0, Math.floor(((now - t0) / 1000) * 30)) % fr.length;
      var lm = fr[i].lm;
      var b = cur.box, sc = Math.min((W - 40) / b.w, (H - 40) / b.h);
      var ox = (W - b.w * sc) / 2 - b.x * sc, oy = (H - b.h * sc) / 2 - b.y * sc;
      var P = function (k) { return [lm[k][0] * cur.sim.aspect * sc + ox, lm[k][1] * sc + oy]; };
      // floor line
      g.strokeStyle = 'rgba(255,255,255,.12)'; g.lineWidth = 1; g.beginPath(); g.moveTo(16, (b.y + b.h) * sc + oy + 6); g.lineTo(W - 16, (b.y + b.h) * sc + oy + 6); g.stroke();
      var rep = cur.bad && cur.r.reps.find(function (r) { return i >= r.key - 8 && i <= r.key + 8 && r.checks.some(function (c) { return c.id === cur.bad.id && c.status !== 'good'; }); });
      g.lineCap = 'round'; g.lineWidth = 5;
      var grad = g.createLinearGradient(0, 0, W, H); grad.addColorStop(0, '#7fe8ff'); grad.addColorStop(1, '#9b7bff');
      g.strokeStyle = grad; g.shadowColor = 'rgba(127,232,255,.6)'; g.shadowBlur = 10;
      BONES.forEach(function (bn) { var a = P(bn[0]), c = P(bn[1]); g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(c[0], c[1]); g.stroke(); });
      var head = P(0); g.beginPath(); g.arc(head[0], head[1], 0.05 * sc, 0, Math.PI * 2); g.stroke();
      g.shadowBlur = 0;
      if (rep) {
        (JOINT[cur.bad.joint] || [23, 24]).forEach(function (k) {
          var p = P(k); g.strokeStyle = '#ffb547'; g.lineWidth = 3; g.beginPath(); g.arc(p[0], p[1], 14, 0, Math.PI * 2); g.stroke();
        });
      }
      g.fillStyle = 'rgba(234,240,255,.7)'; g.font = '600 12px "JetBrains Mono", monospace';
      g.fillText('REP ' + Math.max(1, cur.r.reps.filter(function (r) { return r.start <= i; }).length) + ' / ' + cur.r.reps.length, 16, 22);
      if (rep) { g.fillStyle = '#ffb547'; g.fillText(cur.bad.title.toUpperCase(), 16, 40); }
    };
    var render = function (r) {
      var fix = (r.suggestions || [])[0];
      var tone = function (s) { return s === 'good' ? 'good' : s === 'bad' ? 'bad' : 'warn'; };
      res.innerHTML = '<div class="fc-score"><b>' + Math.round(r.score) + '</b><span>form score</span></div>' +
        (fix ? '<div class="card top-fix"><span class="tag">Fix this first</span><h3>' + esc(fix.title) + '</h3><p>' + esc(fix.cue) + '</p>' + (fix.drill ? '<p class="drill"><b>Drill:</b> ' + esc(fix.drill) + '</p>' : '') + (fix.detail ? '<p class="seen">Seen in ' + esc(fix.detail) + '</p>' : '') + '</div>' : '') +
        '<ul class="fc-checks">' + r.checks.map(function (c) { return '<li class="' + tone(c.status) + '"><i></i><span>' + esc(c.label) + '</span><em>' + esc(c.display || (c.status === 'good' ? 'On target' : '')) + '</em></li>'; }).join('') + '</ul>';
    };
    var pick = function (id, count) {
      chips.forEach(function (c) { c.setAttribute('aria-pressed', String(c.getAttribute('data-sample') === id)); });
      res.innerHTML = '<p class="note">Analysing…</p>';
      js('src/movement.js').then(function () {
        var M = window.Movement, s = SAMPLES[id];
        var sim = M.simulate(s.ex, Object.assign({ fps: 30 }, s.o));
        var r = M.analyze(sim.frames, { exercise: s.ex, aspect: sim.aspect, view: s.o.view || 'auto' });
        var xs = [], ys = [];
        sim.frames.forEach(function (fr) { fr.lm.forEach(function (p) { xs.push(p[0] * sim.aspect); ys.push(p[1]); }); });
        var x0 = Math.min.apply(null, xs), y0 = Math.min.apply(null, ys);
        var sug = (r.suggestions || [])[0];
        var chk = sug && r.checks.find(function (c) { return c.id === sug.id; });
        cur = { sim: sim, r: r, box: { x: x0, y: y0, w: Math.max.apply(null, xs) - x0, h: Math.max.apply(null, ys) - y0 }, bad: sug ? { id: sug.id, title: sug.title, joint: chk && chk.joint } : null };
        t0 = performance.now();
        render(r);
        if (!raf) raf = requestAnimationFrame(draw);
        if (count) hit('sample_form');
      }).catch(function () { res.innerHTML = '<p class="note">The sample couldn’t load. Check your connection and try again.</p>'; });
    };
    chips.forEach(function (c) { c.addEventListener('click', function () { pick(c.getAttribute('data-sample'), true); }); });
    near(tf, function () { pick('squat-side', false); });
    document.addEventListener('visibilitychange', function () { if (document.hidden && raf) { cancelAnimationFrame(raf); raf = 0; } else if (!document.hidden && cur && !raf) raf = requestAnimationFrame(draw); });
  }

  // ---------- 12. sport quick view ----------
  var dlg = document.getElementById('sport-dialog');
  if (dlg) {
    var body = dlg.querySelector('.sd-body');
    var openSport = function (id, href) {
      body.innerHTML = '<p class="note">Loading…</p>';
      if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
      hit('sport_open');
      builder().then(function () {
        var S = window.SiteSample, f = S.facts(id);
        var prog = S.build({ sport: id, days: 3, phase: 'off' });
        var li = function (a) { return a.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join(''); };
        body.innerHTML = '<h2 id="sd-title">' + esc(f.label) + '</h2><p class="sub">' + esc(f.energy) + '</p>' +
          '<div class="sd-grid"><div><h4>What it asks of the body</h4><ul>' + li(f.qualities) + '</ul></div><div><h4>Common injuries Motiq works to prevent</h4><ul>' + li(f.injuries) + '</ul></div><div><h4>Key tests</h4><ul>' + li(f.tests) + '</ul></div>' +
          (f.positions.length ? '<div><h4>Programs by position</h4><ul>' + li(f.positions.map(function (p) { return p.label; })) + '</ul></div>' : '') + '</div>' +
          '<h4 style="margin-top:22px">A sample off-season week</h4>' + S.weekHTML(prog) +
          '<div class="cta"><a class="btn primary" href="' + esc(href) + '">See the full ' + esc(f.label.toLowerCase()) + ' page</a><a class="btn" href="#try" data-close>Build your own week</a></div>';
      }).catch(function () { body.innerHTML = '<p class="note">Couldn’t load this sport. <a href="' + esc(href) + '">Open its page</a>.</p>'; });
    };
    document.addEventListener('click', function (e) {
      var a = e.target.closest('[data-sport]');
      if (a && !e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); openSport(a.getAttribute('data-sport'), a.getAttribute('href')); return; }
      if (e.target.closest('[data-close]') || e.target === dlg) { if (dlg.close) dlg.close(); else dlg.removeAttribute('open'); }
    });
  }
})();
