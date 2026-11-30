/*
 * Trust labels (idea 34): every number the app shows says how it was made.
 *   Measured      read straight from the video or a device (a joint angle, a jump's flight time, bar speed from the plate)
 *   Estimated     worked out from other numbers (speed from your height, a 1-rep max from a set of 5, 3D from one camera)
 *   Rule of thumb a guideline from research or coaching practice, not a measurement of you (readiness bands, load ratio)
 *   forCheck(check) -> level     chip(level) -> HTML     LEVELS
 * Browser: window.Trust. Node: require('./trust.js').
 */
(function (root) {
  'use strict';
  const LEVELS = {
    measured: { label: 'Measured', short: 'M', text: 'Read straight from the video or a device.' },
    estimated: { label: 'Estimated', short: 'E', text: 'Worked out from other numbers (for example your height or a lighter set), so it carries more error.' },
    rule: { label: 'Rule of thumb', short: 'R', text: 'A guideline from research or coaching practice, not a measurement of you.' },
  };
  // Checks that come from a stand-in rather than the thing itself.
  const ESTIMATED_CHECKS = ['velocity', 'barpath', 'barclose'];

  function forCheck(c) {
    if (!c) return 'measured';
    if (ESTIMATED_CHECKS.includes(c.id) || c.downgraded || c.confidenceLevel === 'low') return 'estimated';
    return 'measured';
  }

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
  function chip(level) {
    const L = LEVELS[level];
    if (!L) return '';
    return ` <span class="trust trust-${level}" title="${esc(L.text)}">${esc(L.label)}</span>`;
  }

  const api = { LEVELS, forCheck, chip, ESTIMATED_CHECKS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Trust = api;
})(typeof window !== 'undefined' ? window : globalThis);
