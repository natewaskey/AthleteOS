/*
 * Real-time camera coaching.
 *   Engine (pure, tested in Node): feed pose frames as they arrive; it counts reps as they finish,
 *   grades each rep with the same rules as video analysis, and picks one short cue to say.
 *   Browser: camera → MediaPipe pose (on-device) → engine → skeleton overlay, rep counter and on-screen cues.
 * Browser: window.LiveCoach (needs window.Movement, window.Pose). Node: require('./live-coach.js').
 */
(function (root) {
  'use strict';

  const node = typeof module !== 'undefined' && module.exports;
  const M = node ? require('./movement.js') : root.Movement;

  // Every rep-based lift can be coached live (holds, sprints, cuts and running need the whole clip).
  const LIVE_FIRST = ['squat', 'deadlift', 'bench', 'ohp', 'rdl', 'lunge', 'bss', 'pushup', 'landing'];
  const LIVE_EXERCISES = [...LIVE_FIRST, ...Object.keys(M.EXERCISES).filter((k) => !LIVE_FIRST.includes(k) && !M.EXERCISES[k].custom && !M.EXERCISES[k].gait)];
  const SETUP_EVERY = 0.5; // seconds between camera setup checks
  const BUFFER_SECONDS = 24;
  const ANALYZE_EVERY = 0.3; // seconds between re-analyses

  // Short, speakable version of a cue: its first sentence, trimmed.
  function shortCue(check) {
    if (!check) return '';
    const cue = String(check.cue || check.label || '');
    const first = cue.split(/(?<=[.!?])\s/)[0].replace(/[“”"]/g, '');
    return first.length > 70 ? first.slice(0, 67).replace(/\s+\S*$/, '') + '…' : first;
  }

  /*
   * createEngine({ exercise, aspect }) -> { push(frame) -> events[], reps, summary() }
   * frame: { t: seconds, lm: [[x,y,z,visibility] × 33] | null }
   * events: { type: 'rep', n, score, status, cue, check } | { type: 'lost' } | { type: 'found' } | { type: 'hint', text }
   *         | { type: 'setup', ok, id, text } when the camera setup check changes (feet cut off, too far, wrong angle…)
   *         | { type: 'stop', n, loss } once, when rep speed has dropped by stopAt (0..1) from the set's fastest rep
   * Rep events carry velocity (leg lengths per second, concentric) and loss (0..1 from the fastest rep so far).
   */
  function createEngine({ exercise = 'squat', aspect = 16 / 9, stopAt = null } = {}) {
    if (!M.EXERCISES[exercise]) throw new Error('Unknown exercise: ' + exercise);
    const frames = [];
    const reps = [];
    let lastKeyT = -Infinity;
    let lastAnalyze = -Infinity;
    let lastSeen = null;
    let lost = true;
    let hinted = false;
    let lastSetup = -Infinity;
    let setup = null;
    let best = 0;
    let stopped = false;

    function checkSetup(frame) {
      let res = M.framing(frame.lm, aspect, { exercise });
      if (res.ok) {
        const recent = frames.filter((f) => f.t >= frame.t - 1.5);
        const angle = recent.length >= 8 ? M.angleAdvice(recent, aspect, exercise) : null;
        if (angle) res = { ok: false, ...angle };
      }
      if (setup && setup.id === res.id) return null;
      setup = res;
      return { type: 'setup', ...res };
    }

    function push(frame) {
      const events = [];
      const t = frame.t;
      const has = frame.lm && frame.lm.length >= 33;
      if (t - lastSetup >= SETUP_EVERY) {
        lastSetup = t;
        const ev = checkSetup(frame);
        if (ev) events.push(ev);
      }
      if (has) {
        frames.push(frame);
        if (lost) (lost = false), events.push({ type: 'found' });
        lastSeen = t;
      } else if (!lost && lastSeen != null && t - lastSeen > 1.5) {
        lost = true;
        events.push({ type: 'lost' });
      }
      // Keep a rolling window, but never drop frames from a rep still in progress.
      while (frames.length && frames[0].t < t - BUFFER_SECONDS && frames[0].t < lastKeyT - 2) frames.shift();
      if (!has || t - lastAnalyze < ANALYZE_EVERY || frames.length < 8) return events;
      lastAnalyze = t;
      let res;
      try {
        res = M.analyze(frames, { exercise, aspect });
      } catch {
        return events;
      }
      if (!hinted && res.warnings && res.warnings.length && frames.length > 30) {
        hinted = true;
        events.push({ type: 'hint', text: res.warnings[0] });
      }
      for (const rep of res.reps || []) {
        if (rep.t <= lastKeyT + 0.25) continue;
        // Only count a rep once the athlete has come back up (the rep has an end).
        if (rep.end == null || frames[frames.length - 1].t < (frames[rep.end] ? frames[rep.end].t : Infinity)) continue;
        lastKeyT = rep.t;
        const bad = (rep.checks || []).filter((c) => (c.status === 'bad' || c.status === 'warn') && c.cue).sort((a, b) => (a.status === b.status ? (b.weight || 1) - (a.weight || 1) : a.status === 'bad' ? -1 : 1));
        const worst = bad[0] || null;
        const cue = worst ? shortCue(worst) : 'Good rep';
        // Spoken version: the imperative before a colon ("Sit deeper: aim to…" → "Sit deeper").
        const spoken = /^[^:]{3,32}:/.test(cue) ? cue.split(':')[0] : cue;
        const velocity = rep.velocity != null && isFinite(rep.velocity) ? rep.velocity : null;
        if (velocity != null) best = Math.max(best, velocity);
        const loss = velocity != null && best ? Math.max(0, 1 - velocity / best) : null;
        const item = { type: 'rep', n: reps.length + 1, t: rep.t, score: rep.score, status: worst ? worst.status : 'good', check: worst ? worst.id : null, label: worst ? worst.label : null, cue, spoken, velocity, loss };
        reps.push(item);
        events.push(item);
        if (stopAt && !stopped && loss != null && loss >= stopAt) {
          stopped = true;
          events.push({ type: 'stop', n: item.n, loss });
        }
      }
      return events;
    }

    function summary() {
      const scored = reps.filter((r) => r.score != null);
      const counts = {};
      for (const r of reps) if (r.check) counts[r.check] = (counts[r.check] || 0) + 1;
      const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
      const topRep = top ? reps.find((r) => r.check === top[0]) : null;
      return {
        exercise,
        reps: reps.length,
        avgScore: scored.length ? Math.round(scored.reduce((s, r) => s + r.score, 0) / scored.length) : null,
        good: reps.filter((r) => r.status === 'good').length,
        topIssue: topRep ? { label: topRep.label, cue: topRep.cue, reps: top[1] } : null,
        bestVelocity: best || null,
        speedLoss: reps.length && best && reps[reps.length - 1].velocity != null ? Math.max(0, 1 - reps[reps.length - 1].velocity / best) : null,
        stoppedAt: stopped ? reps.find((r) => r.loss != null && r.loss >= stopAt)?.n ?? null : null,
      };
    }

    return { push, summary, get reps() { return reps.slice(); }, get frames() { return frames.slice(); }, get setup() { return setup; } };
  }


  /*
   * Live angle readouts for the camera HUD. Picks the side of the body the camera sees best and
   * returns the joints worth watching for this exercise, each with its angle in degrees and a tone:
   * good (green), warn (amber), bad (red) or idle (no judgement, just the number).
   */
  const HUD_RULES = {
    squat: { knee: [95, 120, 'depth'], trunk: [45, 55] },
    lunge: { knee: [100, 125, 'depth'], trunk: [25, 35] },
    bss: { knee: [100, 125, 'depth'], trunk: [30, 40] },
    pushup: { elbow: [95, 130, 'depth'], body: [165, 152] },
    deadlift: { hip: null, knee: null },
    rdl: { hip: null, knee: [140, 125, 'soft'] },
    ohp: { elbow: null, trunk: [10, 18] },
    landing: { knee: [110, 140, 'depth'], trunk: null },
  };
  function hudAngles(lm, aspect = 16 / 9, exercise = 'squat') {
    if (!lm || lm.length < 29) return [];
    const vis = (i) => lm[i][3] ?? 1;
    const L = { sh: 11, el: 13, wr: 15, hip: 23, kn: 25, an: 27 };
    const R = { sh: 12, el: 14, wr: 16, hip: 24, kn: 26, an: 28 };
    const score = (S) => vis(S.sh) + vis(S.hip) + vis(S.kn) + vis(S.an);
    const S = score(L) >= score(R) ? L : R;
    const pt = (i) => [lm[i][0] * aspect, lm[i][1]];
    const ang = (a, b, c) => {
      const [p, q, r] = [pt(a), pt(b), pt(c)];
      const v1 = [p[0] - q[0], p[1] - q[1]], v2 = [r[0] - q[0], r[1] - q[1]];
      const d = Math.hypot(...v1) * Math.hypot(...v2);
      if (!d) return null;
      return (Math.acos(Math.max(-1, Math.min(1, (v1[0] * v2[0] + v1[1] * v2[1]) / d))) * 180) / Math.PI;
    };
    const lean = () => {
      const [s, h] = [pt(S.sh), pt(S.hip)];
      return (Math.atan2(Math.abs(s[0] - h[0]), Math.abs(h[1] - s[1]) || 1e-6) * 180) / Math.PI;
    };
    const rules = HUD_RULES[exercise] || HUD_RULES.squat;
    // "depth" and "body" rules: lower/higher is better; [good, warn] limits
    const tone = (deg, r, kind) => {
      if (!r) return 'idle';
      const [g, w, mode] = r;
      if (kind === 'trunk') return deg <= g ? 'good' : deg <= w ? 'warn' : 'bad';
      if (mode === 'depth') return deg <= g ? 'good' : deg <= w ? 'warn' : 'idle';
      return deg >= g ? 'good' : deg >= w ? 'warn' : 'bad';
    };
    const out = [];
    const add = (joint, at, deg, kind, ok) => {
      if (deg == null || !isFinite(deg) || !ok) return;
      out.push({ joint, at, deg: Math.round(deg), tone: tone(deg, rules[kind], kind) });
    };
    const leg = vis(S.hip) > 0.4 && vis(S.kn) > 0.4 && vis(S.an) > 0.4;
    const arm = vis(S.sh) > 0.4 && vis(S.el) > 0.4 && vis(S.wr) > 0.4;
    if ('knee' in rules) add('Knee', S.kn, ang(S.hip, S.kn, S.an), 'knee', leg);
    if ('hip' in rules) add('Hip', S.hip, ang(S.sh, S.hip, S.kn), 'hip', leg && vis(S.sh) > 0.4);
    if ('elbow' in rules) add('Elbow', S.el, ang(S.sh, S.el, S.wr), 'elbow', arm);
    if ('body' in rules) add('Body', S.hip, ang(S.sh, S.hip, S.an), 'body', leg && vis(S.sh) > 0.4);
    if ('trunk' in rules) add('Trunk', S.sh, lean(), 'trunk', vis(S.sh) > 0.4 && vis(S.hip) > 0.4);
    return out;
  }

  const LiveCoach = { LIVE_EXERCISES, createEngine, shortCue, hudAngles };

  // ---------- browser: camera screen ----------
  if (!node && typeof document !== 'undefined') {
    const LINKS = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [27, 31], [27, 29], [24, 26], [26, 28], [28, 32], [28, 30]];
    let ctx = null;
    let run = null; // active session
    let scope = document; // where the camera stage lives: the Live coach page, or the in-workout overlay
    const byId = (id) => scope.querySelector('#' + id);

    function view(id) {
      const esc = ctx.esc;
      const ex = LIVE_EXERCISES.includes(id) ? id : 'squat';
      const E = M.EXERCISES;
      return `<button class="btn btn-sm btn-ghost" data-tab-link="form" style="margin-bottom:.5rem">‹ Form analysis</button>
        <div class="row" style="margin-bottom:.5rem"><h1 class="page-title" style="margin:0">🎥 Live coach</h1></div>
        <p class="muted" style="margin-top:0">Set your phone down, step back so your whole body is in frame, and start moving. It counts your reps, shows a cue on screen for each one and records the set so you and your coach can replay it rep by rep.</p>
        <div class="exercise-strip">${LIVE_EXERCISES.map((k) => `<button class="exercise-chip" data-live-ex="${k}" aria-pressed="${k === ex}"><span>${E[k].icon}</span>${esc(E[k].label)}</button>`).join('')}</div>
        <section class="card live-card">
          ${stageHTML('Tap Start, then step into frame')}
          <div class="row" style="margin-top:.75rem">
            <button class="btn btn-primary" data-live-action="start" id="live-start">▶ Start camera</button>
            <button class="btn" data-live-action="flip" id="live-flip" hidden>🔄 Flip camera</button>
            <button class="btn btn-ghost" data-live-action="stop" id="live-stop" hidden>■ End set</button>
            ${voiceControl()}
            <div class="spacer"></div><span class="muted small" id="live-status">${esc(E[ex].label)} · best filmed from the ${esc(E[ex].views.join(' or '))}</span>
          </div>
          <ol class="live-log small" id="live-log"></ol>
        </section>
        <div id="live-summary"></div>`;
    }

    function stageHTML(cue) {
      return `<div class="live-stage hud" id="live-stage"><span class="hud-tag">● LIVE · POSE TRACKING</span>
            <video id="live-video" playsinline muted></video>
            <canvas id="live-overlay"></canvas>
            <svg class="live-outline" viewBox="0 0 160 90" preserveAspectRatio="xMidYMid meet" aria-hidden="true"><g fill="none" stroke-width="1.2" stroke-dasharray="3 2"><circle cx="80" cy="14" r="5"/><path d="M80 19 v28 M80 24 l-12 14 M80 24 l12 14 M80 47 l-7 30 M80 47 l7 30 M68 82 h24"/></g><text x="80" y="88" text-anchor="middle">Fit your whole body inside the outline</text></svg>
            <div class="live-hud"><div class="live-reps"><span id="live-count">0</span><small>reps</small></div><div class="live-cue" id="live-cue">${ctx.esc(cue)}</div></div>
          </div>`;
    }

    function setText(id, text) {
      const el = byId(id);
      if (el) el.textContent = text;
    }

    function drawSkeleton(canvas, video, lm, status, mirror) {
      const w = (canvas.width = canvas.clientWidth * (window.devicePixelRatio || 1));
      const h = (canvas.height = canvas.clientHeight * (window.devicePixelRatio || 1));
      const g = canvas.getContext('2d');
      g.clearRect(0, 0, w, h);
      if (!lm) return;
      // Map normalized video coords into the letterboxed canvas.
      const vw = video.videoWidth || 16, vh = video.videoHeight || 9;
      const s = Math.min(w / vw, h / vh);
      const ox = (w - vw * s) / 2, oy = (h - vh * s) / 2;
      const P = (p) => [ox + (mirror ? 1 - p[0] : p[0]) * vw * s, oy + p[1] * vh * s];
      g.lineWidth = Math.max(3, w / 180);
      g.lineCap = 'round';
      g.strokeStyle = status === 'bad' ? '#ff4f6d' : status === 'warn' ? '#ffb547' : '#38f2ff';
      for (const [a, b] of LINKS) {
        if ((lm[a][3] ?? 1) < 0.4 || (lm[b][3] ?? 1) < 0.4) continue;
        g.beginPath();
        g.moveTo(...P(lm[a]));
        g.lineTo(...P(lm[b]));
        g.stroke();
      }
      g.fillStyle = '#dff8ff';
      for (const i of [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]) {
        if ((lm[i][3] ?? 1) < 0.4) continue;
        const [x, y] = P(lm[i]);
        g.beginPath();
        g.arc(x, y, g.lineWidth * 0.9, 0, Math.PI * 2);
        g.fill();
      }
      // live angle readouts beside the joints that matter for this lift
      const TONE = { good: '#3ddc84', warn: '#ffb547', bad: '#ff4f6d', idle: '#dff8ff' };
      const fs = Math.max(12, Math.round(w / 55));
      g.font = `600 ${fs}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      g.textBaseline = 'middle';
      for (const a of hudAngles(lm, vw / vh, run && run.exercise)) {
        const [x, y] = P(lm[a.at]);
        const txt = `${a.joint.toUpperCase()} ${a.deg}°`;
        const tw = g.measureText(txt).width;
        const side = x > w * 0.6 ? -1 : 1;
        const bx = side > 0 ? x + fs * 0.9 : x - fs * 0.9 - tw - fs * 0.8;
        g.fillStyle = 'rgba(10,12,16,.72)';
        g.fillRect(bx, y - fs * 0.75, tw + fs * 0.8, fs * 1.5);
        g.fillStyle = TONE[a.tone];
        g.fillRect(bx, y - fs * 0.75, Math.max(2, fs * 0.14), fs * 1.5);
        g.fillText(txt, bx + fs * 0.45, y + 1);
        g.strokeStyle = TONE[a.tone];
        g.lineWidth = Math.max(2, w / 360);
        g.beginPath();
        g.arc(x, y, fs * 0.9, 0, Math.PI * 2);
        g.stroke();
      }
    }

    const voice = () => root.Voice || null;
    function voiceControl() {
      const V = voice();
      if (!V) return '';
      V.setPolicy(ctx.state().policy);
      return V.control(ctx.esc);
    }

    function handle(events) {
      for (const e of events) {
        if (voice()) voice().handle(e);
        if (e.type === 'found' && (!run.engine.setup || run.engine.setup.ok)) setText('live-cue', 'Got you. Start your reps');
        if (e.type === 'setup') {
          run.setupOk = e.ok;
          const stg = byId('live-stage');
          if (stg) stg.classList.toggle('framed', !!e.ok);
          setText('live-cue', e.ok ? (run.engine.reps.length ? 'Camera setup looks good' : 'Camera setup looks good. Start your reps') : '📷 ' + e.text);
        }
        if (e.type === 'lost') setText('live-cue', 'Step back into frame');
        if (e.type === 'stop') {
          setText('live-cue', `⏹ Rep ${e.n}: speed dropped ${Math.round(e.loss * 100)}%. End the set here.`);
        }
        if (e.type === 'hint') setText('live-status', e.text);
        if (e.type === 'rep') {
          run.lastStatus = e.status;
          if (root.Motion) root.Motion.haptic('rep');
          setText('live-count', String(e.n));
          setText('live-cue', e.status === 'good' ? `✓ Rep ${e.n}: good` : `Rep ${e.n}: ${e.cue}`);
          const log = byId('live-log');
          if (log) log.insertAdjacentHTML('afterbegin', `<li class="${e.status}"><strong>Rep ${e.n}</strong> ${e.score != null ? `· ${e.score}` : ''} · ${ctx.esc(e.status === 'good' ? 'Good rep' : e.label + ': ' + e.cue)}</li>`);
        }
      }
    }

    async function start(exercise, facing = 'user') {
      const keep = run && run.set; // flipping the camera keeps the in-workout set going
      stop(true);
      const video = byId('live-video');
      const canvas = byId('live-overlay');
      if (!video) return;
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return setText('live-cue', 'This browser can’t use the camera. Try Chrome or Safari on your phone.');
      // Embedded previews usually don't allow the camera; say so instead of triggering a browser error.
      const policy = document.permissionsPolicy || document.featurePolicy;
      if (policy && policy.allowsFeature && !policy.allowsFeature('camera')) return setText('live-cue', 'The camera isn’t available inside this preview. Open Motiq in its own browser tab to use Live coach.');
      setText('live-cue', 'Starting camera…');
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60 } }, audio: false });
      } catch (err) {
        const embedded = window.self !== window.top;
        return setText('live-cue', embedded ? 'The camera isn’t available inside this preview. Open Motiq in its own browser tab to use Live coach.' : err && err.name === 'NotAllowedError' ? 'Camera access was blocked. Allow it in your browser settings.' : 'Couldn’t open the camera.');
      }
      video.srcObject = stream;
      video.classList.toggle('mirror', facing === 'user');
      await video.play().catch(() => {});
      const aspect = (video.videoWidth || 16) / (video.videoHeight || 9);
      run = { exercise, facing, stream, engine: createEngine({ exercise, aspect, stopAt: keep && keep.stopAt }), t0: performance.now(), raf: 0, lastStatus: 'good', lm: null, poseErr: null, aspect, set: keep || null, rec: null };
      // Record the set so it can be replayed rep by rep. Frame times count from the recording's start.
      const track = stream.getVideoTracks()[0];
      run.fps = (track && track.getSettings && track.getSettings().frameRate) || null;
      if (root.CamCheck && root.CamCheck.recorder) {
        run.rec = root.CamCheck.recorder(stream, { fps: run.fps || 30 });
        run.t0 = performance.now();
      }
      ['live-start'].forEach((id) => byId(id) && (byId(id).hidden = true));
      ['live-stop', 'live-flip'].forEach((id) => byId(id) && (byId(id).hidden = false));
      setText('live-cue', 'Loading the pose model…');
      let lmk = null;
      try {
        lmk = await root.Pose.landmarker();
      } catch (err) {
        run.poseErr = err.message;
        setText('live-cue', 'The pose model couldn’t start on this device.');
      }
      if (!run) return;
      setText('live-cue', 'Step into frame');
      let lastTs = -1;
      const loop = () => {
        if (!run || !video.isConnected) return stop(true);
        const now = performance.now();
        if (lmk && video.readyState >= 2) {
          const ts = Math.max(lastTs + 1, Math.round(now));
          lastTs = ts;
          let pose = null;
          try {
            const r = lmk.detectForVideo(video, ts);
            pose = r && r.landmarks && r.landmarks[0];
          } catch {}
          const lm = pose ? pose.map((p) => [p.x, p.y, p.z || 0, p.visibility ?? 1]) : null;
          run.lm = lm;
          handle(run.engine.push({ t: (now - run.t0) / 1000, lm }));
        }
        drawSkeleton(canvas, video, run.lm, run.lastStatus, run.facing === 'user');
        run.raf = requestAnimationFrame(loop);
      };
      run.raf = requestAnimationFrame(loop);
    }

    // Test/demo hook: run the engine on prepared frames without a camera.
    function feed(frames, exercise) {
      const engine = createEngine({ exercise, aspect: 16 / 9 });
      run = run || { exercise, engine, lastStatus: 'good', lm: null };
      run.engine = engine;
      for (const f of frames) handle(engine.push(f));
      return engine.summary();
    }

    function stop(silent) {
      if (!run) return;
      const r = run;
      run = null;
      cancelAnimationFrame(r.raf);
      // The recording finishes before the camera is released.
      r.video = r.rec ? r.rec.stop().catch(() => null) : Promise.resolve(null);
      const tracks = r.stream ? r.stream.getTracks() : [];
      r.video.finally(() => tracks.forEach((tr) => tr.stop()));
      if (!r.rec) tracks.forEach((tr) => tr.stop());
      const v = byId('live-video');
      if (v) v.srcObject = null;
      if (silent) return r;
      const sum = r.engine.summary();
      if (voice() && sum.reps) voice().handle({ type: 'done', n: sum.reps });
      const el = byId('live-summary');
      ['live-start'].forEach((id) => byId(id) && (byId(id).hidden = false));
      ['live-stop', 'live-flip'].forEach((id) => byId(id) && (byId(id).hidden = true));
      if (el) {
        el.innerHTML = `<section class="card"><div class="card-head"><h3>Set summary</h3></div>
          ${sum.reps ? `<p style="margin-top:0"><strong>${sum.reps} reps</strong>${sum.avgScore != null ? ` · average score ${sum.avgScore}` : ''} · ${sum.good} clean</p>
          ${sum.topIssue ? `<p>Main thing to work on: <strong>${ctx.esc(sum.topIssue.label)}</strong> (${sum.topIssue.reps} reps). ${ctx.esc(sum.topIssue.cue)}</p>` : '<p>Every rep looked good. 💪</p>'}
          <div id="live-replay" class="muted small">Saving the set…</div>` : '<p class="muted">No full reps were counted. Make sure your whole body is in frame and move through the full range.</p>'}</section>`;
      }
      // Every counted set is saved with its video, so the athlete and the coach can replay it.
      if (sum.reps) {
        storeRunWithVideo(r).then((an) => {
          const box = byId('live-replay');
          if (!box) return;
          if (!an) return (box.textContent = 'Couldn’t save this set.');
          box.outerHTML = replayHTML(an, r.engine.reps);
          mountReplay(byId('live-summary'), an, r.engine.reps);
        });
      }
    }

    // Save a finished run as a form check, with the recorded video when there is one.
    async function storeRunWithVideo(r, extra = {}) {
      const out = await (r.video || Promise.resolve(null));
      let videoId = null;
      if (out && out.blob && out.blob.size && ctx.storeVideo) {
        const ext = /mp4/.test(out.blob.type) ? 'mp4' : 'webm';
        const file = new File([out.blob], `live-${r.exercise}-${Date.now()}.${ext}`, { type: out.blob.type });
        const meta = await ctx.storeVideo(file, ctx.me().id, { caption: `${M.EXERCISES[r.exercise].label} · Live coach` });
        if (meta) videoId = meta.id;
      }
      const an = storeRun(r, { ...extra, videoId, source: 'live', fps: r.fps || null, keepTime: !!videoId });
      if (an) ctx.save();
      return an;
    }

    // Rep-by-rep replay of a saved set: video, a button per rep, slow motion.
    function replayHTML(an, reps) {
      const esc = ctx.esc;
      return `<div class="replay" data-replay="${esc(an.id)}">
        <div class="replay-stage hud"><video playsinline controls preload="auto"></video></div>
        <div class="replay-bar">
          <div class="rep-strip">${(reps || []).map((x) => `<button class="rep-btn ${x.status}" data-replay-rep="${x.t}" title="${esc(x.status === 'good' ? 'Good rep' : x.label || '')}">${x.n}</button>`).join('')}</div>
          <div class="segmented small-seg" role="group" aria-label="Playback speed">${[0.25, 0.5, 1].map((v) => `<button data-replay-rate="${v}" aria-pressed="${v === 0.5}">${v}×</button>`).join('')}</div>
        </div>
        <div class="row" style="margin-top:.5rem"><span class="muted small">${an.sharedWithCoach ? 'Shared with your coach.' : 'Only you can see this until you share it.'}</span><div class="spacer"></div>
          ${an.sharedWithCoach ? '' : `<button class="btn btn-sm" data-replay-share="${esc(an.id)}">Share with coach</button>`}
          <button class="btn btn-sm btn-primary" data-form-open="${esc(an.id)}" data-replay-open="${esc(an.id)}">Full breakdown</button></div>
      </div>`;
    }

    async function mountReplay(scopeEl, an) {
      const box = scopeEl && scopeEl.querySelector(`[data-replay="${an.id}"]`);
      if (!box) return;
      const v = box.querySelector('video');
      const url = an.videoId ? await ctx.Media.url(an.videoId).catch(() => null) : null;
      if (!url) {
        box.querySelector('.replay-stage').innerHTML = '<p class="muted small" style="padding:1rem">The video isn’t on this device. Open the full breakdown to replay the tracked skeleton.</p>';
        return;
      }
      v.src = url;
      v.playbackRate = 0.5;
    }

    // Replay dialog, used between sets in Live workout mode.
    function replay(analysisId) {
      const an = (ctx.state().analyses || []).find((x) => x.id === analysisId);
      if (!an) return ctx.toast('That set isn’t saved on this device.');
      const reps = (an.repTimes || []).map((t, i) => ({ n: i + 1, t, status: 'good' }));
      let d = document.getElementById('replay-dialog');
      if (!d) {
        d = document.createElement('dialog');
        d.id = 'replay-dialog';
        d.className = 'wide';
        document.body.append(d);
        d.addEventListener('click', (e) => (e.target === d || e.target.closest('[data-replay-close]')) && d.close());
      }
      d.innerHTML = `<div class="row"><h2 style="margin:0">Replay · ${ctx.esc(M.EXERCISES[an.exercise].label)}</h2><div class="spacer"></div><button class="btn btn-sm btn-ghost" data-replay-close aria-label="Close">✕</button></div>${replayHTML(an, reps)}`;
      d.showModal();
      mountReplay(d, an);
    }

    let lastRun = null;

    // Store a live set as a form check, with its summary filled in so it can shape the program.
    function storeRun(r, extra = {}) {
      const frames = r.engine.frames;
      if (frames.length < 8) return null;
      const me = ctx.me();
      const aspect = r.aspect || 16 / 9;
      // With a recording, frame times stay on the video's clock so the replay lines up.
      const t0 = extra.keepTime ? 0 : frames[0].t;
      delete extra.keepTime;
      const fr = frames.map((f) => ({ t: +(f.t - t0).toFixed(3), lm: f.lm.map((p) => p.map((v) => +(+v).toFixed(4))) }));
      const repTimes = r.engine.reps.map((x) => +(x.t - t0).toFixed(2));
      const res = M.analyze(fr, { exercise: r.exercise, aspect });
      const an = ctx.C.normalizeAnalysis({
        athleteId: me.id, exercise: r.exercise, aspect, duration: fr[fr.length - 1].t, seenByAthlete: true, athleteNote: 'Recorded with Live coach',
        sharedWithCoach: !!(me.privacy && me.privacy.autoShareForm),
        score: res.error ? null : res.score, reps: (res.reps || []).length,
        checks: (res.checks || []).filter((c) => !c.info).map((c) => ({ id: c.id, label: c.label, status: c.status, display: c.display })),
        repTimes,
        ...extra,
      });
      ctx.Media.putPoses(an.id, { frames: fr, aspect }).catch(() => {});
      ctx.state().analyses.push(an);
      return an;
    }

    function save() {
      if (!lastRun) return;
      const an = storeRun(lastRun);
      if (!an) return;
      ctx.save();
      lastRun = null;
      ctx.toast('Saved. Open it in Form for the full breakdown.');
      ctx.go('form', an.id);
    }

    // ---------- in-workout set coaching ----------

    /*
     * openSet({ exercise, title, onDone(result) }): a full-screen camera over Live workout mode.
     * "Finish set" stops the camera and calls onDone({ reps, avgScore, good, topIssue, analysis }).
     */
    function openSet({ exercise, title, onDone, stopAt = null }) {
      closeSet();
      const ex = M.EXERCISES[exercise];
      if (!ex) return;
      const el = document.createElement('div');
      el.id = 'live-set';
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-label', 'Live coach for this set');
      el.innerHTML = `<div class="focus-top"><button class="btn btn-sm" data-live-set="cancel">✕ Cancel</button><span class="muted small">🎥 ${ctx.esc(title || ex.label)}</span></div>
        ${stageHTML('Starting camera…')}
        <p class="small muted" style="text-align:center;margin:.5rem 0">${ctx.esc(ex.tips)}</p>
        <div class="row" style="justify-content:center;gap:.5rem">
          ${voiceControl()}
          <button class="btn" data-live-set="flip">🔄 Flip</button>
          <button class="btn btn-primary" data-live-set="finish">✓ Finish set</button>
        </div>
        <ol class="live-log small" id="live-log"></ol>`;
      document.body.append(el);
      scope = el;
      if (voice()) voice().unlock();
      run = { set: { onDone, title, stopAt } }; // carried into the camera run by start()
      start(exercise, 'user').then(() => {
        if (run) run.set = { onDone, title, stopAt };
      });
    }

    function closeSet() {
      const el = document.getElementById('live-set');
      if (scope !== document) stop(true);
      scope = document;
      if (el) el.remove();
    }

    function finishSet() {
      const r = run;
      if (!r || !r.set || !r.engine) return closeSet();
      stop(true);
      const sum = r.engine.summary();
      if (voice() && sum.reps) voice().handle({ type: 'done', n: sum.reps });
      closeSet();
      if (sum.reps < 2) return r.set.onDone({ ...sum, analysis: null });
      storeRunWithVideo(r, { athleteNote: `Live coach during ${r.set.title || 'a workout'}` }).then((an) => r.set.onDone({ ...sum, analysis: an }));
    }

    function onClick(e) {
      const rp = e.target.closest('[data-live-replay]');
      if (rp) return replay(rp.dataset.liveReplay);
      const rep = e.target.closest('[data-replay-rep]');
      if (rep) {
        const v = rep.closest('.replay').querySelector('video');
        if (v) {
          v.currentTime = Math.max(0, Number(rep.dataset.replayRep) - 1.2);
          v.play().catch(() => {});
        }
        rep.closest('.rep-strip').querySelectorAll('.rep-btn').forEach((b) => b.setAttribute('aria-pressed', String(b === rep)));
        return;
      }
      const rate = e.target.closest('[data-replay-rate]');
      if (rate) {
        const v = rate.closest('.replay').querySelector('video');
        if (v) v.playbackRate = Number(rate.dataset.replayRate);
        rate.parentElement.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === rate)));
        return;
      }
      const sh = e.target.closest('[data-replay-share]');
      if (sh) {
        const an = (ctx.state().analyses || []).find((x) => x.id === sh.dataset.replayShare);
        if (an) {
          an.sharedWithCoach = true;
          ctx.save();
          sh.replaceWith(document.createTextNode(''));
          ctx.toast('Shared with your coach');
        }
        return;
      }
      if (e.target.closest('[data-replay-open]')) {
        const d = document.getElementById('replay-dialog');
        if (d && d.open) d.close();
      }
      const set = e.target.closest('[data-live-set]');
      if (set) {
        const act = set.dataset.liveSet;
        if (act === 'cancel') return closeSet();
        if (act === 'finish') return finishSet();
        if (act === 'flip' && run) return start(run.exercise, run.facing === 'user' ? 'environment' : 'user');
        return;
      }
      const ex = e.target.closest('[data-live-ex]');
      if (ex) {
        stop(true);
        return ctx.go('live', ex.dataset.liveEx);
      }
      const el = e.target.closest('[data-live-action]');
      if (!el) return;
      const exercise = (location.hash.split('/')[1] || 'squat');
      const act = el.dataset.liveAction;
      if (act === 'start' && voice()) voice().unlock();
      if (act === 'start') return start(LIVE_EXERCISES.includes(exercise) ? exercise : 'squat');
      if (act === 'stop') return stop(false);
      if (act === 'flip') return start(run ? run.exercise : exercise, run && run.facing === 'user' ? 'environment' : 'user');
      if (act === 'save') return save();
    }

    function init(c) {
      ctx = c;
      document.addEventListener('click', onClick);
      window.addEventListener('hashchange', () => {
        if (scope !== document) return closeSet();
        if (!location.hash.startsWith('#live')) stop(true);
      });
    }

    Object.assign(LiveCoach, { init, view, start, stop, feed, openSet, closeSet, replay, isRunning: () => !!run });
  }

  if (node) module.exports = LiveCoach;
  else root.LiveCoach = LiveCoach;
})(typeof window !== 'undefined' ? window : globalThis);
