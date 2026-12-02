// What the alert quality rules would have done to the REAL alert log (read only): node scripts/alert-log-replay.js [logs/Alerts folder]
// The log holds one row per event alert (pets, lucky tools, very rare drops). The rules replayed are the ones in overlay/alert-bell.js:
//   1. a key already announced is never announced again (the key of a rare drop carries the time it was first got);
//   2. four or more new events of one kind in one poll are a reload artefact, absorbed quietly (rows of one kind within 2 seconds count as one poll);
//   3. gem drops join one summary row for 30 minutes.
'use strict';
const fs = require('fs'), path = require('path');
const dir = process.argv[2] || path.join(__dirname, '..', 'logs', 'Alerts');
const rows = [];
for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.jsonl')).sort()) {
  for (const l of fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean)) { try { const r = JSON.parse(l); if (r && r.d && r.d.key) rows.push(r); } catch (e) { /* skip */ } }
}
rows.sort((a, b) => a.t - b.t);
const before = rows.length, distinct = new Set(rows.map((r) => r.d.key)).size;
const announced = new Set(); let afterKey = 0, absorbed = 0, shown = 0, groupedAway = 0, repeatsKey = 0;
// polls: consecutive rows of the same kind less than 2 s apart
const polls = []; rows.forEach((r) => { const p = polls[polls.length - 1]; if (p && p.kind === r.d.kind && r.t - p.last < 2000) { p.rows.push(r); p.last = r.t; } else polls.push({ kind: r.d.kind, rows: [r], last: r.t }); });
let gemT0 = 0;
polls.forEach((p) => {
  const fresh = p.rows.filter((r) => { if (announced.has(r.d.key)) { repeatsKey++; return false; } return true; });
  afterKey += fresh.length;
  if (fresh.length >= 4) { fresh.forEach((r) => announced.add(r.d.key)); absorbed += fresh.length; return; }
  fresh.forEach((r) => {
    announced.add(r.d.key);
    if (/Gem\b/i.test(r.m)) { if (gemT0 && r.t - gemT0 < 30 * 60000) { groupedAway++; return; } gemT0 = r.t; }
    shown++;
  });
});
const pct = (a, b) => (b ? Math.round((100 * a) / b) : 0) + '%';
console.log('rows in the log (what the user was shown): ' + before + ', distinct keys: ' + distinct);
console.log('repeat rows (same key announced again): ' + (before - distinct) + ' = ' + pct(before - distinct, before));
console.log('after rule 1 (a key is announced once): ' + afterKey + ' rows, ' + repeatsKey + ' dropped');
console.log('after rule 2 (reload bursts absorbed): ' + (afterKey - absorbed) + ' rows, ' + absorbed + ' absorbed');
console.log('after rule 3 (gems grouped 30 min): ' + shown + ' rows, ' + groupedAway + ' folded into a summary');
console.log('shown: ' + shown + ' of ' + before + ' (' + pct(before - shown, before) + ' fewer)');
