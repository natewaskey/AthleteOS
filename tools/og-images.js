#!/usr/bin/env node
// Link previews: renders the 1200×630 pictures that show when someone shares a getmotiq.app link
// (iMessage, Instagram, X, Slack…). Writes site/og/home.jpg, coaches.jpg, parents.jpg and sport-<id>.jpg.
// Run after changing headlines or adding a sport:  node tools/og-images.js
// Needs Playwright (preinstalled in dev containers; npx playwright install chromium elsewhere).
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const X = require('../site/sample.js');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'site/og');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const dataURL = (rel) => 'data:image/jpeg;base64,' + fs.readFileSync(path.join(ROOT, rel)).toString('base64');
const LOGO = '<svg viewBox="0 0 32 32" width="64" height="64" style="overflow:visible;filter:drop-shadow(0 0 3px #38e8ff) drop-shadow(0 0 14px rgba(56,232,255,.6))"><defs><linearGradient id="l" gradientUnits="userSpaceOnUse" x1="4" y1="23" x2="28" y2="9"><stop offset="0" stop-color="#5b8cff"/><stop offset=".55" stop-color="#38e8ff"/><stop offset="1" stop-color="#b08cff"/></linearGradient><linearGradient id="f" gradientUnits="userSpaceOnUse" x1="0" y1="9" x2="0" y2="24"><stop offset="0" stop-color="#38e8ff" stop-opacity=".55"/><stop offset="1" stop-color="#5b8cff" stop-opacity="0"/></linearGradient></defs><path d="M4 23 L11 11 L16 19 L21 9 L28 23 Z" fill="url(#f)"/><path d="M4 23 L11 11 L16 19 L21 9 L28 23" fill="none" stroke="url(#l)" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="21" cy="9" r="2.3" fill="#fff"/></svg>';

function card({ eyebrow, title, sub, chips = [], shot }) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  *{box-sizing:border-box} body{margin:0;width:1200px;height:630px;overflow:hidden;background:#070a12;color:#eaf0ff;font-family:Outfit,"Segoe UI",system-ui,sans-serif;position:relative}
  body::before{content:"";position:absolute;inset:0;background:radial-gradient(60% 60% at 0% 0%,rgba(47,75,255,.4),transparent 65%),radial-gradient(50% 60% at 100% 40%,rgba(0,212,255,.22),transparent 65%),radial-gradient(60% 50% at 0% 100%,rgba(138,92,255,.32),transparent 65%)}
  .l{position:absolute;left:72px;top:64px;right:${shot ? 470 : 72}px;bottom:${shot ? 64 : 100}px;display:flex;flex-direction:column}
  .brand{display:flex;align-items:center;gap:16px;font-weight:600;font-size:40px;letter-spacing:-.01em}
  .eb{margin-top:auto;font:600 20px ui-monospace,Menlo,monospace;letter-spacing:.14em;text-transform:uppercase;color:#7fe8ff}
  h1{margin:14px 0 0;font-weight:300;font-size:${title.length > 34 ? 60 : 72}px;line-height:1.02;letter-spacing:-.035em}
  h1 b{font-weight:600;background:linear-gradient(90deg,#7fe8ff,#9b7bff);-webkit-background-clip:text;background-clip:text;color:transparent}
  p{margin:18px 0 0;color:#a9b3d6;font-size:26px;line-height:1.35}
  .chips{display:flex;flex-wrap:wrap;gap:10px;margin-top:22px}.chips span{border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);border-radius:99px;padding:7px 16px;font-size:20px;color:#dfe6ff}
  .ph{position:absolute;right:84px;top:48px;width:310px;height:672px;border-radius:44px;padding:10px;background:#03050a;box-shadow:0 0 0 1px rgba(255,255,255,.16),0 0 80px -10px rgba(127,232,255,.5)}
  .ph img{width:100%;height:100%;object-fit:cover;object-position:top;border-radius:35px;display:block}
  .url{position:absolute;right:72px;bottom:40px;font:600 20px ui-monospace,Menlo,monospace;color:#8d98bd}
  </style></head><body>
  <div class="l"><div class="brand">${LOGO}Motiq</div>
  <div class="eb">${esc(eyebrow)}</div><h1>${title}</h1>${sub ? `<p>${esc(sub)}</p>` : ''}
  ${chips.length ? `<div class="chips">${chips.map((c) => `<span>${esc(c)}</span>`).join('')}</div>` : ''}</div>
  ${shot ? `<div class="ph"><img src="${dataURL(shot)}"></div>` : '<div class="url">getmotiq.app</div>'}
  </body></html>`;
}

function jobs() {
  const list = [
    { file: 'home', eyebrow: 'Programming · corrective exercise · recovery', title: 'Train smarter.<br><b>Together.</b>', sub: 'Programs built around each athlete, form checks from a phone video, and strain and recovery in one place.', shot: 'site/media/hero.jpg' },
    { file: 'coaches', eyebrow: 'For coaches', title: 'Your whole team,<br><b>one screen.</b>', sub: 'One plan that fits every athlete, morning check-ins, testing days and form checks you can review.', shot: 'site/media/tp-board.jpg' },
    { file: 'parents', eyebrow: 'For parents', title: 'Safe training,<br><b>with you in the loop.</b>', sub: 'You approve the account, you see who sees what, and you can withdraw any time.', shot: null },
  ];
  for (const sp of X.SPORTS) {
    const f = X.facts(sp.id);
    list.push({ file: `sport-${sp.id}`, eyebrow: 'Sport training', title: `${esc(f.label)} training,<br><b>built for you.</b>`, sub: f.energy, chips: f.qualities.slice(0, 4), shot: null });
  }
  return list;
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  for (const j of jobs()) {
    await page.setContent(card(j), { waitUntil: 'load' });
    await page.screenshot({ path: path.join(OUT, j.file + '.jpg'), type: 'jpeg', quality: 82 });
  }
  await browser.close();
  console.log(`Wrote ${jobs().length} pictures to site/og/.`);
}

if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
module.exports = { jobs };
