// Prints what the XP Ledger, the Model Check and the Walking Advisor would show, computed from the Task Log files on disk (Logs/Tasks) and the Task Option Log (overlay/State).
// Read only. node scripts/data-panels-report.js [--sps 40] [--days 14]    (npm run report:datapanels)
// Without the game the hop lengths are estimated from the walking seconds the log measured (a teleported hop is then invisible); in the game the panel uses the game's own path distances.
'use strict';
const fs = require('fs'), path = require('path');
const { loadRows, defaultDir } = require('./lib/task-rows');
const LC = require('../overlay/xp-ledger-core.js'), MC = require('../overlay/model-check-core.js'), WC = require('../overlay/walk-advisor-core.js');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? +process.argv[i + 1] : d; };
const rows = loadRows(defaultDir);
if (!rows.length) { console.log('No Task Log files under ' + defaultDir); process.exit(0); }
const k1 = (n) => (n >= 1e4 ? Math.round(n / 1e3) + 'k' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(Math.round(n)));
const last = rows[rows.length - 1].ts, days = arg('days', 14);

const L = LC.ledger(rows, { sinceTs: last - days * 86400, tzWestMin: new Date().getTimezoneOffset() });
console.log('XP LEDGER, last ' + days + ' days: ' + L.used + ' tasks, ' + L.hours.toFixed(1) + ' h');
console.log('  real ' + k1(L.taskXph) + ' XP/h, a plain average says ' + k1(L.naiveXph) + ' (' + (L.inflation || 0).toFixed(2) + 'x), by hand ' + k1(L.handXp) + ', alms ' + k1(L.alms) + ', luck ' + k1(L.luck) + ', stalled ' + L.stalled.n + ' tasks ' + L.stalled.hours.toFixed(1) + ' h');
console.log('  ' + L.skills.map((s) => s.skill + ' ' + k1(s.xph)).join(', '));

let optionSets = null; try { optionSets = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'overlay', 'State', 'option-log.json'), 'utf8')).rows; } catch (e) { /* none */ }
const M = MC.check(rows, { optionSets, slayK: { time: 1, xp: 1 } });
console.log('\nMODEL CHECK: ' + M.trusted + ' trust, ' + M.watch + ' margin, ' + M.bad + ' do not trust');
M.areas.forEach((a) => console.log('  ' + a.label.padEnd(36) + a.verdict.padEnd(6) + String(a.n).padStart(6) + ' rows  ' + (a.median != null ? a.median.toFixed(3) : a.p != null ? 'p=' + a.p.toFixed(3) : '-')));
M.quality.problems.forEach((t) => console.log('  - ' + t));

const sps = arg('sps', 40);
const W = WC.analyze(rows, { sps, days, levels: { slay: 74, alms: 70 }, held: {} });
console.log('\nWALKING ADVISOR (speed ' + sps + ' steps/s, hops estimated from walking seconds): walking ' + (W.measured.share * 100).toFixed(1) + '% of task time, ' + W.measured.minPerHour.toFixed(1) + ' min/h');
if (W.teleports) W.teleports.tiers.slice().reverse().forEach((t) => console.log('  ' + t.name.padEnd(8) + ' over ' + t.steps + ' steps: ' + t.hops + ' hops, ' + t.hopsPerHour.toFixed(2) + '/h, saves ' + t.minPerHour.toFixed(1) + ' min/h, ' + t.chargesPerHour.toFixed(2) + ' charges/h'));
console.log('  ' + W.verdict.text);
