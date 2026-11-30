/*
 * Camera check and in-app recorder.
 * Before filming a form check or a jump test, the camera runs the pose model live and ticks off the
 * setup: whole body in frame, distance, camera angle, phone level, light and frame rate. Recording
 * unlocks once everything has been green for a moment. The setup that passed is remembered per
 * exercise so the athlete films from the same spot next time (same spot = more repeatable numbers).
 *   evaluate(frames, aspect, { exercise, view, fps, minFps, tilt }) -> { rows, ready, size, view }
 *   compareSetup(prev, cur) -> { same, text }
 * Browser: CamCheck.open({ exercise, view, title, minFps, onVideo(blob, info) }). Node: require('./camcheck.js').
 */
(function (root) {
  'use strict';

  const node = typeof module !== 'undefined' && module.exports;
  const M = node ? require('./movement.js') : root.Movement;
  const VIS = 0.5;
  const BODY = [0, 11, 12, 23, 24, 25, 26, 27, 28];

  // Body height in the picture, as a share of the frame height (0..1).
  function bodySize(lm) {
    const ys = BODY.map((i) => lm[i]).filter((p) => p && (p[3] ?? 1) >= VIS).map((p) => p[1]);
    return ys.length >= 4 ? Math.max(...ys) - Math.min(...ys) : null;
  }

  // Shoulder and hip lines vs horizontal (degrees), a stand-in for phone roll when the
  // phone can't report its tilt. Only meaningful side-on or front-on while standing.
  function bodyRoll(lm, aspect) {
    // Side-on the left and right points overlap, so their line says nothing: skip short lines.
    const line = (a, b) => {
      if ((lm[a][3] ?? 1) < VIS || (lm[b][3] ?? 1) < VIS) return null;
      const dx = (lm[b][0] - lm[a][0]) * aspect, dy = lm[b][1] - lm[a][1];
      return Math.hypot(dx, dy) > 0.06 ? Math.atan2(dy, dx) : null;
    };
    const xs = [line(11, 12), line(23, 24), line(27, 28)].filter((x) => x != null).map((r) => {
      let d = (r * 180) / Math.PI;
      if (d > 90) d -= 180;
      if (d < -90) d += 180;
      return d;
    });
    if (!xs.length) return null;
    xs.sort((a, b) => a - b);
    return xs[Math.floor(xs.length / 2)];
  }

  /*
   * frames: the last ~1.5 s of { lm } from the live camera. tilt: phone roll in degrees from the
   * device sensors, or null. fps: the camera's real frame rate. minFps: what this test needs.
   */
  function evaluate(frames, aspect = 16 / 9, { exercise = 'squat', view = null, fps = null, minFps = 24, tilt = null } = {}) {
    const good = (frames || []).filter((f) => f && f.lm && f.lm.length >= 33);
    const last = good[good.length - 1];
    const rows = [];
    const add = (id, label, ok, text) => rows.push({ id, label, ok, text });
    if (!last) {
      add('frame', 'Whole body in frame', false, 'Step into the picture so the camera can see you.');
      return { rows, ready: false, size: null, view: null };
    }
    const fr = M.framing(last.lm, aspect, { exercise });
    const inFrame = fr.ok || fr.id === 'far' || fr.id === 'light';
    add('frame', 'Whole body in frame', inFrame, inFrame ? 'Head to feet, all visible.' : fr.text);
    const size = bodySize(last.lm);
    const far = size != null && size < 0.45;
    const jump = /^jump/.test(exercise);
    const close = size != null && size > (jump ? 0.7 : 0.92);
    add('distance', 'Distance', size != null && !far && !close, size == null ? 'Can’t judge yet.' : far ? 'Move the phone closer: you should fill about two-thirds of the height.' : close ? (jump ? 'Step back: leave room above your head for the jump.' : 'Step back a little so there is space above your head and below your feet.') : 'Good size in the picture.');
    const ex = M.EXERCISES[exercise];
    const wantViews = view && view !== 'auto' ? [view] : ex ? ex.views : ['side'];
    let seen = null;
    if (good.length >= 5) seen = M.detectView(good, aspect);
    const angleOk = seen == null ? false : wantViews.includes(seen);
    add('angle', 'Camera angle', angleOk, seen == null ? 'Hold still for a second.' : angleOk ? `Straight ${seen === 'front' ? 'front-on' : 'side-on'}.` : seen === 'angled' ? `The camera is at an angle. Film straight ${wantViews[0] === 'front' ? 'from the front' : 'from the side'}.` : wantViews[0] === 'front' ? 'Face the camera.' : 'Turn so your side faces the camera.');
    const roll = tilt != null ? tilt : bodyRoll(last.lm, aspect);
    const level = roll == null || Math.abs(roll) <= 5;
    add('level', 'Phone level', level, roll == null ? 'Keep the phone upright and propped.' : level ? 'Level.' : `Tilted about ${Math.abs(Math.round(roll))}°. Straighten the phone.`);
    const vis = BODY.map((i) => last.lm[i][3] ?? 1);
    const light = vis.reduce((s, v) => s + v, 0) / vis.length >= 0.6;
    add('light', 'Light', light, light ? 'Clear enough to track.' : 'Add light or film against a plainer background.');
    if (fps != null) add('fps', 'Frame rate', fps >= minFps, fps >= minFps ? `${Math.round(fps)} fps.` : `${Math.round(fps)} fps. For more precise numbers use slow-motion video or better light (cameras slow down in the dark).`);
    // Moving camera: planted feet that drift mean the phone is handheld.
    let steady = true;
    if (good.length >= 10) {
      const an = good.map((f) => f.lm[27]).filter((p) => (p[3] ?? 1) >= VIS);
      if (an.length >= 8) {
        const xs = an.map((p) => p[0]), ys = an.map((p) => p[1]);
        steady = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) < 0.03;
      }
    }
    add('steady', 'Phone still', steady, steady ? 'Not moving.' : 'Prop the phone up or stand still: the picture is moving.');
    return { rows, ready: rows.every((r) => r.ok), size, view: seen };
  }

  // Is today's setup the same as the one saved last time for this exercise?
  function compareSetup(prev, cur) {
    if (!prev || !cur || prev.size == null || cur.size == null) return { same: null, text: '' };
    const diff = (cur.size - prev.size) / prev.size;
    if (prev.view && cur.view && prev.view !== cur.view) return { same: false, text: `Last time you filmed ${prev.view === 'front' ? 'front-on' : 'side-on'}. Use the same angle so results compare.` };
    if (Math.abs(diff) > 0.12) return { same: false, text: diff > 0 ? 'You look bigger than last time: move the phone back to where it was.' : 'You look smaller than last time: move the phone a little closer, to where it was.' };
    return { same: true, text: 'Same setup as last time, so results compare fairly.' };
  }

  // ---------- recording helpers (ideas 26-31), pure ----------

  // Both wrists clearly above the head: the hands-free start / stop signal (idea 27).
  function handsUp(lm) {
    if (!lm || lm.length < 17) return false;
    const v = (i) => (lm[i][3] ?? 1) >= VIS;
    if (![0, 15, 16, 11, 12].every(v)) return false;
    const head = lm[0][1];
    const sh = (lm[11][1] + lm[12][1]) / 2;
    const margin = Math.max(0.02, (sh - head) * 0.3);
    return lm[15][1] < head - margin && lm[16][1] < head - margin;
  }
  // Exercises where the hands go overhead anyway: the gesture can't stop those recordings.
  const OVERHEAD = ['ohp', 'pushpress', 'pullup', 'clean', 'kbswing'];

  /*
   * activeWindow(frames) -> { start, end } seconds of the part of a recording where the athlete moved, with
   * a little padding, or null when it can't tell (idea 31: auto-trim). frames: [{ t, lm }] with t from the start.
   */
  function activeWindow(frames, { pad = 0.8, minMove = 0.012 } = {}) {
    const fr = (frames || []).filter((f) => f && f.lm && f.lm.length >= 33);
    if (fr.length < 6) return null;
    const pts = [11, 12, 23, 24, 25, 26, 15, 16];
    const motion = fr.map((f, i) => {
      if (!i) return 0;
      const a = fr[i - 1];
      let s = 0, n = 0;
      for (const k of pts) if ((f.lm[k][3] ?? 1) >= VIS && (a.lm[k][3] ?? 1) >= VIS) (s += Math.hypot(f.lm[k][0] - a.lm[k][0], f.lm[k][1] - a.lm[k][1])), n++;
      const dt = Math.max(1 / 120, f.t - a.t);
      return n ? s / n / dt / 30 : 0; // per 1/30 s
    });
    // Smooth over about 1/3 s so a single jittery frame doesn't count.
    const sm = motion.map((_, i) => {
      let s = 0, n = 0;
      for (let k = Math.max(0, i - 5); k <= Math.min(motion.length - 1, i + 5); k++) (s += motion[k]), n++;
      return s / n;
    });
    const on = sm.map((x) => x > minMove);
    const first = on.indexOf(true), last = on.lastIndexOf(true);
    if (first < 0) return null;
    const t0 = fr[0].t, t1 = fr[fr.length - 1].t;
    const start = Math.max(t0, fr[first].t - pad), end = Math.min(t1, fr[last].t + pad);
    if (end - start < 1) return null;
    return { start: +start.toFixed(2), end: +end.toFixed(2), kept: +((end - start) / Math.max(0.01, t1 - t0)).toFixed(2) };
  }

  // Frame-rate presets the camera can do (idea 28). cap: track.getCapabilities().frameRate or null.
  const PRESETS = [30, 60, 120, 240];
  function fpsPresets(cap) {
    const max = cap && cap.max ? cap.max : null;
    return PRESETS.map((fps, i) => ({ fps, ok: i === 0 || (max == null ? fps <= 60 : fps <= max + 1) }));
  }

  // Dropped frames from requestVideoFrameCallback's presentedFrames counter: [{ t, n }] -> { fps, dropped }
  function liveTiming(samples) {
    const s = (samples || []).filter((x) => x && isFinite(x.t) && isFinite(x.n));
    if (s.length < 5) return { fps: null, dropped: null };
    const span = s[s.length - 1].t - s[0].t;
    const frames = s[s.length - 1].n - s[0].n;
    let dropped = 0;
    for (let i = 1; i < s.length; i++) dropped += Math.max(0, s[i].n - s[i - 1].n - 1);
    return { fps: span > 0 ? Math.round((frames / span) * 10) / 10 : null, dropped };
  }

  const CamCheck = { evaluate, compareSetup, bodySize, bodyRoll, handsUp, activeWindow, fpsPresets, liveTiming, OVERHEAD, PRESETS };
  if (node) {
    module.exports = CamCheck;
    return;
  }
  root.CamCheck = CamCheck;
  if (typeof document === 'undefined') return;

  // ===================== browser =====================

  const KEY = 'athleteos:cam-setup';
  const OPTS_KEY = 'athleteos:cam-opts';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const load = (k, d) => {
    try {
      return { ...d, ...JSON.parse(localStorage.getItem(k) || '{}') };
    } catch {
      return { ...d };
    }
  };
  const store = (k, v) => {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {}
  };
  const saved = () => load(KEY, {});
  const remember = (exercise, setup) => {
    const all = saved();
    all[exercise] = { ...setup, at: Date.now() };
    store(KEY, all);
  };
  const DEFAULT_OPTS = { countdown: 3, autoStop: 0, handsFree: false, grid: false, ghost: true, fps: 60 };

  // Best container the browser can record (Safari: mp4, others: webm).
  function recType() {
    if (!root.MediaRecorder) return null;
    for (const t of ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']) if (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) return t;
    return '';
  }
  // A recorder on a camera stream, started now; stop() resolves to { blob, type }.
  function recorder(stream, { fps = 60 } = {}) {
    const type = recType();
    if (type == null) return null;
    let rec;
    try {
      rec = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), videoBitsPerSecond: fps >= 100 ? 12e6 : fps >= 50 ? 8e6 : 5e6 });
    } catch {
      return null;
    }
    const chunks = [];
    rec.ondataavailable = (e) => e.data && e.data.size && chunks.push(e.data);
    rec.start(500);
    return {
      stop: () =>
        new Promise((resolve) => {
          rec.onstop = () => resolve({ blob: new Blob(chunks, { type: (rec.mimeType || type || 'video/webm').split(';')[0] }), type: rec.mimeType || type });
          try {
            rec.stop();
          } catch {
            resolve(null);
          }
        }),
    };
  }

  // Re-record just [start, end] of a clip (auto-trim before upload). Needs video.captureStream (not Safari).
  async function trimClip(blob, start, end) {
    const v = document.createElement('video');
    if (!v.captureStream && !v.mozCaptureStream) return null;
    v.muted = true;
    v.playsInline = true;
    v.src = URL.createObjectURL(blob);
    await new Promise((ok, bad) => ((v.onloadeddata = ok), (v.onerror = bad)));
    v.currentTime = start;
    await new Promise((ok) => (v.onseeked = ok));
    const stream = (v.captureStream || v.mozCaptureStream).call(v);
    const rec = recorder(stream, { fps: 60 });
    if (!rec) return null;
    await v.play();
    await new Promise((ok) => {
      const tick = () => (v.currentTime >= end || v.ended ? ok() : requestAnimationFrame(tick));
      tick();
    });
    v.pause();
    const out = await rec.stop();
    URL.revokeObjectURL(v.src);
    return out && out.blob;
  }

  let s = null; // open session

  /*
   * open({ exercise, view, title, minFps, wantFps, onVideo(blob, info), free, hint, athletes })
   * athletes: [{ id, name }] turns on coach filming (idea 32): pick who is filmed, and after each recording the
   * next athlete is lined up without closing the camera. info: { seconds, fps, type, trim, dropped, athleteId }
   */
  function open({ exercise = 'squat', view = null, title = '', minFps = 24, wantFps = null, onVideo, free = false, hint = '', athletes = null } = {}) {
    close();
    const opts = load(OPTS_KEY, DEFAULT_OPTS);
    if (wantFps) opts.fps = wantFps;
    const d = document.createElement('dialog');
    d.id = 'camcheck';
    d.className = 'wide camcheck';
    const coachRow = athletes && athletes.length ? `<label class="cc-who">Filming <select data-cc-athlete>${athletes.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select></label><p class="small muted" data-cc-done></p>` : '';
    d.innerHTML = `<div class="row"><div><div class="eyebrow">Camera check</div><h2 style="margin:.15rem 0 0">${esc(title || 'Set up the camera')}</h2></div><div class="spacer"></div><button type="button" class="btn btn-sm btn-ghost" data-cc="close" aria-label="Close">✕</button></div>
      <div class="cc-body">
        <div class="cc-stage hud"><span class="hud-tag" data-cc-tag>● CAMERA CHECK</span><video playsinline muted></video><canvas></canvas><div class="cc-grid" data-cc-grid ${opts.grid ? '' : 'hidden'}><i></i><i></i><i></i><i></i><b data-cc-level></b></div><div class="cc-count" data-cc-count hidden></div><div class="cc-big" data-cc-big></div></div>
        <div class="cc-side">
          ${coachRow}
          <ul class="cc-rows" data-cc-rows><li class="muted small">Starting the camera…</li></ul>
          <p class="small" data-cc-compare></p>
          <div class="cc-actions">
            <button type="button" class="btn" data-cc="flip">Flip camera</button>
            <button type="button" class="btn btn-primary" data-cc="rec" disabled>Start recording</button>
          </div>
          <p class="hint" data-cc-hint>Recording unlocks when every line is green.</p>
          <details class="cc-opts"><summary class="small">Recording options</summary>
            <div class="cc-opt"><span>Countdown</span><div class="segmented small-seg">${[0, 3, 5, 10].map((n) => `<button type="button" data-cc-opt="countdown" data-v="${n}" aria-pressed="${opts.countdown === n}">${n ? n + ' s' : 'Off'}</button>`).join('')}</div></div>
            <div class="cc-opt"><span>Stop after</span><div class="segmented small-seg">${[0, 10, 20, 30, 60].map((n) => `<button type="button" data-cc-opt="autoStop" data-v="${n}" aria-pressed="${opts.autoStop === n}">${n ? n + ' s' : 'Off'}</button>`).join('')}</div></div>
            <div class="cc-opt"><span>Frame rate</span><div class="segmented small-seg" data-cc-fps>${PRESETS.map((n) => `<button type="button" data-cc-opt="fps" data-v="${n}" aria-pressed="${opts.fps === n}">${n}</button>`).join('')}</div></div>
            <p class="hint" data-cc-fps-hint></p>
            <label class="check"><input type="checkbox" data-cc-opt="handsFree" ${opts.handsFree ? 'checked' : ''}/> Hands-free: raise both hands above your head to start${OVERHEAD.includes(exercise) ? '' : ' and again to stop'}</label>
            <label class="check"><input type="checkbox" data-cc-opt="grid" ${opts.grid ? 'checked' : ''}/> Grid and level line</label>
            <label class="check"><input type="checkbox" data-cc-opt="ghost" ${opts.ghost ? 'checked' : ''}/> Outline of where you stood last time</label>
            <div data-cc-cam></div>
          </details>
        </div>
      </div>`;
    document.body.append(d);
    d.addEventListener('click', onClick);
    d.addEventListener('change', onChange);
    d.addEventListener('input', onInput);
    d.addEventListener('close', () => close(true));
    d.showModal();
    s = { ghostLm: (saved()[exercise] || {}).lm || null, d, exercise, view, minFps, opts, onVideo, free, hint, athletes, facing: 'environment', deviceId: null, frames: [], log: [], green: 0, stream: null, raf: 0, rec: null, tilt: null, lastEval: null, upSince: 0, countdown: null, stopAt: 0, vfc: [] };
    window.addEventListener('deviceorientation', onTilt);
    start();
  }

  // Phone roll from the motion sensors, for the level line (landscape uses beta, portrait gamma).
  function onTilt(e) {
    if (!s || e.beta == null) return;
    const ang = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
    const roll = Math.abs(ang) === 90 ? e.beta * (ang === 90 ? 1 : -1) : e.gamma;
    s.tilt = Math.abs(roll) < 45 ? roll : null;
  }

  async function start() {
    const S = s;
    if (!S) return;
    stopStream();
    const video = S.d.querySelector('video');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return rowsMsg('This browser can’t use the camera here. Record with your phone’s camera app instead.');
    const want = { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: S.opts.fps } };
    try {
      S.stream = await navigator.mediaDevices.getUserMedia({ video: S.deviceId ? { deviceId: { exact: S.deviceId }, ...want } : { facingMode: S.facing, ...want }, audio: false });
    } catch (err) {
      return rowsMsg(err && err.name === 'NotAllowedError' ? 'Camera access was blocked. Allow it in your browser settings, or record with your phone’s camera app.' : 'Couldn’t open the camera. Record with your phone’s camera app instead.');
    }
    if (s !== S) return stopStream(S);
    video.srcObject = S.stream;
    video.classList.toggle('mirror', S.facing === 'user' && !S.deviceId);
    await video.play().catch(() => {});
    const track = S.stream.getVideoTracks()[0];
    S.track = track;
    const set = track && track.getSettings ? track.getSettings() : {};
    S.fps = set.frameRate || null;
    S.caps = track && track.getCapabilities ? track.getCapabilities() : {};
    S.aspect = (video.videoWidth || 16) / (video.videoHeight || 9);
    fpsUI(S);
    camControls(S);
    // Real frame times from the camera (idea 22), for the true frame rate and dropped frames.
    if (video.requestVideoFrameCallback) {
      const onFrame = (now, meta) => {
        if (s !== S) return;
        if (S.rec) S.vfc.push({ t: meta.mediaTime != null ? meta.mediaTime : now / 1000, n: meta.presentedFrames });
        video.requestVideoFrameCallback(onFrame);
      };
      video.requestVideoFrameCallback(onFrame);
    }
    let lmk = null;
    try {
      lmk = await root.Pose.landmarker();
    } catch {
      return rowsMsg('The pose model couldn’t start on this device. You can still record with your phone’s camera app.');
    }
    let lastTs = -1;
    let lastEval = 0;
    let counted = 0, t0 = performance.now();
    const canvas = S.d.querySelector('canvas');
    const loop = () => {
      if (s !== S) return;
      const now = performance.now();
      if (video.readyState >= 2) {
        const ts = Math.max(lastTs + 1, Math.round(now));
        lastTs = ts;
        let pose = null;
        try {
          const r = lmk.detectForVideo(video, ts);
          pose = r && r.landmarks && r.landmarks[0];
        } catch {}
        counted++;
        const lm = pose ? pose.map((p) => [p.x, p.y, p.z || 0, p.visibility ?? 1]) : null;
        S.frames.push({ t: now / 1000, lm });
        while (S.frames.length && now / 1000 - S.frames[0].t > 1.5) S.frames.shift();
        if (S.rec && lm && S.log.length < 6000) S.log.push({ t: (now - S.recAt) / 1000, lm });
        drawPose(canvas, video, pose, S.facing === 'user' && !S.deviceId, S.opts.ghost && !S.rec ? S.ghostLm : null);
        handsFree(S, lm, now);
        level(S);
      }
      if (now - t0 > 1000 && !S.fps) S.fps = (counted * 1000) / (now - t0);
      if (now - lastEval > 250 && !S.rec && !S.countdown) {
        lastEval = now;
        tick(S);
      }
      if (S.rec && S.stopAt && now >= S.stopAt) {
        S.stopAt = 0;
        toggleRec();
      }
      if (S.rec) S.d.querySelector('[data-cc-big]').textContent = `● ${Math.floor((now - S.recAt) / 1000)} s${S.stopAt ? ` / ${S.opts.autoStop} s` : ''}`;
      S.raf = requestAnimationFrame(loop);
    };
    S.raf = requestAnimationFrame(loop);
  }

  function fpsUI(S) {
    const cap = S.caps && S.caps.frameRate;
    const list = fpsPresets(cap);
    S.d.querySelectorAll('[data-cc-opt="fps"]').forEach((b) => {
      const p = list.find((x) => x.fps === Number(b.dataset.v));
      b.disabled = !p.ok;
      b.title = p.ok ? '' : 'This camera can’t do this frame rate in the browser';
    });
    const max = cap && cap.max ? Math.round(cap.max) : null;
    const hint = S.d.querySelector('[data-cc-fps-hint]');
    hint.textContent = `${S.fps ? `Recording at ${Math.round(S.fps)} fps. ` : ''}${max != null && max < 120 ? `In the browser this camera goes up to ${max} fps. For 120 or 240, film with your phone’s slow-motion mode and upload the clip: Motiq reads its real frame rate.` : ''}`;
  }

  // Lens, zoom, focus and exposure lock, torch (idea 30). Only what this camera and browser support.
  async function camControls(S) {
    const box = S.d.querySelector('[data-cc-cam]');
    const c = S.caps || {};
    let lenses = [];
    try {
      lenses = (await navigator.mediaDevices.enumerateDevices()).filter((x) => x.kind === 'videoinput');
    } catch {}
    const parts = [];
    if (lenses.length > 1) parts.push(`<label class="cc-opt"><span>Lens</span><select data-cc-lens><option value="">${S.facing === 'user' ? 'Front' : 'Back'} (default)</option>${lenses.map((l, i) => `<option value="${esc(l.deviceId)}" ${S.deviceId === l.deviceId ? 'selected' : ''}>${esc(l.label || `Camera ${i + 1}`)}${/ultra|0\.5|wide/i.test(l.label) ? ' · wide' : ''}</option>`).join('')}</select></label>`);
    if (c.zoom && c.zoom.max > c.zoom.min) parts.push(`<label class="cc-opt"><span>Zoom</span><input type="range" data-cc-zoom min="${c.zoom.min}" max="${c.zoom.max}" step="${c.zoom.step || 0.1}" value="${(S.track.getSettings().zoom) || c.zoom.min}"/></label>`);
    if (c.focusMode && c.focusMode.includes('manual')) parts.push('<label class="check"><input type="checkbox" data-cc-lock="focusMode"/> Lock focus</label>');
    if (c.exposureMode && c.exposureMode.includes('manual')) parts.push('<label class="check"><input type="checkbox" data-cc-lock="exposureMode"/> Lock exposure (stops the picture darkening when you move)</label>');
    if (c.torch) parts.push('<label class="check"><input type="checkbox" data-cc-torch/> Light (torch)</label>');
    box.innerHTML = parts.length ? parts.join('') : '<p class="hint">Your browser doesn’t offer zoom, focus or exposure controls for this camera. Set them in your phone’s camera app if you upload a clip.</p>';
  }

  function apply(S, c) {
    if (!S || !S.track || !S.track.applyConstraints) return;
    S.track.applyConstraints({ advanced: [c] }).catch(() => {});
  }

  // Hands-free (idea 27): both hands above the head for a moment starts recording, and stops it again.
  function handsFree(S, lm, now) {
    if (!S.opts.handsFree || S.free) return;
    const up = handsUp(lm);
    if (!up) return void (S.upSince = 0);
    if (!S.upSince) S.upSince = now;
    const held = now - S.upSince;
    if (!S.rec && !S.countdown && held > 800) {
      const btn = S.d.querySelector('[data-cc="rec"]');
      if (!btn.disabled) (S.upSince = 0), toggleRec();
    } else if (S.rec && !OVERHEAD.includes(S.exercise) && now - S.recAt > 3000 && held > 1200) {
      S.upSince = 0;
      toggleRec();
    }
  }

  function level(S) {
    if (!S.opts.grid) return;
    const el = S.d.querySelector('[data-cc-level]');
    const roll = S.tilt != null ? S.tilt : S.frames.length && S.frames[S.frames.length - 1].lm ? bodyRoll(S.frames[S.frames.length - 1].lm, S.aspect) : null;
    el.style.transform = `rotate(${roll == null ? 0 : -roll}deg)`;
    el.classList.toggle('ok', roll != null && Math.abs(roll) <= 2);
  }

  function rowsMsg(text) {
    if (!s) return;
    s.d.querySelector('[data-cc-rows]').innerHTML = `<li class="muted small">${esc(text)}</li>`;
  }

  function tick(S) {
    // Free mode (sprint timing): nobody is in the picture yet, so recording is always open and the HUD only aims the phone.
    if (S.free) {
      const btn = S.d.querySelector('[data-cc="rec"]');
      btn.disabled = false;
      S.d.querySelector('[data-cc-rows]').innerHTML = `<li class="ok"><i aria-hidden="true"></i><div><strong>Finish line</strong><span>The orange line in the middle of the picture is the finish. Line it up with the real line.</span></div></li>${S.fps ? `<li class="${S.fps >= S.minFps ? 'ok' : 'bad'}"><i aria-hidden="true"></i><div><strong>Frame rate</strong><span>${Math.round(S.fps)} fps.</span></div></li>` : ''}`;
      S.d.querySelector('[data-cc-hint]').textContent = S.hint || 'Press record when ready.';
      S.d.querySelector('[data-cc-big]').innerHTML = '<span class="cc-line" aria-hidden="true"></span>';
      return;
    }
    const res = evaluate(S.frames, S.aspect, { exercise: S.exercise, view: S.view, fps: S.fps, minFps: S.minFps, tilt: S.tilt });
    S.lastEval = res;
    S.d.querySelector('[data-cc-rows]').innerHTML = res.rows.map((r) => `<li class="${r.ok ? 'ok' : 'bad'}"><i aria-hidden="true"></i><div><strong>${esc(r.label)}</strong><span>${esc(r.text)}</span></div></li>`).join('');
    const prev = saved()[S.exercise];
    const cmp = compareSetup(prev, { size: res.size, view: res.view });
    S.d.querySelector('[data-cc-compare]').textContent = cmp.text;
    S.d.querySelector('[data-cc-compare]').className = `small ${cmp.same === false ? 'warn-t' : 'muted'}`;
    S.green = res.ready ? S.green + 1 : 0;
    const btn = S.d.querySelector('[data-cc="rec"]');
    const ready = S.green >= 4; // about a second of all-green
    btn.disabled = !ready;
    S.d.querySelector('[data-cc-big]').textContent = res.ready ? (ready ? (S.opts.handsFree ? 'READY · HANDS UP TO START' : 'READY') : 'HOLD STILL') : '';
    S.d.querySelector('[data-cc-hint]').textContent = ready ? 'Setup looks good. Start recording, then do your set.' : 'Recording unlocks when every line is green.';
  }

  // Visual countdown (idea 26): big numbers on the picture, no sound.
  function countdown(S, secs) {
    return new Promise((resolve) => {
      if (!secs) return resolve(true);
      const el = S.d.querySelector('[data-cc-count]');
      el.hidden = false;
      let n = secs;
      el.textContent = n;
      S.countdown = setInterval(() => {
        n--;
        if (s !== S) return clearInterval(S.countdown), resolve(false);
        if (n <= 0) {
          clearInterval(S.countdown);
          S.countdown = null;
          el.hidden = true;
          return resolve(true);
        }
        el.textContent = n;
        el.classList.remove('pop');
        void el.offsetWidth;
        el.classList.add('pop');
      }, 1000);
    });
  }

  async function toggleRec() {
    const S = s;
    if (!S || !S.stream) return;
    const btn = S.d.querySelector('[data-cc="rec"]');
    if (S.countdown) {
      clearInterval(S.countdown);
      S.countdown = null;
      S.d.querySelector('[data-cc-count]').hidden = true;
      btn.textContent = 'Start recording';
      return;
    }
    if (!S.rec) {
      btn.textContent = 'Cancel';
      if (!(await countdown(S, S.free ? 0 : S.opts.countdown))) return;
      if (s !== S) return;
      S.rec = recorder(S.stream, { fps: S.fps || 30 });
      if (!S.rec) return rowsMsg('This browser can’t record video here. Record with your phone’s camera app instead.');
      const lastLm = S.frames.length ? S.frames[S.frames.length - 1].lm : null;
      if (S.lastEval) remember(S.exercise, { size: S.lastEval.size, view: S.lastEval.view, fps: S.fps, lm: lastLm ? lastLm.map((p) => [+p[0].toFixed(3), +p[1].toFixed(3), 0, +(p[3] ?? 1).toFixed(2)]) : null });
      S.recAt = performance.now();
      S.log = [];
      S.vfc = [];
      S.stopAt = S.opts.autoStop ? S.recAt + S.opts.autoStop * 1000 : 0;
      btn.textContent = 'Stop recording';
      S.d.querySelector('[data-cc-tag]').textContent = '● REC';
      S.d.querySelector('[data-cc-hint]').textContent = S.opts.handsFree && !OVERHEAD.includes(S.exercise) ? 'Recording. Do your set, then raise both hands (or tap Stop).' : S.stopAt ? `Recording. It stops by itself after ${S.opts.autoStop} s.` : 'Recording. Do your set, then tap Stop.';
      return;
    }
    btn.disabled = true;
    const out = await S.rec.stop();
    S.rec = null;
    const seconds = (performance.now() - S.recAt) / 1000;
    const lt = liveTiming(S.vfc);
    const trim = activeWindow(S.log);
    const info = { seconds, fps: lt.fps || S.fps, dropped: lt.dropped, type: out && out.type, trim: trim && trim.kept < 0.9 ? { start: trim.start, end: trim.end } : null };
    const done = S.onVideo;
    if (S.athletes && S.athletes.length) {
      // Coach filming: hand the clip over and line up the next athlete, camera still running.
      const sel = S.d.querySelector('[data-cc-athlete]');
      const who = S.athletes.find((a) => a.id === sel.value) || S.athletes[0];
      if (out && out.blob && out.blob.size && done) done(out.blob, { ...info, athleteId: who.id });
      const k = S.athletes.findIndex((a) => a.id === who.id);
      const next = S.athletes[(k + 1) % S.athletes.length];
      sel.value = next.id;
      S.d.querySelector('[data-cc-done]').textContent = `Saved ${who.name}’s set. Up next: ${next.name}.`;
      S.d.querySelector('[data-cc-tag]').textContent = '● CAMERA CHECK';
      btn.textContent = 'Start recording';
      btn.disabled = false;
      S.green = 0;
      return;
    }
    close();
    if (out && out.blob && out.blob.size && done) done(out.blob, info);
  }

  function onClick(e) {
    const b = e.target.closest('[data-cc], [data-cc-opt]');
    if (!b || !s) return;
    if (b.dataset.ccOpt && b.tagName === 'BUTTON') {
      const k = b.dataset.ccOpt;
      s.opts[k] = Number(b.dataset.v);
      store(OPTS_KEY, s.opts);
      b.parentElement.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      if (k === 'fps' && !s.rec) apply(s, { frameRate: s.opts.fps }), setTimeout(() => s && s.track && ((s.fps = s.track.getSettings().frameRate || s.fps), fpsUI(s)), 400);
      return;
    }
    const act = b.dataset.cc;
    if (act === 'close') return close();
    if (act === 'flip' && !s.rec) {
      s.facing = s.facing === 'user' ? 'environment' : 'user';
      s.deviceId = null;
      s.frames = [];
      return start();
    }
    if (act === 'rec') return toggleRec();
  }

  function onChange(e) {
    if (!s) return;
    const t = e.target;
    if (t.matches('input[data-cc-opt]')) {
      s.opts[t.dataset.ccOpt] = t.checked;
      store(OPTS_KEY, s.opts);
      if (t.dataset.ccOpt === 'grid') s.d.querySelector('[data-cc-grid]').hidden = !t.checked;
      if (t.dataset.ccOpt === 'handsFree' && s.lastEval) tick(s);
    } else if (t.matches('[data-cc-lens]') && !s.rec) {
      s.deviceId = t.value || null;
      s.frames = [];
      start();
    } else if (t.matches('[data-cc-lock]')) {
      apply(s, { [t.dataset.ccLock]: t.checked ? 'manual' : 'continuous' });
    } else if (t.matches('[data-cc-torch]')) {
      apply(s, { torch: t.checked });
    }
  }

  function onInput(e) {
    if (s && e.target.matches('[data-cc-zoom]')) apply(s, { zoom: Number(e.target.value) });
  }

  // Skeleton, plus a faint outline of where the athlete stood when this exercise was last filmed (idea 29).
  function drawPose(canvas, video, pose, mirror, ghost) {
    const w = (canvas.width = canvas.clientWidth * (root.devicePixelRatio || 1));
    const h = (canvas.height = canvas.clientHeight * (root.devicePixelRatio || 1));
    const g = canvas.getContext('2d');
    g.clearRect(0, 0, w, h);
    const vw = video.videoWidth || 16, vh = video.videoHeight || 9;
    const k = Math.min(w / vw, h / vh), ox = (w - vw * k) / 2, oy = (h - vh * k) / 2;
    const P = (x, y) => [ox + (mirror ? 1 - x : x) * vw * k, oy + y * vh * k];
    const LINES = [[11, 12], [11, 23], [12, 24], [23, 24], [11, 13], [13, 15], [12, 14], [14, 16], [23, 25], [25, 27], [24, 26], [26, 28]];
    g.lineCap = 'round';
    if (ghost) {
      g.strokeStyle = 'rgba(167, 139, 250, .55)';
      g.lineWidth = Math.max(3, w / 160);
      g.setLineDash([8, 8]);
      for (const [a, b] of LINES) {
        if ((ghost[a][3] ?? 1) < VIS || (ghost[b][3] ?? 1) < VIS) continue;
        g.beginPath();
        g.moveTo(...P(ghost[a][0], ghost[a][1]));
        g.lineTo(...P(ghost[b][0], ghost[b][1]));
        g.stroke();
      }
      g.setLineDash([]);
    }
    if (!pose) return;
    g.strokeStyle = '#38f2ff';
    g.lineWidth = Math.max(2, w / 260);
    for (const [a, b] of LINES) {
      if ((pose[a].visibility ?? 1) < VIS || (pose[b].visibility ?? 1) < VIS) continue;
      g.beginPath();
      g.moveTo(...P(pose[a].x, pose[a].y));
      g.lineTo(...P(pose[b].x, pose[b].y));
      g.stroke();
    }
  }

  function stopStream(S = s) {
    if (!S) return;
    cancelAnimationFrame(S.raf);
    if (S.stream) S.stream.getTracks().forEach((t) => t.stop());
    S.stream = null;
  }

  function close(fromEvent) {
    if (!s) return;
    const S = s;
    s = null;
    if (S.countdown) clearInterval(S.countdown);
    window.removeEventListener('deviceorientation', onTilt);
    stopStream(S);
    if (!fromEvent && S.d.open) S.d.close();
    S.d.remove();
  }

  Object.assign(CamCheck, { open, close, recorder, trimClip, isOpen: () => !!s });
})(typeof window !== 'undefined' ? window : globalThis);
