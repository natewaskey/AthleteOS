/*
 * Motiq movement analysis: pure functions over pose landmark frames.
 *
 * A frame is { t: seconds, lm: [[x, y, z, visibility] x 33] } using MediaPipe BlazePose
 * indices, with x/y normalised to the video (0..1, y pointing down). Internally we work in
 * "aspect units": X = x * aspect, Y = y, so angles are true to the picture.
 *
 * No DOM access: runs in the browser (window.Movement) and in Node (tests).
 */
(function (root) {
  'use strict';

  // ---------- landmarks ----------

  const LM = {
    nose: 0, lEye: 2, rEye: 5, lEar: 7, rEar: 8,
    lSh: 11, rSh: 12, lEl: 13, rEl: 14, lWr: 15, rWr: 16,
    lHip: 23, rHip: 24, lKn: 25, rKn: 26, lAn: 27, rAn: 28, lHe: 29, rHe: 30, lFt: 31, rFt: 32,
  };

  const SIDE_IDX = {
    L: { sh: 11, el: 13, wr: 15, hip: 23, kn: 25, an: 27, he: 29, ft: 31 },
    R: { sh: 12, el: 14, wr: 16, hip: 24, kn: 26, an: 28, he: 30, ft: 32 },
  };

  // Bones drawn for a skeleton, as [from, to] joint names of a joints object.
  const BONES = [
    ['sh', 'el'], ['el', 'wr'], ['sh', 'hip'], ['hip', 'kn'], ['kn', 'an'], ['an', 'he'], ['he', 'ft'], ['an', 'ft'],
    ['osh', 'oel'], ['oel', 'owr'], ['osh', 'ohip'], ['ohip', 'okn'], ['okn', 'oan'], ['oan', 'ohe'], ['ohe', 'oft'], ['oan', 'oft'],
    ['sh', 'osh'], ['hip', 'ohip'],
  ];

  const VIS_MIN = 0.45;

  // ---------- geometry ----------

  const deg = (r) => (r * 180) / Math.PI;
  const rad = (d) => (d * Math.PI) / 180;
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, v: Math.min(a.v, b.v) });

  // Interior angle at b (degrees, 0..180).
  function angle3(a, b, c) {
    const v1x = a.x - b.x, v1y = a.y - b.y, v2x = c.x - b.x, v2y = c.y - b.y;
    const n = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
    if (!n) return null;
    return deg(Math.acos(Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / n))));
  }

  // Angle of the segment from a to b away from vertical (0 = straight up or down line, 90 = horizontal).
  function fromVertical(a, b) {
    return deg(Math.atan2(Math.abs(b.x - a.x), Math.abs(b.y - a.y)));
  }

  // Signed lean of a (lower) -> b (upper) segment: + means b is ahead of a in the facing direction.
  function signedLean(a, b, facing) {
    return deg(Math.atan2((b.x - a.x) * facing, a.y - b.y));
  }

  // Unit direction for an angle measured from straight up, positive toward `facing`.
  function dir(angleDeg, facing) {
    return { x: facing * Math.sin(rad(angleDeg)), y: -Math.cos(rad(angleDeg)) };
  }

  const add = (p, d, len) => ({ x: p.x + d.x * len, y: p.y + d.y * len, v: 1 });

  // Two-link inverse kinematics: joint between root and end with segment lengths a, b.
  // bend = +1/-1 picks which side of the root->end line the joint sits on.
  function ik2(rootP, endP, a, b, bend) {
    const dx = endP.x - rootP.x, dy = endP.y - rootP.y;
    let d = Math.hypot(dx, dy);
    d = Math.max(Math.abs(a - b) + 1e-6, Math.min(a + b - 1e-6, d));
    const along = (a * a - b * b + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, a * a - along * along));
    const ux = dx / Math.hypot(dx, dy), uy = dy / Math.hypot(dx, dy);
    return { x: rootP.x + ux * along - uy * h * bend, y: rootP.y + uy * along + ux * h * bend, v: 1 };
  }

  // ---------- stats ----------

  function percentile(values, p) {
    const v = values.filter((x) => x != null && isFinite(x)).sort((a, b) => a - b);
    if (!v.length) return null;
    const i = (v.length - 1) * p;
    const lo = Math.floor(i), hi = Math.ceil(i);
    return v[lo] + (v[hi] - v[lo]) * (i - lo);
  }

  const median = (v) => percentile(v, 0.5);
  const mean = (v) => {
    const f = v.filter((x) => x != null && isFinite(x));
    return f.length ? f.reduce((a, b) => a + b, 0) / f.length : null;
  };

  // Fill short gaps of nulls by linear interpolation, then centred moving average.
  function smooth(values, radius = 1) {
    const n = values.length;
    const filled = values.slice();
    for (let i = 0; i < n; i++) {
      if (filled[i] != null) continue;
      let j = i;
      while (j < n && filled[j] == null) j++;
      const left = i > 0 ? filled[i - 1] : null;
      const right = j < n ? filled[j] : null;
      for (let k = i; k < j; k++) {
        if (left != null && right != null) filled[k] = left + ((right - left) * (k - i + 1)) / (j - i + 1);
        else filled[k] = left != null ? left : right;
      }
      i = j;
    }
    return filled.map((_, i) => {
      let s = 0, c = 0;
      for (let k = Math.max(0, i - radius); k <= Math.min(n - 1, i + radius); k++) {
        if (filled[k] != null) (s += filled[k]), c++;
      }
      return c ? s / c : null;
    });
  }

  // ---------- frame helpers ----------

  function point(frame, i, aspect) {
    const l = frame.lm[i];
    if (!l) return null;
    return { x: l[0] * aspect, y: l[1], v: l[3] == null ? 1 : l[3] };
  }

  // Joints for the chosen side plus the other side (prefixed with "o").
  function joints(frame, side, aspect) {
    const s = SIDE_IDX[side];
    const o = SIDE_IDX[side === 'L' ? 'R' : 'L'];
    const j = { nose: point(frame, LM.nose, aspect) };
    for (const k of Object.keys(s)) {
      j[k] = point(frame, s[k], aspect);
      j['o' + k] = point(frame, o[k], aspect);
    }
    return j;
  }

  const visible = (...pts) => pts.every((p) => p && p.v >= VIS_MIN);

  // Front-on, knee angles barely change as you bend (the leg folds toward the camera), so
  // track hip height above the ankles instead, scaled so standing ≈ 100.
  function hipHeight(j, ctx) {
    if (!ctx || !visible(j.hip, j.an)) return null;
    const hip = visible(j.ohip) ? mid(j.hip, j.ohip) : j.hip;
    const an = visible(j.oan) ? mid(j.an, j.oan) : j.an;
    return (100 * (an.y - hip.y)) / (ctx.L.leg || 1);
  }

  function chooseSide(frames) {
    let l = 0, r = 0;
    for (const f of frames) {
      for (const k of Object.keys(SIDE_IDX.L)) {
        l += f.lm[SIDE_IDX.L[k]]?.[3] ?? 0;
        r += f.lm[SIDE_IDX.R[k]]?.[3] ?? 0;
      }
    }
    return l >= r ? 'L' : 'R';
  }

  // Side-on camera: shoulders overlap. Front/back camera: shoulders are wide apart.
  function detectView(frames, aspect) {
    const ratios = frames.map((f) => {
      const ls = point(f, LM.lSh, aspect), rs = point(f, LM.rSh, aspect);
      const lh = point(f, LM.lHip, aspect), rh = point(f, LM.rHip, aspect);
      if (!ls || !rs || !lh || !rh) return null;
      const torso = dist(mid(ls, rs), mid(lh, rh));
      return torso ? dist(ls, rs) / torso : null;
    });
    const r = median(ratios);
    if (r == null) return 'side';
    return r < 0.38 ? 'side' : r > 0.55 ? 'front' : 'angled';
  }

  // ---------- camera setup ----------

  // Joints that must be in the picture, as [left, right] landmark pairs (the better-seen side counts).
  const FRAME_PAIRS = { shoulders: [11, 12], hips: [23, 24], knees: [25, 26], ankles: [27, 28] };
  const PRESSES = ['bench', 'pushup']; // wrists must be in frame too
  const EDGE = 0.02;

  /*
   * framing(lm, aspect, { exercise }) -> { ok, id, text }
   * One frame's check of the camera setup: whole body in frame, not too small, well lit.
   * id: 'none' | 'feet' | 'head' | 'edge' | 'far' | 'light' | 'ok'
   */
  function framing(lm, aspect = 16 / 9, { exercise } = {}) {
    if (!lm || lm.length < 33) return { ok: false, id: 'none', text: 'Step into the picture so the camera can see you.' };
    const pairs = { ...FRAME_PAIRS, ...(PRESSES.includes(exercise) ? { wrists: [15, 16] } : {}) };
    const best = {};
    for (const [k, [a, b]] of Object.entries(pairs)) best[k] = (lm[a][3] ?? 1) >= (lm[b][3] ?? 1) ? lm[a] : lm[b];
    const inside = (p) => p[0] >= EDGE && p[0] <= 1 - EDGE && p[1] >= EDGE && p[1] <= 1 - EDGE;
    const seen = (p) => (p[3] ?? 1) >= VIS_MIN && inside(p);
    const vis = Object.values(best).map((p) => p[3] ?? 1);
    if (vis.every((v) => v < VIS_MIN)) return { ok: false, id: 'none', text: 'Step into the picture so the camera can see you.' };
    if (!seen(best.ankles) || (best.ankles[1] > 1 - EDGE)) return { ok: false, id: 'feet', text: 'Your feet are cut off. Step back or tilt the phone down.' };
    const nose = lm[0];
    if (!seen(best.shoulders) || (nose && (nose[3] ?? 1) >= VIS_MIN && nose[1] < EDGE)) return { ok: false, id: 'head', text: 'Your head or shoulders are cut off. Step back or tilt the phone up.' };
    const missing = Object.entries(best).filter(([, p]) => !seen(p)).map(([k]) => k);
    if (missing.length) {
      const offSide = missing.some((k) => best[k][0] < EDGE || best[k][0] > 1 - EDGE);
      if (offSide) return { ok: false, id: 'edge', text: 'Move toward the middle of the picture.' };
      if (missing.some((k) => best[k][1] < EDGE)) return { ok: false, id: 'head', text: 'Part of you goes out of the top of the picture. Step back or tilt the phone up.' };
      return { ok: false, id: 'light', text: `The camera can’t see your ${missing.join(' and ')}. Add light, or wear clothes that stand out from the background.` };
    }
    const xs = Object.values(best).map((p) => p[0] * aspect), ys = Object.values(best).map((p) => p[1]);
    if (nose && (nose[3] ?? 1) >= VIS_MIN) (xs.push(nose[0] * aspect), ys.push(nose[1]));
    const size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    if (size < (exercise === 'sprintstart' ? 0.3 : 0.38)) return { ok: false, id: 'far', text: 'You’re small in the picture. Move the phone a little closer.' };
    if (vis.reduce((s, v) => s + v, 0) / vis.length < 0.6) return { ok: false, id: 'light', text: 'It’s hard to see you clearly. Add light or film against a plainer background.' };
    return { ok: true, id: 'ok', text: 'Camera setup looks good.' };
  }

  // Camera angle advice for an exercise from a short window of frames, or null when it fits.
  function angleAdvice(frames, aspect, exercise) {
    const ex = EXERCISES[exercise];
    const good = frames.filter((f) => f && f.lm && f.lm.length >= 33);
    if (!ex || good.length < 5) return null;
    const view = detectView(good, aspect);
    if (ex.views.includes(view)) return null;
    if (view === 'angled') return { id: 'angle', text: 'The camera is at an angle. Film straight side-on or straight from the front.' };
    return ex.views[0] === 'side'
      ? { id: 'angle', text: `Turn so your side faces the camera. ${ex.label} is checked from the side.` }
      : { id: 'angle', text: `Face the camera. ${ex.label} is checked from the front.` };
  }

  // Exercises where the feet stay planted, so moving ankles mean a moving camera.
  const PLANTED = ['squat', 'deadlift', 'rdl', 'bench', 'ohp', 'pushup', 'bss'];

  /*
   * recordingQuality(frames, aspect, exercise) -> { inFrame (0..1), shaky, issues: [{ id, text }] }
   * How usable a recording is: how much of it had the whole body in frame, and whether the camera moved.
   */
  function recordingQuality(frames, aspect, exercise) {
    const sample = frames.filter((_, i) => i % 3 === 0);
    const results = sample.map((f) => framing(f && f.lm, aspect, { exercise }));
    const ok = results.filter((r) => r.ok).length;
    const inFrame = results.length ? ok / results.length : 0;
    const issues = [];
    if (inFrame < 0.8) {
      const counts = {};
      for (const r of results) if (!r.ok) counts[r.id] = (counts[r.id] || 0) + 1;
      const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
      const text = results.find((r) => r.id === top[0]).text;
      issues.push({ id: top[0], text: `Your whole body wasn’t clearly in frame for ${Math.round((1 - inFrame) * 100)}% of the video. ${text}` });
    }
    let shaky = false;
    if (PLANTED.includes(exercise)) {
      const good = frames.filter((f) => f && f.lm && f.lm.length >= 33);
      if (good.length >= 10) {
        const side = chooseSide(good);
        const J = good.map((f) => joints(f, side, aspect));
        const L = segmentLengths(good, side, aspect);
        const xs = J.map((j) => (visible(j.an) ? j.an.x : null)), ys = J.map((j) => (visible(j.an) ? j.an.y : null));
        const spread = Math.max(percentile(xs, 0.95) - percentile(xs, 0.05), percentile(ys, 0.95) - percentile(ys, 0.05)) / (L.leg || 1);
        shaky = isFinite(spread) && spread > 0.25;
        if (shaky) issues.push({ id: 'shake', text: 'The camera (or your feet) moved a lot. Prop the phone up so it stays still for more accurate numbers.' });
      }
    }
    return { inFrame, shaky, issues };
  }

  // +1 if the athlete faces screen-right, -1 if screen-left (from toe vs heel).
  function detectFacing(frames, side, aspect) {
    const d = median(
      frames.map((f) => {
        const j = joints(f, side, aspect);
        return visible(j.ft, j.he) ? j.ft.x - j.he.x : null;
      })
    );
    return d == null || d >= 0 ? 1 : -1;
  }

  // Typical segment lengths (75th percentile to resist foreshortened frames).
  function segmentLengths(frames, side, aspect) {
    const pick = (a, b) =>
      percentile(
        frames.map((f) => {
          const j = joints(f, side, aspect);
          return visible(j[a], j[b]) ? dist(j[a], j[b]) : null;
        }),
        0.75
      ) || 0;
    const L = { shin: pick('an', 'kn'), thigh: pick('kn', 'hip'), torso: pick('hip', 'sh'), upper: pick('sh', 'el'), fore: pick('el', 'wr'), foot: pick('he', 'ft'), heelAnkle: pick('an', 'he') };
    L.leg = L.shin + L.thigh;
    L.head = L.torso * 0.32;
    return L;
  }

  // ---------- rep detection ----------

  /*
   * Finds repetitions in a joint-angle signal. keyIs 'min' means the key position
   * (bottom of a squat) is a trough; 'max' means it's a peak (overhead press lockout).
   * Returns [{ start, key, end }] as frame indices.
   */
  function detectReps(signal, { keyIs = 'min', minRange = 25 } = {}) {
    const s = smooth(signal, 1).map((v) => (v == null ? null : keyIs === 'min' ? v : -v));
    const lo = percentile(s, 0.08), hi = percentile(s, 0.92);
    if (lo == null || hi - lo < minRange) return [];
    const range = hi - lo;
    const downThr = lo + 0.4 * range;
    const upThr = hi - 0.3 * range;
    const reps = [];
    let state = s.find((v) => v != null) >= upThr ? 'top' : 'bottom';
    let topIdx = 0, keyIdx = -1;
    for (let i = 0; i < s.length; i++) {
      const v = s[i];
      if (v == null) continue;
      if (state === 'top') {
        if (v >= s[topIdx] || s[topIdx] == null || topIdx < 0) topIdx = i;
        if (v < downThr) (state = 'down'), (keyIdx = i);
      } else if (state === 'down') {
        if (v < s[keyIdx]) keyIdx = i;
        if (v > upThr) {
          reps.push({ start: topIdx, key: keyIdx, end: i });
          state = 'top';
          topIdx = i;
        }
      } else if (v > upThr) {
        state = 'top';
        topIdx = i;
      }
    }
    // Extend each rep's end to the top peak before the next descent.
    for (let r = 0; r < reps.length; r++) {
      const limit = r + 1 < reps.length ? reps[r + 1].key : s.length - 1;
      let best = reps[r].end;
      for (let i = reps[r].end; i <= limit; i++) if (s[i] != null && s[i] >= s[best]) best = i;
      reps[r].end = r + 1 < reps.length ? Math.min(best, reps[r + 1].start) : best;
    }
    return reps;
  }

  // ---------- checks ----------

  const STATUS_SCORE = { good: 1, warn: 0.5, bad: 0 };

  /*
   * grade(value, [goodLo, goodHi], [warnLo, warnHi]) -> status
   * Values within the camera's measurement error of a line aren't failed for it (idea 6): just past
   * the good range counts as good, marked borderline (clear faults are never softened).
   * The error: about 3 units for degrees, steps/min and percentages, 0.025 for ratios.
   */
  let lastBorder = false;
  // The error band at an edge: about 3 for degrees and steps, 0.025 for ratios, and never more than a
  // sixth or so (15%) of the gap between the good and warn lines on that side.
  const marginFor = (edge, gap) => Math.min(Math.abs(edge) >= 5 ? 3 : 0.025, Math.max(0, gap) * 0.15);
  const within = (v, [lo, hi]) => v >= lo && v <= hi;
  const near = (v, [lo, hi], [glo, ghi]) => (v < lo && lo - v <= marginFor(lo, lo - glo)) || (v > hi && v - hi <= marginFor(hi, ghi - hi));
  // Coach standards (idea 22): checkId -> 'strict' | 'loose' while an analysis runs.
  let activeStandards = null;
  let lastArgs = null;
  // Looser moves the good line halfway toward the warn line; stricter moves it in by the same amount.
  function adjustBand(good, warn, level) {
    const f = level === 'loose' ? 0.5 : level === 'strict' ? -0.5 : 0;
    const lo = good[0] - f * (good[0] - warn[0]);
    const hi = good[1] + f * (warn[1] - good[1]);
    return lo <= hi ? [lo, hi] : good;
  }
  function grade(value, good, warn) {
    lastArgs = { value, good, warn };
    lastBorder = false;
    if (value == null || !isFinite(value)) return null;
    if (within(value, good)) return 'good';
    if (near(value, good, warn)) return (lastBorder = true), 'good';
    return within(value, warn) ? 'warn' : 'bad';
  }

  function check(id, label, value, status, opts) {
    let border = lastBorder;
    const args = lastArgs;
    lastBorder = false;
    lastArgs = null;
    const level = activeStandards && activeStandards[id];
    let standard = null;
    if (level && args && status && args.value === value) {
      const saved = activeStandards;
      activeStandards = null;
      status = grade(value, adjustBand(args.good, args.warn, level), args.warn);
      border = lastBorder;
      lastBorder = false;
      activeStandards = saved;
      standard = level;
    }
    return { id, label, value, status, weight: 1, ...(border && status ? { borderline: true } : {}), ...(standard ? { standard } : {}), ...opts };
  }

  const r0 = (v) => (v == null ? null : Math.round(v));
  const pct = (v) => (v == null ? null : Math.round(v * 100));

  // ---------- exercises ----------

  /*
   * Each exercise defines:
   *   signal(j)   joint angle used to find reps (shown on the chart)
   *   keyIs       whether the key position is the signal's min or max
   *   evaluate(ctx, rep) -> checks for one rep (side and/or front view)
   *   ideal(ctx, j)       -> target joints at the key position, same coordinate space
   */
  // Single-leg moves: the standing leg is the one with the lower ankle (on the floor). Returns its joints
  // and the other leg's as .other, or null when the legs can't be seen.
  function standLeg(j) {
    if (!visible(j.an) && !visible(j.oan)) return null;
    const nearDown = !visible(j.oan) || (visible(j.an) && j.an.y >= j.oan.y);
    const a = { hip: j.hip, kn: j.kn, an: j.an }, b = { hip: j.ohip, kn: j.okn, an: j.oan };
    const st = nearDown ? a : b;
    if (!visible(st.hip, st.kn, st.an)) return null;
    return { ...st, other: nearDown ? b : a };
  }

  const EXERCISES = {
    squat: {
      label: 'Squat',
      icon: '🏋️',
      views: ['side', 'front'],
      signalLabel: 'Knee angle',
      keyLabel: 'Bottom',
      keyIs: 'min',
      target: { value: 90, label: 'Parallel ≈ 90° or less' },
      tips: 'Side-on for depth and back angle, or facing the camera for knee tracking. Whole body in frame, phone at hip height.',
      signal: (j, ctx) => (ctx && ctx.view === 'front' ? hipHeight(j, ctx) : visible(j.hip, j.kn, j.an) ? angle3(j.hip, j.kn, j.an) : null),
      evaluate(ctx, rep) {
        const { L } = ctx;
        const k = ctx.J[rep.key];
        const top = ctx.J[rep.start];
        const out = [];
        if (ctx.view !== 'front') {
          const depth = (k.hip.y - k.kn.y) / (L.thigh || 1); // >0 = hip crease below knee
          out.push(check('depth', 'Depth', depth, grade(depth, [-0.02, 9], [-0.15, 9]), {
            display: depth >= -0.02 ? `${depth > 0.03 ? 'Below' : 'At'} parallel` : `${Math.round(-depth * 100)}% above parallel`,
            target: 'Hip crease at or below the top of the knee',
            joint: 'hip', weight: 2,
            cue: 'Sit deeper: aim to get your hip crease level with or below your knees.',
            drill: 'Pause squats to a box at parallel, then goblet squats with a 3-second hold at the bottom.',
          }));
          const lean = fromVertical(k.hip, k.sh);
          // Long thighs compared with the torso need more forward lean to stay balanced (body blueprint).
          const leanMax = (ctx.limits && ctx.limits.squatLean) || 45;
          out.push(check('lean', 'Torso angle', lean, grade(lean, [0, leanMax], [0, leanMax + 10]), {
            display: `${r0(lean)}° lean`, target: `≤ ${leanMax}° from vertical${leanMax !== 45 ? ' (set for your build)' : ''}`, joint: 'sh', weight: 1.5,
            cue: 'Keep your chest up and brace your core. Think “proud chest” as you sit down between your hips.',
            drill: 'Front squats or goblet squats to train an upright torso; thoracic spine mobility.',
          }));
          const heelLift = top && visible(k.he, top.he) ? (top.he.y - k.he.y) / (L.leg || 1) : null;
          if (heelLift != null) {
            out.push(check('heels', 'Heels', heelLift, grade(heelLift, [-9, 0.03], [-9, 0.06]), {
              display: heelLift <= 0.03 ? 'Flat' : 'Lifting', target: 'Heels stay down', joint: 'he',
              cue: 'Keep your weight over mid-foot and your heels glued to the floor.',
              drill: 'Ankle mobility (knee-to-wall), or squat with small plates under your heels while it improves.',
            }));
          }
          const knee = angle3(k.hip, k.kn, k.an);
          out.push(check('knee', 'Knee angle', knee, 'good', { display: `${r0(knee)}°`, target: '≈ 90° or less at the bottom', joint: 'kn', weight: 0, info: true }));
        }
        if (ctx.view !== 'side') {
          const kneeW = Math.abs(k.kn.x - k.okn.x), ankleW = Math.abs(k.an.x - k.oan.x);
          const ratio = ankleW ? kneeW / ankleW : null;
          out.push(check('valgus', 'Knee tracking', ratio, grade(ratio, [0.9, 9], [0.78, 9]), {
            display: ratio == null ? '—' : ratio >= 0.9 ? 'Knees over toes' : 'Knees caving in',
            target: 'Knees stay at least as wide as your feet', joint: 'kn', weight: 2,
            cue: 'Push your knees out so they track over your toes the whole way down and up.',
            drill: 'Banded squats (mini band above the knees), lateral band walks, and slower tempo squats.',
          }));
          const shift = ankleW ? (mid(k.hip, k.ohip).x - mid(k.an, k.oan).x) / ankleW : null;
          if (shift != null) {
            out.push(check('shift', 'Hip shift', Math.abs(shift), grade(Math.abs(shift), [0, 0.1], [0, 0.18]), {
              display: Math.abs(shift) <= 0.1 ? 'Centred' : `Shifting ${shift * ctx.screenRight > 0 ? 'right' : 'left'}`,
              target: 'Hips centred between the feet', joint: 'hip',
              cue: 'Stay centred: spread weight evenly through both feet.',
              drill: 'Single-leg work (split squats) on the weaker side, and a mirror or video check each set.',
            }));
          }
        }
        return out.concat(tempoChecks(ctx, rep, { minDown: 0.8 }));
      },
      ideal(ctx, j) {
        const f = ctx.facing, L = ctx.L;
        if (ctx.view === 'front') return frontKneesOverToes(j);
        const an = j.an;
        const kn = add(an, dir(35, f), L.shin);
        const hip = add(kn, dir(-100, f), L.thigh);
        const sh = add(hip, dir(40, f), L.torso);
        return withFeet({ an, kn, hip, sh, nose: add(sh, dir(40, f), L.head) }, j, ctx);
      },
    },

    deadlift: {
      label: 'Deadlift',
      icon: '🏋️',
      views: ['side'],
      signalLabel: 'Hip angle',
      keyLabel: 'Start (bar at the floor)',
      keyIs: 'min',
      target: { value: 60, label: 'Hinge from the hips' },
      tips: 'Film side-on with the whole bar path visible, phone at hip height, about 3 m away.',
      signal: (j) => (visible(j.sh, j.hip, j.kn) ? angle3(j.sh, j.hip, j.kn) : null),
      evaluate(ctx, rep) {
        const { L, facing } = ctx;
        const k = ctx.J[rep.key];
        const top = ctx.J[rep.end] || ctx.J[rep.start];
        const out = [];
        const backAngle = 90 - fromVertical(k.hip, k.sh); // degrees above horizontal
        out.push(check('back', 'Back angle', backAngle, grade(backAngle, [20, 60], [12, 70]), {
          display: `${r0(backAngle)}° above horizontal`, target: '20–60° at the start', joint: 'sh', weight: 1.5,
          cue: backAngle < 20 ? 'Hips are too high: drop them a little so your legs can push the floor away.' : 'Hips are too low (squatting the bar): hinge more, shoulders just in front of the bar.',
          drill: 'Paused deadlifts 2 cm off the floor to groove the start position.',
        }));
        const midfoot = visible(k.he, k.ft) ? mid(k.he, k.ft) : k.an;
        const bar = visible(k.wr) ? (k.wr.x - midfoot.x) * facing / (L.leg || 1) : null;
        out.push(check('barpath', 'Bar over mid-foot', bar == null ? null : Math.abs(bar), grade(bar == null ? null : Math.abs(bar), [0, 0.08], [0, 0.15]), {
          display: bar == null ? '—' : Math.abs(bar) <= 0.08 ? 'Over mid-foot' : bar > 0 ? 'Bar drifting forward' : 'Bar behind mid-foot',
          target: 'Hands/bar directly over mid-foot', joint: 'wr', weight: 1.5,
          cue: 'Keep the bar close. Drag it up your shins and thighs, and use your lats to “bend the bar” into you.',
          drill: 'Snatch-grip or paused deadlifts; RDLs focusing on keeping the bar in contact with your legs.',
        }));
        const shOver = visible(k.sh, k.wr) ? (k.sh.x - k.wr.x) * facing / (L.torso || 1) : null;
        if (shOver != null) {
          out.push(check('shoulders', 'Shoulders over bar', shOver, grade(shOver, [-0.05, 0.4], [-0.15, 0.55]), {
            display: shOver >= -0.05 ? 'Shoulders over/just ahead of bar' : 'Shoulders behind bar', target: 'Shoulders over or slightly ahead of the bar', joint: 'sh',
            cue: 'Set up with your shoulders over (or just in front of) the bar before you pull.',
            drill: 'Practise the setup: bar over mid-foot, hinge, grip, shins to bar, chest up.',
          }));
        }
        const hipAtTop = top ? angle3(top.sh, top.hip, top.kn) : null;
        const leanBack = top ? -signedLean(top.hip, top.sh, facing) : null;
        out.push(check('lockout', 'Lockout', hipAtTop, grade(hipAtTop, [165, 180], [155, 180]), {
          display: hipAtTop == null ? '—' : `${r0(hipAtTop)}° at the top${leanBack > 10 ? ' (leaning back)' : ''}`, target: 'Stand tall: hips and knees fully extended', joint: 'hip',
          cue: 'Finish by squeezing your glutes and standing tall. Don’t lean back or shrug at the top.',
          drill: 'Hip thrusts and banded pull-throughs for a strong lockout.',
        }));
        if (leanBack != null && leanBack > 10) out[out.length - 1].status = 'warn';
        // Hips shooting up: a third of the way into the pull, the knees have straightened
        // much more of their range than the chest has risen.
        const riseIdx = Math.round(rep.key + (rep.end - rep.key) / 3);
        const r = ctx.J[riseIdx];
        if (r && top && riseIdx > rep.key) {
          const knee = (j) => angle3(j.hip, j.kn, j.an);
          const lean = (j) => fromVertical(j.hip, j.sh);
          const kFrac = (knee(r) - knee(k)) / ((knee(top) - knee(k)) || 1);
          const tFrac = (lean(k) - lean(r)) / ((lean(k) - lean(top)) || 1);
          const gap = kFrac - tFrac;
          out.push(check('hiprise', 'Hips & chest rise together', gap, grade(gap, [-9, 0.22], [-9, 0.38]), {
            display: gap <= 0.22 ? 'Together' : 'Hips shooting up first', target: 'Hips and shoulders rise at the same rate', joint: 'hip', weight: 1.5,
            cue: 'Push the floor away and lift your chest and hips together. Don’t let your hips shoot up first.',
            drill: 'Deficit deadlifts or paused deadlifts at mid-shin to build strength off the floor.',
          }));
        }
        return out.concat(tempoChecks(ctx, rep, { upOnly: true }));
      },
      ideal(ctx, j) {
        const f = ctx.facing, L = ctx.L;
        const an = j.an;
        const kn = add(an, dir(12, f), L.shin);
        const hip = add(kn, dir(-62, f), L.thigh);
        const sh = add(hip, dir(55, f), L.torso);
        // Bar (hands) over mid-foot, arms straight and hanging slightly back from the shoulders.
        const pose = withFeet({ an, kn, hip, sh, nose: add(sh, dir(62, f), L.head) }, j, ctx);
        const midX = pose.he && pose.ft ? (pose.he.x + pose.ft.x) / 2 : an.x;
        const arm = L.upper + L.fore;
        const dx = Math.min(arm * 0.9, Math.abs(sh.x - midX));
        pose.wr = { x: midX, y: sh.y + Math.sqrt(arm * arm - dx * dx), v: 1 };
        pose.el = { x: sh.x + (pose.wr.x - sh.x) * (L.upper / arm), y: sh.y + (pose.wr.y - sh.y) * (L.upper / arm), v: 1 };
        return pose;
      },
    },

    rdl: {
      label: 'Romanian deadlift',
      icon: '🏋️',
      views: ['side'],
      signalLabel: 'Hip angle',
      keyLabel: 'Bottom of the hinge',
      keyIs: 'min',
      target: { value: 90, label: 'Hinge from the hips, knees soft' },
      tips: 'Film side-on with the whole bar path visible, phone at hip height, about 3 m away.',
      signal: (j) => (visible(j.sh, j.hip, j.kn) ? angle3(j.sh, j.hip, j.kn) : null),
      evaluate(ctx, rep) {
        const { L, facing } = ctx;
        const k = ctx.J[rep.key];
        const top = ctx.J[rep.end] || ctx.J[rep.start];
        const out = [];
        const knee = angle3(k.hip, k.kn, k.an);
        out.push(check('knees', 'Soft, fixed knees', knee, grade(knee, [140, 178], [128, 180]), {
          display: `${r0(knee)}° at the bottom`, target: 'Knees slightly bent (≈ 140–170°) and staying put', joint: 'kn', weight: 1.5,
          cue: 'You’re bending your knees too much and turning it into a squat. Keep a soft knee bend and push your hips back instead.',
          drill: 'Wall hip hinge: stand a foot from a wall and reach your hips back to touch it without bending the knees more.',
        }));
        const backAngle = 90 - fromVertical(k.hip, k.sh);
        out.push(check('hinge', 'Hinge depth', backAngle, grade(backAngle, [-10, 45], [-10, 60]), {
          display: `${r0(backAngle)}° above horizontal`, target: 'Torso within ≈ 45° of horizontal at the bottom', joint: 'sh', weight: 1.5,
          cue: 'Hinge further: push your hips back until you feel a strong hamstring stretch, with the bar at or below your knees.',
          drill: 'Dowel hip hinges (stick on your back touching head, upper back and tailbone).',
        }));
        const midfoot = visible(k.he, k.ft) ? mid(k.he, k.ft) : k.an;
        const bar = visible(k.wr) ? ((k.wr.x - midfoot.x) * facing) / (L.leg || 1) : null;
        out.push(check('barpath', 'Bar close to the legs', bar == null ? null : Math.abs(bar), grade(bar == null ? null : Math.abs(bar), [0, 0.1], [0, 0.18]), {
          display: bar == null ? '—' : Math.abs(bar) <= 0.1 ? 'Close to the legs' : 'Bar drifting away from the legs',
          target: 'Bar slides down the thighs, over mid-foot', joint: 'wr', weight: 1.5,
          cue: 'Keep the bar touching your thighs all the way down. Squeeze your lats to pull it in.',
          drill: 'Light RDLs with a 2-second pause just below the knee, bar in contact with the legs.',
        }));
        const hipAtTop = top ? angle3(top.sh, top.hip, top.kn) : null;
        out.push(check('lockout', 'Lockout', hipAtTop, grade(hipAtTop, [165, 180], [155, 180]), {
          display: hipAtTop == null ? '—' : `${r0(hipAtTop)}° at the top`, target: 'Stand tall with hips fully extended', joint: 'hip',
          cue: 'Finish each rep by squeezing your glutes and standing tall, without leaning back.',
          drill: 'Glute bridges and hip thrusts for a strong finish.',
        }));
        return out.concat(tempoChecks(ctx, rep, { minDown: 1 }));
      },
      ideal(ctx, j) {
        const f = ctx.facing, L = ctx.L;
        const an = j.an;
        const kn = add(an, dir(8, f), L.shin);
        const hip = add(kn, dir(-25, f), L.thigh);
        const sh = add(hip, dir(68, f), L.torso);
        const pose = withFeet({ an, kn, hip, sh, nose: add(sh, dir(75, f), L.head) }, j, ctx);
        const midX = pose.he && pose.ft ? (pose.he.x + pose.ft.x) / 2 : an.x;
        const arm = L.upper + L.fore;
        const dx = Math.min(arm * 0.9, Math.abs(sh.x - midX));
        pose.wr = { x: midX, y: sh.y + Math.sqrt(arm * arm - dx * dx), v: 1 };
        pose.el = { x: sh.x + (pose.wr.x - sh.x) * (L.upper / arm), y: sh.y + (pose.wr.y - sh.y) * (L.upper / arm), v: 1 };
        return pose;
      },
    },

    lunge: {
      label: 'Lunge',
      icon: '🦵',
      views: ['side', 'front'],
      signalLabel: 'Front knee angle',
      keyLabel: 'Bottom',
      keyIs: 'min',
      target: { value: 90, label: 'Front knee ≈ 90°' },
      tips: 'Film side-on, whole body in frame. For knee tracking, film from the front.',
      // The front leg is whichever knee is more bent (front-on: hip height).
      signal: (j, ctx) => {
        if (ctx && ctx.view === 'front') return hipHeight(j, ctx);
        const a = visible(j.hip, j.kn, j.an) ? angle3(j.hip, j.kn, j.an) : null;
        const b = visible(j.ohip, j.okn, j.oan) ? angle3(j.ohip, j.okn, j.oan) : null;
        return a == null ? b : b == null ? a : Math.min(a, b);
      },
      evaluate(ctx, rep) {
        const k = ctx.J[rep.key];
        const legs = lungeLegs(k, ctx);
        const out = [];
        if (ctx.view !== 'front') {
          const front = angle3(legs.f.hip, legs.f.kn, legs.f.an);
          out.push(check('frontknee', 'Front knee', front, grade(front, [75, 105], [65, 118]), {
            display: `${r0(front)}°`, target: '≈ 90° at the bottom', joint: 'kn', weight: 1.5,
            cue: front > 105 ? 'Go lower: drop your back knee toward the floor until your front knee reaches about 90°.' : 'You’re going very deep. Make sure the front heel stays planted and control the bottom.',
            drill: 'Split squats with a pause just above the floor.',
          }));
          const back = angle3(legs.b.hip, legs.b.kn, legs.b.an);
          out.push(check('backknee', 'Back knee', back, grade(back, [0, 110], [0, 125]), {
            display: `${r0(back)}°`, target: 'Back knee bends to ≈ 90°, hovering above the floor', joint: 'okn',
            cue: 'Drop straight down: let the back knee travel toward the floor rather than leaning forward.',
            drill: 'Reverse lunges to a pad under the back knee.',
          }));
          const lean = fromVertical(k.hip, k.sh);
          out.push(check('lean', 'Torso upright', lean, grade(lean, [0, 15], [0, 25]), {
            display: `${r0(lean)}° lean`, target: '≤ 15° from vertical', joint: 'sh', weight: 1.5,
            cue: 'Stay tall with your chest up and your shoulders stacked over your hips.',
            drill: 'Lunges holding a light plate overhead or at the chest to encourage an upright torso.',
          }));
          const past = (legs.f.kn.x - legs.f.ft.x) * ctx.facing / (ctx.L.leg || 1);
          out.push(check('kneetoe', 'Front knee travel', past, grade(past, [-9, 0.06], [-9, 0.14]), {
            display: past <= 0.06 ? 'Knee over the foot' : 'Knee well past the toes', target: 'Knee roughly over the foot', joint: 'kn',
            cue: 'Take a slightly longer step so your front shin stays closer to vertical. (Some knee travel is fine if it feels good.)',
            drill: 'Walking lunges focusing on step length.',
          }));
        }
        if (ctx.view !== 'side') {
          // Front knee relative to the hip-ankle line: inward drift = valgus.
          const f = legs.f;
          const t = (f.kn.y - f.hip.y) / ((f.an.y - f.hip.y) || 1);
          const lineX = f.hip.x + (f.an.x - f.hip.x) * t;
          const inward = ((lineX - f.kn.x) * Math.sign(f.hip.x - legs.b.hip.x || 1)) / (ctx.L.thigh || 1);
          out.push(check('valgus', 'Knee tracking', inward, grade(inward, [-9, 0.08], [-9, 0.16]), {
            display: inward <= 0.08 ? 'Knee over toes' : 'Knee caving in', target: 'Front knee tracks over the second toe', joint: 'kn', weight: 2,
            cue: 'Keep your front knee pointing over your toes. Don’t let it collapse inward.',
            drill: 'Banded split squats and single-leg glute work (side-lying abduction, lateral walks).',
          }));
        }
        return out.concat(tempoChecks(ctx, rep, { minDown: 0.7 }));
      },
      ideal(ctx, j) {
        if (ctx.view === 'front') return null;
        const f = ctx.facing, L = ctx.L;
        const legs = lungeLegs(j, ctx);
        const an = legs.f.an;
        const kn = add(an, dir(8, f), L.shin);
        const hip = add(kn, dir(-92, f), L.thigh);
        const sh = add(hip, dir(4, f), L.torso);
        const bkn = add(hip, dir(-172, f), L.thigh);
        const ban = add(bkn, dir(-100, f), L.shin);
        const out = { an, kn, hip, sh, okn: bkn, oan: ban, ohip: hip, nose: add(sh, dir(4, f), L.head) };
        return out;
      },
    },

    bss: {
      label: 'Bulgarian split squat',
      icon: '🦵',
      views: ['side', 'front'],
      signalLabel: 'Front knee angle',
      keyLabel: 'Bottom',
      keyIs: 'min',
      target: { value: 90, label: 'Front knee ≈ 90°' },
      tips: 'Rear foot on a bench. Film side-on with the bench and your whole body in frame. For knee tracking, film from the front.',
      signal: (j, ctx) => EXERCISES.lunge.signal(j, ctx),
      evaluate(ctx, rep) {
        const k = ctx.J[rep.key];
        const legs = lungeLegs(k, ctx);
        const out = [];
        if (ctx.view !== 'front') {
          const front = angle3(legs.f.hip, legs.f.kn, legs.f.an);
          out.push(check('frontknee', 'Depth', front, grade(front, [0, 105], [0, 118]), {
            display: `${r0(front)}° front knee`, target: 'Front thigh about parallel (knee ≈ 90°)', joint: 'kn', weight: 2,
            cue: 'Go lower: sink straight down until your front thigh is about parallel to the floor.',
            drill: 'Split squat holds at the bottom, 3 × 20 seconds each leg.',
          }));
          const lean = fromVertical(k.hip, k.sh);
          out.push(check('lean', 'Torso', lean, grade(lean, [0, 30], [0, 40]), {
            display: `${r0(lean)}° lean`, target: 'A slight forward lean (≤ 30°) is fine', joint: 'sh',
            cue: 'Keep your chest up. A little forward lean is good, but don’t fold over your front leg.',
            drill: 'Goblet-hold split squats to keep the torso tall.',
          }));
          const shin = fromVertical(legs.f.an, legs.f.kn);
          out.push(check('shin', 'Front foot position', shin, grade(shin, [0, 32], [0, 40]), {
            display: `${r0(shin)}° shin angle`, target: 'Front shin fairly upright (≤ 30° forward)', joint: 'kn',
            cue: 'Your front foot is too close to the bench. Hop it forward a few inches so your knee doesn’t shoot past your toes.',
            drill: 'Set your stance before each set: kneel, put the front heel in line with the knee, then stand up.',
          }));
        }
        if (ctx.view !== 'side') {
          const f = legs.f;
          const t = (f.kn.y - f.hip.y) / ((f.an.y - f.hip.y) || 1);
          const lineX = f.hip.x + (f.an.x - f.hip.x) * t;
          const inward = ((lineX - f.kn.x) * Math.sign(f.hip.x - legs.b.hip.x || 1)) / (ctx.L.thigh || 1);
          out.push(check('valgus', 'Knee tracking', inward, grade(inward, [-9, 0.08], [-9, 0.16]), {
            display: inward <= 0.08 ? 'Knee over toes' : 'Knee caving in', target: 'Front knee tracks over the second toe', joint: 'kn', weight: 2,
            cue: 'Keep your front knee pointing over your toes. Don’t let it collapse inward.',
            drill: 'Banded split squats and lateral band walks.',
          }));
        }
        return out.concat(tempoChecks(ctx, rep, { minDown: 0.8 }));
      },
      ideal(ctx, j) {
        if (ctx.view === 'front') return null;
        const f = ctx.facing, L = ctx.L;
        const legs = lungeLegs(j, ctx);
        const an = legs.f.an;
        const kn = add(an, dir(18, f), L.shin);
        const hip = add(kn, dir(-92, f), L.thigh);
        const sh = add(hip, dir(15, f), L.torso);
        const oan = legs.b.an;
        const okn = ik2(hip, oan, L.thigh, L.shin, f > 0 ? -1 : 1);
        return { an, kn, hip, sh, okn, oan, ohip: hip, nose: add(sh, dir(15, f), L.head) };
      },
    },

    bench: {
      label: 'Bench press',
      icon: '🛋️',
      views: ['side'],
      signalLabel: 'Elbow angle (camera view)',
      keyLabel: 'Bar at chest',
      keyIs: 'min',
      target: null,
      tips: 'Film side-on at bench height, with the bar, your arms and your hips all in frame.',
      signal: (j) => (visible(j.sh, j.el, j.wr) ? angle3(j.sh, j.el, j.wr) : null),
      evaluate(ctx, rep) {
        const { L } = ctx;
        const k = ctx.J[rep.key];
        const top = ctx.J[rep.end] || ctx.J[rep.start];
        const toward = Math.sign(k.hip.x - k.sh.x) || 1; // direction from shoulders to hips on screen
        const out = [];
        // Elbow angles are foreshortened side-on (upper arms point toward the camera), so judge
        // depth by how far above the shoulder joint the bar stops, as a share of arm length.
        const barHeight = (k.sh.y - k.wr.y) / ((L.upper + L.fore) || 1);
        out.push(check('depth', 'Range of motion', barHeight, grade(barHeight, [-9, 0.5], [-9, 0.65]), {
          display: barHeight <= 0.5 ? 'Bar to chest' : `Stopping ${Math.round((barHeight - 0.4) * 100)}% short`, target: 'Bar touches the chest on every rep', joint: 'wr', weight: 2,
          cue: 'Bring the bar all the way down to touch your lower chest on every rep.',
          drill: 'Paused bench (1–2 s on the chest) and spoto presses.',
        }));
        const forearm = fromVertical(k.el, k.wr);
        out.push(check('forearm', 'Wrists over elbows', forearm, grade(forearm, [0, 15], [0, 25]), {
          display: `${r0(forearm)}° off vertical`, target: 'Forearms vertical at the bottom', joint: 'el', weight: 1.5,
          cue: 'Stack your wrists directly over your elbows at the bottom. Adjust grip width or the touch point.',
          drill: 'Light paused reps with a coach or video checking forearm angle.',
        }));
        const touch = ((k.wr.x - k.sh.x) * toward) / (L.upper || 1);
        out.push(check('touch', 'Touch point', touch, grade(touch, [0.05, 0.7], [-0.05, 0.9]), {
          display: touch < 0.05 ? 'High (toward the neck)' : touch > 0.7 ? 'Low (toward the belly)' : 'Lower chest', target: 'Bar touches the lower chest / sternum', joint: 'wr',
          cue: 'Lower the bar to your lower chest, then press back up over your shoulders in a slight J-curve.',
          drill: 'Board presses or pin presses at your ideal touch point.',
        }));
        const lock = top ? angle3(top.sh, top.el, top.wr) : null;
        out.push(check('lockout', 'Lockout', lock, grade(lock, [160, 180], [150, 180]), {
          display: lock == null ? '—' : `${r0(lock)}°`, target: 'Arms fully extended at the top', joint: 'el',
          cue: 'Finish each rep with your arms fully locked out over your shoulders.',
          drill: 'Close-grip bench and triceps work (dips, extensions).',
        }));
        const rise = ctx.J.slice(rep.start, rep.end + 1).map((j) => (visible(j.hip) ? j.hip.y : null));
        const lift = rise.length ? (percentile(rise, 0.5) - percentile(rise, 0.02)) / (L.torso || 1) : null;
        if (lift != null) {
          out.push(check('glutes', 'Glutes on the bench', lift, grade(lift, [-9, 0.06], [-9, 0.12]), {
            display: lift <= 0.06 ? 'Stayed down' : 'Hips lifting', target: 'Hips stay on the bench', joint: 'hip',
            cue: 'Keep your glutes on the bench. Drive through your feet into the floor, not your hips into the air.',
            drill: 'Set up with feet planted and a tight arch; reduce the load until it’s consistent.',
          }));
        }
        return out.concat(tempoChecks(ctx, rep, { minDown: 0.8 }));
      },
      ideal(ctx, j) {
        const L = ctx.L;
        const toward = Math.sign(j.hip.x - j.sh.x) || 1;
        const sh = j.sh;
        // Bar on the lower chest, forearm vertical with the elbow directly below the wrist.
        const wr = { x: sh.x + toward * L.upper * 0.3, y: sh.y - (L.upper + L.fore) * 0.4, v: 1 };
        const el = { x: wr.x, y: wr.y + L.fore, v: 1 };
        return { sh, el, wr, hip: j.hip, kn: j.kn, an: j.an, nose: j.nose };
      },
    },

    pushup: {
      label: 'Push-up',
      icon: '🤸',
      views: ['side'],
      signalLabel: 'Elbow angle (camera view)',
      keyLabel: 'Bottom',
      keyIs: 'min',
      target: null,
      tips: 'Film side-on at floor level, with your whole body from head to feet in frame.',
      signal: (j) => (visible(j.sh, j.el, j.wr) ? angle3(j.sh, j.el, j.wr) : null),
      evaluate(ctx, rep) {
        const k = ctx.J[rep.key];
        const top = ctx.J[rep.end] || ctx.J[rep.start];
        const out = [];
        // Shoulder height above the hands as a share of arm length (robust to elbow flare).
        const height = (k.wr.y - k.sh.y) / ((ctx.L.upper + ctx.L.fore) || 1);
        out.push(check('depth', 'Depth', height, grade(height, [-9, 0.5], [-9, 0.65]), {
          display: height <= 0.5 ? 'Chest to the floor' : `Stopping ${Math.round((height - 0.4) * 100)}% short`, target: 'Chest a fist’s height from the floor', joint: 'sh', weight: 2,
          cue: 'Lower until your chest is a fist’s height from the floor.',
          drill: 'Slow eccentric push-ups (3–4 s down), or elevate your hands on a bench and work toward the floor.',
        }));
        for (const [when, j, w] of [['bottom', k, 1.5], ['top', top, 1]]) {
          if (!j || !visible(j.sh, j.hip, j.an)) continue;
          const line = angle3(j.sh, j.hip, j.an);
          const cross = (j.an.x - j.sh.x) * (j.hip.y - j.sh.y) - (j.an.y - j.sh.y) * (j.hip.x - j.sh.x);
          const sag = Math.sign(cross) * Math.sign(j.an.x - j.sh.x || 1) > 0; // hips below the shoulder-ankle line
          out.push(check('line-' + when, `Body line (${when})`, line, grade(line, [165, 180], [155, 180]), {
            display: line >= 165 ? 'Straight' : sag ? 'Hips sagging' : 'Hips piked up', target: 'Straight line from shoulders to ankles', joint: 'hip', weight: w,
            cue: sag ? 'Hips are sagging: squeeze your glutes and brace your abs so your body moves as one plank.' : 'Hips are too high: lower them into a straight plank line.',
            drill: 'Front planks with glute squeeze (3 × 30–45 s), and push-ups from the knees keeping a straight line.',
          }));
        }
        const lock = top ? angle3(top.sh, top.el, top.wr) : null;
        out.push(check('lockout', 'Lockout', lock, grade(lock, [160, 180], [150, 180]), {
          display: lock == null ? '—' : `${r0(lock)}°`, target: 'Arms straight at the top', joint: 'el',
          cue: 'Press all the way up until your arms are straight each rep.',
          drill: 'Plank shoulder taps and full-range reps at a slower tempo.',
        }));
        return out.concat(tempoChecks(ctx, rep, { minDown: 0.7 }));
      },
      ideal(ctx, j) {
        const L = ctx.L;
        const an = j.an;
        const towardHead = Math.sign(j.sh.x - j.an.x) || 1;
        const body = L.leg + L.torso;
        const floorY = visible(j.wr) ? j.wr.y : an.y;
        // Straight body pivoting on the toes, shoulders a forearm-plus height above the wrists.
        const shY = floorY - L.fore * 0.75;
        const rise = Math.max(-0.99, Math.min(0.99, (an.y - shY) / body));
        const along = Math.sqrt(1 - rise * rise);
        const at = (len) => ({ x: an.x + towardHead * along * len, y: an.y - rise * len, v: 1 });
        const kn = at(L.shin), hip = at(L.leg), sh = at(body);
        const wr = { x: sh.x + towardHead * L.upper * 0.15, y: floorY, v: 1 };
        const el = ik2(sh, wr, L.upper, L.fore, towardHead > 0 ? 1 : -1);
        return { an, kn, hip, sh, el, wr, nose: at(body + L.head) };
      },
    },

    ohp: {
      label: 'Overhead press',
      icon: '🙌',
      views: ['side'],
      signalLabel: 'Elbow angle',
      keyLabel: 'Lockout',
      keyIs: 'max',
      target: { value: 170, label: 'Arms locked out ≈ 170°+' },
      tips: 'Film side-on, whole body and the bar overhead in frame.',
      signal: (j) => (visible(j.sh, j.el, j.wr) ? angle3(j.sh, j.el, j.wr) : null),
      evaluate(ctx, rep) {
        const { L, facing } = ctx;
        const k = ctx.J[rep.key];
        const out = [];
        const lock = angle3(k.sh, k.el, k.wr);
        out.push(check('lockout', 'Lockout', lock, grade(lock, [165, 180], [152, 180]), {
          display: `${r0(lock)}°`, target: 'Arms fully straight overhead', joint: 'el', weight: 1.5,
          cue: 'Press to a full lockout and shrug up slightly into the bar at the top.',
          drill: 'Overhead holds (lockout supports) and triceps work.',
        }));
        const midfoot = visible(k.he, k.ft) ? mid(k.he, k.ft) : k.an;
        const over = ((k.wr.x - midfoot.x) * facing) / (L.leg || 1);
        out.push(check('barpath', 'Bar over mid-foot', Math.abs(over), grade(Math.abs(over), [0, 0.08], [0, 0.16]), {
          display: Math.abs(over) <= 0.08 ? 'Stacked over mid-foot' : over > 0 ? 'Finishing in front' : 'Finishing behind', target: 'Bar finishes over mid-foot, in line with your ears', joint: 'wr', weight: 1.5,
          cue: 'Once the bar passes your forehead, push your head “through the window” so the bar finishes over your mid-foot.',
          drill: 'Seated dumbbell press and wall-facing press drills.',
        }));
        const lean = -signedLean(k.hip, k.sh, facing);
        out.push(check('lean', 'Back lean', lean, grade(lean, [-9, 10], [-9, 18]), {
          display: `${r0(Math.max(0, lean))}° back`, target: '≤ 10° lean back', joint: 'sh', weight: 1.5,
          cue: 'Squeeze your glutes and keep your ribs down to stop your lower back arching.',
          drill: 'Half-kneeling single-arm press and dead bugs for core control.',
        }));
        return out.concat(tempoChecks(ctx, rep, { upOnly: true }));
      },
      ideal(ctx, j) {
        const f = ctx.facing, L = ctx.L;
        const an = j.an;
        const midX = visible(j.he, j.ft) ? (j.he.x + j.ft.x) / 2 : an.x;
        const kn = add(an, dir(0, f), L.shin);
        const hip = add(kn, dir(0, f), L.thigh);
        const sh = add(hip, dir(0, f), L.torso);
        const wr = { x: midX, y: sh.y - (L.upper + L.fore) * 0.98, v: 1 };
        const el = ik2(sh, wr, L.upper, L.fore, f);
        return withFeet({ an, kn, hip, sh, el, wr, nose: { x: sh.x + f * L.head * 0.15, y: sh.y - L.head, v: 1 } }, j, ctx);
      },
    },

    landing: {
      label: 'Jump landing screen',
      icon: '🦘',
      views: ['front', 'side'],
      signalLabel: 'Knee bend (side) / hip height (front)',
      keyLabel: 'Landing (deepest point)',
      keyIs: 'min',
      target: null,
      tips: 'Face the camera, step off a 12–18 inch box, land on both feet and hold for 2 seconds. Do 3–5 reps. A side view checks landing depth.',
      // Front-on: hip height. Side-on: deepest knee bend of either leg.
      signal: (j, ctx) => {
        if (ctx && ctx.view !== 'side') return hipHeight(j, ctx);
        const a = visible(j.hip, j.kn, j.an) ? angle3(j.hip, j.kn, j.an) : null;
        const b = visible(j.ohip, j.okn, j.oan) ? angle3(j.ohip, j.okn, j.oan) : null;
        return a == null ? b : b == null ? a : Math.min(a, b);
      },
      evaluate(ctx, rep) {
        const k = ctx.J[rep.key];
        const out = [];
        if (ctx.view !== 'side') {
          const kneeW = Math.abs(k.kn.x - k.okn.x), ankleW = Math.abs(k.an.x - k.oan.x);
          const ratio = ankleW ? kneeW / ankleW : null;
          out.push(check('valgus', 'Knees on landing', ratio, grade(ratio, [0.85, 9], [0.7, 9]), {
            display: ratio == null ? '—' : ratio >= 0.85 ? 'Knees stay over toes' : 'Knees collapse inward (valgus)',
            target: 'Knees stay at least as wide as the feet', joint: 'kn', weight: 3,
            cue: 'Land with your knees pushed out over your toes, like you’re spreading the floor apart.',
            drill: 'Drop landings with a mini band above the knees, lateral band walks, single-leg glute bridges. Knee valgus on landing is a key ACL risk factor.',
          }));
          // Front-on, knee angles are foreshortened and jumpy, so compare how far each side's hip sank
          // toward its ankle (idea 5): a leg that bends less leaves its side of the pelvis higher.
          const sink = (hip, an) => (an.y - hip.y) / (ctx.L.leg || 1);
          const diff = Math.abs(sink(k.hip, k.an) - sink(k.ohip, k.oan)) * 100;
          out.push(check('symmetry', 'Left/right symmetry', diff, grade(diff, [0, 6], [0, 10]), {
            display: diff <= 6 ? 'Even' : `One side ${Math.round(diff)}% lower (of leg length)`, target: 'Both legs bend about the same', joint: 'kn',
            cue: 'Land evenly on both feet. Don’t favour one leg.',
            drill: 'Single-leg landings on the weaker side and mirror work.',
          }));
        }
        let soft;
        if (ctx.view === 'side') {
          const depth = angle3(k.hip, k.kn, k.an);
          soft = { value: depth, status: grade(depth, [0, 115], [0, 135]), display: `${r0(depth)}° knee bend` };
        } else {
          // Hip drop from standing, as a share of leg length.
          const standing = percentile(ctx.J.map((jj) => hipHeight(jj, ctx)), 0.9);
          const drop = standing ? (standing - hipHeight(k, ctx)) / 100 : null;
          soft = { value: drop, status: grade(drop, [0.22, 9], [0.12, 9]), display: drop == null ? '—' : `Hips dropped ${Math.round(drop * 100)}% of leg length` };
        }
        out.push(check('soft', 'Soft landing', soft.value, soft.status, {
          display: soft.display, target: 'Bend hips and knees deeply to absorb the landing', joint: 'kn', weight: 1.5,
          cue: 'Land softly: bend your hips and knees to absorb the landing, and land quietly on the balls of your feet.',
          drill: 'Snap-downs and drop landings focusing on quiet landings.',
        }));
        if (ctx.view === 'side') {
          const lean = fromVertical(k.hip, k.sh);
          out.push(check('trunk', 'Trunk position', lean, grade(lean, [10, 50], [0, 60]), {
            display: `${r0(lean)}° forward`, target: 'Hips back, chest over knees (≈ 20–45°)', joint: 'sh',
            cue: 'Hinge at the hips as you land so your glutes and hamstrings share the load. Don’t land upright and stiff.',
            drill: 'Box jump landings holding an athletic position for 2 seconds.',
          }));
        }
        return out;
      },
      ideal(ctx, j) {
        if (ctx.view !== 'side') return frontKneesOverToes(j);
        const f = ctx.facing, L = ctx.L;
        const an = j.an;
        const kn = add(an, dir(30, f), L.shin);
        const hip = add(kn, dir(-115, f), L.thigh);
        const sh = add(hip, dir(35, f), L.torso);
        return withFeet({ an, kn, hip, sh, nose: add(sh, dir(35, f), L.head) }, j, ctx);
      },
    },

    row: {
      label: 'Bent-over row',
      icon: '🚣',
      views: ['side'],
      signalLabel: 'Elbow angle',
      keyLabel: 'Top of the pull',
      keyIs: 'min',
      target: { value: 90, label: 'Elbow ≈ 90° or less at the top' },
      tips: 'Film side-on with your whole body and the bar in frame, phone at hip height.',
      signal: (j) => (visible(j.sh, j.el, j.wr) ? angle3(j.sh, j.el, j.wr) : null),
      evaluate(ctx, rep) {
        const k = ctx.J[rep.key];
        const s0 = ctx.J[rep.start];
        const out = [];
        const torso = fromVertical(k.hip, k.sh);
        out.push(check('torso', 'Torso angle', torso, grade(torso, [45, 88], [35, 95]), {
          display: `${r0(torso)}° from upright`, target: 'Hinged over, about 45–80° from upright', joint: 'sh', weight: 1.5,
          cue: 'Hinge further: push your hips back until your torso is well bent over, then keep it there.',
          drill: 'Chest-supported rows to learn the pull, and RDL holds for the hinge.',
        }));
        const swing = s0 && visible(s0.hip, s0.sh) ? Math.abs(fromVertical(s0.hip, s0.sh) - torso) : null;
        if (swing != null) {
          out.push(check('swing', 'Body swing', swing, grade(swing, [0, 10], [0, 18]), {
            display: swing <= 10 ? 'Torso stays still' : `Torso rises ${r0(swing)}°`, target: 'Torso angle changes less than 10°', joint: 'hip', weight: 1.5,
            cue: 'Keep your torso still and pull with your back. If you have to swing, the weight is too heavy.',
            drill: 'Lighter sets with a 1-second squeeze at the top, or chest-supported rows.',
          }));
        }
        const pull = angle3(k.sh, k.el, k.wr);
        out.push(check('pull', 'Range of motion', pull, grade(pull, [0, 95], [0, 115]), {
          display: `${r0(pull)}° at the top`, target: 'Pull the bar to your lower ribs', joint: 'el', weight: 1,
          cue: 'Pull all the way: drive your elbows back until the bar touches your lower ribs.',
          drill: 'Rows with a pause at the top and band pull-aparts.',
        }));
        return out.concat(tempoChecks(ctx, rep));
      },
    },

    pullup: {
      label: 'Pull-up / chin-up',
      icon: '🧗',
      views: ['front', 'side'],
      signalLabel: 'Elbow angle',
      keyLabel: 'Top',
      keyIs: 'min',
      target: { value: 60, label: 'Chin over the bar' },
      tips: 'Film from the front or side with the bar, your hands and your feet in frame.',
      signal: (j) => (visible(j.sh, j.el, j.wr) ? angle3(j.sh, j.el, j.wr) : null),
      evaluate(ctx, rep) {
        const { L } = ctx;
        const k = ctx.J[rep.key];
        const s0 = ctx.J[rep.start];
        const out = [];
        const handY = visible(k.owr) ? Math.min(k.wr.y, k.owr.y) : k.wr.y;
        const over = k.nose && visible(k.nose) ? (handY - k.nose.y) / (L.torso || 1) : null;
        if (over != null) {
          out.push(check('top', 'Chin over the bar', over, grade(over, [-0.02, 9], [-0.15, 9]), {
            display: over >= -0.02 ? 'Chin clears the bar' : 'Stops short of the bar', target: 'Chin above your hands at the top', joint: 'el', weight: 2,
            cue: 'Pull until your chin clears the bar. Think “elbows down to your back pockets”.',
            drill: 'Slow negatives from the top and band-assisted pull-ups.',
          }));
        }
        const hang = s0 && visible(s0.sh, s0.el, s0.wr) ? angle3(s0.sh, s0.el, s0.wr) : null;
        if (hang != null) {
          out.push(check('hang', 'Full hang', hang, grade(hang, [155, 180], [140, 180]), {
            display: `${r0(hang)}° at the bottom`, target: 'Arms straight at the bottom of each rep', joint: 'el', weight: 1.5,
            cue: 'Lower all the way to straight arms before the next rep.',
            drill: 'Dead hangs and scapular pull-ups.',
          }));
        }
        const xs = ctx.J.slice(rep.start, rep.end + 1).map((j) => (visible(j.hip) ? j.hip.x : null)).filter((x) => x != null);
        const swing = xs.length ? (Math.max(...xs) - Math.min(...xs)) / (L.leg || 1) : null;
        if (swing != null) {
          out.push(check('kip', 'Body swing', swing, grade(swing, [0, 0.15], [0, 0.3]), {
            display: swing <= 0.15 ? 'Strict' : 'Swinging / kipping', target: 'Legs stay still under you', joint: 'hip', weight: 1,
            cue: 'Squeeze your glutes and brace your abs so your legs stay still. Strict reps build more strength.',
            drill: 'Hollow-body holds and pull-ups with a pause at the top.',
          }));
        }
        return out;
      },
    },

    hipthrust: {
      label: 'Hip thrust',
      icon: '🍑',
      views: ['side'],
      signalLabel: 'Hip angle',
      keyLabel: 'Lockout',
      keyIs: 'max',
      target: { value: 170, label: 'Hips fully extended ≈ 170°+' },
      tips: 'Film side-on with your shoulders on the bench, hips, knees and feet in frame.',
      signal: (j) => (visible(j.sh, j.hip, j.kn) ? angle3(j.sh, j.hip, j.kn) : null),
      evaluate(ctx, rep) {
        const { L } = ctx;
        const k = ctx.J[rep.key];
        const out = [];
        const lock = angle3(k.sh, k.hip, k.kn);
        out.push(check('lockout', 'Lockout', lock, grade(lock, [165, 180], [150, 180]), {
          display: `${r0(lock)}° at the top`, target: 'Hips fully extended, knees to shoulders in a line', joint: 'hip', weight: 2,
          cue: 'Finish every rep: squeeze your glutes hard until your hips are level with your knees and shoulders.',
          drill: 'Glute bridges with a 2-second squeeze at the top.',
        }));
        const shin = fromVertical(k.an, k.kn);
        out.push(check('shin', 'Shin angle', shin, grade(shin, [0, 15], [0, 25]), {
          display: `${r0(shin)}° from vertical`, target: 'Shins about vertical at the top', joint: 'kn', weight: 1,
          cue: 'Set your feet so your shins are vertical at the top. Too far out works the hamstrings, too close works the quads.',
          drill: 'Adjust foot position with light glute bridges first.',
        }));
        // Hips pushed above the shoulder-knee line = arching the lower back instead of extending the hips.
        // Use the frame with the hips highest (the angle reads ≤ 180°, so overextension hides at the peak).
        let hi = k;
        for (let i = rep.start; i <= rep.end; i++) { const j = ctx.J[i]; if (visible(j.hip, j.sh, j.kn) && j.hip.y < hi.hip.y) hi = j; }
        const t = (hi.hip.x - hi.sh.x) / ((hi.kn.x - hi.sh.x) || 1e-6);
        const lineY = hi.sh.y + (hi.kn.y - hi.sh.y) * t;
        const arch = (lineY - hi.hip.y) / (L.thigh || 1);
        out.push(check('arch', 'Lower back', arch, grade(arch, [-9, 0.1], [-9, 0.18]), {
          display: arch <= 0.1 ? 'Neutral' : 'Arching at the top', target: 'Ribs down, no extra arch at the top', joint: 'hip', weight: 1,
          cue: 'Tuck your chin and keep your ribs down. The movement should come from the hips, not the lower back.',
          drill: 'Dead bugs and posterior-pelvic-tilt glute bridges.',
        }));
        return out.concat(tempoChecks(ctx, rep, { upOnly: true }));
      },
    },

    clean: {
      label: 'Power clean',
      icon: '🏋️',
      views: ['side'],
      signalLabel: 'Bar (hand) height',
      keyLabel: 'Catch',
      keyIs: 'max',
      target: null,
      tips: 'Film side-on from about 4 m away, whole body and the bar in frame, from the floor to the catch.',
      signal: (j, ctx) => (ctx && visible(j.wr, j.an) ? (100 * (j.an.y - j.wr.y)) / (ctx.L.leg || 1) : null),
      evaluate(ctx, rep) {
        const { L } = ctx;
        const out = [];
        let best = null;
        for (let i = rep.start; i <= rep.key; i++) {
          const j = ctx.J[i];
          if (!visible(j.sh, j.hip, j.kn)) continue;
          const a = angle3(j.sh, j.hip, j.kn);
          if (!best || a > best.a) best = { a, i };
        }
        if (best) {
          out.push(check('extension', 'Full extension', best.a, grade(best.a, [168, 180], [155, 180]), {
            display: `${r0(best.a)}° at the top of the pull`, target: 'Hips fully open before you pull under', joint: 'hip', weight: 2,
            cue: 'Finish the pull: drive through the floor until your hips are fully open, then pull yourself under.',
            drill: 'Clean pulls and jump shrugs to feel the full extension.',
          }));
          const j = ctx.J[best.i];
          const away = visible(j.wr, j.hip) ? Math.abs(j.wr.x - j.hip.x) / (L.leg || 1) : null;
          if (away != null) {
            out.push(check('barclose', 'Bar close', away, grade(away, [0, 0.12], [0, 0.2]), {
              display: away <= 0.12 ? 'Bar stays close' : 'Bar swings away', target: 'Bar brushes the hips at extension', joint: 'wr', weight: 1.5,
              cue: 'Keep the bar close: lats tight, sweep it into your hips instead of letting it swing out.',
              drill: 'Hang cleans from mid-thigh focusing on bar contact.',
            }));
          }
        }
        const k = ctx.J[rep.key];
        if (visible(k.sh, k.el)) {
          const elbow = fromVertical(k.sh, k.el);
          out.push(check('elbows', 'Elbows in the catch', elbow, grade(elbow, [55, 120], [40, 130]), {
            display: elbow >= 55 ? 'Elbows high and forward' : 'Elbows low', target: 'Elbows up and forward, bar on the shoulders', joint: 'el', weight: 1.5,
            cue: 'Whip your elbows around and up fast so the bar lands on your shoulders, not your wrists.',
            drill: 'Front rack holds and muscle cleans.',
          }));
        }
        return out;
      },
    },

    // ---------- Motiq 1.0: eight more lifts ----------

    frontsquat: {
      label: 'Front squat',
      icon: '🏋️',
      views: ['side', 'front'],
      signalLabel: 'Knee angle',
      keyLabel: 'Bottom',
      keyIs: 'min',
      target: { value: 90, label: 'Parallel or below, torso upright' },
      tips: 'Film side-on with the whole body and the bar in frame, phone at hip height. Facing the camera checks knee tracking.',
      signal: (j, ctx) => EXERCISES.squat.signal(j, ctx),
      // A back squat's rules with a stricter torso angle: the bar in front of the neck needs you upright.
      evaluate(ctx, rep) {
        const out = EXERCISES.squat.evaluate({ ...ctx, limits: { ...(ctx.limits || {}), squatLean: 30 } }, rep);
        const lean = out.find((c) => c.id === 'lean');
        if (lean) {
          lean.target = '≤ 30° from vertical (the bar sits in front)';
          lean.cue = 'Elbows up and chest tall so the bar stays on your shoulders. If your torso tips forward, the bar rolls off.';
          lean.drill = 'Front-rack holds, paused front squats and upper-back mobility.';
        }
        return out;
      },
      ideal(ctx, j) {
        if (ctx.view === 'front') return frontKneesOverToes(j);
        const f = ctx.facing, L = ctx.L;
        const an = j.an;
        const kn = add(an, dir(38, f), L.shin);
        const hip = add(kn, dir(-100, f), L.thigh);
        const sh = add(hip, dir(22, f), L.torso);
        return withFeet({ an, kn, hip, sh, nose: add(sh, dir(22, f), L.head) }, j, ctx);
      },
    },

    trapbar: {
      label: 'Trap bar deadlift',
      icon: '🏋️',
      views: ['side'],
      signalLabel: 'Hip angle',
      keyLabel: 'Start (handles at the floor)',
      keyIs: 'min',
      target: { value: 80, label: 'Hips and knees bend together' },
      tips: 'Film side-on with the whole body in frame, phone at hip height, about 3 m away.',
      signal: (j) => (visible(j.sh, j.hip, j.kn) ? angle3(j.sh, j.hip, j.kn) : null),
      // Deadlift rules, but a trap bar lets you start more upright and the handles sit at your sides.
      evaluate(ctx, rep) {
        const out = EXERCISES.deadlift.evaluate(ctx, rep).filter((c) => c.id !== 'shoulders');
        const back = out.find((c) => c.id === 'back');
        if (back) {
          back.status = grade(back.value, [28, 72], [18, 80]);
          back.target = '30–70° at the start (more upright than a straight bar)';
          back.cue = back.value < 28 ? 'Hips are too high: sit down a little more so your legs share the work.' : 'Hips are too low: hinge a little more so your hamstrings and glutes help.';
        }
        const bp = out.find((c) => c.id === 'barpath');
        if (bp) {
          bp.label = 'Handles over mid-foot';
          bp.target = 'Handles in line with the middle of your feet';
          bp.cue = 'Stand in the centre of the bar so the handles line up with the middle of your feet, and keep them there.';
          bp.drill = 'Line the handles up with your ankle bones before every rep.';
        }
        return out;
      },
    },

    kbswing: {
      label: 'Kettlebell swing',
      icon: '🔔',
      views: ['side'],
      signalLabel: 'Hip angle',
      keyLabel: 'Bottom of the hinge',
      keyIs: 'min',
      target: { value: 170, label: 'Snap to a full stand at the top' },
      tips: 'Film side-on with the whole body and the bell in frame, phone at hip height.',
      signal: (j) => (visible(j.sh, j.hip, j.kn) ? angle3(j.sh, j.hip, j.kn) : null),
      evaluate(ctx, rep) {
        const k = ctx.J[rep.key];
        const out = [];
        let top = null;
        for (let i = rep.start; i <= rep.end; i++) {
          const j = ctx.J[i];
          if (!visible(j.sh, j.hip, j.kn)) continue;
          const a = angle3(j.sh, j.hip, j.kn);
          if (!top || a > top.a) top = { a, j };
        }
        const lock = top ? top.a : null;
        out.push(check('lockout', 'Hip snap', lock, grade(lock, [165, 185], [155, 185]), {
          display: lock == null ? '—' : `${r0(lock)}° at the top`, target: 'Stand fully tall at the top: hips and knees straight', joint: 'hip', weight: 2,
          cue: 'Snap your hips forward and squeeze your glutes so you finish standing tall, like a standing plank.',
          drill: 'Banded pull-throughs and hip hinge drills.',
        }));
        const knee = visible(k.hip, k.kn, k.an) ? angle3(k.hip, k.kn, k.an) : null;
        out.push(check('hinge', 'Hinge, not squat', knee, grade(knee, [128, 180], [112, 180]), {
          display: knee == null ? '—' : `${r0(knee)}° at the knee at the bottom`, target: 'Soft knees; the hips go back, not down', joint: 'kn', weight: 2,
          cue: 'Push your hips back toward the wall behind you. Your knees bend a little; this isn’t a squat.',
          drill: 'Wall-touch hip hinges and kettlebell Romanian deadlifts.',
        }));
        const torso = fromVertical(k.hip, k.sh);
        out.push(check('back', 'Back angle', torso, grade(torso, [35, 82], [25, 90]), {
          display: `${r0(torso)}° forward at the bottom`, target: 'Chest over the bell: about 40–80° forward', joint: 'sh', weight: 1,
          cue: torso < 35 ? 'Hinge further: chest down over the bell as it passes between your legs.' : 'Don’t let your chest drop below your hips. Stay long through your back.',
          drill: 'Kettlebell deadlifts to learn the bottom position.',
        }));
        if (top) {
          // Most lean-back anywhere in the rep (it peaks just after the hips finish extending).
          let lean = -Infinity;
          for (let i = rep.start; i <= rep.end; i++) {
            const j = ctx.J[i];
            if (visible(j.hip, j.sh)) lean = Math.max(lean, -signedLean(j.hip, j.sh, ctx.facing));
          }
          out.push(check('leanback', 'Finish position', lean, grade(lean, [-9, 10], [-9, 18]), {
            display: lean <= 10 ? 'Standing straight' : `${r0(lean)}° leaning back`, target: 'Stand straight at the top, don’t lean back', joint: 'sh', weight: 1,
            cue: 'Finish tall, not leaning back. Ribs down, glutes tight.',
            drill: 'Plank holds and glute bridges so the hips finish the rep, not the lower back.',
          }));
        }
        return out;
      },
    },

    stepup: {
      label: 'Step-up',
      icon: '🪜',
      views: ['side'],
      signalLabel: 'Front knee angle',
      keyLabel: 'Top (standing on the box)',
      keyIs: 'max',
      target: { value: 170, label: 'Stand all the way up on the box' },
      tips: 'Film side-on with the box, both feet and your head in frame. Film one leg at a time.',
      signal: (j) => (visible(j.hip, j.kn, j.an) ? angle3(j.hip, j.kn, j.an) : null),
      evaluate(ctx, rep) {
        const { L, facing } = ctx;
        const k = ctx.J[rep.key];
        const b = ctx.J[rep.start];
        const out = [];
        const knee = angle3(k.hip, k.kn, k.an);
        const hip = angle3(k.sh, k.hip, k.kn);
        const lock = Math.min(knee, hip);
        out.push(check('lockout', 'Stand tall', lock, grade(lock, [163, 185], [150, 185]), {
          display: `${r0(knee)}° knee · ${r0(hip)}° hip at the top`, target: 'Knee and hip fully straight on the box', joint: 'kn', weight: 2,
          cue: 'Drive all the way up and finish standing tall on the box before stepping down.',
          drill: 'Slow step-ups with a 2-second pause standing on the box.',
        }));
        const lean = fromVertical(b.hip, b.sh);
        out.push(check('lean', 'Torso', lean, grade(lean, [0, 30], [0, 42]), {
          display: `${r0(lean)}° forward at the start`, target: 'Chest tall, slight forward lean (≤ 30°)', joint: 'sh', weight: 1.5,
          cue: 'Keep your chest up and push through the whole front foot instead of folding forward.',
          drill: 'Goblet-hold step-ups to keep the torso tall.',
        }));
        const drift = visible(b.kn, b.ft) ? ((b.kn.x - b.ft.x) * facing) / (L.leg || 1) : null;
        if (drift != null) {
          out.push(check('knee', 'Knee over foot', drift, grade(drift, [-9, 0.12], [-9, 0.2]), {
            display: drift <= 0.12 ? 'Over the foot' : 'Knee far past the toes', target: 'Knee roughly over the front foot', joint: 'kn', weight: 0.5,
            cue: 'Sit the front hip back a little so the knee stays over your foot.',
            drill: 'Lower box step-ups focusing on pushing through the heel.',
          }));
        }
        return out.concat(tempoChecks(ctx, rep, { upOnly: true }));
      },
    },

    pushpress: {
      label: 'Push press',
      icon: '🙌',
      views: ['side'],
      signalLabel: 'Elbow angle',
      keyLabel: 'Lockout',
      keyIs: 'max',
      target: { value: 170, label: 'Short dip, drive, lock out' },
      tips: 'Film side-on with the whole body and the bar overhead in frame.',
      signal: (j) => (visible(j.sh, j.el, j.wr) ? angle3(j.sh, j.el, j.wr) : null),
      // Overhead press rules plus the dip: short, straight down, chest up.
      evaluate(ctx, rep) {
        const out = EXERCISES.ohp.evaluate(ctx, rep).filter((c) => c.id !== 'tempo');
        let low = null;
        for (let i = rep.start; i <= rep.key; i++) {
          const j = ctx.J[i];
          if (!visible(j.hip, j.kn, j.an)) continue;
          const a = angle3(j.hip, j.kn, j.an);
          if (!low || a < low.a) low = { a, j };
        }
        if (low) {
          const dip = 180 - low.a;
          out.push(check('dip', 'Dip depth', dip, dip < 6 ? 'good' : grade(dip, [8, 35], [5, 48]), {
            display: dip < 6 ? 'No dip (that’s a strict press)' : `${r0(dip)}° knee bend`, target: 'A short dip: about 10–30° of knee bend', joint: 'kn', weight: dip < 6 ? 0 : 1.5, info: dip < 6,
            cue: dip > 35 ? 'Make the dip shorter and faster, like a quarter squat. Deep dips leak power.' : 'Use a quick dip and drive with the legs to get the bar moving.',
            drill: 'Dip-and-drive drills with an empty bar, pausing in the dip.',
          }));
          const tilt = fromVertical(low.j.hip, low.j.sh);
          out.push(check('diptorso', 'Torso in the dip', tilt, grade(tilt, [0, 10], [0, 18]), {
            display: `${r0(tilt)}° forward`, target: 'Straight down, torso upright', joint: 'sh', weight: 1,
            cue: 'Dip straight down with your chest up. Leaning forward sends the bar in front of you.',
            drill: 'Dip holds with the bar in the front rack, back against a wall.',
          }));
        }
        return out;
      },
    },

    nordic: {
      label: 'Nordic hamstring curl',
      icon: '🦵',
      views: ['side'],
      signalLabel: 'Knee angle',
      keyLabel: 'Lowest point you controlled',
      keyIs: 'max',
      target: { value: 150, label: 'Lower slowly, hips straight' },
      tips: 'Film side-on with your knees, feet and head in frame. Kneel on a pad with your heels held down.',
      signal: (j) => (visible(j.hip, j.kn, j.an) ? angle3(j.hip, j.kn, j.an) : null),
      evaluate(ctx, rep) {
        const t = ctx.frames;
        const k = ctx.J[rep.key];
        const out = [];
        const range = angle3(k.hip, k.kn, k.an);
        out.push(check('range', 'Range under control', range, grade(range, [148, 185], [125, 185]), {
          display: `${r0(range)}° at the knee`, target: 'Lower as far as you can control (≈ 150°+)', joint: 'kn', weight: 1.5,
          cue: 'Lower a little further each week before you catch yourself. Range comes with strength.',
          drill: 'Band-assisted Nordics, or Nordics to a box in front of you.',
        }));
        const hips = angle3(k.sh, k.hip, k.kn);
        out.push(check('hips', 'Hips straight', hips, grade(hips, [158, 185], [143, 185]), {
          display: hips >= 158 ? 'Straight line from knees to shoulders' : `Hips bent (${r0(hips)}°)`, target: 'Knees, hips and shoulders in one line', joint: 'hip', weight: 2,
          cue: 'Squeeze your glutes and keep a straight line from knees to shoulders. Bending at the hips takes the hamstrings out of it.',
          drill: 'Tall-kneeling glute squeezes and partial-range Nordics with a straight body.',
        }));
        const down = t[rep.key].t - t[rep.start].t;
        out.push(check('tempo', 'Lowering speed', down, grade(down, [2.5, 99], [1.5, 99]), {
          display: `${down.toFixed(1)} s down`, target: 'Take 3 seconds or more to lower', weight: 1,
          cue: 'Fight the fall: lower as slowly as you can. The slow lowering is what builds the hamstrings.',
          drill: 'Three-second Nordic lowers, then push back up with your hands.',
        }));
        return out;
      },
    },

    // ---------- Motiq 1.7: more lifts and sport movements (ideas 19, 20) ----------

    sldl: {
      label: 'Single-leg RDL',
      icon: '🦩',
      views: ['side'],
      signalLabel: 'Hip angle',
      keyLabel: 'Bottom of the hinge',
      keyIs: 'min',
      target: { value: 90, label: 'Hinge on one leg, back leg in line' },
      tips: 'Film side-on from about 3 m, standing leg nearest the phone, phone at hip height.',
      // The standing leg is the one whose ankle stays lowest; the hinge is the torso against that thigh.
      signal: (j) => {
        const st = standLeg(j);
        return st && visible(j.sh, st.hip, st.kn) ? angle3(j.sh, st.hip, st.kn) : null;
      },
      evaluate(ctx, rep) {
        const k = ctx.J[rep.key];
        const st = standLeg(k), fr = st === null ? null : st.other;
        const out = [];
        if (!st) return out;
        const knee = angle3(st.hip, st.kn, st.an);
        out.push(check('knees', 'Soft standing knee', knee, grade(knee, [140, 178], [125, 180]), {
          display: `${r0(knee)}° at the bottom`, target: 'Standing knee slightly bent (≈ 140–170°)', joint: 'kn', weight: 1.5,
          cue: 'Keep a soft bend in the standing knee and push your hips back, rather than squatting down.',
          drill: 'Kickstand RDLs (back toe lightly down) to learn the hinge before going fully single-leg.',
        }));
        const backAngle = 90 - fromVertical(st.hip, k.sh);
        out.push(check('hinge', 'Hinge depth', backAngle, grade(backAngle, [-10, 45], [-10, 60]), {
          display: `${r0(backAngle)}° above horizontal`, target: 'Torso within ≈ 45° of horizontal', joint: 'sh', weight: 1.5,
          cue: 'Hinge further: reach the back heel toward the wall behind you as your chest comes forward.',
          drill: 'Wall single-leg hinge: reach the back heel to touch a wall.',
        }));
        // Back leg in line with the torso: shoulder, hip and back knee make a straight line.
        if (fr && visible(fr.kn)) {
          const line = angle3(k.sh, st.hip, fr.kn);
          out.push(check('line', 'Back leg in line', line, grade(line, [155, 180], [140, 180]), {
            display: line >= 155 ? 'Straight line, head to heel' : 'Back leg dropping', target: 'Back leg rises with the torso as one line', joint: 'hip', weight: 1,
            cue: 'Lift the back leg as your chest drops, like a see-saw, so your body stays one straight line.',
            drill: 'Single-leg RDL with a dowel along your back.',
          }));
        }
        // Balance: how much the standing foot moves during the rep.
        const xs = [];
        for (let i = rep.start; i <= rep.end; i++) {
          const s = standLeg(ctx.J[i]);
          if (s && visible(s.an)) xs.push(s.an.x);
        }
        const wobble = xs.length >= 3 ? (Math.max(...xs) - Math.min(...xs)) / (ctx.L.leg || 1) : null;
        if (wobble != null) {
          out.push(check('balance', 'Balance', wobble, grade(wobble, [0, 0.08], [0, 0.15]), {
            display: wobble <= 0.08 ? 'Steady' : 'Foot shifting', target: 'Standing foot stays planted', joint: 'an', weight: 1,
            cue: 'Grip the floor with the whole foot and move slower; stop each rep before you lose balance.',
            drill: 'Single-leg balance holds, 3 × 30 s each side, then slow RDLs.',
          }));
        }
        return out.concat(tempoChecks(ctx, rep, { minDown: 1 }));
      },
    },

    laterallunge: {
      label: 'Lateral lunge',
      icon: '↔️',
      views: ['front'],
      signalLabel: 'Hip height',
      keyLabel: 'Bottom',
      keyIs: 'min',
      target: { value: null, label: 'Sit into one hip, other leg straight' },
      minRange: 10,
      tips: 'Face the camera from about 3 m, wide stance, whole body in frame. Also works for Cossack squats.',
      signal: (j, ctx) => hipHeight(j, ctx),
      evaluate(ctx, rep) {
        const k = ctx.J[rep.key];
        const out = [];
        const hipMid = mid(k.hip, k.ohip);
        // Working leg: the side the hips moved toward.
        const work = Math.abs(hipMid.x - k.an.x) < Math.abs(hipMid.x - k.oan.x) ? { kn: k.kn, an: k.an, hip: k.hip } : { kn: k.okn, an: k.oan, hip: k.ohip };
        const trail = work.an === k.an ? { kn: k.okn, an: k.oan, hip: k.ohip } : { kn: k.kn, an: k.an, hip: k.hip };
        const standing = percentile(ctx.J.map((jj) => hipHeight(jj, ctx)), 0.9);
        const drop = standing ? (standing - hipHeight(k, ctx)) / 100 : null;
        out.push(check('depth', 'Depth', drop, grade(drop, [0.25, 9], [0.15, 9]), {
          display: drop == null ? '—' : `Hips dropped ${Math.round(drop * 100)}% of leg length`, target: 'Sit down into the working hip', joint: 'hip', weight: 1.5,
          cue: 'Sit your hips back and down over the working leg, keeping that heel flat.',
          drill: 'Goblet lateral lunges to a box, then Cossack squats as mobility improves.',
        }));
        // Knee over the toes: the working knee shouldn't sit inside the line from hip to ankle.
        const inward = ((work.kn.x - work.an.x) * Math.sign(hipMid.x - work.an.x || 1)) / (ctx.L.leg || 1);
        out.push(check('valgus', 'Knee over toes', inward, grade(inward, [-9, 0.06], [-9, 0.12]), {
          display: inward <= 0.06 ? 'Knee tracks over the toes' : 'Knee caving in', target: 'Working knee stays over the foot', joint: 'kn', weight: 2,
          cue: 'Push the working knee out over your little toes as you sit down.',
          drill: 'Mini-band lateral lunges and lateral band walks.',
        }));
        const legLen = Math.hypot(trail.hip.x - trail.an.x, trail.hip.y - trail.an.y);
        const straight = legLen / ((ctx.L.leg || 1) * 0.98);
        out.push(check('trail', 'Trailing leg straight', straight, grade(straight, [0.9, 9], [0.82, 9]), {
          display: straight >= 0.9 ? 'Straight' : 'Bending', target: 'The other leg stays long and straight', joint: 'kn', weight: 1,
          cue: 'Keep the other leg long: you should feel a stretch on the inside of that thigh.',
          drill: 'Adductor rock-backs and side-lying adductor raises.',
        }));
        const tilt = fromVertical(hipMid, mid(k.sh, k.osh));
        out.push(check('torso', 'Chest up', tilt, grade(tilt, [0, 30], [0, 42]), {
          display: `${r0(tilt)}° lean`, target: 'Chest stays up, ≤ 30° from vertical', joint: 'sh', weight: 1,
          cue: 'Keep your chest up and proud; reach your arms forward to counterbalance.',
          drill: 'Lateral lunges holding a plate out in front.',
        }));
        return out;
      },
    },

    pistol: {
      label: 'Single-leg squat',
      icon: '🦵',
      views: ['front', 'side'],
      signalLabel: 'Hip height',
      keyLabel: 'Bottom',
      keyIs: 'min',
      target: { value: 90, label: 'Controlled single-leg squat' },
      minRange: 12,
      tips: 'Face the camera for knee control (pistol, skater squat, step-down). Film side-on to check depth.',
      signal: (j, ctx) => {
        if (ctx && ctx.view !== 'side') return hipHeight(j, ctx);
        const st = standLeg(j);
        return st && visible(st.hip, st.kn, st.an) ? angle3(st.hip, st.kn, st.an) : null;
      },
      evaluate(ctx, rep) {
        const k = ctx.J[rep.key];
        const st = standLeg(k);
        const out = [];
        if (!st) return out;
        if (ctx.view === 'side') {
          const knee = angle3(st.hip, st.kn, st.an);
          out.push(check('depth', 'Depth', knee, grade(knee, [0, 100], [0, 120]), {
            display: `${r0(knee)}° knee bend`, target: 'Knee ≈ 90° or deeper', joint: 'kn', weight: 1.5,
            cue: 'Go a little deeper each week: sit back and down under control.',
            drill: 'Box pistols to a lower box over time.',
          }));
          const lean = fromVertical(st.hip, k.sh);
          out.push(check('lean', 'Torso angle', lean, grade(lean, [0, 50], [0, 60]), {
            display: `${r0(lean)}° lean`, target: '≤ 50° from vertical', joint: 'sh', weight: 1,
            cue: 'Reach your arms forward and keep your chest up as you sit.',
            drill: 'Counterbalanced pistols holding a light plate.',
          }));
        } else {
          // Knee control: the standing knee drifting inside the hip-ankle line.
          const t = (st.kn.y - st.hip.y) / ((st.an.y - st.hip.y) || 1e-6);
          const lineX = st.hip.x + (st.an.x - st.hip.x) * t;
          const midX = mid(k.hip, k.ohip).x;
          const inward = ((st.kn.x - lineX) * Math.sign(midX - st.an.x || 1)) / (ctx.L.leg || 1);
          out.push(check('valgus', 'Knee control', inward, grade(inward, [-9, 0.05], [-9, 0.1]), {
            display: inward <= 0.05 ? 'Knee over the foot' : 'Knee caving in', target: 'Knee stays over the second toe', joint: 'kn', weight: 2.5,
            cue: 'Keep the knee pointing over your second toe all the way down; slow down if it starts to cave.',
            drill: 'Step-downs from a low box with a mini band, and side-lying hip raises.',
          }));
          const drop = Math.abs(k.hip.y - k.ohip.y) / (Math.abs(k.hip.x - k.ohip.x) || 1e-6);
          const deg0 = (Math.atan(drop) * 180) / Math.PI;
          out.push(check('hipdrop', 'Level hips', deg0, grade(deg0, [0, 8], [0, 14]), {
            display: `${r0(deg0)}° tilt`, target: 'Hips stay level', joint: 'hip', weight: 1.5,
            cue: 'Keep both hips level: squeeze the glute of the standing leg.',
            drill: 'Single-leg glute bridges and side planks.',
          }));
        }
        return out.concat(tempoChecks(ctx, rep, { minDown: 1 }));
      },
    },

    jumpsquat: {
      label: 'Jump squat',
      icon: '⏫',
      views: ['side', 'front'],
      signalLabel: 'Hip height',
      keyLabel: 'Top of the jump',
      keyIs: 'max',
      target: null,
      minRange: 8,
      tips: 'Film side-on from about 3 m with room above your head, or face the camera to check knees on landing.',
      // Height of the hips in the picture (they leave the ground with the feet, so not measured from the ankles).
      signal: (j, ctx) => {
        const h = visible(j.ohip) && visible(j.hip) ? mid(j.hip, j.ohip) : visible(j.hip) ? j.hip : null;
        return h && ctx ? (-100 * h.y) / (ctx.L.leg || 1) : null;
      },
      evaluate(ctx, rep) {
        const out = [];
        // Takeoff extension: hip and knee angles at the highest point (side view).
        const k = ctx.J[rep.key];
        if (ctx.view === 'side') {
          if (visible(k.sh, k.hip, k.kn, k.an)) {
            const ext = Math.min(angle3(k.sh, k.hip, k.kn), angle3(k.hip, k.kn, k.an));
            out.push(check('extension', 'Full extension', ext, grade(ext, [165, 180], [152, 180]), {
              display: `${r0(ext)}° at takeoff`, target: 'Hips and knees fully straight as you leave the ground', joint: 'hip', weight: 1.5,
              cue: 'Drive all the way through: straighten hips, knees and ankles together as you jump.',
              drill: 'Squat jumps with a pause at the bottom, then jump and reach.',
            }));
          }
        }
        // Landing after the jump: the deepest point before the next takeoff.
        let land = null;
        for (let i = rep.key; i <= rep.end; i++) {
          const h = hipHeight(ctx.J[i], ctx);
          if (h != null && (!land || h < land.h)) land = { h, i };
        }
        if (land) {
          const L = ctx.J[land.i];
          const standing = percentile(ctx.J.map((jj) => hipHeight(jj, ctx)), 0.6);
          const sink = standing ? (standing - land.h) / 100 : null;
          out.push(check('soft', 'Soft landing', sink, grade(sink, [0.15, 9], [0.08, 9]), {
            display: sink == null ? '—' : `Hips sank ${Math.round(sink * 100)}% of leg length`, target: 'Land softly, bending hips and knees', joint: 'kn', weight: 1.5,
            cue: 'Land quietly and sink into the next rep instead of landing stiff.',
            drill: 'Snap-downs and drop landings.',
          }));
          if (ctx.view !== 'side') {
            const kneeW = Math.abs(L.kn.x - L.okn.x), ankleW = Math.abs(L.an.x - L.oan.x);
            const ratio = ankleW ? kneeW / ankleW : null;
            out.push(check('valgus', 'Knees on landing', ratio, grade(ratio, [0.85, 9], [0.7, 9]), {
              display: ratio == null ? '—' : ratio >= 0.85 ? 'Knees over toes' : 'Knees caving in', target: 'Knees at least as wide as the feet', joint: 'kn', weight: 2.5,
              cue: 'Land with your knees pushed out over your toes.',
              drill: 'Mini-band squat jumps at low height.',
            }));
          }
        }
        return out;
      },
    },

    snatch: {
      label: 'Snatch',
      icon: '🏋️',
      views: ['side'],
      signalLabel: 'Bar (hand) height',
      keyLabel: 'Catch overhead',
      keyIs: 'max',
      target: null,
      tips: 'Film side-on from about 4 m, whole body and the bar (or dumbbell) in frame up to the catch overhead. Works for hang, power and dumbbell snatches.',
      signal: (j, ctx) => (ctx && visible(j.wr, j.an) ? (100 * (j.an.y - j.wr.y)) / (ctx.L.leg || 1) : null),
      evaluate(ctx, rep) {
        const out = [];
        let best = null;
        for (let i = rep.start; i <= rep.key; i++) {
          const j = ctx.J[i];
          if (!visible(j.sh, j.hip, j.kn) || !visible(j.wr) || j.wr.y < j.sh.y) continue; // before the bar passes the shoulders
          const a = angle3(j.sh, j.hip, j.kn);
          if (!best || a > best.a) best = { a, i };
        }
        if (best) {
          out.push(check('extension', 'Full extension', best.a, grade(best.a, [168, 180], [155, 180]), {
            display: `${r0(best.a)}° at the top of the pull`, target: 'Hips fully open before you pull under', joint: 'hip', weight: 2,
            cue: 'Finish the pull with your hips fully open, then pull yourself under the bar.',
            drill: 'Snatch pulls and high-hang snatches.',
          }));
          const j = ctx.J[best.i];
          const away = visible(j.wr, j.hip) ? Math.abs(j.wr.x - j.hip.x) / (ctx.L.leg || 1) : null;
          if (away != null) {
            out.push(check('barclose', 'Bar close', away, grade(away, [0, 0.12], [0, 0.2]), {
              display: away <= 0.12 ? 'Bar stays close' : 'Bar swings away', target: 'Bar brushes the hips at extension', joint: 'wr', weight: 1.5,
              cue: 'Keep the bar close to your body; think “bar to hips, then up”.',
              drill: 'Hang snatch from the hip with a pause.',
            }));
          }
        }
        const k = ctx.J[rep.key];
        if (visible(k.sh, k.el, k.wr)) {
          const lock = angle3(k.sh, k.el, k.wr);
          out.push(check('lockout', 'Locked out overhead', lock, grade(lock, [160, 180], [145, 180]), {
            display: `${r0(lock)}° at the elbow`, target: 'Arms straight in the catch', joint: 'el', weight: 1.5,
            cue: 'Punch up into the bar and lock your elbows the moment you catch it.',
            drill: 'Overhead squat holds and snatch balance with a light bar.',
          }));
          const midfoot = visible(k.he, k.ft) ? mid(k.he, k.ft) : k.an;
          const over = (Math.abs(k.wr.x - midfoot.x)) / (ctx.L.leg || 1);
          out.push(check('stack', 'Bar over the feet', over, grade(over, [0, 0.12], [0, 0.22]), {
            display: over <= 0.12 ? 'Stacked over mid-foot' : 'Bar in front or behind', target: 'Bar ends over the middle of the feet', joint: 'wr', weight: 1.5,
            cue: 'Catch the bar over the middle of your feet, with your head through the window.',
            drill: 'Snatch balance and overhead holds.',
          }));
        }
        return out;
      },
    },

    goodmorning: {
      label: 'Good morning',
      icon: '🌅',
      views: ['side'],
      signalLabel: 'Hip angle',
      keyLabel: 'Bottom of the hinge',
      keyIs: 'min',
      target: { value: 90, label: 'Hinge with soft knees, flat back' },
      tips: 'Film side-on, whole body in frame, phone at hip height, about 3 m away. Also works for back extensions held upright.',
      signal: (j) => (visible(j.sh, j.hip, j.kn) ? angle3(j.sh, j.hip, j.kn) : null),
      evaluate(ctx, rep) {
        const k = ctx.J[rep.key];
        const top = ctx.J[rep.end] || ctx.J[rep.start];
        const out = [];
        const knee = angle3(k.hip, k.kn, k.an);
        out.push(check('knees', 'Soft, fixed knees', knee, grade(knee, [145, 180], [130, 180]), {
          display: `${r0(knee)}° at the bottom`, target: 'Knees slightly bent and staying put', joint: 'kn', weight: 1.5,
          cue: 'Keep a soft, fixed knee and push your hips straight back.',
          drill: 'Dowel hip hinges.',
        }));
        const backAngle = 90 - fromVertical(k.hip, k.sh);
        out.push(check('hinge', 'Hinge depth', backAngle, grade(backAngle, [-5, 40], [-5, 55]), {
          display: `${r0(backAngle)}° above horizontal`, target: 'Torso close to parallel at the bottom', joint: 'sh', weight: 1.5,
          cue: 'Push your hips further back until your torso is close to parallel, then stand up through the hips.',
          drill: 'Banded good mornings.',
        }));
        const hipAtTop = top ? angle3(top.sh, top.hip, top.kn) : null;
        out.push(check('lockout', 'Lockout', hipAtTop, grade(hipAtTop, [165, 180], [155, 180]), {
          display: hipAtTop == null ? '—' : `${r0(hipAtTop)}° at the top`, target: 'Stand tall at the top', joint: 'hip',
          cue: 'Squeeze your glutes to finish tall at the top of each rep.',
          drill: 'Glute bridges.',
        }));
        return out.concat(tempoChecks(ctx, rep, { minDown: 1.2 }));
      },
    },

    carry: {
      label: 'Loaded carry',
      icon: '🧳',
      views: ['side', 'front'],
      signalLabel: 'Trunk lean',
      keyLabel: 'Middle of the carry',
      keyIs: 'min',
      target: null,
      custom: 'carry',
      tips: 'Walk past the phone side-on (posture), or toward it (shoulders level for suitcase and farmer carries). Whole body in frame.',
      signal: (j, ctx) => (ctx && ctx.view === 'front' ? (visible(j.sh, j.osh) ? (Math.atan2(j.sh.y - j.osh.y, Math.abs(j.sh.x - j.osh.x) || 1e-6) * 180) / Math.PI : null) : visible(j.hip, j.sh) ? fromVertical(j.hip, j.sh) : null),
    },

    throw: {
      label: 'Rotational throw',
      icon: '🌀',
      views: ['front'],
      signalLabel: 'Shoulder turn',
      keyLabel: 'Release',
      keyIs: 'max',
      target: null,
      custom: 'throw',
      tips: 'Face the camera from about 4 m with the whole body in frame (you throw across the picture). Works for med ball rotational throws, scoop tosses and any rotational throw or swing.',
      signal: (j) => (visible(j.sh, j.osh) ? Math.abs(j.sh.x - j.osh.x) : null),
    },

    plank: {
      label: 'Plank',
      icon: '🧱',
      views: ['side'],
      signalLabel: 'Body line',
      keyLabel: 'Middle of the hold',
      keyIs: 'min',
      target: null,
      custom: 'hold',
      tips: 'Film side-on from about 2 m with your whole body in frame, phone at floor to knee height. Hold for 20–60 seconds.',
      signal: (j) => (visible(j.sh, j.hip, j.an) ? angle3(j.sh, j.hip, j.an) : null),
    },

    lateralbound: {
      label: 'Lateral bound landing',
      icon: '↔️',
      views: ['front'],
      signalLabel: 'Hip height',
      keyLabel: 'Landing (deepest point)',
      keyIs: 'min',
      target: null,
      tips: 'Face the camera from about 4 m. Bound side to side and stick each landing for 1–2 seconds. Do 4–6 bounds.',
      signal: (j, ctx) => hipHeight(j, ctx),
      evaluate(ctx, rep) {
        const k = ctx.J[rep.key];
        const L = ctx.L;
        const out = [];
        // Knee drifting toward the middle compared with the ankle under it, worst leg.
        const cx = (k.hip.x + k.ohip.x) / 2;
        const inward = (kn, an) => (Math.abs(an.x - cx) - Math.abs(kn.x - cx)) / (L.leg || 1);
        const cave = Math.max(inward(k.kn, k.an), inward(k.okn, k.oan));
        out.push(check('knee', 'Knee over foot', cave, grade(cave, [-9, 0.04], [-9, 0.08]), {
          display: cave <= 0.04 ? 'Knee stays over the foot' : 'Knee caves inward on landing', target: 'Landing knee stays over the middle of the foot', joint: 'kn', weight: 3,
          cue: 'Land with your knee pushed out over your toes, hip back, like a skater.',
          drill: 'Lateral bound and stick drills with a mini band, single-leg glute work. Knee valgus on landing is a key knee-injury risk.',
        }));
        const trunk = fromVertical(mid(k.hip, k.ohip), mid(k.sh, k.osh));
        out.push(check('trunk', 'Trunk control', trunk, grade(trunk, [0, 9], [0, 16]), {
          display: trunk <= 9 ? 'Upright over the hip' : `${r0(trunk)}° side lean`, target: 'Chest stays over the landing hip', joint: 'sh', weight: 1.5,
          cue: 'Keep your chest over your landing leg. Don’t let your upper body fall to the side.',
          drill: 'Side planks and single-leg balance holds with a reach.',
        }));
        const standing = percentile(ctx.J.map((jj) => hipHeight(jj, ctx)), 0.9);
        const drop = standing ? (standing - hipHeight(k, ctx)) / 100 : null;
        out.push(check('soft', 'Absorb the landing', drop, grade(drop, [0.14, 9], [0.07, 9]), {
          display: drop == null ? '—' : `Hips dropped ${Math.round(drop * 100)}% of leg length`, target: 'Sink into the hip and knee to absorb it', joint: 'kn', weight: 1.5,
          cue: 'Land softly and sink into your hip, then hold it still.',
          drill: 'Snap-downs and lateral hop-and-stick.',
        }));
        return out;
      },
    },

    sprintstart: {
      label: 'Sprint start (acceleration)',
      icon: '💨',
      views: ['side'],
      signalLabel: 'Torso lean',
      keyLabel: 'First steps',
      keyIs: 'min',
      custom: 'sprintstart',
      target: null,
      tips: 'Film side-on from 8–10 m away so the start and the first 5 steps are in frame. Phone at hip height, still.',
      signal: (j) => (visible(j.hip, j.sh) ? fromVertical(j.hip, j.sh) : null),
    },

    cut: {
      label: 'Cutting test (change of direction)',
      icon: '↪️',
      views: ['front'],
      signalLabel: 'Hip height',
      keyLabel: 'Plant',
      keyIs: 'min',
      custom: 'cut',
      target: null,
      tips: 'Run toward the camera, plant and cut 45° to one side, then repeat to the other side. Film from the front, whole body in frame.',
      signal: (j, ctx) => hipHeight(j, ctx),
    },

    running: {
      label: 'Running form',
      icon: '🏃',
      views: ['side'],
      signalLabel: 'Knee angle',
      keyLabel: 'Foot strike',
      keyIs: 'min',
      gait: true,
      target: null,
      tips: 'Film side-on on a treadmill (or with someone panning) for at least 10 seconds, whole body in frame.',
      signal: (j) => (visible(j.hip, j.kn, j.an) ? angle3(j.hip, j.kn, j.an) : null),
      ideal(ctx, j) {
        const f = ctx.facing, L = ctx.L;
        const hip = j.hip;
        const kn = add(hip, dir(165, f), L.thigh);
        const an = add(kn, dir(185, f), L.shin);
        const sh = add(hip, dir(7, f), L.torso);
        const out = { hip, kn, an, sh, nose: add(sh, dir(7, f), L.head) };
        out.he = { x: an.x - f * L.heelAnkle * 0.5, y: an.y + L.heelAnkle * 0.8, v: 1 };
        out.ft = { x: an.x + f * L.foot * 0.8, y: an.y + L.heelAnkle * 0.9, v: 1 };
        return out;
      },
    },
  };

  function lungeLegs(j, ctx) {
    const a = { hip: j.hip, kn: j.kn, an: j.an, ft: j.ft, he: j.he };
    const b = { hip: j.ohip, kn: j.okn, an: j.oan, ft: j.oft, he: j.ohe };
    if (ctx.view === 'front') {
      const ka = angle3(a.hip, a.kn, a.an), kb = angle3(b.hip, b.kn, b.an);
      return ka <= kb ? { f: a, b } : { f: b, b: a };
    }
    // Side view: the front leg's ankle is further ahead in the facing direction.
    return (a.an.x - b.an.x) * ctx.facing >= 0 ? { f: a, b } : { f: b, b: a };
  }

  function withFeet(pose, j, ctx) {
    if (visible(j.he, j.ft) && pose.an) {
      pose.he = { x: pose.an.x + (j.he.x - j.an.x), y: pose.an.y + (j.he.y - j.an.y), v: 1 };
      pose.ft = { x: pose.an.x + (j.ft.x - j.an.x), y: pose.an.y + (j.ft.y - j.an.y), v: 1 };
    }
    return pose;
  }

  // Front view target: same pose, knees moved out over the toes.
  function frontKneesOverToes(j) {
    const out = {};
    for (const k of ['sh', 'osh', 'hip', 'ohip', 'an', 'oan', 'ft', 'oft', 'he', 'ohe', 'nose']) if (j[k]) out[k] = j[k];
    out.kn = { x: j.ft ? j.ft.x : j.an.x, y: j.kn.y, v: 1 };
    out.okn = { x: j.oft ? j.oft.x : j.oan.x, y: j.okn.y, v: 1 };
    return out;
  }

  function tempoChecks(ctx, rep, { minDown = 0, upOnly = false } = {}) {
    const t = ctx.frames;
    const down = t[rep.key].t - t[rep.start].t;
    const up = t[rep.end].t - t[rep.key].t;
    const out = [];
    const tempo = check('tempo', 'Tempo', upOnly ? up : down, 'good', {
      display: upOnly ? `${up.toFixed(1)} s up` : `${down.toFixed(1)} s down · ${up.toFixed(1)} s up`, target: minDown ? `Controlled lowering (≥ ${minDown} s)` : 'Smooth and controlled', weight: 0.5,
      cue: 'Slow down the lowering phase. Control it instead of dropping into the bottom.',
      drill: 'Tempo reps: 3 seconds down, 1 second pause, then drive up.',
    });
    if (minDown && !upOnly && down < minDown * 0.6) tempo.status = 'warn';
    out.push(tempo);
    return out;
  }

  // ---------- rep speed ----------

  // Point whose travel best tracks the bar/body for each lift.
  // RDLs move the hips back more than down, so the bar (wrists) shows the lift's speed better.
  const VELOCITY_POINT = { squat: 'hip', deadlift: 'hip', rdl: 'wr', lunge: 'hip', bss: 'hip', bench: 'wr', pushup: 'sh', ohp: 'wr', row: 'wr', pullup: 'sh', hipthrust: 'hip', frontsquat: 'hip', trapbar: 'hip', stepup: 'hip', pushpress: 'wr' };

  /*
   * Concentric speed per rep (body-lengths per second from the tracked point), and speed loss
   * from the fastest rep to the last one: a fatigue signal (velocity-based training uses
   * ~20–25% loss as a sensible place to end a set).
   */
  function velocityCheck(exercise, ctx, reps) {
    const key = VELOCITY_POINT[exercise];
    if (!key) return null;
    const up = exercise === 'ohp' ? (r) => [r.start, r.key] : (r) => [r.key, r.end];
    // Real rep speed (idea 3): average speed over the middle 80% of the lifting phase (10% to 90% of
    // the travel), so where the rep's ends happen to land doesn't change the number.
    for (const r of reps) {
      const [a, b] = up(r);
      const ys = [];
      for (let i = a; i <= b; i++) {
        const p = ctx.J[i][key];
        ys.push(p && p.v >= VIS_MIN ? { y: p.y, t: ctx.frames[i].t } : null);
      }
      const ok = ys.filter(Boolean);
      if (ok.length < 3) {
        r.velocity = null;
        continue;
      }
      const y0 = ok[0].y, y1 = ok[ok.length - 1].y, travel = y1 - y0;
      const at = (frac) => {
        const target = y0 + travel * frac;
        for (let i = 1; i < ok.length; i++) {
          const p = ok[i - 1], q = ok[i];
          if ((q.y - target) * (p.y - target) <= 0 && q.y !== p.y) return p.t + ((target - p.y) / (q.y - p.y)) * (q.t - p.t);
        }
        return null;
      };
      const t10 = at(0.1), t90 = at(0.9);
      r.velocity = t10 != null && t90 != null && t90 > t10 ? (Math.abs(travel) * 0.8) / (ctx.L.leg || 1) / (t90 - t10) : null;
    }
    if (reps.length < 2) return null;
    const v = reps.map((r) => r.velocity).filter((x) => x != null);
    if (v.length < 2) return null;
    const best = Math.max(...v);
    const last = reps[reps.length - 1].velocity;
    let loss = best && last != null ? Math.max(0, (best - last) / best) : 0;
    // Only flag slowing that's bigger than the set's rep-to-rep wobble.
    const steps = v.slice(1).map((x, i) => Math.abs(x - v[i]) / best);
    const wobble = median(steps) || 0;
    if (loss <= wobble * 1.5) loss = Math.min(loss, 0.05);
    return check('velocity', 'Rep speed', loss, grade(loss, [0, 0.25], [0, 0.4]), {
      display: loss < 0.05 ? 'Consistent speed' : `${Math.round(loss * 100)}% slower by the last rep`,
      target: 'Speed loss under ~25% keeps reps crisp', weight: 0.5, reps: reps.length, off: 0,
      cue: 'Your reps slowed a lot by the end of the set, a sign you were close to failure. For strength and power, end the set when reps slow noticeably.',
      drill: 'Cluster sets (short rests within the set) or fewer reps per set at the same weight.',
      series: reps.map((r) => r.velocity),
    });
  }

  // ---------- running (gait) ----------

  // Local maxima of y (lowest on screen) with a minimum spacing, i.e. foot contacts.
  // One foot lands once per stride (two steps), so contacts of the same foot are at least ~0.4 s apart
  // even when sprinting; the prominence grows with the foot's own rise so jitter can't add contacts (idea 4).
  function footContacts(ys, times, minGap = 0.4, prominence = 0.012) {
    const s = smooth(ys, 1);
    const lo = percentile(s, 0.05), hi = percentile(s, 0.95);
    if (lo != null && hi != null) prominence = Math.max(prominence, (hi - lo) * 0.25);
    const peaks = [];
    for (let i = 1; i < s.length - 1; i++) {
      if (s[i] == null || s[i - 1] == null || s[i + 1] == null) continue;
      if (!(s[i] >= s[i - 1] && s[i] > s[i + 1])) continue;
      const win = s.slice(Math.max(0, i - 6), i + 7).filter((v) => v != null);
      if (s[i] - Math.min(...win) < prominence) continue;
      if (peaks.length && times[i] - times[peaks[peaks.length - 1]] < minGap) {
        if (s[i] > s[peaks[peaks.length - 1]]) peaks[peaks.length - 1] = i;
        continue;
      }
      peaks.push(i);
    }
    // The lowest point is mid-stance; initial contact is when the foot first gets near the ground.
    return peaks.map((i) => {
      const floor = s[i];
      const lo = Math.min(...s.slice(Math.max(0, i - 8), i + 1).filter((v) => v != null));
      const near = floor - (floor - lo) * 0.12;
      let k = i;
      while (k > 0 && s[k - 1] != null && s[k - 1] >= near && times[i] - times[k - 1] < 0.45) k--;
      return k;
    });
  }

  function analyzeGait(ctx) {
    const { J, frames, L, facing } = ctx;
    const times = frames.map((f) => f.t);
    const near = footContacts(J.map((j) => (visible(j.an) ? j.an.y : null)), times);
    const far = footContacts(J.map((j) => (visible(j.oan) ? j.oan.y : null)), times);
    const steps = [...near, ...far].sort((a, b) => a - b);
    const checks = [];
    const suggestions = [];
    let cadence = null;
    if (steps.length >= 4) {
      const span = times[steps[steps.length - 1]] - times[steps[0]];
      cadence = span > 0 ? ((steps.length - 1) / span) * 60 : null;
    }
    checks.push(check('cadence', 'Cadence', cadence, grade(cadence, [165, 195], [155, 205]), {
      display: cadence == null ? 'Not enough steps' : `${Math.round(cadence)} steps/min`, target: '≈ 165–185 steps/min (varies with speed)', weight: 1.5,
      cue: 'Take shorter, quicker steps. Try raising your cadence 5% (a metronome app helps).',
      drill: 'Strides with a metronome at your cadence +5%, and quick-feet drills (A-skips).',
    }));
    const per = near.map((i) => {
      const j = J[i];
      return {
        i,
        overstride: ((j.an.x - j.hip.x) * facing) / (L.leg || 1),
        knee: angle3(j.hip, j.kn, j.an),
        strike: visible(j.he, j.ft) ? (j.he.y - j.ft.y) / (L.foot || 1) : null,
      };
    });
    const over = median(per.map((p) => p.overstride));
    checks.push(check('overstride', 'Foot lands under hips', over, grade(over, [-9, 0.22], [-9, 0.32]), {
      display: over == null ? '—' : over <= 0.22 ? 'Close to under the hips' : 'Reaching out in front (overstriding)', target: 'Foot lands close to under your hips', joint: 'an', weight: 2,
      cue: 'Land with your foot under your hips rather than reaching forward. Think “quick feet, push back”.',
      drill: 'Wall drills, A-skips and running with a slightly higher cadence.',
    }));
    const knee = median(per.map((p) => p.knee));
    checks.push(check('kneeflex', 'Knee bend at landing', knee, grade(knee, [140, 170], [130, 175]), {
      display: knee == null ? '—' : `${r0(knee)}°${knee > 170 ? ' (straight)' : ''}`, target: 'Slightly bent (≈ 150–170°)', joint: 'kn',
      cue: 'Land with a soft, slightly bent knee to absorb impact.',
      drill: 'Single-leg hops and pogo jumps for springy, soft landings.',
    }));
    const lean = median(J.map((j) => (visible(j.hip, j.sh) ? signedLean(j.hip, j.sh, facing) : null)));
    checks.push(check('lean', 'Forward lean', lean, grade(lean, [2, 13], [-2, 18]), {
      display: lean == null ? '—' : lean < 0 ? `${r0(-lean)}° leaning back` : `${r0(lean)}° forward`, target: 'Slight forward lean from the ankles (≈ 5–10°)', joint: 'sh',
      cue: lean != null && lean < 2 ? 'Lean slightly forward from your ankles (not your waist), as if falling into each step.' : 'You’re bending at the waist. Stand tall and lean from the ankles instead.',
      drill: 'Falling starts and hill strides to feel a whole-body lean.',
    }));
    // Bounce per step (idea 4): the hip's rise and fall between one foot strike and the next, so a
    // tilted camera or running toward it doesn't count as bounce.
    const hipY = J.map((j) => (visible(j.hip) ? j.hip.y : null));
    const perStep = [];
    for (let k = 1; k < steps.length; k++) {
      const seg = hipY.slice(steps[k - 1], steps[k] + 1).filter((v) => v != null);
      if (seg.length >= 3) perStep.push(Math.max(...seg) - Math.min(...seg));
    }
    const bounce = perStep.length >= 2 ? median(perStep) / (L.leg || 1) : hipY.some((v) => v != null) ? (percentile(hipY, 0.95) - percentile(hipY, 0.05)) / (L.leg || 1) : null;
    checks.push(check('bounce', 'Vertical bounce', bounce, grade(bounce, [0, 0.11], [0, 0.15]), {
      display: bounce == null ? '—' : `${pct(bounce)}% of leg length`, target: '≤ 11% of leg length', joint: 'hip',
      cue: 'Direct your energy forward, not up. Run “low and smooth” with quicker steps.',
      drill: 'Cadence work and running with a light focus on keeping your head level.',
    }));
    const strike = median(per.map((p) => p.strike));
    if (strike != null) {
      const type = strike > 0.12 ? 'Heel' : strike < -0.12 ? 'Forefoot' : 'Mid-foot';
      checks.push(check('strike', 'Foot strike', strike, 'good', {
        display: type, target: 'Any strike is OK if the foot lands under the hips', weight: 0, info: true,
      }));
    }
    const arm = median(J.map((j) => (visible(j.sh, j.el, j.wr) ? angle3(j.sh, j.el, j.wr) : null)));
    if (arm != null) {
      checks.push(check('arms', 'Arm carriage', arm, grade(arm, [60, 115], [50, 130]), {
        display: `${r0(arm)}° elbow bend`, target: 'Elbows bent ≈ 90°', joint: 'el', weight: 0.5,
        cue: 'Keep your elbows bent around 90° and swing from the shoulders, front to back.',
        drill: 'Seated arm-swing drill, 3 × 30 s.',
      }));
    }
    // Key frame: the near-foot contact with the worst overstride.
    const worst = per.length ? per.reduce((a, b) => (b.overstride > a.overstride ? b : a)) : null;
    return { checks, contacts: { near, far }, cadence, keyIndex: worst ? worst.i : Math.floor(J.length / 2), suggestions };
  }

  // ---------- cleaning the tracked joints (ideas 1, 2, 9) ----------

  // Left/right landmark pairs, grouped: the tracker sometimes swaps a whole group for a frame or two.
  const SWAP_GROUPS = [
    [[25, 26], [27, 28], [29, 30], [31, 32]], // legs
    [[13, 14], [15, 16]], // arms
    [[11, 12], [23, 24]], // shoulders and hips
  ];

  /*
   * repairSwaps(frames) -> frames
   * Where a group's left and right points sit closer to the other side's predicted position than to
   * their own, the tracker swapped them: swap them back. Prediction is each point's last position
   * plus its last movement, so legs crossing during a stride stay right.
   */
  function repairSwaps(frames) {
    const out = frames.map((f) => ({ ...f, lm: f.lm.map((p) => p.slice()) }));
    const d2 = (a, b) => (a && b ? (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 : 0);
    let swaps = 0;
    for (let i = 1; i < out.length; i++) {
      const cur = out[i].lm, prev = out[i - 1].lm, prev2 = i > 1 ? out[i - 2].lm : prev;
      const pred = (k) => (prev[k] && prev2[k] ? [prev[k][0] * 2 - prev2[k][0], prev[k][1] * 2 - prev2[k][1]] : prev[k]);
      for (const group of SWAP_GROUPS) {
        let keep = 0, flip = 0;
        for (const [a, b] of group) {
          keep += d2(cur[a], pred(a)) + d2(cur[b], pred(b));
          flip += d2(cur[a], pred(b)) + d2(cur[b], pred(a));
        }
        // Only clear swaps: the flipped match is much better and the points moved a real distance.
        if (flip < keep * 0.35 && keep > 0.0004) {
          for (const [a, b] of group) [cur[a], cur[b]] = [cur[b], cur[a]];
          swaps++;
        }
      }
    }
    out.swaps = swaps;
    return out;
  }

  /*
   * smoothFrames(frames) -> frames
   * Steady joints (idea 1): each point's path is cleaned of one-frame spikes (median of 5) and then
   * smoothed over about ±50 ms (Gaussian, so fast movements keep their shape). Points the camera
   * couldn't see are skipped and filled from their neighbours.
   */
  function smoothFrames(frames, { sigma = 0.03 } = {}) {
    const n = frames.length;
    if (n < 5) return frames;
    const out = frames.map((f) => ({ ...f, lm: f.lm.map((p) => p.slice()) }));
    const T = frames.map((f) => f.t);
    for (let k = 0; k < 33; k++) {
      for (const c of [0, 1]) {
        const raw = frames.map((f) => (f.lm[k] && (f.lm[k][3] ?? 1) >= 0.2 ? f.lm[k][c] : null));
        // Median over ±40 ms (3 frames at 30 fps, 5 at 60) against single-frame spikes.
        const med = raw.map((v, i) => {
          if (v == null) return null;
          const w = [v];
          for (let j = i - 1; j >= 0 && T[i] - T[j] <= 0.04; j--) if (raw[j] != null) w.push(raw[j]);
          for (let j = i + 1; j < n && T[j] - T[i] <= 0.04; j++) if (raw[j] != null) w.push(raw[j]);
          w.sort((a, b) => a - b);
          return w[Math.floor((w.length - 1) / 2)];
        });
        for (let i = 0; i < n; i++) {
          if (med[i] == null) continue;
          let s = 0, ws = 0;
          for (let j = i; j >= 0 && T[i] - T[j] <= sigma * 2.5; j--) if (med[j] != null) (ws += Math.exp(-(((T[i] - T[j]) / sigma) ** 2) / 2)), (s += med[j] * Math.exp(-(((T[i] - T[j]) / sigma) ** 2) / 2));
          for (let j = i + 1; j < n && T[j] - T[i] <= sigma * 2.5; j++) if (med[j] != null) (ws += Math.exp(-(((T[j] - T[i]) / sigma) ** 2) / 2)), (s += med[j] * Math.exp(-(((T[j] - T[i]) / sigma) ** 2) / 2));
          out[i].lm[k][c] = +(s / ws).toFixed(5);
        }
      }
    }
    return out;
  }

  /*
   * sideCorrect(frames, aspect) -> { frames, yaw } | null
   * Angled camera (idea 9): the tracker's 3D points (metres around the hips) are turned to a true
   * side-on view and drawn back into the picture at the athlete's size and place. Used when the
   * camera is 15–60° off side-on and the 3D points are there.
   */
  function sideCorrect(frames, aspect) {
    const withW = frames.filter((f) => f.w && f.w.length >= 33);
    if (withW.length < frames.length * 0.8) return null;
    const yaws = withW.map((f) => {
      const l = f.w[23], r = f.w[24];
      return Math.atan2(r[0] - l[0], r[2] - l[2]); // 0 = hips point straight at the camera's depth axis (side-on)
    });
    // Fold to the nearest side-on direction (hips along +z or -z).
    const fold = (a) => {
      let x = a;
      while (x > Math.PI / 2) x -= Math.PI;
      while (x < -Math.PI / 2) x += Math.PI;
      return x;
    };
    const yaw = median(yaws.map(fold));
    const deg0 = Math.abs(deg(yaw));
    if (deg0 < 15 || deg0 > 60) return null;
    const cos = Math.cos(-yaw), sin = Math.sin(-yaw);
    // Scale: metres -> picture units, from the leg length seen in the picture vs in 3D.
    const legPic = median(frames.map((f) => { const a = f.lm[23], b = f.lm[27]; return a && b ? Math.hypot((a[0] - b[0]) * aspect, a[1] - b[1]) : null; }));
    const legW = median(withW.map((f) => { const a = f.w[23], b = f.w[27]; return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]); }));
    if (!legPic || !legW) return null;
    const scale = legPic / legW;
    const out = frames.map((f) => {
      if (!f.w || f.w.length < 33) return f;
      const cx = ((f.lm[23][0] + f.lm[24][0]) / 2) * aspect, cy = (f.lm[23][1] + f.lm[24][1]) / 2;
      const lm = f.w.map((p, i) => {
        const x = p[0] * cos + p[2] * sin; // after turning, x runs along the athlete's facing direction
        return [+((cx + x * scale) / aspect).toFixed(5), +(cy + p[1] * scale).toFixed(5), 0, f.lm[i][3]];
      });
      return { ...f, lm };
    });
    return { frames: out, yaw: deg(yaw) };
  }

  /*
   * clean(frames, aspect, { view, exercise }) -> { frames, notes }
   * The full cleaning pass analyze() runs first. Exposed so the video overlay draws the same steady joints.
   */
  function clean(frames, aspect = 16 / 9, { exercise = null, view = 'auto' } = {}) {
    const notes = [];
    let f = repairSwaps(frames);
    if (f.swaps) notes.push({ id: 'swaps', n: f.swaps });
    const ex = exercise && EXERCISES[exercise];
    if (ex && view === 'auto' && ex.views[0] === 'side' && detectView(f, aspect) === 'angled') {
      const c = sideCorrect(f, aspect);
      if (c) (f = c.frames), notes.push({ id: 'angle', yaw: Math.round(Math.abs(c.yaw)) });
    }
    // Fast, explosive movements keep their sharp moments (foot strikes, catches): lighter smoothing.
    const fast = ex && (ex.gait || ex.custom || FAST.includes(exercise));
    return { frames: smoothFrames(f, { sigma: fast ? 0.012 : 0.03 }), notes };
  }

  const FAST = ['landing', 'lateralbound', 'clean', 'kbswing', 'pushpress'];

  // ---------- slow motion (idea 7) ----------

  /*
   * slowMotionGuess(result) -> null | { scale, sure, text }
   * Slow-motion clips stretch time, so tempo and speed read too slow. Running is corrected outright
   * (no one runs at 60 steps a minute); for lifts it's a question for the athlete.
   */
  function slowMotionGuess(result) {
    if (!result || result.error) return null;
    if (result.cadence != null && result.cadence < 110) {
      const scale = [2, 4, 8].find((s) => result.cadence * s >= 140 && result.cadence * s <= 215);
      if (scale) return { scale, sure: true, text: `This clip looks like ${scale}× slow motion (cadence ${Math.round(result.cadence)} steps/min). Times were corrected.` };
    }
    const reps = result.reps || [];
    if (reps.length >= 2 && result.times) {
      const durs = reps.map((r) => result.times[r.end] - result.times[r.start]).filter((x) => x > 0);
      const d = median(durs);
      if (d != null && d > 7) return { scale: d > 20 ? 8 : 4, sure: false, text: `Each rep took about ${Math.round(d)} seconds. Was this filmed in slow motion?` };
    }
    return null;
  }

  /*
   * guessExercise(frames, aspect) -> [{ id, label, view, fit }] best first (idea 12)
   * Exercise auto-detect. Each clip is boiled down to a few numbers (how far the hips travel up and
   * sideways, how much the knees, hips and elbows bend, whether the hands go overhead, whether the
   * body is horizontal, how even the legs are, whether the feet leave the floor). Each exercise's
   * numbers come from its own simulated reps, so every movement the checker knows is covered.
   * The athlete confirms the guess; it's never applied silently.
   */
  const FEATURE_W = [2.2, 1.6, 1.4, 1.6, 1.2, 1.6, 0.5, 0.7, 1.4, 1.6, 1.8, 0.9, 1.2, 1.2, 0.9, 0.9];
  function clipFeatures(frames, aspect = 16 / 9) {
    const good = frames.filter((f) => f && f.lm && f.lm.length >= 33);
    if (good.length < 8) return null;
    const P = (f, i) => ({ x: f.lm[i][0] * aspect, y: f.lm[i][1], v: f.lm[i][3] ?? 1 });
    const ang = (a, b, c) => angle3(a, b, c);
    const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    const rows = good.map((f) => {
      const lh = P(f, 23), rh = P(f, 24), lk = P(f, 25), rk = P(f, 26), la = P(f, 27), ra = P(f, 28);
      const ls = P(f, 11), rs = P(f, 12), le = P(f, 13), re = P(f, 14), lw = P(f, 15), rw = P(f, 16);
      const hip = mid(lh, rh), sh = mid(ls, rs), an = mid(la, ra);
      const leg = (Math.hypot(lh.x - la.x, lh.y - la.y) + Math.hypot(rh.x - ra.x, rh.y - ra.y)) / 2;
      const kL = ang(lh, lk, la), kR = ang(rh, rk, ra);
      return {
        leg, hipY: hip.y, hipX: hip.x, ankY: Math.max(la.y, ra.y),
        knee: (kL + kR) / 2, kneeGap: Math.abs(kL - kR),
        hipA: (ang(ls, lh, lk) + ang(rs, rh, rk)) / 2,
        elbow: (ang(ls, le, lw) + ang(rs, re, rw)) / 2,
        over: Math.min(lw.y, rw.y) < Math.min(ls.y, rs.y) - 0.15 * leg ? 1 : 0,
        torso: fromVertical(hip, sh),
        wristY: (lw.y + rw.y) / 2,
        feet: Math.abs(la.x - ra.x),
        shW: Math.abs(ls.x - rs.x),
        trunkTurn: Math.atan2(rs.y - ls.y, rs.x - ls.x),
      };
    });
    const L = median(rows.map((r) => r.leg)) || 0.4;
    const col = (k) => rows.map((r) => r[k]).filter((x) => x != null && isFinite(x));
    const rng = (k) => percentile(col(k), 0.95) - percentile(col(k), 0.05);
    const p5 = (k) => percentile(col(k), 0.05);
    const med = (k) => median(col(k));
    return [
      rng('hipY') / L, // hips up and down
      Math.min(3, rng('hipX') / L) / 1.5, // hips travel sideways (running, carries, bounds)
      p5('knee') / 180, // deepest knee bend
      rng('knee') / 120,
      p5('hipA') / 180, // deepest hip bend
      rng('hipA') / 120,
      p5('elbow') / 180,
      rng('elbow') / 120,
      col('over').reduce((a, b) => a + b, 0) / rows.length, // hands overhead
      med('torso') / 90, // torso tilt (1 = flat)
      Math.min(1, percentile(col('torso'), 0.95) / 90) - Math.min(1, p5('torso') / 90), // torso swing
      rng('wristY') / L,
      med('kneeGap') / 90, // legs doing different things (lunges, single-leg)
      Math.min(2, med('feet') / L), // stance width in the picture
      Math.min(1.5, med('shW') / L), // shoulders square to the camera (front view)
      Math.max(0, (percentile(col('ankY'), 0.95) - p5('ankY')) / L - 0.02), // feet leave the floor
    ];
  }

  // Faulty versions too, so a shallow, leaning squat still looks like a squat (and not like a landing).
  const PROTO_VARIANTS = {
    squat: [{ depth: -60, lean: 55, heelLift: 0.03 }, { depth: -30 }, { lean: 50 }],
    frontsquat: [{ depth: -40 }],
    deadlift: [{ hipsFirst: true, torso: 80 }],
    rdl: [{ squat: true }, { torso: 30 }],
    lunge: [{ depth: 0.4, lean: 30 }],
    bss: [{ depth: 0 }, { lean: 42 }],
    bench: [{ depth: 0.2, butt: 0.08, forearm: 30 }],
    pushup: [{ depth: 0.3, sag: 14 }],
    ohp: [{ lean: 22, forward: 0.2 }],
    running: [{ overstride: true, cadence: 150 }],
    sldl: [{ squat: true }],
    laterallunge: [{ depth: 0.14 }],
    goodmorning: [{ torso: 30 }],
  };
  let protoCache = null;
  function prototypes() {
    if (protoCache) return protoCache;
    protoCache = [];
    for (const [id, ex] of Object.entries(EXERCISES)) {
      for (const view of ex.views || ['side']) {
        for (const extra of [{}, ...(view === (ex.views || ['side'])[0] ? PROTO_VARIANTS[id] || [] : [])]) {
          try {
            const sim = simulate(id, { view, fps: 15, ...extra });
            const f = clipFeatures(sim.frames, sim.aspect);
            if (f) protoCache.push({ id, view, f });
          } catch {}
        }
      }
    }
    return protoCache;
  }

  function guessExercise(frames, aspect = 16 / 9, { top = 4 } = {}) {
    const f = clipFeatures(frames, aspect);
    if (!f) return [];
    const best = new Map();
    for (const p of prototypes()) {
      let d = 0;
      for (let i = 0; i < f.length; i++) d += FEATURE_W[i] * (f[i] - p.f[i]) ** 2;
      d = Math.sqrt(d);
      if (!best.has(p.id) || d < best.get(p.id).d) best.set(p.id, { id: p.id, view: p.view, d });
    }
    const list = [...best.values()].sort((a, b) => a.d - b.d).slice(0, top);
    const d0 = list.length ? list[0].d : 1;
    return list.map((x) => ({ id: x.id, label: EXERCISES[x.id].label, view: x.view, fit: +Math.max(0, Math.min(1, 1 - (x.d - d0) / (d0 + 0.25)) * (1 / (1 + d0))).toFixed(2) }));
  }

  // ---------- main entry ----------

  // ---------- sprint start and cutting ----------

  // Sprint start: the drive phase from the first movement through the first ~1.2 s.
  function analyzeStart(ctx) {
    const { J, frames, L } = ctx;
    const hx = J.map((j) => (visible(j.hip) ? j.hip.x : null));
    const x0 = hx.find((x) => x != null);
    if (x0 == null) return { error: 'Couldn’t find your hips. Film side-on with your whole body in frame.' };
    let i0 = hx.findIndex((x) => x != null && Math.abs(x - x0) > 0.05 * (L.leg || 0.4));
    if (i0 < 0) return { error: 'No start found. Film the start and the first few steps side-on.' };
    i0 = Math.max(0, i0 - 2);
    const t0 = frames[i0].t;
    const win = (a, b) => J.map((j, i) => ({ j, t: frames[i].t - t0 })).filter((x) => x.t >= a && x.t <= b).map((x) => x.j);
    const lean = (js) => median(js.map((j) => (visible(j.hip, j.sh) ? fromVertical(j.hip, j.sh) : null)));
    const early = lean(win(0, 0.5));
    const late = lean(win(0.9, 1.3));
    const out = [];
    if (early != null) {
      out.push(check('lean', 'Drive-phase lean', early, grade(early, [38, 68], [28, 75]), {
        display: `${r0(early)}° forward`, target: 'Body leaning about 45° forward in the first steps', joint: 'sh', weight: 2,
        cue: 'Stay low and push: lean your whole body forward from the ankles for the first 3–5 steps.',
        drill: 'Wall drives, sled sprints and falling starts.',
      }));
    }
    if (early != null && late != null) {
      const rise = early - late;
      out.push(check('rise', 'Rising too early', rise, grade(rise, [-9, 25], [-9, 38]), {
        display: rise <= 25 ? 'Gradual rise' : 'Pops up early', target: 'Rise gradually over the first 10 m', joint: 'sh', weight: 1.5,
        cue: 'Don’t stand up straight away. Let each step bring you a little more upright.',
        drill: 'Resisted sprints (sled or partner) to hold the drive angle.',
      }));
    }
    const shins = win(0, 0.8).flatMap((j) => [visible(j.kn, j.an) ? signedLean(j.an, j.kn, ctx.facing) : null, visible(j.okn, j.oan) ? signedLean(j.oan, j.okn, ctx.facing) : null]).filter((x) => x != null);
    if (shins.length) {
      const shin = Math.max(...shins);
      out.push(check('shin', 'Shin angle', shin, grade(shin, [35, 80], [25, 85]), {
        display: `${r0(shin)}° forward`, target: 'Shins angled forward ≈ 45° when pushing', joint: 'kn', weight: 1.5,
        cue: 'Push the ground back behind you with a forward-angled shin. Don’t reach out in front.',
        drill: 'A-marches and wall drives with a forward shin.',
      }));
    }
    const arm = win(0, 1).map((j) => (visible(j.wr, j.sh) ? (j.wr.x - j.sh.x) * ctx.facing : null)).filter((x) => x != null);
    if (arm.length) {
      const range = (Math.max(...arm) - Math.min(...arm)) / ((L.upper + L.fore) || 1);
      out.push(check('arms', 'Arm drive', range, grade(range, [0.9, 9], [0.6, 9]), {
        display: range >= 0.9 ? 'Big arm swing' : 'Short arm swing', target: 'Hands from hip to face height', joint: 'wr', weight: 1,
        cue: 'Drive your arms hard: hands from your hip pocket to your chin.',
        drill: 'Seated arm-drive drills.',
      }));
    }
    return { checks: out, keyIndex: i0 };
  }

  // Cutting: the plant on the outside leg (front view). Knee collapse and trunk lean are ACL risk signs.
  // Holds (plank): body line, steadiness and time held across the whole clip.
  function analyzeHold(ctx) {
    const { J, L, frames } = ctx;
    const pts = [];
    for (let i = 0; i < J.length; i++) {
      const j = J[i];
      if (!visible(j.sh, j.hip, j.an)) continue;
      // Hip distance from the shoulder-ankle line, + = below it (sagging), as a share of torso length.
      const t = (j.hip.x - j.sh.x) / ((j.an.x - j.sh.x) || 1e-6);
      const lineY = j.sh.y + (j.an.y - j.sh.y) * t;
      const horizontal = fromVertical(j.an, j.sh) > 55;
      if (horizontal) pts.push({ i, dev: (j.hip.y - lineY) / (L.torso || 1), t: frames[i].t });
    }
    if (pts.length < 10) return { error: 'No plank found. Film side-on with your whole body in frame and hold still for at least 10 seconds.' };
    const devs = pts.map((p) => p.dev).sort((a, b) => a - b);
    const med = devs[Math.floor(devs.length / 2)];
    const held = pts[pts.length - 1].t - pts[0].t;
    const mean = pts.reduce((s, p) => s + p.dev, 0) / pts.length;
    const sd = Math.sqrt(pts.reduce((s, p) => s + (p.dev - mean) ** 2, 0) / pts.length);
    const keyIndex = pts[Math.floor(pts.length / 2)].i;
    const checks = [
      check('line', 'Body line', med, grade(Math.abs(med), [0, 0.07], [0, 0.13]), {
        display: Math.abs(med) <= 0.07 ? 'Straight from shoulders to heels' : med > 0 ? 'Hips sagging' : 'Hips too high', target: 'One straight line, shoulders to heels', joint: 'hip', weight: 2,
        cue: med > 0 ? 'Lift your hips into line: squeeze your glutes and pull your belly button in.' : 'Lower your hips until your body is one straight line.',
        drill: 'Shorter holds (20 s) with perfect position, and dead bugs.',
      }),
      check('steady', 'Steadiness', sd, grade(sd, [0, 0.03], [0, 0.06]), {
        display: sd <= 0.03 ? 'Rock solid' : 'Hips moving', target: 'Hips stay still the whole hold', joint: 'hip', weight: 1,
        cue: 'Brace like someone is about to poke your stomach, and breathe without letting your hips move.',
        drill: 'Plank shoulder taps slowly, keeping the hips still.',
      }),
      check('time', 'Time held', held, grade(held, [20, 9999], [10, 9999]), {
        display: `${Math.round(held)} s`, target: '20 seconds or more with good form', weight: 0.5,
        cue: 'Build up the hold time 5 seconds at a time while keeping the line.',
        drill: 'Plank holds, adding 5 seconds a week.',
      }),
    ];
    return { checks, keyIndex };
  }

  // Loaded carries (idea 19): posture while walking. Side-on: tall trunk. Front-on: level shoulders, no side lean.
  function analyzeCarry(ctx) {
    const { J, frames, facing } = ctx;
    const checks = [];
    if (ctx.view === 'front') {
      const tilt = J.map((j) => (visible(j.sh, j.osh) ? (Math.atan2(Math.abs(j.sh.y - j.osh.y), Math.abs(j.sh.x - j.osh.x) || 1e-6) * 180) / Math.PI : null));
      const side = J.map((j) => (visible(j.hip, j.ohip, j.sh, j.osh) ? fromVertical(mid(j.hip, j.ohip), mid(j.sh, j.osh)) : null));
      if (tilt.filter((x) => x != null).length < 10) return { error: 'Couldn’t see your shoulders. Walk toward the phone with your whole body in frame.' };
      const t = median(tilt), sl = median(side);
      checks.push(check('level', 'Shoulders level', t, grade(t, [0, 5], [0, 9]), {
        display: `${r0(t)}° tilt`, target: 'Shoulders stay level (≤ 5°)', joint: 'sh', weight: 2,
        cue: 'Stay level: don’t let the heavy side pull your shoulder down. Push the free hand out to the side if it helps.',
        drill: 'Suitcase carries with a lighter weight, then side planks.',
      }));
      if (sl != null) checks.push(check('sidelean', 'No side lean', sl, grade(sl, [0, 5], [0, 9]), {
        display: `${r0(sl)}° lean`, target: 'Trunk straight up and down', joint: 'hip', weight: 1.5,
        cue: 'Stack your ribs over your pelvis and brace, like you’re standing tall against a wall.',
        drill: 'Side planks and Pallof presses.',
      }));
    } else {
      const lean = J.map((j) => (visible(j.hip, j.sh) ? signedLean(j.hip, j.sh, facing) : null));
      if (lean.filter((x) => x != null).length < 10) return { error: 'Couldn’t see your trunk. Walk past the phone side-on with your whole body in frame.' };
      const m = median(lean);
      checks.push(check('tall', 'Tall posture', Math.abs(m), grade(Math.abs(m), [0, 8], [0, 14]), {
        display: m < 0 ? `${r0(-m)}° leaning back` : `${r0(m)}° leaning forward`, target: 'Stand tall, trunk upright (≤ 8°)', joint: 'sh', weight: 2,
        cue: 'Walk tall: ribs down, chin tucked, as if a string pulls the top of your head up.',
        drill: 'Shorter, lighter carries with perfect posture.',
      }));
      const vals = lean.filter((x) => x != null);
      const mean0 = vals.reduce((a, b) => a + b, 0) / vals.length;
      const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean0) ** 2, 0) / vals.length);
      checks.push(check('steady', 'Steady trunk', sd, grade(sd, [0, 3], [0, 5]), {
        display: sd <= 3 ? 'Steady' : 'Swaying', target: 'Trunk stays still as you walk', joint: 'hip', weight: 1,
        cue: 'Take shorter, smoother steps and keep your trunk braced.',
        drill: 'Slow marches holding the weight.',
      }));
    }
    const dur = frames[frames.length - 1].t - frames[0].t;
    checks.push(check('time', 'Time', dur, 'good', { display: `${Math.round(dur)} s filmed`, target: '', weight: 0, info: true }));
    return { checks, keyIndex: Math.floor(J.length / 2) };
  }

  /*
   * Rotational throws and swings, any sport (idea 20). Front-on. How far the hips and the shoulders are
   * turned comes from the 3D points when the tracker gives them, otherwise from how narrow each line
   * looks (a line turned 60° looks half as wide). Checks the base, the hip-shoulder separation, that the
   * hips lead the shoulders, and trunk tilt at release.
   */
  function rotationSeries(ctx) {
    const { J, frames } = ctx;
    const has3D = frames.filter((f) => f.w).length >= frames.length * 0.8;
    if (has3D) {
      const ang = (f, a, b) => (f.w ? (Math.atan2(f.w[b][2] - f.w[a][2], f.w[b][0] - f.w[a][0]) * 180) / Math.PI : null);
      return { hip: frames.map((f) => ang(f, 23, 24)), sh: frames.map((f) => ang(f, 11, 12)), threeD: true };
    }
    const width = (a, b) => J.map((j) => (visible(j[a], j[b]) ? Math.abs(j[a].x - j[b].x) : null));
    const toAngle = (ws) => {
      const max = percentile(ws, 0.95) || 1;
      return ws.map((w) => (w == null ? null : (Math.acos(Math.min(1, w / max)) * 180) / Math.PI));
    };
    return { hip: toAngle(width('hip', 'ohip')), sh: toAngle(width('sh', 'osh')), threeD: false };
  }

  function analyzeThrow(ctx) {
    const { J, frames, L } = ctx;
    const rot = rotationSeries(ctx);
    const hip = smooth(rot.hip, 1), sh = smooth(rot.sh, 1);
    if (hip.filter((x) => x != null).length < 10) return { error: 'Couldn’t follow your hips and shoulders. Face the camera with your whole body in frame.' };
    // Turning speed (degrees a second); release is the shoulders' fastest moment.
    // Only turning toward the throw counts (turning back afterwards doesn't).
    const turnDir = (s) => {
      const s0 = s.find((v) => v != null);
      let far = s0;
      for (const v of s) if (v != null && Math.abs(v - s0) > Math.abs(far - s0)) far = v;
      return far >= s0 ? 1 : -1;
    };
    const speed = (s) => {
      const d = turnDir(s);
      return s.map((v, i) => (i && v != null && s[i - 1] != null ? Math.max(0, d * (v - s[i - 1])) / Math.max(1e-3, frames[i].t - frames[i - 1].t) : 0));
    };
    const hs = speed(hip), ss = speed(sh);
    let rel = 1;
    for (let i = 1; i < ss.length; i++) if (ss[i] > ss[rel]) rel = i;
    let hipPeak = 1;
    for (let i = 1; i <= rel; i++) if (hs[i] > hs[hipPeak]) hipPeak = i;
    // Separation: the biggest gap between how far the hips and the shoulders have turned before release.
    let sep = 0, sepI = rel;
    for (let i = 0; i <= rel; i++) if (hip[i] != null && sh[i] != null && Math.abs(hip[i] - sh[i]) > sep) (sep = Math.abs(hip[i] - sh[i])), (sepI = i);
    const checks = [];
    checks.push(check('separation', 'Hip-shoulder separation', sep, grade(sep, [25, 90], [15, 90]), {
      display: `${r0(sep)}°${rot.threeD ? '' : ' (estimated from the picture)'}`, target: 'Hips open ≥ 25° ahead of the shoulders', joint: 'hip', weight: 2,
      cue: 'Let your hips start the turn while your chest stays back a moment longer, like winding a spring.',
      drill: 'Half-kneeling and step-behind med ball throws focusing on hips first.',
    }));
    const lead = frames[rel].t - frames[hipPeak].t;
    checks.push(check('sequence', 'Hips lead', lead, grade(lead, [0.02, 2], [0, 2]), {
      display: lead >= 0.02 ? `Hips peak ${Math.round(lead * 1000)} ms before the shoulders` : 'Shoulders and hips turn together', target: 'Hips reach top speed before the shoulders', joint: 'hip', weight: 1.5,
      cue: 'Turn from the ground up: feet and hips first, then trunk, then arms.',
      drill: 'Rotational med ball scoop tosses, starting slow and building speed.',
    }));
    const k = J[rel];
    if (visible(k.an, k.oan)) {
      const base = Math.abs(k.an.x - k.oan.x) / (L.leg || 1);
      checks.push(check('base', 'Base width', base, grade(base, [0.55, 1.8], [0.4, 2.1]), {
        display: `Feet ${Math.round(base * 100)}% of leg length apart`, target: 'Feet a bit wider than the hips', joint: 'an', weight: 1,
        cue: base < 0.55 ? 'Widen your stance so you can push off the ground and turn.' : 'Bring your feet in a little so you can turn through the front hip.',
        drill: 'Stance work with med ball scoop tosses.',
      }));
    }
    if (visible(k.hip, k.ohip, k.sh, k.osh)) {
      const tilt = fromVertical(mid(k.hip, k.ohip), mid(k.sh, k.osh));
      checks.push(check('trunk', 'Trunk tilt at release', tilt, grade(tilt, [0, 30], [0, 40]), {
        display: `${r0(tilt)}° from upright`, target: 'Trunk stays fairly tall (≤ 30°)', joint: 'sh', weight: 1,
        cue: 'Stay tall through the throw: turn around your spine rather than falling sideways.',
        drill: 'Tall-kneeling rotational throws.',
      }));
    }
    return { checks, keyIndex: Math.max(0, Math.min(J.length - 1, sepI)) };
  }

  function analyzeCut(ctx) {
    const { J, L } = ctx;
    const hh = J.map((j) => hipHeight(j, ctx));
    let key = -1;
    hh.forEach((h, i) => {
      if (h != null && (key < 0 || h < hh[key])) key = i;
    });
    if (key < 0) return { error: 'Couldn’t track your hips and ankles. Film from the front with your whole body in frame.' };
    const k = J[key];
    if (!visible(k.hip, k.ohip, k.kn, k.okn, k.an, k.oan)) return { error: 'Your legs weren’t clear at the plant. Film from the front, whole body in frame.' };
    const hipMid = mid(k.hip, k.ohip);
    // Plant leg: the ankle farther out from under the hips.
    const near = Math.abs(k.an.x - hipMid.x) >= Math.abs(k.oan.x - hipMid.x);
    const P = near ? { hip: k.hip, kn: k.kn, an: k.an } : { hip: k.ohip, kn: k.okn, an: k.oan };
    const out = [];
    // Knee distance inside the hip-ankle line, toward the body's midline.
    const t = (P.kn.y - P.hip.y) / ((P.an.y - P.hip.y) || 1e-6);
    const lineX = P.hip.x + (P.an.x - P.hip.x) * t;
    const inward = ((lineX - P.kn.x) * Math.sign(P.an.x - hipMid.x || 1)) / (L.leg || 1);
    out.push(check('valgus', 'Knee on the plant', inward, grade(inward, [-9, 0.05], [-9, 0.1]), {
      display: inward <= 0.05 ? 'Knee over the foot' : 'Knee caves inward', target: 'Knee stays in line over the foot', joint: 'kn', weight: 3,
      cue: 'Plant with your knee over your toes. Push the knee out and sink the hips, don’t let it fall inward.',
      drill: 'Lateral bounds with a stick, banded lateral walks and single-leg squats. Knee collapse on cuts is a key ACL risk sign.',
    }));
    const shMid = visible(k.sh, k.osh) ? mid(k.sh, k.osh) : null;
    if (shMid) {
      const lean = fromVertical(hipMid, shMid);
      out.push(check('trunk', 'Trunk lean', lean, grade(lean, [0, 12], [0, 20]), {
        display: `${r0(lean)}° to the side`, target: 'Chest stays over the hips', joint: 'sh', weight: 2,
        cue: 'Keep your chest over your hips as you plant. Leaning sideways puts more load on the knee.',
        drill: 'Side planks and Pallof presses for trunk control.',
      }));
    }
    const width = Math.abs(P.an.x - hipMid.x) / (L.leg || 1);
    out.push(check('wide', 'Plant width', width, grade(width, [0, 0.5], [0, 0.65]), {
      display: width <= 0.5 ? 'Controlled' : 'Very wide plant', target: 'Foot not too far outside the hips', joint: 'an', weight: 1,
      cue: 'Plant a little closer under you. A very wide plant is harder to control.',
      drill: '45° cuts at half speed, building up.',
    }));
    const standing = percentile(hh, 0.9);
    const drop = standing ? (standing - hh[key]) / 100 : null;
    if (drop != null) {
      out.push(check('sink', 'Sink the hips', drop, grade(drop, [0.08, 9], [0.04, 9]), {
        display: `Hips dropped ${Math.round(drop * 100)}% of leg length`, target: 'Bend hips and knees into the plant', joint: 'hip', weight: 1,
        cue: 'Lower your hips into the cut. A stiff, straight plant leg takes the load in the knee.',
        drill: 'Deceleration drills: sprint, stop in 3 steps and hold low.',
      }));
    }
    return { checks: out, keyIndex: key };
  }

  function scoreOf(checks) {
    let w = 0, s = 0;
    for (const c of checks) {
      if (!c.status || c.info || !c.weight) continue;
      w += c.weight;
      s += c.weight * STATUS_SCORE[c.status];
    }
    return w ? Math.round((100 * s) / w) : null;
  }

  // Combine per-rep checks into one line each: median value, status by how many reps missed.
  function summarise(repResults) {
    const byId = new Map();
    for (const r of repResults) for (const c of r.checks) (byId.get(c.id) || byId.set(c.id, []).get(c.id)).push(c);
    const out = [];
    for (const list of byId.values()) {
      const n = list.length;
      const bad = list.filter((c) => c.status === 'bad').length;
      const warn = list.filter((c) => c.status === 'warn').length;
      const sorted = list.filter((c) => c.value != null).sort((a, b) => a.value - b.value);
      const rep = sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)] : list[0];
      let status = 'good';
      if (bad >= Math.ceil(n / 2)) status = 'bad';
      else if (bad + warn >= Math.ceil(n / 2) || bad > 0) status = 'warn';
      out.push({ ...rep, status: rep.info ? 'good' : status, off: bad + warn, reps: n });
    }
    return out;
  }

  /*
   * analyze(frames, { exercise, aspect, view?: 'auto'|'side'|'front' })
   * -> { exercise, view, side, facing, reps, checks, score, suggestions, series, keyIndex }
   */
  function analyze(frames, opts = {}) {
    activeStandards = opts.standards || null;
    try {
      return analyzeInner(frames, opts);
    } finally {
      activeStandards = null;
    }
  }

  function analyzeInner(frames, { exercise, aspect = 16 / 9, view = 'auto', limits = null, timeScale = 1, raw = false } = {}) {
    const ex = EXERCISES[exercise];
    if (!ex) throw new Error('Unknown exercise: ' + exercise);
    let good = frames.filter((f) => f && f.lm && f.lm.length >= 33);
    if (good.length < 5) return { exercise, label: ex.label, reps: [], checks: [], series: [], times: [], error: 'No person detected in the video. Make sure your whole body is in frame and well lit.', warnings: [] };
    // Slow-motion clips: put times back to real time (idea 7).
    if (timeScale && timeScale !== 1) good = good.map((f) => ({ ...f, t: +(f.t / timeScale).toFixed(4) }));
    const detected = detectView(good, aspect);
    // Steady joints, swap repair and angle correction (ideas 1, 2, 9). raw: skip it (tests and comparisons).
    const cleaned = raw ? { frames: good, notes: [] } : clean(good, aspect, { exercise, view });
    good = cleaned.frames;
    const corrected = cleaned.notes.find((n) => n.id === 'angle');
    const side = chooseSide(good);
    const v = view === 'auto' ? (detected === 'angled' ? 'side' : detected) : view;
    const swaps = cleaned.notes.find((n) => n.id === 'swaps');
    const facing = detectFacing(good, side, aspect);
    const J = good.map((f) => joints(f, side, aspect));
    const L = segmentLengths(good, side, aspect);
    const ctx = { frames: good, J, L, side, facing, view: v, aspect, screenRight: 1, limits };
    const series = J.map((j) => ex.signal(j, ctx));
    const warnings = [];
    if (corrected) warnings.push(`The camera was about ${corrected.yaw}° off side-on, so the app turned your 3D pose to a true side view. Straight side-on is still the most accurate.`);
    else if (detected === 'angled') warnings.push('The camera looks angled. Film straight side-on (or straight from the front) for the most accurate numbers.');
    if (!ex.views.includes(v)) warnings.push(`${ex.label} is best analysed from the ${ex.views.join(' or ')}. Some checks were skipped.`);
    const quality = recordingQuality(good, aspect, exercise);
    for (const q of quality.issues) warnings.push(q.text);

    if (ex.custom) {
      const c = ({ cut: analyzeCut, hold: analyzeHold, carry: analyzeCarry, throw: analyzeThrow }[ex.custom] || analyzeStart)(ctx);
      if (c.error) return { exercise, label: ex.label, view: v, side, facing, L, reps: [], checks: [], series, times: good.map((f) => f.t), keyIndex: 0, error: c.error, warnings, quality };
      return finish({ exercise, label: ex.label, view: v, detectedView: detected, side, facing, L, reps: [], checks: c.checks, series, keyIndex: c.keyIndex, warnings, quality, frames: good, timeScale, corrected, swaps });
    }

    if (ex.gait) {
      const g = analyzeGait(ctx);
      const checks = g.checks;
      return finish({ exercise, label: ex.label, view: v, detectedView: detected, side, facing, L, reps: [], contacts: g.contacts, cadence: g.cadence, checks, series, keyIndex: g.keyIndex, warnings, quality, frames: good, timeScale, corrected, swaps });
    }

    const reps = detectReps(series, { keyIs: ex.keyIs, minRange: ex.minRange || (exercise === 'ohp' ? 30 : 25) });
    if (!reps.length) {
      return { exercise, label: ex.label, view: v, side, facing, L, reps: [], checks: [], series, times: good.map((f) => f.t), keyIndex: 0, error: `No complete ${ex.label.toLowerCase()} reps found. Check the exercise type and that the full movement is in frame.`, warnings, quality };
    }
    const repResults = reps.map((rep, i) => {
      const checks = evaluateSteady(ex, ctx, rep);
      return { n: i + 1, ...rep, t: good[rep.key].t, checks, score: scoreOf(checks) };
    });
    const vel = velocityCheck(exercise, ctx, repResults);
    const checks = summarise(repResults);
    if (vel) checks.push(vel);
    const worst = repResults.reduce((a, b) => ((b.score ?? 100) < (a.score ?? 100) ? b : a));
    return finish({ exercise, label: ex.label, view: v, detectedView: detected, side, facing, L, reps: repResults, checks, series, keyIndex: worst.key, keyRep: worst.n, warnings, quality, frames: good, timeScale, corrected, swaps });
  }

  /*
   * Grade a rep from the few frames around its key position, not one frame (idea 1): each check's
   * median value across them wins, so one shaky frame can't pass or fail a rep.
   */
  function evaluateSteady(ex, ctx, rep) {
    const T = ctx.frames;
    const keys = [rep.key];
    for (const d of [-2, -1, 1, 2]) {
      const k = rep.key + d;
      if (k > rep.start && k < rep.end && Math.abs(T[k].t - T[rep.key].t) <= 0.06) keys.push(k);
    }
    const runs = keys.map((k) => {
      try {
        return ex.evaluate(ctx, { ...rep, key: k });
      } catch {
        return null;
      }
    }).filter(Boolean);
    if (runs.length <= 1) return runs[0] || ex.evaluate(ctx, rep);
    return runs[0].map((c) => {
      const vals = runs.map((r) => r.find((x) => x.id === c.id)).filter((x) => x && x.value != null && isFinite(x.value));
      if (vals.length < 2) return c;
      vals.sort((a, b) => a.value - b.value);
      return vals[Math.floor((vals.length - 1) / 2)];
    });
  }

  function finish(result) {
    const { frames, ...rest } = result;
    rest.score = scoreOf(rest.checks);
    rest.times = frames.map((f) => f.t);
    rest.suggestions = rest.checks
      .filter((c) => (c.status === 'bad' || c.status === 'warn') && c.cue)
      .sort((a, b) => (a.status === b.status ? b.weight - a.weight : a.status === 'bad' ? -1 : 1))
      .map((c) => ({ id: c.id, severity: c.status, title: c.label, cue: c.cue, drill: c.drill, detail: c.reps > 1 && c.off ? `${c.off} of ${c.reps} reps` : '' }));
    rest.strengths = rest.checks.filter((c) => c.status === 'good' && !c.info && c.weight >= 1).map((c) => c.label);
    return rest;
  }

  /*
   * The one fix to work on first: the failing check that matters most, weighed by how bad it is (most reps off),
   * how much it counts toward the score, and how sure the camera is. Checks the camera couldn't see are skipped.
   * Returns { id, title, cue, drill, display, target, off, reps, rep } (rep = the rep number that shows it best)
   * or null when nothing needs fixing.
   */
  const CONF_W = { high: 1, medium: 0.8, low: 0.5 };
  function topFix(result) {
    if (!result || result.error) return null;
    const cands = (result.checks || []).filter((c) => (c.status === 'bad' || c.status === 'warn') && c.cue && !c.info && !c.notMeasured);
    if (!cands.length) return null;
    const rank = (c) => (c.status === 'bad' ? 2 : 1) * (c.weight || 1) * (CONF_W[c.confidenceLevel] || 0.9) * (c.downgraded ? 0.5 : 1) * (c.reps ? 0.5 + 0.5 * ((c.off || 0) / c.reps) : 1);
    const best = cands.reduce((a, b) => (rank(b) > rank(a) ? b : a));
    // The rep that shows it: a bad rep first, then a warning, and of those the lowest-scoring rep.
    let rep = null;
    for (const st of ['bad', 'warn']) {
      const hits = (result.reps || []).filter((r) => (r.checks || []).some((c) => c.id === best.id && c.status === st));
      if (hits.length) {
        rep = hits.reduce((a, b) => ((b.score ?? 100) < (a.score ?? 100) ? b : a)).n;
        break;
      }
    }
    return { id: best.id, title: best.label, cue: best.cue, drill: best.drill || '', display: best.display || '', target: best.target || '', severity: best.status, off: best.off || 0, reps: best.reps || 0, rep };
  }

  // Target pose at the key position for the comparison graphic, or null if not available.
  function idealPose(result, frame, aspect) {
    const ex = EXERCISES[result.exercise];
    if (!ex || !ex.ideal || !frame) return null;
    const j = joints(frame, result.side, aspect);
    const ctx = { facing: result.facing, L: result.L, view: result.view, aspect };
    try {
      return ex.ideal(ctx, j);
    } catch {
      return null;
    }
  }

  // ---------- simulation (demo data + tests) ----------

  /*
   * Generates synthetic side-view (or front-view) landmark frames for an exercise.
   * opts: { reps, fps, aspect, facing, depth, lean, heelLift, valgus, sag, hipsFirst, overstride, cadence, seconds }
   */
  function simulate(exercise, opts = {}) {
    const FRONT_SIM = ['landing', 'cut', 'lateralbound', 'laterallunge', 'throw'];
    const o = { reps: 5, fps: 15, aspect: 16 / 9, facing: 1, repSeconds: exercise === 'landing' || exercise === 'lateralbound' ? 1.8 : exercise === 'nordic' ? 6 : exercise === 'kbswing' ? 1.5 : exercise === 'throw' ? 2 : 2.4, ...(FRONT_SIM.includes(exercise) && !opts.view ? { view: 'front' } : {}), ...(exercise === 'cut' || exercise === 'throw' ? { reps: 1 } : {}), ...opts };
    const A = o.aspect;
    const S = { shin: 0.2, thigh: 0.21, torso: 0.26, upper: 0.15, fore: 0.14, foot: 0.07, heelAnkle: 0.035, head: 0.085 };
    const f = o.facing;
    const frames = [];
    const total = exercise === 'running' || exercise === 'sprintstart' || exercise === 'plank' || exercise === 'carry' ? o.seconds || (exercise === 'sprintstart' ? 2 : exercise === 'plank' ? 25 : 8) : o.reps * o.repSeconds + 0.6;
    const n = Math.round(total * o.fps);
    const ease = (x) => 0.5 - 0.5 * Math.cos(Math.PI * Math.max(0, Math.min(1, x)));
    for (let i = 0; i < n; i++) {
      const t = i / o.fps;
      const phaseT = Math.max(0, t - 0.3);
      let cyc = (phaseT % o.repSeconds) / o.repSeconds; // 0..1 per rep
      // Fatigue: later reps rise more slowly (compress the descent, stretch the ascent).
      if (o.fatigue) {
        const repIdx = Math.floor(phaseT / o.repSeconds);
        const slow = 1 + o.fatigue * repIdx;
        const split = 0.5 / slow;
        cyc = cyc < split ? (cyc / split) * 0.5 : 0.5 + ((cyc - split) / (1 - split)) * 0.5;
      }
      const p = t < 0.3 || phaseT >= o.reps * o.repSeconds ? 0 : cyc < 0.5 ? ease(cyc * 2) : ease((1 - cyc) * 2); // 0 top -> 1 key -> 0
      const up = cyc >= 0.5; // ascending half
      let pose;
      if (exercise === 'landing') pose = o.view === 'side' ? simSquat(p, S, { depth: o.depth ?? -80, lean: o.lean ?? 35 }, f) : simFrontSquat(p, S, { ...o, depth: o.depth ?? -80 });
      else if (exercise === 'squat' && o.view === 'front') pose = simFrontSquat(p, S, o);
      else if (exercise === 'squat') pose = simSquat(p, S, o, f);
      else if (exercise === 'deadlift') pose = simDeadlift(p, S, o, f, up);
      else if (exercise === 'rdl') pose = simRDL(p, S, o, f);
      else if (exercise === 'lunge') pose = simLunge(p, S, o, f);
      else if (exercise === 'bss' && o.view === 'front') pose = simFrontSquat(p, S, { ...o, depth: o.depth ?? -100 });
      else if (exercise === 'bss') pose = simBSS(p, S, o, f);
      else if (exercise === 'pushup') pose = simPushup(p, S, o, f);
      else if (exercise === 'bench') pose = simBench(p, S, o, f);
      else if (exercise === 'ohp') pose = simOHP(p, S, o, f);
      else if (exercise === 'running') pose = simRun(t, S, o, f);
      else if (exercise === 'row') pose = simRow(p, S, o, f);
      else if (exercise === 'pullup') pose = simPullup(p, S, o, f);
      else if (exercise === 'hipthrust') pose = simHipThrust(p, S, o, f);
      else if (exercise === 'clean') pose = simClean(p, S, o, f);
      else if (exercise === 'sprintstart') pose = simStart(t, S, o, f);
      else if (exercise === 'cut') pose = simFrontSquat(p, S, { ...o, depth: o.depth ?? -70 });
      else if (exercise === 'frontsquat' && o.view === 'front') pose = simFrontSquat(p, S, o);
      else if (exercise === 'frontsquat') pose = simSquat(p, S, { ...o, lean: o.lean ?? 22 }, f);
      else if (exercise === 'trapbar') pose = simDeadlift(p, S, { ...o, hipAngle: o.hipAngle ?? -88, torso: o.torso ?? 40 }, f, up);
      else if (exercise === 'kbswing') pose = simSwing(p, S, o, f);
      else if (exercise === 'stepup') pose = simStepUp(p, S, o, f);
      else if (exercise === 'pushpress') pose = simPushPress(p, S, o, f);
      else if (exercise === 'nordic') pose = simNordic(p, S, o, f);
      else if (exercise === 'plank') pose = simPlank(t, S, o, f);
      else if (exercise === 'lateralbound') pose = simBoundLanding(p, S, o);
      else if (exercise === 'sldl') pose = simSLDL(p, S, o, f);
      else if (exercise === 'laterallunge') pose = simLateralLunge(p, S, o);
      else if (exercise === 'pistol') pose = simPistol(p, S, o, f);
      else if (exercise === 'jumpsquat') pose = simJumpSquat(cyc, S, o, f);
      else if (exercise === 'snatch') pose = simSnatch(p, S, o, f);
      else if (exercise === 'goodmorning') pose = simGoodMorning(p, S, o, f);
      else if (exercise === 'carry') pose = simCarry(t, S, o, f);
      else if (exercise === 'throw') pose = simThrow(cyc, S, o);
      frames.push({ t: +t.toFixed(3), lm: toLandmarks(pose, A, o.view === 'front') });
    }
    return { frames, aspect: A, width: 1280, height: Math.round(1280 / A), duration: total };
  }

  function lerp(a, b, p) {
    return a + (b - a) * p;
  }

  function armsFromShoulder(sh, S, f, a1 = 175, a2 = 175) {
    const el = add(sh, dir(a1, f), S.upper);
    return { el, wr: add(el, dir(a2, f), S.fore) };
  }

  function feet(an, S, f, heelLift = 0) {
    return {
      he: { x: an.x - f * S.heelAnkle * 0.6, y: an.y + S.heelAnkle * 0.8 - heelLift, v: 1 },
      ft: { x: an.x + f * S.foot * 0.85, y: an.y + S.heelAnkle * 0.9, v: 1 },
    };
  }

  function simSquat(p, S, o, f) {
    const heel = (o.heelLift || 0) * p;
    const an = { x: 0.85, y: 0.86 - heel * 0.6, v: 1 };
    const shinA = lerp(0, 35 + (o.heelLift ? 8 : 0), p);
    const kn = add(an, dir(shinA, f), S.shin);
    const thighA = lerp(0, o.depth ?? -100, p); // -100: hip just below knee; -70: above parallel
    const hip = add(kn, dir(thighA, f), S.thigh);
    const torsoA = lerp(0, o.lean ?? 40, p);
    const sh = add(hip, dir(torsoA, f), S.torso);
    const el = add(sh, dir(-150, f), S.upper);
    const wr = add(el, dir(20, f), S.fore * 0.9);
    return { an, kn, hip, sh, el, wr, ...feet(an, S, f, heel), nose: add(sh, dir(torsoA, f), S.head) };
  }

  function simFrontSquat(p, S, o) {
    const cx = 0.5 * (o.aspect || 16 / 9);
    const side = simSquat(p, S, { ...o, depth: o.depth ?? -100 }, 1);
    const ankleW = 0.2, hipW = 0.16, shW = 0.2;
    const kneeW = lerp(ankleW, ankleW * (o.valgus ?? 1), p);
    const shift = (o.shift || 0) * p;
    const mk = (y, w, s) => ({ x: cx + s * w / 2 + shift * (y < side.kn.y ? 1 : 0), y, v: 1 });
    const pose = {};
    for (const [k, w] of [['an', ankleW], ['kn', kneeW], ['hip', hipW], ['sh', shW], ['el', shW * 1.3], ['wr', shW * 1.1]]) {
      pose[k] = mk(side[k].y, w, -1);
      pose['o' + k] = mk(side[k].y, w, 1);
    }
    pose.he = { x: pose.an.x, y: pose.an.y + 0.03, v: 1 };
    pose.ohe = { x: pose.oan.x, y: pose.oan.y + 0.03, v: 1 };
    pose.ft = { x: pose.an.x - 0.02, y: pose.an.y + 0.035, v: 1 };
    pose.oft = { x: pose.oan.x + 0.02, y: pose.oan.y + 0.035, v: 1 };
    pose.nose = { x: cx + shift, y: side.nose.y, v: 1 };
    return pose;
  }

  function simDeadlift(p, S, o, f, up) {
    const an = { x: 0.85, y: 0.86, v: 1 };
    // "hips first" fault: on the way up, knees straighten early while the torso stays bent.
    const pk = up && o.hipsFirst ? Math.pow(p, 2.2) : p;
    const pt = up && o.hipsFirst ? Math.pow(p, 0.55) : p;
    const kn = add(an, dir(lerp(0, 12, pk), f), S.shin);
    const hip = add(kn, dir(lerp(0, o.hipAngle ?? -62, pk), f), S.thigh);
    const torsoA = lerp(0, o.torso ?? 55, pt);
    const sh = add(hip, dir(torsoA, f), S.torso);
    const drift = (o.barDrift || 0) * p;
    const arm = S.upper + S.fore;
    const barX = lerp(sh.x, an.x + f * 0.02, p) + f * drift;
    const dx = Math.min(arm * 0.95, Math.abs(sh.x - barX));
    const wr = { x: barX, y: sh.y + Math.sqrt(arm * arm - dx * dx), v: 1 };
    const el = { x: sh.x + (wr.x - sh.x) * (S.upper / arm), y: sh.y + (wr.y - sh.y) * (S.upper / arm), v: 1 };
    return { an, kn, hip, sh, el, wr, ...feet(an, S, f), nose: add(sh, dir(torsoA + 5, f), S.head) };
  }

  function simLunge(p, S, o, f) {
    const fan = { x: 0.95, y: 0.86, v: 1 };
    const ban = { x: 0.95 - f * 0.42, y: 0.84, v: 1 };
    const depth = o.depth ?? 1;
    const hipY = lerp(0.86 - S.shin - S.thigh + 0.02, 0.86 - S.shin - 0.01 - (1 - depth) * 0.12, p);
    const hip = { x: lerp(0.95 - f * 0.2, 0.95 - f * 0.22, p), y: hipY, v: 1 };
    const kn = ik2(hip, fan, S.thigh, S.shin, f > 0 ? -1 : 1);
    const okn = ik2(hip, ban, S.thigh, S.shin, f > 0 ? -1 : 1);
    const torsoA = lerp(3, o.lean ?? 5, p);
    const sh = add(hip, dir(torsoA, f), S.torso);
    const arms = armsFromShoulder(sh, S, f);
    return { an: fan, kn, hip, sh, ...arms, ...feet(fan, S, f), oan: ban, okn, ohip: { ...hip }, ohe: { x: ban.x - f * 0.02, y: ban.y - 0.02, v: 1 }, oft: { x: ban.x + f * 0.05, y: ban.y + 0.03, v: 1 }, nose: add(sh, dir(torsoA, f), S.head) };
  }

  // Romanian deadlift: soft fixed knees, hips back. o.squat bends the knees (fault), o.torso sets hinge depth.
  function simRDL(p, S, o, f) {
    const an = { x: 0.85, y: 0.86, v: 1 };
    const kn = add(an, dir(lerp(0, o.squat ? 28 : 8, p), f), S.shin);
    const hip = add(kn, dir(lerp(0, o.squat ? -70 : -25, p), f), S.thigh);
    const torsoA = lerp(0, o.torso ?? 68, p);
    const sh = add(hip, dir(torsoA, f), S.torso);
    const drift = (o.barDrift || 0) * p;
    const arm = S.upper + S.fore;
    const barX = lerp(sh.x, an.x + f * 0.02, p) + f * drift;
    const dx = Math.min(arm * 0.95, Math.abs(sh.x - barX));
    const wr = { x: barX, y: sh.y + Math.sqrt(arm * arm - dx * dx), v: 1 };
    const el = { x: sh.x + (wr.x - sh.x) * (S.upper / arm), y: sh.y + (wr.y - sh.y) * (S.upper / arm), v: 1 };
    return { an, kn, hip, sh, el, wr, ...feet(an, S, f), nose: add(sh, dir(torsoA + 5, f), S.head) };
  }

  // Bulgarian split squat: rear foot up on a bench behind. o.depth < 1 stays high, o.stance < 1 puts the front foot too close.
  function simBSS(p, S, o, f) {
    const fan = { x: 0.95, y: 0.86, v: 1 };
    const ban = { x: 0.95 - f * 0.45, y: 0.75, v: 1 };
    const depth = o.depth ?? 1;
    const close = 1 - (o.stance ?? 1);
    const hipY = lerp(0.86 - S.shin - S.thigh + 0.03, 0.86 - S.shin + 0.01 - (1 - depth) * 0.12, p);
    const hip = { x: lerp(0.95 - f * 0.13, 0.95 - f * (0.17 - close * 0.14), p), y: hipY, v: 1 };
    const kn = ik2(hip, fan, S.thigh, S.shin, f > 0 ? -1 : 1);
    const okn = ik2(hip, ban, S.thigh, S.shin, f > 0 ? -1 : 1);
    const torsoA = lerp(5, o.lean ?? 18, p);
    const sh = add(hip, dir(torsoA, f), S.torso);
    const arms = armsFromShoulder(sh, S, f);
    return { an: fan, kn, hip, sh, ...arms, ...feet(fan, S, f), oan: ban, okn, ohip: { ...hip }, ohe: { x: ban.x - f * 0.03, y: ban.y - 0.01, v: 1 }, oft: { x: ban.x - f * 0.06, y: ban.y + 0.01, v: 1 }, nose: add(sh, dir(torsoA, f), S.head) };
  }

  function simPushup(p, S, o, f) {
    const an = { x: 0.35, y: 0.8, v: 1 };
    const floorY = 0.83;
    const depth = o.depth ?? 1;
    const sag = (o.sag || 0) * (0.4 + 0.6 * p); // +: hips drop, -: hips pike
    // Body pivots on the toes; the sag bends it at the hips.
    const bodyAt = (a) => {
      const kn = add(an, dir(a, f), S.shin);
      const hip = add(kn, dir(a + sag * 0.8, f), S.thigh);
      const sh = add(hip, dir(a - sag * 1.6, f), S.torso);
      return { kn, hip, sh };
    };
    // Shoulder height above the floor goes from ~straight arms to chest-near-floor.
    const arm = S.upper + S.fore;
    const targetH = lerp(arm * 0.97, lerp(arm * 0.8, arm * 0.3, depth), p);
    let lo = 55, hi = 95;
    for (let k = 0; k < 40; k++) {
      const m = (lo + hi) / 2;
      if (floorY - bodyAt(m).sh.y > targetH) lo = m;
      else hi = m;
    }
    const a = (lo + hi) / 2;
    const { kn, hip, sh } = bodyAt(a);
    const handX = bodyAt(72).sh.x + f * 0.01;
    const wr = { x: handX, y: floorY, v: 1 };
    // Side-on, the upper arm is foreshortened as the elbows bend back: place the elbow behind the wrist.
    const bend = 1 - (floorY - sh.y) / arm;
    const el = { x: wr.x - f * S.fore * 0.8 * Math.sin(Math.min(1, bend) * 1.4), y: wr.y - S.fore * Math.cos(Math.min(1, bend) * 1.4), v: 1 };
    return { an, kn, hip, sh, el, wr, he: { x: an.x - f * 0.02, y: an.y - 0.03, v: 1 }, ft: { x: an.x + f * 0.03, y: an.y + 0.03, v: 1 }, nose: add(sh, dir(a, f), S.head) };
  }

  function simBench(p, S, o, f) {
    const sh = { x: 0.9, y: 0.62, v: 1 };
    const hip = { x: sh.x - f * S.torso, y: 0.62 - (o.butt || 0) * p, v: 1 };
    const kn = { x: hip.x - f * S.thigh * 0.8, y: hip.y - 0.05, v: 1 };
    const an = { x: kn.x - f * 0.02, y: kn.y + S.shin, v: 1 };
    const arm = S.upper + S.fore;
    const touch = o.touch ?? 0.3; // along the torso toward the hips, in upper-arm lengths
    const depth = o.depth ?? 1;
    // Top: arms vertical over the shoulders. Bottom: bar on the chest, forearm vertical.
    const topW = { x: sh.x, y: sh.y - arm * 0.99 };
    const botW = { x: sh.x - f * S.upper * touch, y: sh.y - arm * lerp(0.75, 0.38, depth) };
    const forearmTilt = o.forearm || 0; // degrees off vertical at the bottom
    const topE = { x: sh.x, y: sh.y - S.upper };
    const botE = { x: botW.x + f * Math.sin(rad(forearmTilt)) * S.fore, y: botW.y + Math.cos(rad(forearmTilt)) * S.fore };
    const wr = { x: lerp(topW.x, botW.x, p), y: lerp(topW.y, botW.y, p), v: 1 };
    const el = { x: lerp(topE.x, botE.x, p), y: lerp(topE.y, botE.y, p), v: 1 };
    return { sh, hip, kn, an, el, wr, ...feet(an, S, -f), nose: { x: sh.x + f * S.head, y: sh.y - 0.01, v: 1 } };
  }

  function simOHP(p, S, o, f) {
    // Here p = 1 is lockout (the key position).
    const an = { x: 0.85, y: 0.86, v: 1 };
    const lean = lerp(0, o.lean ?? 3, p);
    const kn = add(an, dir(0, f), S.shin);
    const hip = add(kn, dir(0, f), S.thigh);
    const sh = add(hip, dir(-lean, f), S.torso);
    const rack = { x: sh.x + f * 0.03, y: sh.y - 0.01 };
    const lockY = sh.y - (S.upper + S.fore) * (o.lockout ?? 0.99);
    const over = { x: an.x + f * (o.forward || 0.02), y: lockY };
    const wr = { x: lerp(rack.x, over.x, p), y: lerp(rack.y, over.y, p), v: 1 };
    const el = ik2(sh, wr, S.upper, S.fore, f);
    return { an, kn, hip, sh, el, wr, ...feet(an, S, f), nose: add(sh, dir(-lean, f), S.head) };
  }

  function simRun(t, S, o, f) {
    const cadence = o.cadence || 172; // steps per minute
    const cycle = 120 / cadence; // one stride (two steps) in seconds
    const reach = o.overstride ? 34 : 14; // thigh angle forward at contact
    const hipBase = 0.86 - (S.shin + S.thigh) * 0.97;
    const bounce = (o.bounce || 0.015) * Math.abs(Math.sin((2 * Math.PI * t) / cycle));
    const hip = { x: 0.9, y: hipBase - bounce, v: 1 };
    const leg = (phase) => {
      // phase 0 = contact. Stance until 0.4, then swing.
      const ph = ((phase % 1) + 1) % 1;
      let thigh, kneeFlex;
      if (ph < 0.4) {
        thigh = lerp(reach, -20, ph / 0.4);
        kneeFlex = 15 + 25 * Math.sin((Math.PI * ph) / 0.4);
      } else {
        const q = (ph - 0.4) / 0.6;
        thigh = lerp(-20, reach + 12, q) - (q > 0.85 ? (q - 0.85) * 60 : 0);
        kneeFlex = 20 + 80 * Math.sin(Math.PI * Math.min(1, q * 1.1));
      }
      if (o.overstride && ph < 0.05) kneeFlex = 6;
      const kn = add(hip, dir(180 - thigh, f), S.thigh);
      const an = add(kn, dir(180 - thigh + kneeFlex, f), S.shin);
      return { kn, an, ...feet(an, S, f) };
    };
    const a = leg(t / cycle);
    const b = leg(t / cycle + 0.5);
    // Keep the lowest foot on the ground line by lifting the swing leg is implicit; shift so stance foot touches 0.86.
    const ground = Math.max(a.an.y, b.an.y);
    const dy = 0.86 - ground;
    const shiftAll = (pt) => ({ x: pt.x, y: pt.y + dy, v: 1 });
    const lean = o.lean ?? 7;
    const hip2 = shiftAll(hip);
    const sh = add(hip2, dir(lean, f), S.torso);
    const swing = Math.sin((2 * Math.PI * t) / cycle) * 35;
    const el = add(sh, dir(180 + swing, f), S.upper);
    const wr = add(el, dir(180 + swing - 95 * f * f, f), S.fore);
    const pose = { hip: hip2, sh, el, wr, nose: add(sh, dir(lean, f), S.head) };
    for (const k of ['kn', 'an', 'he', 'ft']) {
      pose[k] = shiftAll(a[k]);
      pose['o' + k] = shiftAll(b[k]);
    }
    pose.osh = { ...sh };
    pose.ohip = { ...hip2 };
    pose.oel = add(sh, dir(180 - swing, f), S.upper);
    pose.owr = add(pose.oel, dir(180 - swing - 95, f), S.fore);
    return pose;
  }

  // ---------- Motiq 1.7 simulations ----------

  // Single-leg RDL: near leg stands with a soft knee, the back leg rises in line with the torso (o.drop lets it hang).
  function simSLDL(p, S, o, f) {
    const an = { x: 0.85, y: 0.86, v: 1 };
    const kn = add(an, dir(lerp(0, o.squat ? 28 : 8, p), f), S.shin);
    const hip = add(kn, dir(lerp(0, o.squat ? -70 : -22, p), f), S.thigh);
    const torsoA = lerp(0, o.torso ?? 70, p);
    const sh = add(hip, dir(torsoA, f), S.torso);
    const legA = 180 + torsoA * (1 - (o.drop ?? 0)) - 4;
    const okn = add(hip, dir(legA, f), S.thigh);
    const oan = add(okn, dir(legA + 6, f), S.shin);
    const sway = (o.wobble || 0) * Math.sin(p * Math.PI * 3);
    const shift = (pt) => ({ ...pt, x: pt.x + sway });
    const arm = S.upper + S.fore;
    const wr = { x: sh.x, y: sh.y + arm * 0.98, v: 1 };
    const el = { x: sh.x, y: sh.y + S.upper, v: 1 };
    const pose = { an: shift(an), kn, hip, sh, el, wr, ...feet(shift(an), S, f), okn, oan, ohip: { ...hip }, ohe: { x: oan.x - f * 0.03, y: oan.y - 0.005, v: 1 }, oft: { x: oan.x + f * 0.02, y: oan.y + 0.03, v: 1 }, nose: add(sh, dir(torsoA + 5, f), S.head) };
    return pose;
  }

  // Lateral lunge, front-on: hips move over the near (left of picture) foot and drop; o.valgus pulls that knee in.
  function simLateralLunge(p, S, o) {
    const A = o.aspect || 16 / 9, cx = 0.5 * A;
    const an = { x: cx - 0.3, y: 0.86, v: 1 }, oan = { x: cx + 0.3, y: 0.86, v: 1 };
    const standH = Math.sqrt((S.shin + S.thigh) ** 2 - 0.22 ** 2);
    const hc = { x: lerp(cx, cx - 0.18, p), y: 0.86 - lerp(standH * 0.98, standH * (1 - (o.depth ?? 0.38)), p), v: 1 };
    const hip = { x: hc.x - 0.07, y: hc.y, v: 1 }, ohip = { x: hc.x + 0.07, y: hc.y, v: 1 };
    const kn = { x: lerp((hip.x + an.x) / 2, an.x - 0.04, p) + (o.valgus || 0) * p, y: (hip.y + an.y) / 2 + 0.02 * p, v: 1 };
    const okn = { x: (ohip.x + oan.x) / 2, y: (ohip.y + oan.y) / 2 - (o.bendTrail || 0) * p, v: 1 };
    const tilt = lerp(0, o.lean ?? 15, p);
    const shc = add(hc, dir(-tilt, 1), S.torso);
    const sh = { x: shc.x - 0.1, y: shc.y, v: 1 }, osh = { x: shc.x + 0.1, y: shc.y, v: 1 };
    const pose = { an, oan, hip, ohip, kn, okn, sh, osh, el: { x: sh.x, y: sh.y + S.upper, v: 1 }, oel: { x: osh.x, y: osh.y + S.upper, v: 1 }, wr: { x: sh.x, y: sh.y + S.upper + S.fore, v: 1 }, owr: { x: osh.x, y: osh.y + S.upper + S.fore, v: 1 }, nose: { x: shc.x, y: shc.y - S.head, v: 1 } };
    pose.he = { x: an.x, y: an.y + 0.03, v: 1 };
    pose.ohe = { x: oan.x, y: oan.y + 0.03, v: 1 };
    pose.ft = { x: an.x - 0.02, y: an.y + 0.035, v: 1 };
    pose.oft = { x: oan.x + 0.02, y: oan.y + 0.035, v: 1 };
    return pose;
  }

  // Single-leg squat. Front-on: stand on the near leg, the other foot held up in front; o.valgus, o.hipDrop.
  // Side-on: a squat on the near leg with the other leg held out in front.
  function simPistol(p, S, o, f) {
    if (o.view !== 'front') {
      const base = simSquat(p, S, { ...o, depth: o.depth ?? -105, lean: o.lean ?? 35 }, f);
      const okn = add(base.hip, dir(lerp(180, 100, p), f), S.thigh);
      const oan = add(okn, dir(lerp(180, 95, p), f), S.shin);
      return { ...base, ohip: { ...base.hip }, okn, oan, ohe: { x: oan.x - f * 0.01, y: oan.y + 0.02, v: 1 }, oft: { x: oan.x + f * 0.05, y: oan.y - 0.01, v: 1 } };
    }
    const A = o.aspect || 16 / 9, cx = 0.5 * A;
    const an = { x: cx - 0.06, y: 0.86, v: 1 };
    const sink = lerp(0, 0.24, p);
    const hip = { x: cx - 0.07, y: 0.86 - (S.shin + S.thigh) * 0.98 + sink, v: 1 };
    const ohip = { x: cx + 0.07, y: hip.y + (o.hipDrop || 0) * p, v: 1 };
    const kn = { x: lerp((hip.x + an.x) / 2, an.x, p) + (o.valgus || 0) * p, y: (hip.y + an.y) / 2, v: 1 };
    const okn = { x: ohip.x + 0.01, y: ohip.y + S.thigh * 0.4, v: 1 };
    const oan = { x: ohip.x + 0.01, y: Math.min(0.8, okn.y + 0.05), v: 1 };
    const shc = { x: cx, y: hip.y - S.torso, v: 1 };
    const sh = { x: cx - 0.1, y: shc.y, v: 1 }, osh = { x: cx + 0.1, y: shc.y, v: 1 };
    return { an, oan, hip, ohip, kn, okn, sh, osh, el: { x: sh.x - 0.02, y: sh.y + S.upper * 0.5, v: 1 }, oel: { x: osh.x + 0.02, y: osh.y + S.upper * 0.5, v: 1 }, wr: { x: sh.x, y: sh.y + 0.02, v: 1 }, owr: { x: osh.x, y: osh.y + 0.02, v: 1 }, nose: { x: cx, y: shc.y - S.head, v: 1 }, he: { x: an.x, y: an.y + 0.03, v: 1 }, ft: { x: an.x - 0.02, y: an.y + 0.035, v: 1 }, ohe: { x: oan.x, y: oan.y + 0.03, v: 1 }, oft: { x: oan.x + 0.02, y: oan.y + 0.035, v: 1 } };
  }

  // Jump squat: dip, drive up, flight, land and sink. o.stiff lands without bending, o.short leaves the knees bent at takeoff.
  function simJumpSquat(p, S, o, f) {
    const c = p; // 0..1 per rep (p is the rep's phase here)
    let bend, lift = 0;
    if (c < 0.3) bend = Math.sin((c / 0.3) * (Math.PI / 2)) * 1;
    else if (c < 0.42) bend = 1 - (c - 0.3) / 0.12;
    else if (c < 0.62) (bend = o.short ? 0.35 : 0), (lift = Math.sin(((c - 0.42) / 0.2) * Math.PI) * 0.12);
    else if (c < 0.8) bend = Math.sin(((c - 0.62) / 0.18) * Math.PI) * (o.stiff ? 0.05 : 0.6);
    else bend = 0;
    const pose = o.view === 'front' ? simFrontSquat(bend, S, { ...o, depth: -75 }) : simSquat(bend, S, { depth: -75, lean: 30 }, f);
    const up = (pt) => (pt ? { ...pt, y: pt.y - lift } : pt);
    const out = {};
    for (const [k, v] of Object.entries(pose)) out[k] = up(v);
    return out;
  }

  // Snatch: hang, extend, pull under and catch overhead. o.extension stops short, o.bent catches with bent arms, o.forward catches in front.
  function simSnatch(p, S, o, f) {
    const an = { x: 0.85, y: 0.86, v: 1 };
    const q = Math.min(1, p / 0.55), r = Math.max(0, (p - 0.55) / 0.45);
    const shinA = lerp(20, 0, q) + 25 * r;
    const kn = add(an, dir(shinA, f), S.shin);
    const thighA = lerp(-45, o.extension ? -o.extension : 0, q) - 50 * r;
    const hip = add(kn, dir(thighA, f), S.thigh);
    const torsoA = lerp(40, 0, q) + 12 * r;
    const sh = add(hip, dir(torsoA, f), S.torso);
    const arm = S.upper + S.fore;
    let wr, el;
    if (r === 0) {
      wr = { x: lerp(an.x + f * 0.05, hip.x + f * 0.02, q), y: lerp(sh.y + arm * 0.95, sh.y + arm * 0.9, q), v: 1 };
      el = ik2(sh, wr, S.upper, S.fore, f);
    } else {
      const reach = arm * (o.bent ? 0.8 : 0.9995);
      const target = { x: an.x + f * (o.forward || 0.01), y: sh.y - Math.sqrt(Math.max(0, reach * reach - (an.x + f * (o.forward || 0.01) - sh.x) ** 2)) };
      if (!o.bent) target.y += 0.0005;
      wr = { x: lerp(hip.x, target.x, r), y: lerp(sh.y + arm * 0.9, target.y, r), v: 1 };
      el = ik2(sh, wr, S.upper, S.fore, -f);
    }
    return { an, kn, hip, sh, el, wr, ...feet(an, S, f), nose: add(sh, dir(torsoA, f), S.head) };
  }

  // Good morning: bar on the back (hands by the shoulders), hinge with soft knees.
  function simGoodMorning(p, S, o, f) {
    const pose = simRDL(p, S, { ...o, torso: o.torso ?? 75 }, f);
    pose.el = add(pose.sh, dir(lerp(200, 200 + 75, p), f), S.upper * 0.7);
    pose.wr = add(pose.el, dir(lerp(20, 95, p), f), S.fore * 0.6);
    return pose;
  }

  // Loaded carry: walking at a steady pace. Side: o.lean, o.sway. Front: o.tilt (shoulders, degrees), o.side (trunk lean).
  function simCarry(t, S, o, f) {
    const step = Math.sin(t * Math.PI * 2 * 0.9);
    if (o.view === 'front') {
      const A = o.aspect || 16 / 9, cx = 0.5 * A;
      const hipY = 0.86 - (S.shin + S.thigh) * 0.98 - 0.005 * Math.abs(step);
      const hip = { x: cx - 0.07, y: hipY, v: 1 }, ohip = { x: cx + 0.07, y: hipY, v: 1 };
      const lean = o.side || 0;
      const shc = add({ x: cx, y: hipY }, dir(-lean, 1), S.torso);
      const tl = Math.tan(rad(o.tilt || 0)) * 0.1;
      const sh = { x: shc.x - 0.1, y: shc.y + tl, v: 1 }, osh = { x: shc.x + 0.1, y: shc.y - tl, v: 1 };
      const an = { x: cx - 0.06, y: 0.86 - Math.max(0, step) * 0.02, v: 1 }, oan = { x: cx + 0.06, y: 0.86 - Math.max(0, -step) * 0.02, v: 1 };
      return { an, oan, hip, ohip, kn: { x: an.x, y: (hip.y + an.y) / 2, v: 1 }, okn: { x: oan.x, y: (ohip.y + oan.y) / 2, v: 1 }, sh, osh, el: { x: sh.x - 0.01, y: sh.y + S.upper, v: 1 }, oel: { x: osh.x + 0.01, y: osh.y + S.upper, v: 1 }, wr: { x: sh.x - 0.01, y: sh.y + S.upper + S.fore, v: 1 }, owr: { x: osh.x + 0.01, y: osh.y + S.upper + S.fore, v: 1 }, nose: { x: shc.x, y: shc.y - S.head, v: 1 }, he: { x: an.x, y: an.y + 0.03, v: 1 }, ft: { x: an.x - 0.02, y: an.y + 0.035, v: 1 }, ohe: { x: oan.x, y: oan.y + 0.03, v: 1 }, oft: { x: oan.x + 0.02, y: oan.y + 0.035, v: 1 } };
    }
    const hip = { x: 0.9, y: 0.86 - (S.shin + S.thigh) * 0.98, v: 1 };
    const leg = (s) => {
      const kn = add(hip, dir(180 - 18 * s, f), S.thigh);
      const an = add(kn, dir(180 - 18 * s + 10 * Math.max(0, -s), f), S.shin);
      return { kn, an, ...feet(an, S, f) };
    };
    const a = leg(step), b = leg(-step);
    const ground = Math.max(a.an.y, b.an.y), dy = 0.86 - ground;
    const sh0 = { x: hip.x, y: hip.y + dy };
    const lean = (o.lean ?? 2) + (o.sway || 0) * Math.sin(t * 7);
    const sh = add(sh0, dir(lean, f), S.torso);
    const pose = { hip: { ...hip, y: hip.y + dy }, sh, el: { x: sh.x, y: sh.y + S.upper, v: 1 }, wr: { x: sh.x, y: sh.y + S.upper + S.fore, v: 1 }, nose: add(sh, dir(lean, f), S.head) };
    for (const k of ['kn', 'an', 'he', 'ft']) {
      pose[k] = { ...a[k], y: a[k].y + dy };
      pose['o' + k] = { ...b[k], y: b[k].y + dy };
    }
    pose.ohip = { ...pose.hip };
    pose.osh = { ...sh };
    return pose;
  }

  // Rotational throw, front-on: hips turn first, shoulders follow (o.together turns them together, o.narrow stance).
  function simThrow(p, S, o) {
    const A = o.aspect || 16 / 9, cx = 0.5 * A;
    const hipT = Math.max(0, Math.min(1, (p - 0.2) / 0.35));
    const shT = Math.max(0, Math.min(1, (p - (o.together ? 0.2 : 0.35)) / 0.3));
    // Turn angles from the start (wind-up has the shoulders turned back).
    const hipRot = lerp(10, 80, hipT), shRot = lerp(o.together ? 10 : 45, 85, shT) * (shT > 0 ? 1 : 1);
    const hw = 0.16 * Math.abs(Math.cos(rad(hipRot))), sw = 0.24 * Math.abs(Math.cos(rad(shRot)));
    const base = o.narrow ? 0.12 : 0.34;
    const an = { x: cx - base / 2, y: 0.86, v: 1 }, oan = { x: cx + base / 2, y: 0.86, v: 1 };
    const hipY = 0.86 - (S.shin + S.thigh) * 0.95;
    const hip = { x: cx - hw / 2, y: hipY, v: 1 }, ohip = { x: cx + hw / 2, y: hipY, v: 1 };
    const shY = hipY - S.torso;
    const sh = { x: cx - sw / 2, y: shY, v: 1 }, osh = { x: cx + sw / 2, y: shY, v: 1 };
    const kn = { x: (hip.x + an.x) / 2, y: (hipY + 0.86) / 2, v: 1 }, okn = { x: (ohip.x + oan.x) / 2, y: (hipY + 0.86) / 2, v: 1 };
    return { an, oan, hip, ohip, kn, okn, sh, osh, el: { x: sh.x, y: shY + S.upper * 0.7, v: 1 }, oel: { x: osh.x, y: shY + S.upper * 0.7, v: 1 }, wr: { x: cx, y: shY + 0.12, v: 1 }, owr: { x: cx + 0.02, y: shY + 0.12, v: 1 }, nose: { x: cx, y: shY - S.head, v: 1 }, he: { x: an.x, y: an.y + 0.03, v: 1 }, ft: { x: an.x - 0.02, y: an.y + 0.035, v: 1 }, ohe: { x: oan.x, y: oan.y + 0.03, v: 1 }, oft: { x: oan.x + 0.02, y: oan.y + 0.035, v: 1 } };
  }

  // Joints object -> 33 BlazePose landmarks (normalised). Side view mirrors missing far-side joints.
  function simRow(p, S, o, f) {
    const an = { x: 0.85, y: 0.86, v: 1 };
    const kn = add(an, dir(15, f), S.shin);
    const hip = add(kn, dir(-20, f), S.thigh);
    const torsoA = (o.torso ?? 65) - (o.swing || 0) * p;
    const sh = add(hip, dir(torsoA, f), S.torso);
    const el = add(sh, dir(lerp(180, o.pull ?? 272, p), f), S.upper);
    const wr = add(el, dir(180, f), S.fore);
    return { an, kn, hip, sh, el, wr, ...feet(an, S, f), nose: add(sh, dir(torsoA + 10, f), S.head) };
  }

  function simPullup(p, S0, o, f) {
    // Scaled down so a full hang still fits in the frame.
    const S = Object.fromEntries(Object.entries(S0).map(([k, v]) => [k, v * 0.85]));
    const wr = { x: 0.7, y: 0.06, v: 1 };
    const arm = S.upper + S.fore;
    const sh = { x: wr.x - f * 0.02, y: lerp(wr.y + arm * (o.hang ?? 0.995), wr.y + (o.top ?? 0.04), p), v: 1 };
    const el = ik2(sh, wr, S.upper, S.fore, -f);
    const kip = (o.kip || 0) * Math.sin(Math.PI * p);
    const hip = { x: sh.x + f * kip, y: sh.y + S.torso, v: 1 };
    const kn = { x: hip.x + f * kip * 0.8, y: hip.y + S.thigh, v: 1 };
    const an = { x: kn.x + f * kip * 0.5, y: kn.y + S.shin, v: 1 };
    return { an, kn, hip, sh, el, wr, ...feet(an, S, f), nose: { x: sh.x + f * 0.01, y: sh.y - S.head, v: 1 } };
  }

  function simHipThrust(p, S, o, f) {
    const an = { x: 0.9, y: 0.86, v: 1 };
    const kn = add(an, dir(o.shin ?? 5, f), S.shin);
    const thighA = lerp(-130, -90, p);
    const hipAngle = lerp(100, o.lockout ?? 176, p);
    const hip = add(kn, dir(thighA, f), S.thigh);
    const torsoA = thighA + (180 - hipAngle);
    const sh = add(hip, dir(torsoA, f), S.torso);
    const el = add(sh, dir(160, f), S.upper * 0.6);
    const wr = add(el, dir(60, f), S.fore * 0.6);
    return { an, kn, hip, sh, el, wr, ...feet(an, S, f), nose: add(sh, dir(torsoA, f), S.head) };
  }

  // p 0 -> 0.6: pull from the floor to full extension; 0.6 -> 1: pull under into the rack.
  function simClean(p, S, o, f) {
    const an = { x: 0.85, y: 0.86, v: 1 };
    const q = Math.min(1, p / 0.6), r = Math.max(0, (p - 0.6) / 0.4);
    const shinA = lerp(25, 0, q) + 20 * r;
    const kn = add(an, dir(shinA, f), S.shin);
    const thighA = lerp(-60, o.extension ? -o.extension : 0, q) - 35 * r;
    const hip = add(kn, dir(thighA, f), S.thigh);
    const torsoA = lerp(55, 0, q) + 8 * r;
    const sh = add(hip, dir(torsoA, f), S.torso);
    const arm = S.upper + S.fore;
    let el, wr;
    if (r === 0) {
      wr = { x: lerp(an.x + f * 0.03, hip.x + f * (o.barAway || 0.01), q), y: sh.y + arm * 0.97, v: 1 };
      wr.y = Math.min(wr.y, Math.sqrt(Math.max(0, arm * arm - (wr.x - sh.x) ** 2)) + sh.y);
      el = ik2(sh, wr, S.upper, S.fore, f);
    } else {
      el = add(sh, dir(lerp(180, o.elbows ?? 80, r), f), S.upper);
      wr = { x: lerp(hip.x + f * 0.01, sh.x + f * 0.04, r), y: lerp(sh.y + arm * 0.9, sh.y - 0.01, r), v: 1 };
    }
    return { an, kn, hip, sh, el, wr, ...feet(an, S, f), nose: add(sh, dir(torsoA, f), S.head) };
  }

  function simStart(t, S, o, f) {
    const go = Math.max(0, t - 0.4);
    const x0 = 0.4 + f * 0.25 * go * go;
    const lean = go === 0 ? (o.lean ?? 50) : lerp(o.lean ?? 50, o.endLean ?? 30, Math.min(1, go / 1.3));
    const ph = go * 2 * Math.PI * 2.2;
    const hip = { x: x0, y: 0.86 - (S.thigh + S.shin) * 0.95, v: 1 };
    const sh = add(hip, dir(lean, f), S.torso);
    const leg = (s) => {
      const kn = add(hip, dir(lean - 110 + 60 * Math.sin(ph + s) + 180, f), S.thigh);
      const an = add(kn, dir(o.shin ?? 45, f), -S.shin);
      return { kn, an: { x: an.x, y: Math.min(0.88, an.y), v: 1 } };
    };
    const a = leg(0), b = leg(Math.PI);
    const el = add(sh, dir(180 + 70 * Math.sin(ph), f), S.upper);
    const wr = add(el, dir(120 + 70 * Math.sin(ph), f), S.fore);
    const oel = add(sh, dir(180 - 70 * Math.sin(ph), f), S.upper);
    const owr = add(oel, dir(120 - 70 * Math.sin(ph), f), S.fore);
    return { an: a.an, kn: a.kn, oan: b.an, okn: b.kn, hip, ohip: hip, sh, osh: sh, el, wr, oel, owr, ...feet(a.an, S, f), nose: add(sh, dir(lean, f), S.head) };
  }

  // ---------- Motiq 1.0 simulations ----------

  // Kettlebell swing: soft knees, hips back. o.squat bends the knees (fault), o.leanBack leans back at the top.
  function simSwing(p, S, o, f) {
    const an = { x: 0.85, y: 0.86, v: 1 };
    const kn = add(an, dir(lerp(0, o.squat ? 30 : 10, p), f), S.shin);
    const hip = add(kn, dir(lerp(0, o.squat ? -72 : -28, p), f), S.thigh);
    const torsoA = lerp(-(o.leanBack || 0), o.torso ?? 62, p);
    const sh = add(hip, dir(torsoA, f), S.torso);
    const armA = lerp(80, 175, p); // arms out in front at the top, between the legs at the bottom
    const el = add(sh, dir(torsoA + armA, f), S.upper);
    const wr = add(el, dir(torsoA + armA, f), S.fore);
    return { an, kn, hip, sh, el, wr, ...feet(an, S, f), nose: add(sh, dir(torsoA, f), S.head) };
  }

  // Step-up: lead foot on a box. p = 1 is standing tall on the box.
  function simStepUp(p, S0, o, f) {
    // Filmed from further back so the head stays in frame on top of the box.
    const S = Object.fromEntries(Object.entries(S0).map(([k, v]) => [k, v * 0.82]));
    const an = { x: 0.9, y: 0.74, v: 1 };
    const k = lerp(95, o.lockout ?? 176, p);
    const shinA = lerp(o.shinLean ?? 22, 0, p);
    const kn = add(an, dir(shinA, f), S.shin);
    const hip = add(kn, dir(shinA - (180 - k), f), S.thigh);
    const torsoA = lerp(o.lean ?? 18, 3, p);
    const sh = add(hip, dir(torsoA, f), S.torso);
    const arms = armsFromShoulder(sh, S, f);
    const oan = { x: lerp(an.x - f * 0.3, hip.x - f * 0.04, p), y: lerp(0.9, hip.y + (S.thigh + S.shin) * 0.85, p), v: 1 };
    const okn = ik2(hip, oan, S.thigh, S.shin, f > 0 ? -1 : 1);
    return { an, kn, hip, sh, ...arms, ...feet(an, S, f), oan, okn, ohip: { ...hip }, ohe: { x: oan.x - f * 0.02, y: oan.y + 0.02, v: 1 }, oft: { x: oan.x + f * 0.05, y: oan.y + 0.03, v: 1 }, nose: add(sh, dir(torsoA, f), S.head) };
  }

  // Push press: a short dip and drive before the press. o.dip sets knee bend, o.dipLean tips the torso in the dip.
  function simPushPress(p, S, o, f) {
    const an = { x: 0.85, y: 0.86, v: 1 };
    const bend = p < 0.35 ? Math.sin((Math.PI * p) / 0.35) * (o.dip ?? 24) : 0;
    const kn = add(an, dir(bend / 2, f), S.shin);
    const hip = add(kn, dir(-bend / 2, f), S.thigh);
    const torsoA = -lerp(0, o.lean ?? 3, p) + (o.dipLean || 0) * (bend / Math.max(1, o.dip ?? 24));
    const sh = add(hip, dir(torsoA, f), S.torso);
    const q = Math.max(0, (p - 0.2) / 0.8);
    const rack = { x: sh.x + f * 0.03, y: sh.y - 0.01 };
    const over = { x: an.x + f * (o.forward || 0.02), y: sh.y - (S.upper + S.fore) * (o.lockout ?? 0.99) };
    const wr = { x: lerp(rack.x, over.x, q), y: lerp(rack.y, over.y, q), v: 1 };
    const el = ik2(sh, wr, S.upper, S.fore, f);
    return { an, kn, hip, sh, el, wr, ...feet(an, S, f), nose: add(sh, dir(torsoA, f), S.head) };
  }

  // Nordic curl: kneeling, heels held, the body falls forward from the knees. o.range = how far (degrees from
  // vertical), o.hipBend bends at the hips (fault).
  function simNordic(p, S, o, f) {
    const kn = { x: 0.7, y: 0.84, v: 1 };
    const an = { x: kn.x - f * S.shin, y: 0.85, v: 1 };
    const thighA = lerp(0, o.range ?? 72, p);
    const hip = add(kn, dir(thighA, f), S.thigh);
    const torsoA = thighA + (o.hipBend || 0) * p;
    const sh = add(hip, dir(torsoA, f), S.torso);
    const el = add(sh, dir(torsoA + 150, f), S.upper);
    const wr = add(el, dir(torsoA + 60, f), S.fore);
    return { an, kn, hip, sh, el, wr, he: { x: an.x - f * 0.02, y: an.y - 0.03, v: 1 }, ft: { x: an.x - f * 0.05, y: an.y, v: 1 }, nose: add(sh, dir(torsoA, f), S.head) };
  }

  // Forearm plank held for o.seconds. o.sag > 0 drops the hips, < 0 piks them; o.wobble adds movement.
  function simPlank(t, S, o, f) {
    const an = { x: 0.35, y: 0.84, v: 1 };
    const sag = (o.sag || 0) + (o.wobble || 0) * Math.sin(t * 5);
    const base = 76 + Math.sin(t * 1.3) * 0.4; // breathing
    const kn = add(an, dir(base, f), S.shin);
    const hip = add(kn, dir(base + sag * 0.8, f), S.thigh);
    const sh = add(hip, dir(base - sag * 1.6, f), S.torso);
    const el = { x: sh.x, y: sh.y + S.upper, v: 1 };
    const wr = add(el, dir(90, f), S.fore);
    return { an, kn, hip, sh, el, wr, ...feet(an, S, f), nose: add(sh, dir(base + 4, f), S.head) };
  }

  // Lateral bound landing from the front: a front-on squat-shaped landing; o.trunk leans the upper body sideways.
  function simBoundLanding(p, S, o) {
    const pose = simFrontSquat(p, S, { ...o, depth: o.depth ?? -78 });
    const lean = (o.trunk || 0) * p;
    for (const k of ['sh', 'osh', 'el', 'oel', 'wr', 'owr', 'nose']) if (pose[k]) pose[k] = { ...pose[k], x: pose[k].x + lean };
    return pose;
  }

  function toLandmarks(pose, aspect, front) {
    const lm = Array.from({ length: 33 }, () => [0, 0, 0, 0]);
    const set = (i, p, vis = 0.98) => {
      if (p) lm[i] = [+(p.x / aspect).toFixed(4), +p.y.toFixed(4), 0, vis];
    };
    const near = SIDE_IDX.L, far = SIDE_IDX.R;
    for (const k of Object.keys(near)) {
      set(near[k], pose[k]);
      const o = pose['o' + k] || (front ? null : pose[k] && { x: pose[k].x + 0.006, y: pose[k].y });
      set(far[k], o, front ? 0.98 : 0.7);
    }
    const head = pose.nose || pose.sh;
    for (let i = 0; i <= 10; i++) set(i, { x: head.x + (i % 3) * 0.004, y: head.y - 0.01 + (i > 8 ? 0.02 : 0) });
    for (const [w, ids] of [[pose.wr, [17, 19, 21]], [pose.owr || pose.wr, [18, 20, 22]]]) for (const i of ids) set(i, w && { x: w.x + 0.005, y: w.y + 0.01 }, 0.8);
    return lm;
  }

  const Movement = {
    LM,
    SIDE_IDX,
    BONES,
    EXERCISES,
    angle3,
    fromVertical,
    signedLean,
    ik2,
    smooth,
    percentile,
    detectReps,
    detectView,
    framing,
    angleAdvice,
    recordingQuality,
    chooseSide,
    detectFacing,
    joints,
    segmentLengths,
    analyze,
    idealPose,
    topFix,
    scoreOf,
    simulate,
    footContacts,
    repairSwaps,
    smoothFrames,
    sideCorrect,
    clean,
    slowMotionGuess,
    adjustBand,
    clipFeatures,
    guessExercise,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Movement;
  else root.Movement = Movement;
})(typeof window !== 'undefined' ? window : globalThis);
