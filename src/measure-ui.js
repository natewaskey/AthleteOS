/*
 * Measure tools page (#measure): a phone level / inclinometer and a tap-to-measure angle tool for photos and
 * paused videos. Readings can be saved straight to an athlete's test results. Maths in measure.js.
 * Browser only: window.MeasureUI.
 */
(function (root) {
  'use strict';
  let ctx;
  const M = () => root.Measure;
  const esc = (s) => ctx.esc(s);
  const today = () => ctx.C.toISODate(new Date());

  // Phone level state.
  const lv = { on: false, mode: 'limb', raw: null, value: null, zero: 0, held: null, beta: null, gamma: null, error: '' };
  // Angle tool state: an image or video, the tool and the tapped points (in image pixels).
  const at = { src: null, kind: null, tool: 'joint', pts: [], w: 0, h: 0 };

  const MODES = {
    limb: { label: 'Along a limb', hint: 'Hold the phone’s long edge along the shin, thigh or arm. Shows the angle from vertical.' },
    flat: { label: 'Flat on a surface', hint: 'Lay the back of the phone on the shin or a board. Shows the tilt from horizontal.' },
    edge: { label: 'Level (bar or hips)', hint: 'Long edge along a bar or across the hips. 0° is level; + and − show which way it tips.' },
  };

  const degTests = () => ctx.C.TESTS.filter((t) => t.unit === 'deg' && !t.camera).sort((a, b) => (a.sport ? 1 : 0) - (b.sport ? 1 : 0)); // every-sport tests first

  function saveRow(id, value) {
    const st = ctx.state();
    const coach = ctx.role() === 'coach';
    const list = coach ? st.athletes.filter((a) => a.name) : [ctx.me()];
    return `<div class="row measure-save" style="gap:.4rem;flex-wrap:wrap;align-items:flex-end;margin-top:.6rem">
      ${coach ? `<label style="margin:0">Athlete <select data-measure-athlete="${id}">${list.map((a) => `<option value="${esc(a.id)}">${esc(ctx.athleteName(a))}</option>`).join('')}</select></label>` : ''}
      <label style="margin:0">Save as <select data-measure-test="${id}">${degTests().map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></label>
      <button class="btn btn-sm btn-primary" data-measure="save" data-which="${id}" ${value == null ? 'disabled' : ''}>Save ${value == null ? '' : Math.round(value) + '°'}</button>
    </div>`;
  }

  function view() {
    const shown = lv.held != null ? lv.held : lv.value;
    return `<button class="btn btn-sm btn-ghost" data-tab-link="${ctx.role() === 'coach' ? 'performance' : 'form'}" style="margin-bottom:.5rem">‹ Back</button>
      <h1 class="page-title">Measure tools</h1>
      <p class="muted" style="margin-top:0">Measure joint angles and range of motion with the phone itself, or tap points on a photo or a paused video. Save the number to an athlete’s tests.</p>
      <div class="grid">
        <section class="card span-6" id="measure-level"><div class="card-head"><h3>📐 Phone level</h3>${lv.on ? '<span class="pill good">Live</span>' : ''}</div>
          <div class="segmented" role="radiogroup" aria-label="How the phone is held">${Object.entries(MODES).map(([k, m]) => `<label><input type="radio" name="measure-mode" value="${k}" ${k === lv.mode ? 'checked' : ''}/> ${esc(m.label)}</label>`).join('')}</div>
          <p class="muted small">${esc(MODES[lv.mode].hint)}</p>
          <div class="level-readout">
            <div class="level-dial" aria-hidden="true"><i id="level-needle" style="transform:rotate(${lv.mode === 'edge' ? shown || 0 : shown || 0}deg)"></i></div>
            <div><strong class="num level-num" id="level-num">${shown == null ? '–' : M().round(shown, 1) + '°'}</strong>
              <div class="muted small" id="level-note">${lv.held != null ? 'Held' : lv.zero ? `Relative to zero (${M().round(lv.zero, 1)}°)` : lv.on ? 'Hold still for a second' : 'Tap Start'}</div></div>
          </div>
          ${lv.error ? `<p class="pain-text small">${esc(lv.error)}</p>` : ''}
          <div class="row" style="gap:.4rem;flex-wrap:wrap">
            ${lv.on ? '<button class="btn btn-sm" data-measure="hold">' + (lv.held != null ? '▶ Live' : '⏸ Hold') + '</button><button class="btn btn-sm" data-measure="zero">' + (lv.zero ? 'Clear zero' : 'Set zero here') + '</button><button class="btn btn-sm btn-ghost" data-measure="stop">Stop</button>' : '<button class="btn btn-sm btn-primary" data-measure="start">▶ Start</button>'}
          </div>
          <p class="muted small">Set zero at the start position to measure a range of motion. Phone apps agree with a goniometer within a few degrees when held flat against the limb.</p>
          ${saveRow('level', shown)}
        </section>

        <section class="card span-6" id="measure-angle"><div class="card-head"><h3>📸 Angle on a photo or video</h3></div>
          <div class="segmented" role="radiogroup" aria-label="Tool">
            <label><input type="radio" name="measure-tool" value="joint" ${at.tool === 'joint' ? 'checked' : ''}/> Joint angle (3 taps)</label>
            <label><input type="radio" name="measure-tool" value="line" ${at.tool === 'line' ? 'checked' : ''}/> Line vs vertical (2 taps)</label>
          </div>
          <p class="muted small">${at.tool === 'joint' ? 'Tap the first point, then the joint, then the last point (e.g. hip, knee, ankle).' : 'Tap two points along a segment (e.g. knee then ankle for shin angle).'} Film or photograph square-on to the movement.</p>
          <label class="btn btn-sm" style="cursor:pointer;display:inline-flex">Choose photo or video<input type="file" accept="image/*,video/*" data-measure-file hidden/></label>
          <div class="measure-stage" ${at.src ? '' : 'hidden'}>
            ${at.kind === 'video' ? `<video id="measure-video" src="${at.src}" playsinline muted preload="auto"></video><input type="range" min="0" max="1000" value="0" data-measure-scrub aria-label="Find the frame"/>` : at.src ? `<img id="measure-img" src="${at.src}" alt="Photo to measure"/>` : ''}
            <canvas id="measure-canvas" aria-label="Tap points on the picture"></canvas>
          </div>
          <div class="row" style="gap:.4rem;margin-top:.4rem;align-items:center"><strong class="num" id="angle-num" style="font-size:1.6rem">${angleValue() == null ? '–' : Math.round(angleValue()) + '°'}</strong><div class="spacer"></div>${at.pts.length ? '<button class="btn btn-sm btn-ghost" data-measure="undo">Undo</button><button class="btn btn-sm btn-ghost" data-measure="clear">Clear</button>' : ''}</div>
          ${saveRow('angle', angleValue())}
        </section>
      </div>`;
  }

  function angleValue() {
    const p = at.pts;
    if (at.tool === 'joint' && p.length >= 3) return M().angle3(p[0], p[1], p[2]);
    if (at.tool === 'line' && p.length >= 2) return M().fromVertical(p[0], p[1]);
    return null;
  }

  // ---------- phone level ----------
  function onOrient(e) {
    if (e.beta == null || e.gamma == null) return;
    lv.beta = e.beta;
    lv.gamma = e.gamma;
    lv.raw = M().smooth(lv.raw, M().reading(e.beta, e.gamma, lv.mode), 0.15);
    lv.value = lv.raw - lv.zero;
    if (lv.held != null) return;
    const n = document.getElementById('level-num');
    if (n) n.textContent = M().round(lv.value, 1) + '°';
    const needle = document.getElementById('level-needle');
    if (needle) needle.style.transform = `rotate(${lv.value}deg)`;
    const btn = document.querySelector('[data-measure=save][data-which=level]');
    if (btn) {
      btn.disabled = false;
      btn.textContent = `Save ${Math.round(lv.value)}°`;
    }
  }

  async function startLevel() {
    lv.error = '';
    const DOE = window.DeviceOrientationEvent;
    if (!DOE) {
      lv.error = 'This device has no tilt sensor. Use a phone.';
      return ctx.render();
    }
    // iPhone asks for permission, and only after a tap. Some other browsers have the same call; if it says no,
    // still listen, and only complain when no readings arrive.
    let denied = false;
    if (typeof DOE.requestPermission === 'function') {
      try {
        denied = (await DOE.requestPermission()) !== 'granted';
      } catch {
        denied = true;
      }
    }
    window.addEventListener('deviceorientation', onOrient);
    lv.on = true;
    lv.raw = null;
    setTimeout(() => {
      if (lv.on && lv.beta == null) {
        lv.error = denied ? 'Motion access was not allowed. On iPhone: Settings › Safari › Motion & Orientation Access, then tap Start again.' : 'No tilt readings yet. This works on a phone or tablet, not a computer.';
        ctx.render();
      }
    }, 2500);
    ctx.render();
  }
  function stopLevel() {
    window.removeEventListener('deviceorientation', onOrient);
    lv.on = false;
  }

  // ---------- angle tool ----------
  function media() {
    return document.getElementById('measure-video') || document.getElementById('measure-img');
  }
  function draw() {
    const cv = document.getElementById('measure-canvas');
    const m = media();
    if (!cv || !m) return;
    const w = m.videoWidth || m.naturalWidth;
    const h = m.videoHeight || m.naturalHeight;
    if (!w) return;
    at.w = w;
    at.h = h;
    cv.width = w;
    cv.height = h;
    const g = cv.getContext('2d');
    g.clearRect(0, 0, w, h);
    const lw = Math.max(2, w / 300);
    const r = Math.max(6, w / 90);
    const col = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#3ad';
    g.lineWidth = lw;
    g.strokeStyle = col;
    g.fillStyle = col;
    const p = at.pts;
    if (p.length > 1) {
      g.beginPath();
      g.moveTo(p[0].x, p[0].y);
      for (const q of p.slice(1)) g.lineTo(q.x, q.y);
      g.stroke();
    }
    if (at.tool === 'line' && p.length >= 2) {
      g.setLineDash([lw * 4, lw * 3]);
      g.beginPath();
      g.moveTo(p[0].x, p[0].y - h);
      g.lineTo(p[0].x, p[0].y + h);
      g.stroke();
      g.setLineDash([]);
    }
    for (const q of p) {
      g.beginPath();
      g.arc(q.x, q.y, r, 0, Math.PI * 2);
      g.fill();
    }
    const v = angleValue();
    if (v != null) {
      const at0 = at.tool === 'joint' ? p[1] : p[0];
      g.font = `700 ${Math.round(w / 18)}px system-ui, sans-serif`;
      g.fillStyle = '#fff';
      g.strokeStyle = 'rgba(0,0,0,.7)';
      g.lineWidth = lw * 2;
      const txt = Math.round(v) + '°';
      g.strokeText(txt, at0.x + r * 2, at0.y - r);
      g.fillText(txt, at0.x + r * 2, at0.y - r);
    }
  }
  function refreshAngle() {
    draw();
    const v = angleValue();
    const n = document.getElementById('angle-num');
    if (n) n.textContent = v == null ? '–' : Math.round(v) + '°';
    const btn = document.querySelector('[data-measure=save][data-which=angle]');
    if (btn) {
      btn.disabled = v == null;
      btn.textContent = v == null ? 'Save' : `Save ${Math.round(v)}°`;
    }
  }
  function onCanvas(e) {
    const cv = e.target.closest('#measure-canvas');
    if (!cv || !at.w) return;
    const rect = cv.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * at.w;
    const y = ((e.clientY - rect.top) / rect.height) * at.h;
    const need = at.tool === 'joint' ? 3 : 2;
    if (at.pts.length >= need) at.pts = [];
    at.pts.push({ x, y });
    refreshAngle();
  }

  // ---------- events ----------
  async function onClick(e) {
    if (e.target.closest('#measure-canvas')) return onCanvas(e);
    const el = e.target.closest('[data-measure]');
    if (!el) return;
    switch (el.dataset.measure) {
      case 'start':
        return startLevel();
      case 'stop':
        stopLevel();
        return ctx.render();
      case 'hold':
        lv.held = lv.held != null ? null : lv.value;
        return ctx.render();
      case 'zero':
        lv.zero = lv.zero ? 0 : lv.raw || 0;
        lv.value = (lv.raw || 0) - lv.zero;
        return ctx.render();
      case 'undo':
        at.pts.pop();
        return refreshAngle();
      case 'clear':
        at.pts = [];
        return ctx.render();
      case 'save': {
        const which = el.dataset.which;
        const value = which === 'level' ? (lv.held != null ? lv.held : lv.value) : angleValue();
        if (value == null) return;
        const testId = document.querySelector(`[data-measure-test="${which}"]`).value;
        const sel = document.querySelector(`[data-measure-athlete="${which}"]`);
        const a = sel ? ctx.athleteById(sel.value) : ctx.me();
        if (!a) return;
        a.tests.push(ctx.C.normalizeTestResult({ testId, date: today(), value: Math.round(Math.abs(value) * 10) / 10, by: ctx.role() === 'coach' ? 'coach' : 'self' }));
        ctx.save();
        return ctx.toast(`Saved ${Math.round(Math.abs(value))}° to ${ctx.athleteName(a)}: ${ctx.C.TEST_INFO[testId].name}`);
      }
    }
  }
  function onChange(e) {
    const t = e.target;
    if (t.name === 'measure-mode') {
      lv.mode = t.value;
      lv.raw = null;
      lv.zero = 0;
      lv.held = null;
      return ctx.render();
    }
    if (t.name === 'measure-tool') {
      at.tool = t.value;
      at.pts = [];
      return ctx.render();
    }
    if (t.matches && t.matches('[data-measure-file]')) {
      const f = t.files && t.files[0];
      if (!f) return;
      if (at.src) URL.revokeObjectURL(at.src);
      at.src = URL.createObjectURL(f);
      at.kind = /^video\//.test(f.type) ? 'video' : 'image';
      at.pts = [];
      ctx.render();
    }
  }
  function onInput(e) {
    const t = e.target;
    if (!t.matches || !t.matches('[data-measure-scrub]')) return;
    const v = document.getElementById('measure-video');
    if (v && v.duration) v.currentTime = (Number(t.value) / 1000) * v.duration;
  }

  // Draw once the picture or the video frame is ready (the page re-renders often).
  function afterRender() {
    const m = media();
    if (!m) return;
    if (m.tagName === 'IMG') {
      if (m.complete) draw();
      else m.onload = draw;
    } else {
      m.onloadeddata = draw;
      m.onseeked = draw;
      if (m.readyState >= 2) draw();
    }
  }

  function init(c) {
    ctx = c;
    document.addEventListener('click', onClick);
    document.addEventListener('change', onChange);
    document.addEventListener('input', onInput);
    window.addEventListener('hashchange', () => {
      if (!location.hash.startsWith('#measure')) stopLevel();
    });
  }

  root.MeasureUI = { init, view, afterRender };
})(window);
