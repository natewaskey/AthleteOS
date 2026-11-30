/*
 * More data points from the camera (ideas 18, 20-23, 25). Pure, no DOM.
 *
 *   18 3D angles: MediaPipe also returns "world" landmarks, in metres around the hips, so joint angles do not
 *      shrink when the camera is a little off to the side.
 *        angles3D(frame, side) -> { knee, hip, elbow, trunk, kneeIn } (degrees)
 *        summary3D(result, frames) -> { knee, hip, trunk, kneeIn, n } at each rep's key frame (median) or null
 *   20 Hands and feet, from the hand and foot points the pose model already finds (heel, toe, index finger):
 *        extremities(frames, side, aspect) -> { heelLift, toeOut: { L, R }, wristExt, gripWidth }
 *   22 Real frame timing and blur:
 *        timing(times) -> { fps, dropped, jitterMs, gaps }
 *        sharpness(gray, w, h) -> variance of the Laplacian (higher = sharper)
 *        blur(frames) -> { share, idx } frames much softer than the clip's own typical sharpness
 *   23 "Not measured" instead of a guess:
 *        coverage(result, frames) -> { overall, byCheck: { id: share } } share of rep frames where the joint was seen
 *        gate(result, frames, { min }) -> result, with checks under `min` coverage set to "Not measured"
 *   21 Two phones at once:
 *        syncOffset(a, b) -> { offset, r, ok }   lines the clips up by the movement itself (no clap or beep needed)
 *        fuseWorld(framesA, framesB, offset) -> frames with world points from both phones, turned to match
 *        pairReps(resA, resB, offset) -> [{ a, b, dt }]
 *   25 Baseball camera tests (experimental):
 *        hipShoulder(frames) -> { value (degrees), at }   most hip-shoulder separation before the arm comes through
 *        stride(frames, aspect, heightCm) -> { value (% of height), cm, at }
 *        throwSpeed(frames, aspect, heightCm) -> { value (m/s), mph, at }   hand speed at release, a stand-in for ball speed
 * Browser: window.CameraPlus. Node: require('./camera-plus.js').
 */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const M = node ? require('./movement.js') : root.Movement;
  const VIS = 0.5;
  const IDX = { L: { sh: 11, el: 13, wr: 15, idx: 19, hip: 23, kn: 25, an: 27, he: 29, ft: 31 }, R: { sh: 12, el: 14, wr: 16, idx: 20, hip: 24, kn: 26, an: 28, he: 30, ft: 32 } };
  const deg = (r) => (r * 180) / Math.PI;
  const median = (xs) => {
    const s = xs.filter((x) => x != null && isFinite(x)).sort((a, b) => a - b);
    if (!s.length) return null;
    const k = Math.floor(s.length / 2);
    return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2;
  };
  const r1 = (x) => (x == null || !isFinite(x) ? null : Math.round(x * 10) / 10);
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => Math.hypot(a[0], a[1], a[2]);
  const unit = (a) => {
    const n = norm(a);
    return n ? mul(a, 1 / n) : [0, 0, 0];
  };
  const midp = (a, b) => mul(add(a, b), 0.5);
  function ang(a, b, c) {
    const u = sub(a, b), v = sub(c, b);
    const n = norm(u) * norm(v);
    return n ? deg(Math.acos(Math.max(-1, Math.min(1, dot(u, v) / n)))) : null;
  }
  const seen = (f, i) => !!(f && f.lm && f.lm[i] && (f.lm[i][3] ?? 1) >= VIS);
  const W = (f, i) => (f && f.w && f.w[i] ? f.w[i] : null);

  // ---------- 18: 3D angles from world landmarks ----------

  /*
   * World landmarks: x to the athlete's left/right, y down, z towards/away from the camera, metres, origin
   * between the hips. Knee and hip angles are true 3D angles. kneeIn: how far the knee drifts inside the
   * hip-ankle line, as an angle seen from the front of the body (the frontal-plane projection angle).
   */
  function angles3D(frame, side = 'L') {
    if (!frame || !frame.w) return null;
    const s = IDX[side] || IDX.L;
    const o = IDX[side === 'L' ? 'R' : 'L'];
    const p = (i) => W(frame, i);
    const need = [s.sh, s.hip, s.kn, s.an, o.hip, o.sh];
    if (need.some((i) => !p(i) || !seen(frame, i))) return null;
    const knee = 180 - ang(p(s.hip), p(s.kn), p(s.an));
    const hip = 180 - ang(p(s.sh), p(s.hip), p(s.kn));
    const elbow = p(s.el) && p(s.wr) && seen(frame, s.el) && seen(frame, s.wr) ? 180 - ang(p(s.sh), p(s.el), p(s.wr)) : null;
    const midHip = midp(p(s.hip), p(o.hip));
    const midSh = midp(p(s.sh), p(o.sh));
    const trunkV = sub(midSh, midHip);
    const trunk = deg(Math.acos(Math.max(-1, Math.min(1, -trunkV[1] / (norm(trunkV) || 1)))));
    // Frontal plane of the body: spanned by the hip line and straight up.
    const hipLine = unit(sub(p(o.hip), p(s.hip)));
    const up = [0, -1, 0];
    const fwd = unit(cross(hipLine, up));
    const proj = (v) => sub(v, mul(fwd, dot(v, fwd)));
    const thigh = proj(sub(p(s.kn), p(s.hip)));
    const shin = proj(sub(p(s.an), p(s.kn)));
    let kneeIn = null;
    if (norm(thigh) > 0.05 && norm(shin) > 0.05) {
      const a = deg(Math.acos(Math.max(-1, Math.min(1, dot(thigh, shin) / (norm(thigh) * norm(shin))))));
      // Positive when the knee sits towards the other leg (medial) of the hip-ankle line.
      const lineMid = midp(p(s.hip), p(s.an));
      const medial = dot(sub(p(s.kn), lineMid), hipLine) > 0;
      kneeIn = medial ? a : -a;
    }
    return { knee: r1(knee), hip: r1(hip), elbow: r1(elbow), trunk: r1(trunk), kneeIn: r1(kneeIn) };
  }

  function summary3D(result, frames) {
    const fr = (frames || []).filter((f) => f && f.lm && f.lm.length >= 33);
    if (!fr.some((f) => f.w)) return null;
    const keys = result && result.reps && result.reps.length ? result.reps.map((r) => r.key) : [];
    if (!keys.length) return null;
    const list = keys.map((k) => angles3D(fr[k], result.side || 'L')).filter(Boolean);
    if (!list.length) return null;
    const m = (k) => r1(median(list.map((x) => x[k])));
    return { knee: m('knee'), hip: m('hip'), trunk: m('trunk'), kneeIn: m('kneeIn'), n: list.length };
  }

  // ---------- 20: hands and feet ----------

  function extremities(frames, side = 'L', aspect = 16 / 9) {
    const fr = (frames || []).filter((f) => f && f.lm && f.lm.length >= 33);
    if (fr.length < 3) return null;
    const s = IDX[side] || IDX.L;
    const P = (f, i) => ({ x: f.lm[i][0] * aspect, y: f.lm[i][1] });
    // Heel lift: heel rises relative to the toe, as a share of shin length (side-on).
    const rel = fr.filter((f) => [s.he, s.ft, s.kn, s.an].every((i) => seen(f, i))).map((f) => {
      const shin = Math.hypot(P(f, s.kn).x - P(f, s.an).x, P(f, s.kn).y - P(f, s.an).y) || 1;
      return (P(f, s.ft).y - P(f, s.he).y) / shin;
    });
    let heelLift = null;
    if (rel.length >= 3) {
      const base = M.percentile(rel, 0.2);
      heelLift = r1(Math.max(0, (M.percentile(rel, 0.95) - base) * 100));
    }
    // Toes out: heel-to-toe line on the floor, from the world points (works from the front or at an angle).
    const toeOut = {};
    for (const sd of ['L', 'R']) {
      const k = IDX[sd], o = IDX[sd === 'L' ? 'R' : 'L'];
      const vals = fr.filter((f) => f.w && [k.he, k.ft, k.hip, o.hip].every((i) => W(f, i))).map((f) => {
        const hipLine = unit(sub(W(f, o.hip), W(f, k.hip)));
        const fwd = unit(cross(hipLine, [0, -1, 0]));
        const foot = sub(W(f, k.ft), W(f, k.he));
        const flat = [foot[0], 0, foot[2]];
        if (norm(flat) < 0.03) return null;
        const a = deg(Math.acos(Math.max(-1, Math.min(1, dot(unit(flat), fwd)))));
        // Toes pointing away from the other foot count as "out".
        return dot(flat, hipLine) < 0 ? a : -a;
      });
      toeOut[sd] = r1(median(vals));
    }
    // Wrist bend (elbow, wrist, index finger) and grip width (wrists apart / shoulders apart).
    const wr = fr.filter((f) => [s.el, s.wr, s.idx].every((i) => seen(f, i))).map((f) => {
      const a = P(f, s.el), b = P(f, s.wr), c = P(f, s.idx);
      const u = [a.x - b.x, a.y - b.y], v = [c.x - b.x, c.y - b.y];
      const n = Math.hypot(...u) * Math.hypot(...v);
      return n ? 180 - deg(Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / n)))) : null;
    });
    const grip = fr.filter((f) => [11, 12, 15, 16].every((i) => seen(f, i))).map((f) => {
      const sh = Math.hypot(P(f, 11).x - P(f, 12).x, P(f, 11).y - P(f, 12).y);
      return sh > 0.02 ? Math.hypot(P(f, 15).x - P(f, 16).x, P(f, 15).y - P(f, 16).y) / sh : null;
    });
    return { heelLift, toeOut, wristExt: r1(median(wr)), gripWidth: grip.length ? Math.round(median(grip) * 100) / 100 : null };
  }

  // ---------- 22: frame timing and blur ----------

  function timing(times) {
    const t = (times || []).filter((x) => x != null && isFinite(x));
    if (t.length < 3) return { fps: null, dropped: 0, jitterMs: null, gaps: [] };
    const dts = [];
    for (let i = 1; i < t.length; i++) dts.push(t[i] - t[i - 1]);
    const md = median(dts.filter((d) => d > 0)) || 1 / 30;
    const gaps = [];
    let dropped = 0;
    dts.forEach((d, i) => {
      if (d > md * 1.5) {
        const miss = Math.round(d / md) - 1;
        dropped += miss;
        gaps.push({ at: +t[i].toFixed(3), missing: miss });
      }
    });
    const dev = dts.map((d) => Math.abs(d - md));
    return { fps: Math.round((1 / md) * 10) / 10, dropped, jitterMs: Math.round(median(dev) * 1000 * 10) / 10, gaps };
  }

  // Variance of the 4-neighbour Laplacian on a grayscale image (0-255).
  function sharpness(gray, w, h) {
    if (!gray || w < 3 || h < 3) return null;
    let n = 0, s = 0, s2 = 0;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const v = 4 * gray[i] - gray[i - 1] - gray[i + 1] - gray[i - w] - gray[i + w];
        s += v;
        s2 += v * v;
        n++;
      }
    }
    const m = s / n;
    return Math.round((s2 / n - m * m) * 10) / 10;
  }

  // Frames well under the clip's own typical sharpness (motion blur, focus hunting).
  function blur(frames, { ratio = 0.45 } = {}) {
    const vals = (frames || []).map((f) => (f && f.b != null ? f.b : null));
    const md = median(vals);
    if (md == null || md <= 0) return { share: null, idx: [], median: null };
    const idx = [];
    vals.forEach((v, i) => v != null && v < md * ratio && idx.push(i));
    return { share: Math.round((idx.length / vals.filter((v) => v != null).length) * 100) / 100, idx, median: md };
  }

  // ---------- 23: coverage and "not measured" ----------

  const NEAR = { sh: ['sh', 'hip'], el: ['sh', 'el', 'wr'], wr: ['el', 'wr'], hip: ['hip', 'kn'], kn: ['hip', 'kn', 'an'], an: ['kn', 'an', 'he', 'ft'], he: ['an', 'he', 'ft'], ft: ['an', 'he', 'ft'] };

  function coverage(result, frames) {
    const fr = (frames || []).filter((f) => f && f.lm && f.lm.length >= 33);
    const out = { overall: null, byCheck: {} };
    if (!result || !fr.length) return out;
    const s = IDX[result.side || 'L'];
    const ranges = result.reps && result.reps.length ? result.reps.map((r) => [r.start, r.end]) : [[0, fr.length - 1]];
    const idxs = [];
    for (const [a, b] of ranges) for (let i = Math.max(0, a); i <= Math.min(fr.length - 1, b); i++) idxs.push(i);
    if (!idxs.length) return out;
    const blurry = new Set(blur(fr).idx);
    const okFrame = (i, joints) => !blurry.has(i) && joints.every((j) => seen(fr[i], s[j]));
    const share = (joints) => Math.round((idxs.filter((i) => okFrame(i, joints)).length / idxs.length) * 100) / 100;
    out.overall = share(['sh', 'hip', 'kn', 'an']);
    for (const c of result.checks || []) {
      if (c.info) continue;
      const joints = NEAR[c.joint] || null;
      out.byCheck[c.id] = joints ? share(joints) : out.overall;
    }
    return out;
  }

  // Checks the camera could not see well enough are shown as "Not measured" and left out of the score.
  function gate(result, frames, { min = 0.6 } = {}) {
    if (!result || result.error || !result.checks) return result;
    const cov = coverage(result, frames);
    result.coverage = cov.overall;
    const bl = blur(frames);
    result.blurShare = bl.share;
    for (const c of result.checks) {
      if (c.info) continue;
      const v = cov.byCheck[c.id];
      c.coverage = v;
      if (v != null && v < min) {
        c.notMeasured = true;
        c.measuredStatus = c.status;
        c.status = null;
        c.display = 'Not measured';
        c.whyNot = `The ${c.joint ? JOINT_WORD[c.joint] || 'joint' : 'body'} was only clearly visible in ${Math.round(v * 100)}% of the rep frames (needs ${Math.round(min * 100)}%).`;
      }
    }
    result.score = M.scoreOf(result.checks);
    if (result.suggestions) {
      const off = new Set(result.checks.filter((c) => c.notMeasured).map((c) => c.id));
      result.suggestions = result.suggestions.filter((x) => !off.has(x.id));
    }
    if (result.strengths) {
      const off = new Set(result.checks.filter((c) => c.notMeasured).map((c) => c.label));
      result.strengths = result.strengths.filter((x) => !off.has(x));
    }
    result.notMeasured = result.checks.filter((c) => c.notMeasured).length;
    return result;
  }
  const JOINT_WORD = { sh: 'shoulder', el: 'elbow', wr: 'wrist', hip: 'hip', kn: 'knee', an: 'ankle', he: 'heel', ft: 'foot' };

  // ---------- 21: two phones ----------

  // Height of the hips over time, as a share of body size, so both phones see the same shape.
  function hipSignal(frames) {
    const fr = (frames || []).filter((f) => f && f.lm && f.lm.length >= 33);
    const pts = fr.map((f) => {
      const ok = [11, 12, 23, 24, 27, 28].filter((i) => seen(f, i));
      if (ok.length < 4) return null;
      const hy = (f.lm[23][1] + f.lm[24][1]) / 2;
      const sy = (f.lm[11][1] + f.lm[12][1]) / 2;
      const ay = (f.lm[27][1] + f.lm[28][1]) / 2;
      const size = Math.abs(ay - sy) || 1;
      return { t: f.t, v: (ay - hy) / size };
    }).filter(Boolean);
    return pts;
  }

  function resample(pts, hz, t0, t1) {
    const out = [];
    let j = 0;
    for (let t = t0; t <= t1; t += 1 / hz) {
      while (j < pts.length - 2 && pts[j + 1].t < t) j++;
      const a = pts[j], b = pts[Math.min(pts.length - 1, j + 1)];
      const k = b.t === a.t ? 0 : Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t)));
      out.push(a.v + (b.v - a.v) * k);
    }
    return out;
  }
  const zscore = (xs) => {
    const m = xs.reduce((s, x) => s + x, 0) / xs.length;
    const sd = Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length) || 1;
    return xs.map((x) => (x - m) / sd);
  };

  /*
   * offset: seconds to add to a time in clip A to get the same moment in clip B. Found by sliding B's
   * hip-height curve along A's and keeping the best match (cross-correlation). ok when the match is clear.
   */
  function syncOffset(a, b, { hz = 30, maxLag = 10 } = {}) {
    const pa = hipSignal(a), pb = hipSignal(b);
    if (pa.length < 10 || pb.length < 10) return { offset: null, r: null, ok: false };
    const sa = zscore(resample(pa, hz, pa[0].t, pa[pa.length - 1].t));
    const sb = zscore(resample(pb, hz, pb[0].t, pb[pb.length - 1].t));
    const L = Math.round(maxLag * hz);
    let best = { lag: 0, r: -2 };
    for (let lag = -L; lag <= L; lag++) {
      let s = 0, n = 0;
      for (let i = 0; i < sa.length; i++) {
        const j = i + lag;
        if (j < 0 || j >= sb.length) continue;
        s += sa[i] * sb[j];
        n++;
      }
      if (n < Math.min(sa.length, sb.length) * 0.5) continue;
      const r = s / n;
      if (r > best.r) best = { lag, r };
    }
    if (best.r < -1) return { offset: null, r: null, ok: false };
    const offset = pb[0].t - pa[0].t + best.lag / hz;
    return { offset: Math.round(offset * 1000) / 1000, r: Math.round(best.r * 100) / 100, ok: best.r >= 0.6 };
  }

  // Turn B's world points about the vertical axis so its hips and shoulders line up with A's, then average
  // each point, weighting by how clearly each phone saw it. Points one phone could not see come from the other.
  function fuseWorld(framesA, framesB, offset) {
    const fa = (framesA || []).filter((f) => f && f.w);
    const fb = (framesB || []).filter((f) => f && f.w);
    if (!fa.length || !fb.length || offset == null) return null;
    const near = (t) => {
      let best = null, d = Infinity;
      for (const f of fb) {
        const x = Math.abs(f.t - t);
        if (x < d) (d = x), (best = f);
      }
      return d <= 0.05 ? best : null;
    };
    const yawOf = (fA, fB) => {
      let sn = 0, cs = 0;
      for (const [i, j] of [[11, 12], [23, 24]]) {
        const va = sub(fA.w[j], fA.w[i]), vb = sub(fB.w[j], fB.w[i]);
        const a = [va[0], va[2]], b = [vb[0], vb[2]];
        sn += b[0] * a[1] - b[1] * a[0];
        cs += b[0] * a[0] + b[1] * a[1];
      }
      return Math.atan2(sn, cs);
    };
    const out = [];
    for (const f of fa) {
      const g = near(f.t + offset);
      if (!g) {
        out.push(f);
        continue;
      }
      const yaw = yawOf(f, g);
      const c = Math.cos(yaw), s = Math.sin(yaw);
      const rot = (p) => [p[0] * c - p[2] * s, p[1], p[0] * s + p[2] * c];
      const w = f.w.map((p, i) => {
        const q = rot(g.w[i]);
        const va = (f.lm[i] && f.lm[i][3]) ?? 0.5, vb = (g.lm[i] && g.lm[i][3]) ?? 0.5;
        const t = va + vb || 1;
        return [(p[0] * va + q[0] * vb) / t, (p[1] * va + q[1] * vb) / t, (p[2] * va + q[2] * vb) / t];
      });
      const lm = f.lm.map((p, i) => [p[0], p[1], p[2], Math.max(p[3] ?? 0, (g.lm[i] && g.lm[i][3]) ?? 0)]);
      out.push({ ...f, w, lm, fused: true });
    }
    return out;
  }

  function pairReps(resA, resB, offset, { tol = 0.6 } = {}) {
    if (!resA || !resB || offset == null) return [];
    const tb = (resB.reps || []).map((r) => ({ r, t: (resB.times || [])[r.key] }));
    return (resA.reps || []).map((r) => {
      const t = (resA.times || [])[r.key];
      let best = null;
      for (const x of tb) {
        const dt = Math.abs(x.t - (t + offset));
        if (dt <= tol && (!best || dt < best.dt)) best = { b: x.r, dt };
      }
      return best ? { a: r, b: best.b, dt: Math.round(best.dt * 100) / 100 } : null;
    }).filter(Boolean);
  }

  // ---------- 25: baseball camera tests (experimental) ----------

  // The hip line and shoulder line, seen from above (perpendicular to the trunk). Uses world points.
  function hipShoulder(frames) {
    const fr = (frames || []).filter((f) => f && f.w && [11, 12, 23, 24].every((i) => seen(f, i)));
    if (fr.length < 5) return { value: null, at: null, error: 'Needs a clip where both hips and shoulders are tracked.' };
    let best = { v: -1, t: null };
    for (const f of fr) {
      const axis = unit(sub(midp(f.w[11], f.w[12]), midp(f.w[23], f.w[24])));
      const flat = (v) => {
        const p = sub(v, mul(axis, dot(v, axis)));
        return norm(p) > 0.02 ? unit(p) : null;
      };
      const h = flat(sub(f.w[24], f.w[23])), s = flat(sub(f.w[12], f.w[11]));
      if (!h || !s) continue;
      const a = deg(Math.acos(Math.max(-1, Math.min(1, dot(h, s)))));
      if (a > best.v) best = { v: a, t: f.t };
    }
    return best.t == null ? { value: null, at: null, error: 'Could not see the hips and shoulders clearly.' } : { value: Math.round(best.v), at: best.t };
  }

  // Longest gap between the ankles at front-foot strike, as a share of standing height (side-on).
  function stride(frames, aspect = 16 / 9, heightCm = null) {
    const fr = (frames || []).filter((f) => f && f.lm && [0, 27, 28, 29, 30].every((i) => seen(f, i)));
    if (fr.length < 5) return { value: null, cm: null, at: null, error: 'Needs a side-on clip with both feet and the head in view.' };
    // Standing height in the picture from the first frames (head to heel, a little extra for the top of the head).
    const tall = M.percentile(fr.slice(0, Math.max(5, Math.round(fr.length / 5))).map((f) => (Math.max(f.lm[29][1], f.lm[30][1]) - f.lm[0][1]) * 1.07), 0.5);
    let best = { d: 0, t: null };
    for (const f of fr) {
      const d = Math.abs(f.lm[27][0] - f.lm[28][0]) * aspect;
      if (d > best.d) best = { d, t: f.t };
    }
    if (!tall || best.t == null) return { value: null, cm: null, at: null };
    const share = best.d / tall;
    return { value: Math.round(share * 100), cm: heightCm ? Math.round(share * heightCm) : null, at: best.t };
  }

  // Peak hand speed in the throw, in m/s using standing height for scale. Ball speed is close to hand speed at
  // release for a med ball; for a baseball the hand is slower than the ball, so this is labelled experimental.
  function throwSpeed(frames, aspect = 16 / 9, heightCm = null) {
    const fr = (frames || []).filter((f) => f && f.lm && f.lm.length >= 33);
    if (fr.length < 8) return { value: null, mph: null, at: null, error: 'Clip too short.' };
    const st = stride(fr, aspect, heightCm);
    const head = fr.filter((f) => seen(f, 0) && seen(f, 29)).slice(0, 10);
    const tall = head.length ? M.percentile(head.map((f) => (f.lm[29][1] - f.lm[0][1]) * 1.07), 0.5) : null;
    if (!tall || !heightCm) return { value: null, mph: null, at: null, error: 'Add your height in your profile so the camera can measure speed.' };
    const mPerUnit = heightCm / 100 / tall;
    let best = { v: 0, t: null };
    for (let i = 2; i < fr.length; i++) {
      for (const w of [15, 16]) {
        const a = fr[i - 2], b = fr[i];
        if (!seen(a, w) || !seen(b, w)) continue;
        const dt = b.t - a.t;
        if (dt <= 0 || dt > 0.12) continue;
        const d = Math.hypot((b.lm[w][0] - a.lm[w][0]) * aspect, b.lm[w][1] - a.lm[w][1]) * mPerUnit;
        const v = d / dt;
        if (v > best.v && v < 50) best = { v, t: (a.t + b.t) / 2 };
      }
    }
    if (best.t == null) return { value: null, mph: null, at: null, error: 'Could not follow the hands.' };
    return { value: Math.round(best.v * 10) / 10, mph: Math.round(best.v * 2.237), at: Math.round(best.t * 100) / 100, stride: st.value };
  }

  // ---------- 33: rep-synced compare ----------

  /*
   * phaseTime(rep, times, phase) -> seconds in the clip at this point of the rep. phase 0 = start, 0.5 = bottom
   * (or the key position), 1 = end; in between is linear, so two reps of different speed stay in step.
   */
  function phaseTime(rep, times, phase) {
    if (!rep || !times) return null;
    const t = (i) => times[Math.max(0, Math.min(times.length - 1, i))];
    const p = Math.max(0, Math.min(1, phase));
    const [a, b, k] = p <= 0.5 ? [t(rep.start), t(rep.key), p * 2] : [t(rep.key), t(rep.end), (p - 0.5) * 2];
    return a == null || b == null ? null : +(a + (b - a) * k).toFixed(3);
  }

  const TESTS = {
    hipShoulder: { label: 'Hip-shoulder separation', unit: '°', view: 'front', film: 'Phone 3 m in front of you (or behind), at chest height. Do 3 full-speed dry swings or throws.', run: (f) => hipShoulder(f), norm: 'Compare with your own earlier tests. Lab numbers come from 3D motion capture, so phone numbers are not directly comparable.', refs: ['sport.separation', 'camera.baseball'] },
    stride: { label: 'Stride length', unit: '% of height', view: 'side', film: 'Phone side-on 4 m away, whole body in view. Throw or swing at full speed.', run: (f, o) => stride(f, o.aspect, o.heightCm), norm: 'Compare with your own earlier tests.', refs: ['camera.baseball'] },
    throwSpeed: { label: 'Med ball throw speed', unit: 'm/s', view: 'side', film: 'Phone side-on 4 m away. Rotational med ball throw (2–3 kg) at full speed.', run: (f, o) => throwSpeed(f, o.aspect, o.heightCm), norm: 'Track it against yourself; there are no camera norms yet.', refs: ['sport.rotationalPower', 'camera.baseball'] },
  };

  const api = { phaseTime, angles3D, summary3D, extremities, timing, sharpness, blur, coverage, gate, hipSignal, syncOffset, fuseWorld, pairReps, hipShoulder, stride, throwSpeed, TESTS };
  if (node) module.exports = api;
  else root.CameraPlus = api;
})(typeof window !== 'undefined' ? window : globalThis);
