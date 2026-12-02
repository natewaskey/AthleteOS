/*
 * Measure tools, pure maths (testing in the app):
 *   upVector(beta, gamma)        gravity "up" in the phone's frame from DeviceOrientation (W3C Z-X'-Y'' angles)
 *   reading(beta, gamma, mode)   degrees for the phone level:
 *       'limb'  long edge along a body segment: angle from vertical (0 = upright, 90 = horizontal)
 *       'flat'  back of the phone on a surface or a shin: angle from horizontal (tilt)
 *       'edge'  long edge along a bar, a board or a hip line: tilt from level, signed (0 = level)
 *   smooth(prev, next, k)        low-pass filter for a steady number
 *   angle3(a, b, c)              angle ABC in degrees from three tapped points (b is the joint)
 *   fromVertical(a, b)           angle of the line AB from vertical in degrees (for photos and paused video)
 * Phone inclinometers agree with goniometers within a few degrees for joint range (e.g. Keogh et al. 2019).
 * Browser: window.Measure. Node: require('./measure.js').
 */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const rad = (d) => (d * Math.PI) / 180;
  const deg = (r) => (r * 180) / Math.PI;
  const clamp = (x) => Math.max(-1, Math.min(1, x));

  function upVector(beta, gamma) {
    const b = rad(beta || 0);
    const g = rad(gamma || 0);
    return { x: -Math.cos(b) * Math.sin(g), y: Math.sin(b), z: Math.cos(b) * Math.cos(g) };
  }

  function reading(beta, gamma, mode = 'limb') {
    const u = upVector(beta, gamma);
    if (mode === 'flat') return deg(Math.acos(clamp(Math.abs(u.z))));
    if (mode === 'edge') return deg(Math.asin(clamp(u.y)));
    return deg(Math.acos(clamp(u.y)));
  }

  const smooth = (prev, next, k = 0.2) => (prev == null || !isFinite(prev) ? next : prev + (next - prev) * k);

  function angle3(a, b, c) {
    const v1 = [a.x - b.x, a.y - b.y];
    const v2 = [c.x - b.x, c.y - b.y];
    const n = Math.hypot(...v1) * Math.hypot(...v2);
    if (!n) return null;
    return deg(Math.acos(clamp((v1[0] * v2[0] + v1[1] * v2[1]) / n)));
  }

  function fromVertical(a, b) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    if (!dx && !dy) return null;
    return deg(Math.atan2(Math.abs(dx), Math.abs(dy)));
  }

  const round = (x, d = 1) => (x == null ? null : Math.round(x * 10 ** d) / 10 ** d);

  const api = { upVector, reading, smooth, angle3, fromVertical, round };
  if (node) module.exports = api;
  else root.Measure = api;
})(typeof window !== 'undefined' ? window : globalThis);
