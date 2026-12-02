/*
 * Nothing typed is lost (Motiq 1.7). Every form in the app keeps what's been typed into it on this
 * device as you type. If the form closes without being saved (the app is closed, the phone locks,
 * a refresh, a tap outside a dialog), it comes back filled in the next time it opens.
 * Saving the form (submit) or pressing its Cancel button ends the draft.
 *
 * Saved data itself syncs to the cloud through sync.js about a second after each change.
 * Skipped: passwords, files, search boxes, sign-in forms, and forms that keep their own drafts.
 * Pure helpers (keyFor, collect, apply) are exported for tests.
 */
(function (root) {
  'use strict';

  const STORE = 'motiq:drafts';
  const MAX_AGE = 7 * 86400000;
  // Forms with their own draft handling, or where a draft makes no sense.
  const SKIP_FORMS = new Set(['workout-form', 'plan-builder', 'legal-gate', 'faq-search', 'lib-search', 'analyze-form']);
  const SKIP_TYPES = new Set(['password', 'file', 'search', 'hidden', 'submit', 'button', 'reset', 'image']);

  // Which draft a form belongs to: its id (or name), the page it's on, and the record it edits.
  function keyFor({ id = '', name = '', hash = '', record = '' } = {}) {
    const f = id || name;
    if (!f || SKIP_FORMS.has(f)) return null;
    const page = String(hash || '').replace(/^#/, '').split('?')[0];
    return `${page}|${f}|${record}`;
  }

  const skipField = (el) => !el.name || SKIP_TYPES.has(el.type) || el.disabled || el.dataset.noDraft != null || /password|token|code/i.test(el.autocomplete || '');

  // Values of a form's fields: name -> value (checkboxes and radios as booleans / chosen value).
  function collect(fields) {
    const out = {};
    for (const el of fields) {
      if (skipField(el)) continue;
      if (el.type === 'checkbox') {
        const same = fields.filter((x) => x.name === el.name && x.type === 'checkbox');
        out[el.name] = same.length > 1 ? same.filter((x) => x.checked).map((x) => x.value) : el.checked;
      } else if (el.type === 'radio') {
        if (el.checked) out[el.name] = el.value;
        else if (!(el.name in out)) out[el.name] = null;
      } else if (el.tagName === 'SELECT' && el.multiple) out[el.name] = [...el.options].filter((o) => o.selected).map((o) => o.value);
      else out[el.name] = el.value;
    }
    return out;
  }

  // Put values back. Returns how many fields changed.
  function apply(fields, values) {
    let n = 0;
    for (const el of fields) {
      if (skipField(el) || !(el.name in values)) continue;
      const v = values[el.name];
      if (el.type === 'checkbox') {
        const want = Array.isArray(v) ? v.includes(el.value) : !!v;
        if (el.checked !== want) (el.checked = want), n++;
      } else if (el.type === 'radio') {
        const want = v === el.value;
        if (el.checked !== want) (el.checked = want), n++;
      } else if (el.tagName === 'SELECT' && el.multiple && Array.isArray(v)) {
        for (const o of el.options) o.selected = v.includes(o.value);
      } else if (v != null && el.value !== v) {
        el.value = v;
        n++;
      }
    }
    return n;
  }

  // Whether a draft differs from what the form showed when it opened (only real typing is kept).
  const differs = (a, b) => Object.keys(a).some((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));

  const Autosave = { keyFor, collect, apply, differs, SKIP_FORMS };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Autosave;
    return;
  }

  // ===================== browser =====================

  let drafts = load();
  const opened = new WeakMap(); // form -> values when it appeared
  let toastFn = null;

  function load() {
    try {
      const d = JSON.parse(localStorage.getItem(STORE) || '{}');
      const now = Date.now();
      for (const k of Object.keys(d)) if (!d[k] || now - d[k].at > MAX_AGE) delete d[k];
      return d;
    } catch {
      return {};
    }
  }
  function persist() {
    try {
      localStorage.setItem(STORE, JSON.stringify(drafts));
    } catch {}
  }

  const fieldsOf = (form) => [...form.elements].filter((el) => el.name);
  const recordOf = (form) => form.dataset.record || (form.closest('[data-record]') && form.closest('[data-record]').dataset.record) || (form.querySelector('[name=id]') && form.querySelector('[name=id]').value) || '';
  const keyOfForm = (form) => (form.dataset.noDraft != null ? null : keyFor({ id: form.id, name: form.getAttribute('name') || '', hash: location.hash, record: recordOf(form) }));

  // A form appeared: remember how it looked, and bring back an unsaved draft.
  function attach(form) {
    if (opened.has(form)) return;
    const key = keyOfForm(form);
    if (!key) return;
    const fields = fieldsOf(form);
    // Sign-in and account forms never keep drafts.
    if (!fields.length || fields.some((el) => el.type === 'password')) return;
    const now = collect(fields);
    opened.set(form, now);
    const d = drafts[key];
    if (!d || !d.values) return;
    if (!differs(d.values, now)) {
      delete drafts[key]; // already saved
      persist();
      return;
    }
    if (apply(fields, d.values)) {
      // Let the form's own listeners update what depends on these fields.
      for (const el of fields) if (!skipField(el) && el.name in d.values) el.dispatchEvent(new Event('input', { bubbles: true }));
      if (toastFn && !toasted.has(key)) (toasted.add(key), toastFn('Picked up what you were typing'));
    }
  }
  const toasted = new Set();

  function onInput(e) {
    const form = e.target && e.target.form;
    if (!form || skipField(e.target)) return;
    const key = keyOfForm(form);
    if (!key) return;
    if (!opened.has(form)) attach(form);
    const values = collect(fieldsOf(form));
    if (differs(values, opened.get(form) || {})) drafts[key] = { at: Date.now(), values };
    else delete drafts[key];
    persist();
  }

  function end(form) {
    const key = keyOfForm(form);
    if (key && drafts[key]) {
      delete drafts[key];
      persist();
    }
    opened.delete(form);
  }

  function scan(rootEl) {
    if (!rootEl || !rootEl.querySelectorAll) return;
    if (rootEl.tagName === 'FORM') attach(rootEl);
    rootEl.querySelectorAll('form').forEach(attach);
  }

  function init({ toast } = {}) {
    toastFn = toast || null;
    document.addEventListener('input', onInput, true);
    document.addEventListener('change', onInput, true);
    // Saving ends the draft. Capture phase, so it runs even when the form's own handler stops the event.
    document.addEventListener('submit', (e) => e.target && e.target.tagName === 'FORM' && end(e.target), true);
    document.addEventListener(
      'click',
      (e) => {
        const b = e.target.closest && e.target.closest('button');
        if (!b || !b.form) return;
        // A deliberate Cancel (or Discard) ends the draft too; closing any other way keeps it.
        if (b.matches('[data-close], [value=cancel], [data-cancel]') || /^(cancel|discard)$/i.test((b.textContent || '').trim())) end(b.form);
      },
      true
    );
    // Dialogs built once and opened many times: look again each time one opens.
    for (const fn of ['showModal', 'show']) {
      const orig = HTMLDialogElement.prototype[fn];
      if (!orig || orig.__motiqDraft) continue;
      const wrapped = function (...args) {
        const r = orig.apply(this, args);
        this.querySelectorAll('form').forEach((f) => (opened.delete(f), attach(f)));
        return r;
      };
      wrapped.__motiqDraft = true;
      HTMLDialogElement.prototype[fn] = wrapped;
    }
    new MutationObserver((list) => {
      for (const m of list) for (const n of m.addedNodes) if (n.nodeType === 1) scan(n);
    }).observe(document.body, { childList: true, subtree: true });
    scan(document.body);
  }

  root.Autosave = { ...Autosave, init, clearAll: () => ((drafts = {}), persist()) };
})(typeof window !== 'undefined' ? window : globalThis);
