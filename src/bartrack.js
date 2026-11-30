/*
 * Bar tracking from the plate (idea 19). The athlete taps the middle of the plate on the first frame; Motiq finds
 * the plate's edge, uses its real size (a standard bumper or iron plate is 45 cm across) to turn pixels into
 * centimetres, then follows the plate frame by frame with template matching. Pure logic first, then a small
 * browser helper that reads frames from a video. Nothing leaves the device.
 *
 *   findPlate(gray, w, h, x, y) -> { x, y, r, strength } the circle around the tapped point
 *   track(frames, seed, opts) -> [{ t, x, y, score }]   frames: [{ t, gray, w, h }]
 *   analyze(path, { cmPerPx }) -> { reps: [{ n, mcv, peak, rom, drift, start, end }], path: [[cmX, cmY]], ... }
 *   PLATE_CM = 45
 * Browser: window.BarTrack (+ readFrames(url, { fps, width })). Node: require('./bartrack.js').
 */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const PLATE_CM = 45;

  // Mean edge strength around a circle (gradient along the radius), so the plate rim stands out.
  function ringEdge(gray, w, h, cx, cy, r) {
    const n = Math.max(24, Math.round(2 * Math.PI * r));
    let s = 0, k = 0;
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n;
      const c = Math.cos(a), sn = Math.sin(a);
      const xi = Math.round(cx + (r - 1.5) * c), yi = Math.round(cy + (r - 1.5) * sn);
      const xo = Math.round(cx + (r + 1.5) * c), yo = Math.round(cy + (r + 1.5) * sn);
      if (xi < 0 || yi < 0 || xo < 0 || yo < 0 || xi >= w || xo >= w || yi >= h || yo >= h) continue;
      s += Math.abs(gray[yo * w + xo] - gray[yi * w + xi]);
      k++;
    }
    return k > n * 0.6 ? s / k : 0;
  }

  // The plate is the strongest ring around the tapped point. The centre is nudged a few pixels to fit best.
  function findPlate(gray, w, h, x, y, { minR = 6, maxR = null } = {}) {
    const top = maxR || Math.round(Math.min(w, h) * 0.45);
    let best = { x, y, r: null, strength: 0 };
    for (let dy = -4; dy <= 4; dy += 2) {
      for (let dx = -4; dx <= 4; dx += 2) {
        for (let r = minR; r <= top; r++) {
          const e = ringEdge(gray, w, h, x + dx, y + dy, r);
          if (e > best.strength) best = { x: x + dx, y: y + dy, r, strength: e };
        }
      }
    }
    best.strength = Math.round(best.strength * 10) / 10;
    return best;
  }

  function patch(gray, w, h, cx, cy, half) {
    const size = 2 * half + 1;
    const out = new Float32Array(size * size);
    let k = 0;
    for (let y = cy - half; y <= cy + half; y++) for (let x = cx - half; x <= cx + half; x++) out[k++] = x >= 0 && y >= 0 && x < w && y < h ? gray[y * w + x] : 0;
    return out;
  }

  // Zero-mean normalised cross-correlation of the template at (cx, cy). 1 = identical.
  function ncc(gray, w, h, tpl, half, cx, cy) {
    const size = 2 * half + 1;
    if (cx - half < 0 || cy - half < 0 || cx + half >= w || cy + half >= h) return -1;
    let sa = 0, sb = 0;
    const n = size * size;
    for (let i = 0; i < n; i++) sa += tpl[i];
    let k = 0;
    for (let y = cy - half; y <= cy + half; y++) for (let x = cx - half; x <= cx + half; x++) sb += gray[y * w + x], k++;
    const ma = sa / n, mb = sb / n;
    let num = 0, da = 0, db = 0;
    k = 0;
    for (let y = cy - half; y <= cy + half; y++) {
      for (let x = cx - half; x <= cx + half; x++) {
        const a = tpl[k++] - ma, b = gray[y * w + x] - mb;
        num += a * b;
        da += a * a;
        db += b * b;
      }
    }
    return da && db ? num / Math.sqrt(da * db) : -1;
  }

  /*
   * seed: { x, y, r } on the first frame. Each frame searches around the last position (plus the last step, so
   * fast lifts don't lose it). The template slowly updates to follow lighting changes; frames where the match is
   * poor keep the last position and are marked lost.
   */
  function track(frames, seed, { search = null, adapt = 0.15, minScore = 0.45 } = {}) {
    if (!frames || !frames.length || !seed) return [];
    const half = Math.max(4, Math.min(12, Math.round(seed.r * 0.7)));
    const f0 = frames[0];
    let tpl = patch(f0.gray, f0.w, f0.h, Math.round(seed.x), Math.round(seed.y), half);
    const reach = search || Math.max(6, Math.min(18, Math.round(seed.r * 0.9)));
    let x = Math.round(seed.x), y = Math.round(seed.y), vx = 0, vy = 0;
    const out = [{ t: f0.t, x, y, score: 1 }];
    for (let i = 1; i < frames.length; i++) {
      const f = frames[i];
      const px = Math.round(x + vx), py = Math.round(y + vy);
      let best = { x: px, y: py, s: -2 };
      // Coarse pass every 2 px, then fine around the best.
      for (let dy = -reach; dy <= reach; dy += 2) for (let dx = -reach; dx <= reach; dx += 2) {
        const s = ncc(f.gray, f.w, f.h, tpl, half, px + dx, py + dy);
        if (s > best.s) best = { x: px + dx, y: py + dy, s };
      }
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const s = ncc(f.gray, f.w, f.h, tpl, half, best.x + dx, best.y + dy);
        if (s > best.s) best = { x: best.x + dx, y: best.y + dy, s };
      }
      if (best.s >= minScore) {
        vx = best.x - x;
        vy = best.y - y;
        x = best.x;
        y = best.y;
        const cur = patch(f.gray, f.w, f.h, x, y, half);
        for (let k = 0; k < tpl.length; k++) tpl[k] = tpl[k] * (1 - adapt) + cur[k] * adapt;
        out.push({ t: f.t, x, y, score: Math.round(best.s * 100) / 100 });
      } else {
        out.push({ t: f.t, x, y, score: Math.round(best.s * 100) / 100, lost: true });
      }
    }
    return out;
  }

  const smooth = (xs, r = 2) => xs.map((_, i) => {
    let s = 0, n = 0;
    for (let k = Math.max(0, i - r); k <= Math.min(xs.length - 1, i + r); k++) s += xs[k], n++;
    return s / n;
  });

  /*
   * Reps are the upward (concentric) parts of the path: the plate rises at least minRomCm. For each: mean and
   * peak upward speed (m/s), range (cm) and sideways drift (cm). y in the picture points down, so up = -y.
   */
  function analyze(path, { cmPerPx, minRomCm = 15 } = {}) {
    const pts = (path || []).filter((p) => !p.lost);
    if (pts.length < 6 || !cmPerPx) return { reps: [], path: [], lost: (path || []).filter((p) => p.lost).length };
    const ys = smooth(pts.map((p) => -p.y * cmPerPx));
    const xs = smooth(pts.map((p) => p.x * cmPerPx));
    const t = pts.map((p) => p.t);
    const v = ys.map((y, i) => (i === 0 ? 0 : (y - ys[i - 1]) / 100 / Math.max(1e-3, t[i] - t[i - 1])));
    const reps = [];
    let i = 0;
    while (i < pts.length - 1) {
      // Find the start of a rise: the lowest point before speed goes clearly positive.
      while (i < pts.length - 1 && !(v[i + 1] > 0.05)) i++;
      const start = i;
      while (i < pts.length - 1 && v[i + 1] > -0.02) i++;
      const end = i;
      const rom = ys[end] - ys[start];
      if (rom >= minRomCm && t[end] > t[start]) {
        const seg = v.slice(start + 1, end + 1);
        const xr = xs.slice(start, end + 1);
        reps.push({
          n: reps.length + 1,
          start: t[start],
          end: t[end],
          rom: Math.round(rom),
          mcv: Math.round((rom / 100 / (t[end] - t[start])) * 100) / 100,
          peak: Math.round(Math.max(...seg) * 100) / 100,
          drift: Math.round(Math.max(...xr) - Math.min(...xr)),
        });
      }
      i = Math.max(i, start + 1);
    }
    const loss = reps.length >= 2 ? Math.round((1 - reps[reps.length - 1].mcv / Math.max(...reps.map((r) => r.mcv))) * 100) : null;
    return { reps, velocityLoss: loss, path: pts.map((p) => [Math.round(p.x * cmPerPx * 10) / 10, Math.round(p.y * cmPerPx * 10) / 10]), times: t, lost: (path || []).filter((p) => p.lost).length };
  }

  const cmPerPxFrom = (r) => (r ? PLATE_CM / (2 * r) : null);

  const BarTrack = { PLATE_CM, findPlate, ringEdge, track, analyze, ncc, cmPerPxFrom };
  if (node) {
    module.exports = BarTrack;
    return;
  }
  root.BarTrack = BarTrack;

  // ---------- browser: read grayscale frames from a video ----------

  function toGray(data, n) {
    const g = new Uint8ClampedArray(n);
    for (let i = 0, k = 0; i < n; i++, k += 4) g[i] = (data[k] * 77 + data[k + 1] * 150 + data[k + 2] * 29) >> 8;
    return g;
  }

  async function readFrames(src, { fps = 30, width = 320, maxSeconds = 30, onProgress = () => {}, signal } = {}) {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.src = src;
    await new Promise((ok, bad) => {
      v.addEventListener('loadeddata', ok, { once: true });
      v.addEventListener('error', () => bad(new Error('Could not read this video.')), { once: true });
    });
    const dur = Math.min(v.duration || 0, maxSeconds);
    const w = width, h = Math.round((width * (v.videoHeight || 9)) / (v.videoWidth || 16));
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    const g = cv.getContext('2d', { willReadFrequently: true });
    const out = [];
    let first = null;
    for (let t = 0; t <= dur; t += 1 / fps) {
      if (signal && signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      v.currentTime = Math.min(t, dur - 0.001);
      await new Promise((ok) => v.addEventListener('seeked', ok, { once: true }));
      g.drawImage(v, 0, 0, w, h);
      const img = g.getImageData(0, 0, w, h);
      out.push({ t: +t.toFixed(3), gray: toGray(img.data, w * h), w, h });
      if (!first) first = cv.toDataURL('image/jpeg', 0.8);
      onProgress(t / dur);
    }
    v.removeAttribute('src');
    v.load();
    return { frames: out, first, w, h, videoWidth: v.videoWidth, videoHeight: v.videoHeight };
  }

  BarTrack.readFrames = readFrames;
  BarTrack.toGray = toGray;
})(typeof window !== 'undefined' ? window : globalThis);
