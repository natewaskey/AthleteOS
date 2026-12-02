/*
 * Ways out of every screen.
 *  - Every pop-up (<dialog>) gets a close button that stays visible while it scrolls, and the phone's
 *    back gesture / Android back button closes the top pop-up instead of leaving the app.
 *  - Full-screen overlays (workout focus mode, live camera set, file viewer) register here so back closes them too.
 *  - Files are saved through the share sheet on iPhone. A plain download in an installed iPhone app opens
 *    the file full screen with no way back, and the app reopens on it.
 *  - Printable reports open in an in-app viewer with Back and Print instead of a new window.
 */
(function (root) {
  'use strict';

  // ---------- pure helpers (tested in node) ----------

  const CLOSE_RE = /^(✕|×|✖|close|cancel|done|back|not now|no thanks|got it|dismiss|skip)$/i;
  // Is this a label for a control that closes something?
  function isCloseLabel(label) {
    return CLOSE_RE.test(String(label || '').trim()) || /^‹/.test(String(label || '').trim()) || /\b(close|go back)\b/i.test(String(label || ''));
  }

  // iPhone/iPad (iPadOS reports itself as a Mac with touch).
  function isIOS(ua, platform, touchPoints) {
    return /iPad|iPhone|iPod/.test(ua || '') || (platform === 'MacIntel' && touchPoints > 1);
  }

  // Which way to hand a file to the person: 'share' (share sheet), 'download' (normal browser download).
  function saveMode({ ios, standalone, canShareFiles }) {
    if (canShareFiles && (ios || standalone)) return 'share';
    return 'download';
  }

  // Routes that only make sense while the person is in the middle of something; a cold start opens the parent page.
  function coldStartRoute(tab, id, { hasDraft = false } = {}) {
    if (!id) return { tab, id: null };
    const transient = /^(program:new|program:preview|build:|edit:|new$|compose|export)/.test(id);
    if (transient && !hasDraft) return { tab, id: null };
    return { tab, id };
  }

  const Nav = { isCloseLabel, isIOS, saveMode, coldStartRoute };

  if (typeof document === 'undefined') {
    if (typeof module !== 'undefined') module.exports = Nav;
    return;
  }
  root.Nav = Nav;

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const ios = () => isIOS(navigator.userAgent, navigator.platform, navigator.maxTouchPoints || 0);
  const standalone = () => (root.matchMedia && root.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  Nav.standalone = standalone;
  Nav.ios = ios;

  // ---------- back gesture: a history entry per open overlay ----------

  const stack = []; // { el, close, token }
  let seq = 0;
  let ignorePops = 0;

  function track(el, close) {
    if (stack.some((s) => s.el === el)) return;
    const entry = { el, close, token: ++seq };
    stack.push(entry);
    try {
      history.pushState({ ...(history.state || {}), motiqOverlay: entry.token }, '', location.href);
    } catch {}
  }

  // The overlay closed by itself (a button): drop its history entry so back doesn't need an extra press.
  function untrack(el) {
    const i = stack.findIndex((s) => s.el === el);
    if (i < 0) return;
    const [entry] = stack.splice(i, 1);
    if (entry.popped) return;
    try {
      if (history.state && history.state.motiqOverlay === entry.token) {
        ignorePops++;
        history.back();
      }
    } catch {}
  }
  Nav.overlay = { open: track, closed: untrack };
  // Page navigation while an overlay entry is on top replaces it instead of stacking a dead entry.
  Nav.onOverlayEntry = () => !!(history.state && history.state.motiqOverlay);
  Nav.openCount = () => stack.length;

  addEventListener('popstate', (e) => {
    if (ignorePops > 0) {
      ignorePops--;
      return;
    }
    const top = stack[stack.length - 1];
    const st = e.state || {};
    if (top && st.motiqOverlay !== top.token) {
      top.popped = true;
      stack.pop();
      try {
        top.close();
      } catch {}
      return;
    }
    // A leftover entry from an overlay that's already gone: keep going back.
    if (!top && st.motiqOverlay) {
      try {
        history.back();
      } catch {}
    }
  });

  // ---------- dialogs ----------

  function requestClose(d) {
    if (!d.open) return;
    const ev = new Event('cancel', { cancelable: true });
    d.dispatchEvent(ev);
    // Dialogs that handle cancel themselves (Dialogs.confirm etc.) have closed by now.
    if (d.open && !ev.defaultPrevented) d.close();
    if (d.open && ev.defaultPrevented) {
      // Still open on purpose (e.g. finishing a save): put its back entry back.
      track(d, () => requestClose(d));
    }
  }

  // A close control that is part of the dialog's header row (stays put while the header is sticky).
  function headerClose(d) {
    const top = [...d.children].find((c) => !c.classList.contains('dlg-x-wrap'));
    const first = top && top.tagName === 'FORM' ? top.firstElementChild : top;
    const scope = [first, first && first.firstElementChild].filter(Boolean);
    for (const s of scope) {
      if (!s.querySelectorAll) continue;
      const b = [...s.querySelectorAll('button,a')].find((x) => isCloseLabel(x.getAttribute('aria-label') || x.textContent));
      if (b) return { row: s, btn: b };
    }
    return null;
  }

  function hasAnyClose(d) {
    return [...d.querySelectorAll('button,a,[data-dlg-cancel]')].some((x) => !x.closest('[hidden], .dlg-x-wrap') && (x.hasAttribute('data-dlg-cancel') || isCloseLabel(x.getAttribute('aria-label') || x.textContent)));
  }

  function decorate(d) {
    if (!d.open || d.hasAttribute('data-no-x')) return;
    const own = d.querySelector(':scope > .dlg-x-wrap');
    const head = headerClose(d);
    if (head) {
      head.row.classList.add('dlg-sticky-head');
      if (own) own.remove();
      return;
    }
    // Short confirm/prompt pop-ups with their own Cancel don't need an extra ✕.
    if (own) return;
    const scrolls = d.scrollHeight > d.clientHeight + 4;
    if (!scrolls && hasAnyClose(d)) return;
    const wrap = document.createElement('div');
    wrap.className = 'dlg-x-wrap';
    wrap.innerHTML = '<button type="button" class="dlg-x" aria-label="Close">✕</button>';
    wrap.firstChild.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      requestClose(d);
    });
    d.prepend(wrap);
    // Keep the dialog's own title row clear of the ✕.
    const top = [...d.children].find((c) => c !== wrap);
    const row = top && top.tagName === 'FORM' ? top.firstElementChild : top;
    if (row) row.classList.add('dlg-x-pad');
  }

  const observers = new WeakMap();
  function onDialogOpen(d) {
    decorate(d);
    // Content is often re-rendered inside an open dialog; keep the ✕ in place.
    if (!observers.has(d) && root.MutationObserver) {
      let queued = false;
      const mo = new MutationObserver(() => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => {
          queued = false;
          if (d.open) decorate(d);
        });
      });
      mo.observe(d, { childList: true, subtree: true });
      observers.set(d, mo);
    }
    track(d, () => requestClose(d));
    const onClose = () => {
      d.removeEventListener('close', onClose);
      untrack(d);
    };
    d.addEventListener('close', onClose);
  }

  const proto = root.HTMLDialogElement && root.HTMLDialogElement.prototype;
  if (proto && proto.showModal && !proto.showModal.__motiq) {
    const orig = proto.showModal;
    proto.showModal = function () {
      const was = this.open;
      orig.apply(this, arguments);
      if (!was) onDialogOpen(this);
    };
    proto.showModal.__motiq = true;
  }

  // ---------- full-screen overlays that aren't dialogs ----------
  // Watches for the app's full-screen layers and wires them to the back gesture.
  const OVERLAYS = [
    { sel: '#focus-mode', close: () => root.LiveUI && root.LiveUI.closeFocus() },
    { sel: '#live-set', close: (el) => clickIn(el, '[data-live-set="cancel"]') },
    { sel: '#doc-viewer', close: () => closeDoc() },
  ];
  function clickIn(el, sel) {
    const b = el.querySelector(sel);
    if (b) b.click();
    else el.remove();
  }
  const seen = new Set();
  function scanOverlays() {
    for (const o of OVERLAYS) {
      const el = document.querySelector(o.sel);
      if (el && !seen.has(el)) {
        seen.add(el);
        track(el, () => o.close(el));
      }
    }
    for (const el of [...seen]) {
      if (!el.isConnected) {
        seen.delete(el);
        untrack(el);
      }
    }
  }
  if (root.MutationObserver) {
    const start = () => new MutationObserver(scanOverlays).observe(document.body, { childList: true });
    if (document.body) start();
    else addEventListener('DOMContentLoaded', start);
  }

  // ---------- printable documents ----------

  function closeDoc() {
    const v = document.getElementById('doc-viewer');
    if (v) v.remove();
    document.body.classList.remove('doc-open');
  }

  // Shows a full HTML page (report, invite sheet, profile) inside the app with Back and Print.
  function openDoc(html, { title = 'Report' } = {}) {
    closeDoc();
    const v = document.createElement('div');
    v.id = 'doc-viewer';
    v.setAttribute('role', 'dialog');
    v.setAttribute('aria-modal', 'true');
    v.setAttribute('aria-label', title);
    v.innerHTML = `<div class="doc-bar"><button type="button" class="btn btn-sm" data-doc="close">‹ Back</button><strong class="doc-title">${esc(title)}</strong><button type="button" class="btn btn-sm btn-primary" data-doc="print">Print / PDF</button></div><iframe title="${esc(title)}"></iframe>`;
    const frame = v.querySelector('iframe');
    frame.srcdoc = html;
    v.addEventListener('click', (e) => {
      const b = e.target.closest('[data-doc]');
      if (!b) return;
      if (b.dataset.doc === 'close') return closeDoc();
      try {
        frame.contentWindow.focus();
        frame.contentWindow.print();
      } catch {
        root.print();
      }
    });
    document.body.append(v);
    document.body.classList.add('doc-open');
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      document.removeEventListener('keydown', onKey);
      closeDoc();
    };
    document.addEventListener('keydown', onKey);
    return true;
  }

  // On a computer, a new tab is still the easiest to print from; on phones and in the installed app, stay inside.
  function openReport(html, opts = {}) {
    const phone = ios() || standalone() || (root.matchMedia && root.matchMedia('(max-width: 860px)').matches);
    if (!phone) {
      const w = root.open('', '_blank');
      if (w) {
        w.document.open();
        w.document.write(html);
        w.document.close();
        return true;
      }
    }
    return openDoc(html, opts);
  }

  // ---------- saving files ----------

  function anchorDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  async function shareFile(file) {
    await navigator.share({ files: [file], title: file.name });
  }

  // Saves a file. Returns 'shared' | 'downloaded' | 'offered' (a button was shown) | 'cancelled'.
  async function saveFile(data, filename, type = 'application/octet-stream') {
    const blob = data instanceof Blob ? data : new Blob([data], { type });
    let file = null;
    try {
      file = new File([blob], filename, { type: blob.type || type });
    } catch {}
    const canShareFiles = !!(file && navigator.canShare && navigator.share && navigator.canShare({ files: [file] }));
    if (saveMode({ ios: ios(), standalone: standalone(), canShareFiles }) === 'download') {
      anchorDownload(blob, filename);
      return 'downloaded';
    }
    try {
      await shareFile(file);
      return 'shared';
    } catch (e) {
      if (e && e.name === 'AbortError') return 'cancelled';
      // The tap that started this was too long ago (a dialog came first): ask for one more tap.
      if (!root.Dialogs) return 'cancelled';
      const go = await root.Dialogs.html(
        `<h2 id="app-dialog-title">Your file is ready</h2><p class="app-dialog-msg">${esc(filename)}</p><p class="muted small">Tap Save to send it to Files, Mail, Messages or another app.</p><div class="dialog-actions"><button type="button" class="btn btn-ghost" data-dlg-cancel>Cancel</button><button type="button" class="btn btn-primary" data-dlg-value="save" data-dlg-ok>Save</button></div>`
      );
      if (go !== 'save') return 'cancelled';
      try {
        await shareFile(file);
        return 'shared';
      } catch {
        return 'cancelled';
      }
    }
  }

  Object.assign(Nav, { openDoc, closeDoc, openReport, saveFile, requestClose });
})(typeof window !== 'undefined' ? window : globalThis);
