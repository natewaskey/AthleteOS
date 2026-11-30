/*
 * Camera validation page (idea 24): how often the camera agrees with a coach's eye, check by check (Beta under
 * 80%), sessions against reference devices (bias and 95% limits), and the built-in lab test on simulated reps.
 * Logic lives in validation.js, reliability.js and accuracy.js.
 *   ValidationUI.init(ctx), open(inDialog), betaChip(exercise, checkId)
 */
(function (root) {
  'use strict';

  let ctx = null;
  let lab = null;
  const esc = (s) => ctx.esc(s);
  const V = () => root.Validation;
  const today = () => ctx.C.toISODate(new Date());
  const label = (ex) => (root.Movement && root.Movement.EXERCISES[ex] ? root.Movement.EXERCISES[ex].label : ex);

  function sign(v, unit) {
    if (v == null) return '–';
    return `${v > 0 ? '+' : ''}${v}${unit === '°' ? '°' : ' ' + unit}`;
  }

  function html() {
    const sum = V().summary(ctx.state());
    const exs = Object.entries(sum.byExercise).sort((a, b) => b[1].n - a[1].n);
    const coach = ctx.role() === 'coach';
    const refRows = Object.entries(V().METRICS).map(([id, m]) => {
      const r = sum.refs[id];
      return `<tr><td><strong>${esc(m.label)}</strong></td><td class="num">${r ? r.n : 0}</td><td class="num">${r && r.bias != null ? sign(r.bias, m.unit) : '–'}</td><td class="num">${r && r.lo != null ? `${sign(r.lo, m.unit)} to ${sign(r.hi, m.unit)}` : '–'}</td><td class="num">${r && r.r != null ? r.r : '–'}</td></tr>`;
    }).join('');
    return `<div class="eyebrow">Camera</div><h2 id="app-dialog-title">How accurate is the camera?</h2>
      <p class="muted" style="margin-top:.2rem">Three ways Motiq measures its own camera: coaches marking results right or wrong, side-by-side sessions with lab devices, and a lab test on reps with known faults.</p>

      <h3 class="why-sub">Coach's eye</h3>
      ${sum.labels.n ? `<p><strong>The camera agreed ${sum.labels.pct}% of the time</strong> across ${sum.labels.n} rated checks. A check needs ${V().MIN_N} ratings before it gets a verdict; under ${V().BETA_PCT}% it is labelled <span class="pill warn">Beta</span> in results until it improves.</p>
        <div class="table-wrap"><table class="rc-table"><thead><tr><th>Exercise · check</th><th class="num">Rated</th><th class="num">Agreed</th><th></th></tr></thead><tbody>
        ${exs.map(([ex, e]) => `<tr><td colspan="4"><strong>${esc(label(ex))}</strong> <span class="muted small">${e.pct}% of ${e.n}</span></td></tr>${Object.entries(e.checks).map(([, c]) => `<tr><td style="padding-left:1.2rem">${esc(c.label)}</td><td class="num">${c.n}</td><td class="num">${c.pct}%</td><td>${c.n < V().MIN_N ? '<span class="muted small">needs more</span>' : c.beta ? '<span class="pill warn">Beta</span>' : '<span class="pill good">Validated</span>'}</td></tr>`).join('')}`).join('')}
        </tbody></table></div>` : `<p class="small muted">No ratings yet. On any form-check result, tap <strong>Right? Yes / No</strong> on each check.</p>`}

      <h3 class="why-sub">Against reference devices</h3>
      <p class="small muted">Film the same reps the device measures, then type both numbers. Bias is how far the camera reads high or low on average; 95% of readings fall inside the limits.</p>
      <div class="table-wrap"><table class="rc-table"><thead><tr><th>Measure</th><th class="num">Pairs</th><th class="num">Bias</th><th class="num">95% limits</th><th class="num">r</th></tr></thead><tbody>${refRows}</tbody></table></div>
      ${coach ? `<form data-val-form class="card" style="margin-top:.6rem;padding:.8rem"><strong>Add a reference session</strong>
        <div class="grid" style="gap:.5rem;margin-top:.5rem">
          <label>Measure <select name="metric">${Object.entries(V().METRICS).map(([id, m]) => `<option value="${id}">${esc(m.label)} (${esc(m.unit)})</option>`).join('')}</select></label>
          <label>Device <input name="device" maxlength="80" placeholder="e.g. Just Jump mat" /></label>
        </div>
        <label style="display:block;margin-top:.5rem">Readings, one rep per line: camera, device <textarea name="pairs" rows="4" placeholder="41.5, 40.2&#10;38.0, 38.9"></textarea></label>
        <button class="btn btn-primary btn-sm" style="margin-top:.5rem">Save session</button></form>` : ''}

      <h3 class="why-sub">Lab test</h3>
      <p class="small muted">${(root.Accuracy && root.Accuracy.SIM_CASES.length) || 0} simulated sets with known faults, clean and with tracking noise. The same test runs every time the app changes.</p>
      <div data-val-lab>${lab ? labHtml(lab) : '<button type="button" class="btn btn-sm" data-val="lab">Run the lab test</button>'}</div>

      <div class="dialog-actions"><button type="button" class="btn btn-primary" data-dlg-cancel>Done</button></div>`;
  }

  function labHtml(r) {
    const o = r.overall;
    const pc = (x) => `${Math.round(x * 100)}%`;
    return `<p><strong>${pc(o.accuracy)} correct</strong> on ${o.n} checks · caught ${o.caught} of ${o.faults} faults · ${o.falseAlarms} false alarms on ${o.goods} good reps.</p>
      <p class="hint">Simulated reps are cleaner than real video, so real-world agreement (above) is the number that counts.</p>`;
  }

  function redraw() {
    const el = root.Dialogs.el && root.Dialogs.el();
    const box = el && el.querySelector('.app-dialog');
    if (box) box.innerHTML = html();
  }

  function open(inDialog) {
    if (!V()) return;
    if (inDialog && root.Dialogs.isOpen && root.Dialogs.isOpen()) return redraw();
    root.Dialogs.html(html(), { wide: true });
  }

  // Shown next to a check in results when coaches disagreed with it too often.
  let cache = { at: 0, sum: null };
  function betaChip(exercise, checkId) {
    if (!V() || !ctx) return '';
    if (Date.now() - cache.at > 2000) cache = { at: Date.now(), sum: V().summary(ctx.state()) };
    const b = V().badge(cache.sum, exercise, checkId);
    const c = b && cache.sum.byExercise[exercise].checks[checkId];
    return b === 'beta' ? ` <span class="pill warn" title="Coaches agreed with this check ${c.pct}% of the time (${c.n} ratings). Double-check it by eye.">Beta</span>` : b === 'validated' ? ` <span class="pill good" title="Coaches agreed ${c.pct}% of the time (${c.n} ratings)">Validated</span>` : '';
  }

  function onClick(e) {
    const a = e.target.closest('[data-val]');
    if (!a) return;
    if (a.dataset.val === 'open') return open(false);
    if (a.dataset.val === 'lab' && root.Accuracy) {
      a.disabled = true;
      a.textContent = 'Running…';
      setTimeout(() => {
        lab = root.Accuracy.evaluate(root.Accuracy.simInputs());
        const box = document.querySelector('[data-val-lab]');
        if (box) box.innerHTML = labHtml(lab);
      }, 30);
    }
  }

  function onSubmit(e) {
    const f = e.target.closest('[data-val-form]');
    if (!f) return;
    e.preventDefault();
    const pairs = V().parsePairs(f.pairs.value);
    if (pairs.length < 2) return ctx.toast('Add at least two reps (camera, device)');
    const st = ctx.state();
    st.science = st.science || ctx.C.normalizeScience();
    st.science.refSessions.push(V().normalizeRefSession({ metric: f.metric.value, device: f.device.value, pairs, date: today(), by: ctx.coachName ? ctx.coachName() : '' }));
    ctx.save();
    ctx.toast(`Saved ${pairs.length} readings`);
    redraw();
  }

  function init(c) {
    ctx = c;
    document.addEventListener('click', onClick);
    document.addEventListener('submit', onSubmit);
  }

  root.ValidationUI = { init, open, betaChip };
})(window);
