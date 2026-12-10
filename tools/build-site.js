#!/usr/bin/env node
/*
 * Builds the website pages that come from the app's own data (Motiq 1.9):
 *   sports/<id>/index.html   one page per sport in the home page's sports grid: what the sport asks of the
 *                            body, common injuries, key tests, positions and a sample week from the real
 *                            program builder (site/sample.js)
 *   sports/index.html        every sport
 *   sitemap.xml              every public page
 * Link-preview images (site/og/*.jpg) are drawn by tools/og-images.js (needs Playwright).
 * Run after changing sports, the program builder or the page shell:  node tools/build-site.js
 * test/site.test.js fails if the committed pages are out of date.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const X = require('../site/sample.js');
const S = require('../src/sports.js');

const ROOT = path.join(__dirname, '..');
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// The shared page shell, taken from the coach page so every page stays in step with it.
const coach = fs.readFileSync(path.join(ROOT, 'coaches/index.html'), 'utf8');
const between = (s, a, b) => s.slice(s.indexOf(a), s.indexOf(b, s.indexOf(a)) + b.length);
const FILTERS = between(coach, '<svg class="defs"', '</svg>');
const FOOTER = between(coach, '<div class="wrap"><footer>', '</footer></div>');

function shell({ title, desc, url, og, page, rel, nav, body, extraScripts = '' }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}" />
<meta name="theme-color" content="#070a12" />
<meta property="og:type" content="website" />
<meta property="og:site_name" content="Motiq" />
<meta property="og:title" content="${esc(title)}" />
<meta property="og:description" content="${esc(desc)}" />
<meta property="og:image" content="https://getmotiq.app/site/og/${og}.jpg" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta property="og:url" content="https://getmotiq.app/${url}" />
<meta name="twitter:card" content="summary_large_image" />
<link rel="canonical" href="https://getmotiq.app/${url}" />
<link rel="icon" href="${rel}favicon.ico" sizes="48x48" />
<link rel="icon" href="${rel}favicon-96.png" type="image/png" sizes="96x96" />
<link rel="icon" href="${rel}icon.svg" type="image/svg+xml" />
<link rel="apple-touch-icon" href="${rel}apple-touch-icon.png" />
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;500;600;700&family=JetBrains+Mono:wght@500;600&family=Barlow+Condensed:ital,wght@1,700&display=swap" />
<link rel="stylesheet" href="${rel}site/site.css" />
</head>
<body data-page="${page}">
<a class="skip" href="#main">Skip to content</a>
${FILTERS}
<header class="top"><div class="wrap">
  <a class="brand" href="/" aria-label="Motiq home"><svg class="mq-logo" viewBox="0 0 32 32" aria-hidden="true"><defs><linearGradient id="mqLw" gradientUnits="userSpaceOnUse" x1="4" y1="23" x2="28" y2="9"><stop offset="0" style="stop-color:var(--logo-a,#5b8cff)"/><stop offset=".55" style="stop-color:var(--logo-b,#38e8ff)"/><stop offset="1" style="stop-color:var(--logo-c,#b08cff)"/></linearGradient><linearGradient id="mqFw" gradientUnits="userSpaceOnUse" x1="0" y1="9" x2="0" y2="24"><stop offset="0" style="stop-color:var(--logo-b,#38e8ff);stop-opacity:.55"/><stop offset="1" style="stop-color:var(--logo-a,#5b8cff);stop-opacity:0"/></linearGradient></defs><path class="mq-fill" d="M4 23 L11 11 L16 19 L21 9 L28 23 Z" fill="url(#mqFw)" stroke="none"/><path class="mq-line" d="M4 23 L11 11 L16 19 L21 9 L28 23" fill="none" stroke="url(#mqLw)" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/><circle class="mq-dot" cx="21" cy="9" r="2.3" fill="#fff"/></svg>Motiq <span class="beta">Beta</span></a>
  <nav class="links" aria-label="Sections">${nav}</nav>
  <a class="btn sm" href="${rel}?start" data-open-label="Open the app">Sign in</a>
</div></header>

<main class="wrap" id="main">
${body}
</main>

${FOOTER.split('href="../').join(`href="${rel}`)}
<div class="mcta" id="mcta"><a class="btn primary" href="/#beta" data-locked>Request an invite</a><a class="btn primary" href="${rel}?start" data-open hidden>Start free</a><a class="btn" href="/#try">Try it</a></div>
<script src="${rel}src/cloud-config.js"></script>
<script src="${rel}site/site.js"></script>${extraScripts}
</body>
</html>
`;
}

const list = (a) => a.map((x) => `<li>${esc(x)}</li>`).join('');
const lower = (s) => s.charAt(0).toLowerCase() + s.slice(1);

function sportPage(sp) {
  const f = X.facts(sp.id);
  const prog = X.build({ sport: sp.id, days: 3, phase: 'off', age: 16 });
  const pos = S.POSITIONS[sp.id] || [];
  const name = f.label;
  const lname = /^[A-Z]{2}/.test(name) ? name : name.toLowerCase();
  const desc = `Strength and conditioning for ${lname}: what the sport asks of the body, common injuries, key tests and a sample week from Motiq’s program builder.`;
  const body = `<div class="page-hero">
  <div class="crumbs"><a href="/">Motiq</a> › <a href="../">Sports</a> › ${esc(name)}</div>
  <h1>Training for <b>${esc(lname)}</b></h1>
  <p class="lead">${esc(f.energy ? f.energy + '.' : '')} Motiq builds ${esc(lname)} programs around ${esc(f.qualities.slice(0, 3).map(lower).join(', ').replace(/, ([^,]*)$/, ' and $1'))}${pos.length ? ', with a program for each position' : ''}.</p>
  <div class="cta"><a class="btn primary" href="/welcome.html?sport=${esc(sp.id)}#try">Build your own ${esc(lname)} week</a><a class="btn" href="/#try-form">Try a sample form check</a></div>
</div>

<section id="needs">
  <div class="eyebrow">What ${esc(lname)} asks of the body</div>
  <h2>Built around <b>the sport</b></h2>
  <div class="facts">
    <div class="card"><h3>Qualities</h3><ul>${list(f.qualities)}</ul></div>
    ${f.movements.length ? `<div class="card"><h3>Key movements</h3><ul>${list(f.movements)}</ul></div>` : ''}
    <div class="card"><h3>Injuries Motiq works to prevent</h3><ul>${list(f.injuries)}</ul></div>
    <div class="card"><h3>Tests worth running</h3><ul>${list(f.tests)}</ul></div>
  </div>
  ${f.focus.length ? `<ul class="ticks">${list(f.focus)}</ul>` : ''}
</section>
${pos.length ? `
<section id="positions">
  <div class="eyebrow">Positions</div>
  <h2>A program <b>for each position</b></h2>
  <div class="grid3">${pos.map((p) => `<div class="card"><h3>${esc(p.label)}</h3><p>${esc(String(p.note || '').replace(/^[^:]+:\s*/, ''))}</p></div>`).join('')}</div>
</section>
` : ''}
<section id="sample">
  <div class="eyebrow">Sample week</div>
  <h2>${esc(prog.name.replace(/\s*·.*$/, ''))}: <b>week 1</b></h2>
  <p class="sub">Off-season, 3 days a week, high school age, written by Motiq’s program builder. In the app it also uses the athlete’s maxes, position, soreness, schedule and equipment, and adjusts every day. Hover or tap an exercise to see why it’s there.</p>
  <div style="margin-top:24px">${X.weekHTML(prog)}</div>
  <div class="cta"><a class="btn primary" href="/welcome.html?sport=${esc(sp.id)}#try">Change the days, season or age</a><a class="btn" href="/#beta" data-locked>Request an invite</a><a class="btn" href="${'../../'}?start" data-open hidden>Start free</a></div>
</section>

<section id="more">
  <div class="eyebrow">More sports</div>
  <h2>Every sport <b>in Motiq</b></h2>
  <div class="sport-list" style="margin-top:20px">${X.SPORTS.filter((o) => o.id !== sp.id).map((o) => `<a href="../${o.id}/">${esc(X.name(o.id))}</a>`).join('')}</div>
</section>`;
  return shell({ title: `${name} training · Motiq`, desc, url: `sports/${sp.id}/`, og: `sport-${sp.id}`, page: `sports/${sp.id}`, rel: '../../', nav: '<a href="#needs">What it needs</a>' + (pos.length ? '<a href="#positions">Positions</a>' : '') + '<a href="#sample">Sample week</a><a href="/coaches/">Coaches</a><a href="/parents/">Parents</a>', body });
}

function indexPage() {
  const groups = {};
  for (const sp of X.SPORTS) (groups[sp.group] = groups[sp.group] || []).push(sp);
  const body = `<div class="page-hero">
  <div class="crumbs"><a href="/">Motiq</a> › Sports</div>
  <h1>Built for <b>your sport</b></h1>
  <p class="lead">Motiq knows what each sport asks of the body. Pick yours to see the injuries it works to prevent, the tests that matter and a sample week.</p>
</div>
${Object.entries(groups).map(([g, l]) => `<section><h2>${esc(g)}</h2><div class="sport-index">${l.map((sp) => { const f = X.facts(sp.id); return `<a href="${sp.id}/">${esc(f.label)}<small>${esc(f.qualities.slice(0, 2).join(' · '))}</small></a>`; }).join('')}</div></section>`).join('\n')}`;
  return shell({ title: 'Sports · Motiq', desc: 'Training programs for more than 50 sports, with position-specific programs for team sports.', url: 'sports/', og: 'home', page: 'sports', rel: '../', nav: '<a href="/#try">Try it</a><a href="/coaches/">Coaches</a><a href="/parents/">Parents</a>', body });
}

function sitemap() {
  const urls = ['', 'coaches/', 'parents/', 'parents/letter.html', 'sports/', ...X.SPORTS.map((s) => `sports/${s.id}/`), 'privacy.html', 'terms.html'];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>https://getmotiq.app/${u}</loc></url>`).join('\n')}\n</urlset>\n`;
}

// Every generated file: path -> content.
function files() {
  const out = { 'sports/index.html': indexPage(), 'sitemap.xml': sitemap() };
  for (const sp of X.SPORTS) out[`sports/${sp.id}/index.html`] = sportPage(sp);
  return out;
}

if (require.main === module) {
  const out = files();
  for (const [rel, text] of Object.entries(out)) {
    const p = path.join(ROOT, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
  }
  console.log(`Wrote ${Object.keys(out).length} files.`);
}
module.exports = { files };
