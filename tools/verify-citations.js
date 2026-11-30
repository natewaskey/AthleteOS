#!/usr/bin/env node
/*
 * Checks every source in src/sources.js against the real record:
 *   - PubMed IDs through NCBI E-utilities (esummary)
 *   - DOIs through Crossref
 * A source passes when its first author's surname, year and title match (title by word overlap, 70%+).
 * ISBNs and URLs are listed for a manual check.
 *
 *   node tools/verify-citations.js            check everything (needs internet)
 *   node tools/verify-citations.js --offline  only check that every source has the fields it needs
 *   node tools/verify-citations.js --json out.json   also write the full report
 * Exit code 1 when any source fails. CI runs this on every pull request.
 */
'use strict';
const fs = require('fs');
const { SOURCES } = require('../src/sources.js');
const E = require('../src/evidence.js');

const args = process.argv.slice(2);
const offline = args.includes('--offline');
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;
const UA = 'motiq-citation-check/1.0';

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const words = (s) => norm(s).replace(/<[^>]+>/g, ' ').split(/[^a-z0-9]+/).filter((w) => w.length > 2);
function titleMatch(a, b) {
  const A = new Set(words(a));
  const B = new Set(words(b));
  if (!A.size || !B.size) return 0;
  let hit = 0;
  for (const w of A) if (B.has(w)) hit++;
  return hit / Math.min(A.size, B.size);
}
// "van Dyk et al." -> "dyk"; "Rhea & Alderman" -> "rhea"; "American College of Sports Medicine" -> null (group author)
function surname(author) {
  const first = String(author).split(/ et al\.?| & |,/)[0].trim();
  if (/college|association|baseball|society|committee|mlb/i.test(first)) return null;
  const parts = norm(first).split(/[\s-]+/).filter(Boolean);
  return parts[parts.length - 1] || null;
}

async function getJSON(url, tries = 4) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
      if (res.status === 404) return { notFound: true };
      if (res.ok) return await res.json();
    } catch (e) { /* retry */ }
    await new Promise((r) => setTimeout(r, 800 * (i + 1)));
  }
  return { error: true };
}

async function pubmed(ids) {
  const out = {};
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const j = await getJSON(`https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&retmode=json&id=${chunk.join(',')}`);
    for (const id of chunk) {
      const r = j && j.result && j.result[id];
      out[id] = r && !r.error ? { title: r.title, year: Number(String(r.pubdate || '').slice(0, 4)), authors: (r.authors || []).map((a) => a.name), doi: ((r.articleids || []).find((x) => x.idtype === 'doi') || {}).value || '' } : null;
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return out;
}

async function crossref(doi) {
  const j = await getJSON(`https://api.crossref.org/works/${encodeURIComponent(doi)}`);
  if (!j || j.notFound || j.error || !j.message) return j && j.notFound ? { notFound: true } : null;
  const m = j.message;
  const year = ((m.issued && m.issued['date-parts'] && m.issued['date-parts'][0]) || (m['published-print'] && m['published-print']['date-parts'][0]) || [])[0];
  return { title: (m.title || [])[0] || '', year: Number(year) || null, authors: (m.author || []).map((a) => `${a.family || ''} ${a.given || ''}`.trim()) };
}

function compare(src, rec, via) {
  const problems = [];
  if (!rec) return [`${via}: no record found`];
  if (rec.notFound) return [`${via}: not found`];
  const t = titleMatch(src.title, rec.title);
  if (t < 0.7) problems.push(`${via}: title differs ("${rec.title}")`);
  // Online-first papers can carry the previous year, so allow one year either way.
  if (rec.year && Math.abs(rec.year - src.year) > 1) problems.push(`${via}: year ${rec.year}, not ${src.year}`);
  const sn = surname(src.author);
  if (sn && rec.authors && rec.authors.length && !norm(rec.authors[0]).includes(sn)) problems.push(`${via}: first author "${rec.authors[0]}", not "${src.author}"`);
  return problems;
}

(async () => {
  const report = [];
  const used = new Set(E.sourceIds());
  for (const id of used) if (!SOURCES[id]) report.push({ id, ok: false, problems: ['cited in evidence.js but missing from sources.js'] });
  for (const [id, s] of Object.entries(SOURCES)) {
    const problems = [];
    for (const f of ['author', 'year', 'title', 'journal', 'kind']) if (!s[f]) problems.push(`missing ${f}`);
    if (!s.doi && !s.pmid && !s.isbn && !s.url) problems.push('needs a DOI, PubMed ID, ISBN or URL');
    if (s.doi && !/^10\.\d{4,9}\/\S+$/.test(s.doi)) problems.push(`DOI looks wrong: ${s.doi}`);
    if (s.pmid && !/^\d{5,9}$/.test(s.pmid)) problems.push(`PubMed ID looks wrong: ${s.pmid}`);
    report.push({ id, ok: !problems.length, problems, manual: !s.doi && !s.pmid });
  }
  if (!offline) {
    const pm = await pubmed(Object.values(SOURCES).filter((s) => s.pmid).map((s) => s.pmid));
    for (const r of report) {
      const s = SOURCES[r.id];
      if (!s || r.problems.length) continue;
      if (s.pmid) {
        const rec = pm[s.pmid];
        r.problems.push(...compare(s, rec, `PubMed ${s.pmid}`));
        if (rec && s.doi && rec.doi && norm(rec.doi) !== norm(s.doi)) r.problems.push(`PubMed lists DOI ${rec.doi}, not ${s.doi}`);
      }
      if (s.doi) r.problems.push(...compare(s, await crossref(s.doi), `Crossref ${s.doi}`));
      r.ok = !r.problems.length;
    }
  }
  const bad = report.filter((r) => !r.ok);
  const manual = report.filter((r) => r.ok && r.manual);
  console.log(`${report.length} sources: ${report.length - bad.length} OK${offline ? ' (offline field check only)' : ''}, ${bad.length} with problems, ${manual.length} to check by hand (book, guideline or web page).`);
  for (const r of bad) console.log(`  ✗ ${r.id}\n      ${r.problems.join('\n      ')}`);
  for (const r of manual) console.log(`  ? ${r.id}: ${SOURCES[r.id].isbn ? `ISBN ${SOURCES[r.id].isbn}` : SOURCES[r.id].url}`);
  if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ checked: new Date().toISOString(), offline, report }, null, 2));
  process.exit(bad.length ? 1 : 0);
})();
