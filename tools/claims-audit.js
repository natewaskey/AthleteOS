#!/usr/bin/env node
/*
 * Claims audit: finds research-style number claims in what users read ("cut injuries by 41%",
 * "halves hamstring strains", "1.7 times the risk") and checks each one is registered in
 * Evidence.CLAIMS with a source. Run `node tools/claims-audit.js`; test/claims.test.js runs it too.
 * Scans src/*.js, index.html and welcome.html. Exit 1 if any claim has no registered source.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const E = require('../src/evidence.js');

const ROOT = path.join(__dirname, '..');
const FILES = [...fs.readdirSync(path.join(ROOT, 'src')).filter((f) => f.endsWith('.js') && !['sources.js', 'evidence.js'].includes(f)).map((f) => `src/${f}`), 'index.html', 'welcome.html', 'coaches/index.html', 'parents/index.html', 'parents/letter.html', 'site-editor.html', ...fs.readdirSync(path.join(ROOT, 'site')).filter((f) => f.endsWith('.js')).map((f) => `site/${f}`)];
// A claim: an effect word near a number or ratio, or the words "halve" / "a third".
const EFFECT = /(cut|reduc|lower|fewer|halv|risk|injur|strain|sprain|problem|odds|improv)/i;
const NUMBER = /(\d+(\.\d+)?\s?%|\d+(\.\d+)?\s?(×|times)\b|\bhalve[sd]?\b|\bhalf the\b|\ba third\b)/i;

function scan() {
  const found = [];
  const pats = E.CLAIMS.map((c) => ({ c, re: new RegExp(c.pattern, 'i') }));
  for (const f of FILES) {
    const text = fs.readFileSync(path.join(ROOT, f), 'utf8');
    // Only quoted strings and HTML text: split into sentences on string and tag boundaries.
    const lines = text.split('\n');
    lines.forEach((line, k) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return; // comments aren't shown to users
      for (const m of line.matchAll(/(['"`])((?:\\.|(?!\1).)*)\1|>([^<]{10,})</g)) {
        const s = m[2] || m[3] || '';
        for (const sent of s.split(/(?<=[.!?])\s+/)) {
          if (!NUMBER.test(sent) || !EFFECT.test(sent)) continue;
          if (/\$\{|^[\w.-]+$/.test(sent) && !/\s/.test(sent)) continue;
          // Not research: app thresholds and settings ("90%+ is the target", "30% spike").
          if (/target|spike|limit|threshold|of your|of max|1RM|bodyweight|body weight|battery|confidence|symmetry|load|volume|lower is|rpe|velocity loss|at least \d+%|times (this|a|per) week/i.test(sent) && !E.CLAIMS.some((c) => new RegExp(c.pattern, 'i').test(sent))) continue;
          const hit = pats.find((p) => p.re.test(sent));
          found.push({ file: f, line: k + 1, text: sent.trim().slice(0, 200), claim: hit ? hit.c.id : null });
        }
      }
    });
  }
  return found;
}

if (require.main === module) {
  const all = scan();
  const missing = all.filter((x) => !x.claim);
  console.log(`${all.length} research-style claims found, ${all.length - missing.length} registered with a source, ${missing.length} not.`);
  for (const x of missing) console.log(`  ✗ ${x.file}:${x.line}  ${x.text}`);
  process.exit(missing.length ? 1 : 0);
}
module.exports = { scan };
