/*
 * Coach spreadsheets (ideas 12-16).
 *   sheets(state, opts) -> [{ name, rows }]   one tab per kind of data, Summary first
 *   xlsx(sheets) -> Uint8Array                 a real .xlsx file (opens in Excel, Numbers, Google Sheets)
 *   longCSV(state, opts) -> CSV text           one long table for the Google Sheets live link (IMPORTDATA)
 * opts: { from, to, group, athleteIds, units: 'imperial' | 'metric', today, includeHealth }
 * Privacy: wellness, pain and body weight are only included for adults and for minors whose parent has
 * consented, and only when the coach ticks "Include wellness and pain". The live Sheets link never includes them
 * for anyone under 18.
 * Browser: window.Workbook. Node: require('./workbook.js').
 */
(function (root) {
  'use strict';
  const node = typeof module !== 'undefined' && module.exports;
  const C = node ? require('./core.js') : root.Core;

  const LB = 0.45359237;
  function unitFor(info, units) {
    const imp = units !== 'metric';
    return { time: 's', jump: imp ? 'in' : 'cm', weight: imp ? 'lb' : 'kg', reps: 'reps', dist: imp ? 'ft' : 'm', deg: '°', ms: 'm/s' }[info.unit] || '';
  }
  function conv(info, v, units) {
    if (v == null || v === '') return '';
    const imp = units !== 'metric';
    const r = (x, d = 1) => Math.round(x * 10 ** d) / 10 ** d;
    if (info.unit === 'jump') return imp ? r(v / 2.54) : r(v);
    if (info.unit === 'weight') return imp ? Math.round(v / LB) : r(v);
    if (info.unit === 'dist') return imp ? r(v / 0.3048) : r(v);
    if (info.unit === 'time') return r(v, 2);
    return typeof v === 'number' ? r(v, 2) : v;
  }
  const kgOut = (kg, units) => (kg == null || kg === '' ? '' : units === 'metric' ? Math.round(kg * 10) / 10 : Math.round(kg / LB));

  function pick(state, { from = '0000-01-01', to = '9999-12-31', group = '', athleteIds = null } = {}) {
    let list = (state.athletes || []).slice();
    if (group) list = list.filter((a) => (a.groups || []).includes(group));
    if (athleteIds && athleteIds.length) list = list.filter((a) => athleteIds.includes(a.id));
    return { list, inRange: (d) => d >= from && d <= to };
  }
  // Health data (wellness, pain, body weight) for this athlete may go in the file.
  function healthOk(a, today, opts) {
    if (!opts.includeHealth) return false;
    const age = C.ageOn(a, today);
    if (age == null || age >= 18) return true;
    return !!(a.guardian && a.guardian.consentAt);
  }
  const byDate = (x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0);
  const TEST_KIND = (kinds) => C.TESTS.filter((t) => kinds.includes(t.kind)).map((t) => t.id);

  function sheets(state, opts = {}) {
    const units = opts.units || 'imperial';
    const today = opts.today || C.toISODate(new Date());
    const { list, inRange } = pick(state, opts);
    const wLabel = units === 'metric' ? 'kg' : 'lb';
    const out = [];

    // Summary: one row per athlete.
    const sum = [['Athlete', 'Sport', 'Position', 'Groups', 'Sessions', 'Minutes', 'Avg effort (RPE)', 'Sets logged', 'Form checks', 'Avg form score', 'Tests', 'PRs', 'Last session']];
    for (const a of list) {
      const ws = (a.workouts || []).filter((w) => inRange(w.date));
      const an = (state.analyses || []).filter((x) => x.athleteId === a.id && x.score != null && inRange(C.toISODate(new Date(x.createdAt))));
      const ts = (a.tests || []).filter((t) => inRange(t.date));
      const rpe = ws.filter((w) => w.rpe).map((w) => w.rpe);
      sum.push([
        a.name,
        C.sportInfo(a.sport).label,
        a.position || '',
        (a.groups || []).join('; '),
        ws.length,
        ws.reduce((s, w) => s + (w.duration || 0), 0),
        rpe.length ? Math.round((rpe.reduce((s, x) => s + x, 0) / rpe.length) * 10) / 10 : '',
        ws.reduce((s, w) => s + (w.exercises || []).reduce((n, e) => n + (Number(e.sets) || 1), 0), 0),
        an.length,
        an.length ? Math.round(an.reduce((s, x) => s + x.score, 0) / an.length) : '',
        ts.length,
        prs(a, inRange).length,
        ws.length ? ws.map((w) => w.date).sort().pop() : '',
      ]);
    }
    out.push({ name: 'Summary', rows: sum });

    out.push({ name: 'Roster', rows: [['Athlete', 'Sport', 'Position', 'Groups', 'Level', 'Age', 'Parent consent'], ...list.map((a) => {
      const age = C.ageOn(a, today);
      return [a.name, C.sportInfo(a.sport).label, a.position || '', (a.groups || []).join('; '), a.level || '', age == null ? '' : age, age != null && age < 18 ? (a.guardian && a.guardian.consentAt ? 'Yes' : 'Waiting') : 'Adult'];
    })] });

    const sets = [['Athlete', 'Date', 'Session', 'Exercise', 'Sets', 'Reps', `Weight (${wLabel})`, `Est. 1RM (${wLabel})`]];
    for (const a of list) for (const w of (a.workouts || []).filter((x) => inRange(x.date)).sort(byDate))
      for (const e of w.exercises || []) sets.push([a.name, w.date, w.title || '', e.name, e.sets || '', e.reps || '', kgOut(e.weight, units), e.weight && e.reps ? kgOut(C.estimate1RM(e.weight, e.reps), units) : '']);
    out.push({ name: 'Sets', rows: sets });

    const sessions = [['Athlete', 'Date', 'Session', 'Minutes', 'Effort (RPE)', 'Load (min × RPE)', 'From']];
    for (const a of list) for (const w of (a.workouts || []).filter((x) => inRange(x.date)).sort(byDate)) sessions.push([a.name, w.date, w.title || '', w.duration || '', w.rpe || '', C.sessionLoad(w) || '', w.source === 'calendar' ? 'Team calendar' : w.source || 'Logged']);
    out.push({ name: 'Sessions', rows: sessions });

    const form = [['Athlete', 'Date', 'Exercise', 'Score', 'Reps', 'Main fault', `Load (${wLabel})`, 'Shared with coach']];
    for (const x of (state.analyses || []).filter((y) => list.some((a) => a.id === y.athleteId)).sort((p, q) => p.createdAt - q.createdAt)) {
      const d = C.toISODate(new Date(x.createdAt));
      if (!inRange(d)) continue;
      const a = list.find((y) => y.id === x.athleteId);
      const worst = (x.checks || []).find((c) => c.status === 'bad') || (x.checks || []).find((c) => c.status === 'warn');
      form.push([a.name, d, String(x.exercise || '').replace(/^./, (c) => c.toUpperCase()), x.score == null ? '' : x.score, x.reps || '', worst ? worst.label || worst.id : '', kgOut(x.loadKg, units), x.sharedWithCoach ? 'Yes' : 'No']);
    }
    out.push({ name: 'Form scores', rows: form });

    const testTab = (name, ids) => {
      const rows = [['Athlete', 'Date', 'Test', 'Value', 'Unit', 'PR']];
      for (const a of list) {
        const best = {};
        for (const id of ids) {
          const b = C.bestTest(a, id);
          if (b) best[id] = b;
        }
        for (const r of (a.tests || []).filter((x) => ids.includes(x.testId) && inRange(x.date)).sort(byDate)) {
          const info = C.TEST_INFO[r.testId];
          rows.push([a.name, r.date, info.name, conv(info, r.value, units), unitFor(info, units), best[r.testId] === r ? 'Yes' : '']);
        }
      }
      out.push({ name, rows });
    };
    testTab('Jumps', TEST_KIND(['power']).filter((id) => C.TEST_INFO[id].unit === 'jump'));
    testTab('Sprints', TEST_KIND(['speed']));
    testTab('All tests', C.TESTS.filter((t) => t.id !== 'bodyweight' || opts.includeHealth).map((t) => t.id));

    const pr = [['Athlete', 'Date', 'What', 'Best', 'Unit']];
    for (const a of list) for (const p of prs(a, inRange)) pr.push([a.name, p.date, p.what, p.info ? conv(p.info, p.value, units) : kgOut(p.value, units), p.info ? unitFor(p.info, units) : `${wLabel} (est. 1RM)`]);
    out.push({ name: 'PRs', rows: pr });

    if (opts.includeHealth) {
      const well = [['Athlete', 'Date', 'Sleep (h)', 'Sleep quality', 'Soreness', 'Stress', 'Mood', 'Sore or painful areas']];
      let skipped = 0;
      for (const a of list) {
        if (!healthOk(a, today, opts)) {
          skipped++;
          continue;
        }
        for (const c of (a.checkins || []).filter((x) => inRange(x.date)).sort(byDate)) well.push([a.name, c.date, c.sleep ?? '', c.sleepQuality ?? '', c.soreness ?? '', c.stress ?? '', c.mood ?? '', Object.entries(c.soreAreas || {}).filter(([, v]) => v).map(([k, v]) => `${k} (${v})`).join('; ')]);
      }
      if (skipped) well.push([], [`${skipped} athlete${skipped === 1 ? '' : 's'} under 18 left out: no parent consent yet.`]);
      out.push({ name: 'Wellness', rows: well });
    }
    return out;
  }

  // PRs set in the date range: best test results and best estimated 1RM per lift.
  function prs(a, inRange) {
    const res = [];
    for (const t of C.TESTS) {
      if (t.better === 'none' || t.id === 'bodyweight') continue;
      const b = C.bestTest(a, t.id);
      if (b && inRange(b.date)) res.push({ date: b.date, what: t.name, value: b.value, info: t });
    }
    for (const r of C.strengthRecords((a.workouts || []).filter((w) => w.exercises && w.exercises.length)))
      if (r.e1rm && inRange(r.date)) res.push({ date: r.date, what: r.name, value: r.e1rm, info: null });
    return res.sort((x, y) => (x.date < y.date ? -1 : 1));
  }

  // One long table (Athlete, Group, Date, Type, Item, Value, Unit) for Google Sheets. Never health data.
  function longCSV(state, opts = {}) {
    const units = opts.units || 'imperial';
    const { list, inRange } = pick(state, opts);
    const wLabel = units === 'metric' ? 'kg' : 'lb';
    const rows = [['Athlete', 'Groups', 'Date', 'Type', 'Item', 'Value', 'Unit']];
    for (const a of list) {
      const g = (a.groups || []).join('; ');
      for (const w of (a.workouts || []).filter((x) => inRange(x.date)).sort(byDate)) {
        rows.push([a.name, g, w.date, 'Session', w.title || '', w.duration || '', 'min']);
        if (w.rpe) rows.push([a.name, g, w.date, 'Effort', w.title || '', w.rpe, 'RPE']);
        for (const e of w.exercises || []) if (e.weight) rows.push([a.name, g, w.date, 'Lift', `${e.name} ${e.sets || ''}x${e.reps || ''}`.trim(), kgOut(e.weight, units), wLabel]);
      }
      for (const r of (a.tests || []).filter((x) => x.testId !== 'bodyweight' && inRange(x.date)).sort(byDate)) {
        const info = C.TEST_INFO[r.testId];
        rows.push([a.name, g, r.date, 'Test', info.name, conv(info, r.value, units), unitFor(info, units)]);
      }
      for (const x of (state.analyses || []).filter((y) => y.athleteId === a.id && y.score != null)) {
        const d = C.toISODate(new Date(x.createdAt));
        if (inRange(d)) rows.push([a.name, g, d, 'Form score', x.exercise, x.score, '/100']);
      }
    }
    return toCSV(rows);
  }

  const csvCell = (v) => {
    const s = v == null ? '' : String(v);
    const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s) ? "'" + s : s;
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const toCSV = (rows) => rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';

  // ---------- .xlsx writer (zip, stored; no library) ----------
  const CRC = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(b) {
    let c = 0xffffffff;
    for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  const enc = (s) => new TextEncoder().encode(s);
  function zip(files) {
    const parts = [];
    const central = [];
    let off = 0;
    const u16 = (v) => [v & 0xff, (v >>> 8) & 0xff];
    const u32 = (v) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
    for (const [name, text] of files) {
      const data = enc(text);
      const nm = enc(name);
      const crc = crc32(data);
      const head = [0x50, 0x4b, 0x03, 0x04, ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(nm.length), ...u16(0)];
      parts.push(Uint8Array.from(head), nm, data);
      central.push([0x50, 0x4b, 0x01, 0x02, ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(nm.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(off)], nm);
      off += head.length + nm.length + data.length;
    }
    let csize = 0;
    for (const c of central) {
      const b = c instanceof Uint8Array ? c : Uint8Array.from(c);
      parts.push(b);
      csize += b.length;
    }
    parts.push(Uint8Array.from([0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0, ...u16(files.length), ...u16(files.length), ...u32(csize), ...u32(off), 0, 0]));
    const total = parts.reduce((s, p) => s + p.length, 0);
    const out = new Uint8Array(total);
    let p = 0;
    for (const x of parts) {
      out.set(x, p);
      p += x.length;
    }
    return out;
  }
  const xml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
  function col(i) {
    let s = '';
    for (i++; i; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
    return s;
  }
  function sheetXML(rows) {
    const widths = [];
    rows.forEach((r) => r.forEach((v, i) => (widths[i] = Math.min(50, Math.max(widths[i] || 8, String(v ?? '').length + 2)))));
    const cols = widths.length ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '';
    const body = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
      const ref = col(ci) + (ri + 1);
      const s = ri === 0 ? ' s="1"' : '';
      if (v == null || v === '') return '';
      if (typeof v === 'number' && isFinite(v)) return `<c r="${ref}"${s}><v>${v}</v></c>`;
      return `<c r="${ref}" t="inlineStr"${s}><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
    }).join('')}</row>`).join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${cols}<sheetData>${body}</sheetData></worksheet>`;
  }
  function xlsx(tabs) {
    const names = tabs.map((t) => t.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31));
    const files = [
      ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
      ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
      ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${xml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
      ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${names.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
      ['xl/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>`],
      ...tabs.map((t, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXML(t.rows)]),
    ];
    return zip(files);
  }

  const api = { sheets, xlsx, longCSV, healthOk, prs, crc32 };
  if (node) module.exports = api;
  else root.Workbook = api;
})(typeof window !== 'undefined' ? window : globalThis);
