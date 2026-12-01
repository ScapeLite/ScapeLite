// Slay specials: The Extender (slay_skip) and The Reducer (slay_double) change how many kills a slay task really takes. The bridge models it (expected kills), so the queue time,
// XP, the hover card and the Lever Advisor's slay page use the kills you really fight.   node scripts/test-slay-specials.js
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } else console.log('ok  ', m); };
const near = (a, b, e) => Math.abs(a - b) <= (e == null ? 1e-6 : e);
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

// ---- the pure model, cut out of the bridge between its markers
const bridge = read('overlay/game-bridge.js');
const m = /\/\/#slay-special-begin([\s\S]*?)\/\/#slay-special-end/.exec(bridge);
ok(!!m, 'the model sits between //#slay-special-begin and //#slay-special-end in overlay/game-bridge.js');
const ctx = {}; vm.createContext(ctx);
vm.runInContext(m[1] + '\nthis.kills = slayKillsFor;', ctx);
const K = ctx.kills;

// ---- Extender: N counted kills take N / (1 - p) kills (a negative binomial, exact)
ok(near(K('slay_skip', 0.35, 100), 100 / 0.65, 1e-9), 'Extender T2 (35%): 100 counted kills take 153.8 kills');
ok(near(K('slay_skip', 0.6, 50), 125, 1e-9), 'Chaos Extender (60%): 50 counted kills take 125 kills');
ok(K('slay_skip', 0.3, 0) === 0, 'a task with nothing left takes no kills');
// ---- Reducer: one kill always counts, a double kill may overshoot the end
ok(near(K('slay_double', 0.5, 1), 1, 1e-12), 'Reducer: a task with 1 counted kill left takes exactly 1 kill (not 0.67)');
ok(near(K('slay_double', 0.5, 2), 1.5, 1e-12), 'Reducer 50%: 2 counted kills take 1.5 kills (a double kill ends it at once)');
ok(K('slay_double', 0.35, 100) > 100 / 1.35 && K('slay_double', 0.35, 100) < 100 / 1.35 + 1.5, 'Reducer 35%: 100 counted kills take about 74 + a little for the overshoot: ' + K('slay_double', 0.35, 100).toFixed(2));
// ---- Monte Carlo against the rules in the item text (seeded, so the test is stable)
let seed = 12345; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const sim = (effect, p, n, runs) => { let tot = 0; for (let r = 0; r < runs; r++) { let c = 0, k = 0; while (c < n) { k++; const hit = rnd() < p; if (effect === 'slay_skip') { if (!hit) c++; } else c += hit ? 2 : 1; } tot += k; } return tot / runs; };
[['slay_skip', 0.35, 100], ['slay_skip', 0.5, 60], ['slay_double', 0.35, 100], ['slay_double', 0.6, 40], ['slay_double', 0.3, 7]].forEach(([e, p, n]) => {
  const a = K(e, p, n), s = sim(e, p, n, 20000);
  ok(Math.abs(a - s) / s < 0.01, e + ' ' + Math.round(p * 100) + '% x' + n + ': model ' + a.toFixed(2) + ' vs simulation ' + s.toFixed(2));
});
ok(K('slay_skip', 0, 80) === 80 && K('slay_skip', 1, 80) === 80 && K('nothing', 0.5, 80) === 80, 'no chance, a chance of 1 or another effect leaves the kills alone');

// ---- the game's own item data: the 12 items and their numbers (the text the model is built from)
const items = JSON.parse(read('data/raw/items.json')).items;
const fam = { extender: 'slay_skip', reducer: 'slay_double' }, pk = { slay_skip: 'skipChance', slay_double: 'doubleChance' };
const want = { t1: 0.3, t2: 0.35, t3: 0.4, t4: 0.45, t5: 0.5, c: 0.6 };
let good = 0;
Object.keys(fam).forEach((f) => Object.keys(want).forEach((t) => {
  const it = items[f + '_' + t], sp = it && it.special;
  if (sp && sp.effect === fam[f] && sp.id === f && it.slot === 'special' && near(sp.params[pk[fam[f]]], want[t]) && new RegExp('^' + Math.round(want[t] * 100) + '% chance a slayer kill').test(sp.desc)) good++;
}));
ok(good === 12, 'all 12 items (Extender and Reducer, T1 to T5 and Chaos) are slot special with the effect and the chance their own text states (' + good + '/12)');
ok(/doesn't count toward your task \(you still get all XP and loot\)/.test(items.extender_t1.special.desc), 'Extender text: the skipped kill still pays all XP and loot');
ok(/counts as two toward your task \(still one loot roll\)/.test(items.reducer_t1.special.desc), 'Reducer text: a double kill still pays one loot roll');

// ---- wiring (the places that must use it)
ok(/slaySpecialOf\(loadout\)/.test(bridge) && /kills = ke/.test(bridge) && /p\.totalXp \* km/.test(bridge), 'combatInfo scales kills, time and every XP by the special (the dashboard Slay XP by the same factor)');
ok(/slaySpecial: function/.test(bridge) && /slayKills: function/.test(bridge), 'the bridge exposes slaySpecial() and slayKills(n), read only');
ok(/__ccPluginSettings\.get\('slaySpecials'\) === false/.test(bridge), 'the setting slaySpecials (default on) switches the adjustment off');
ok(/key: 'slaySpecials', type: 'toggle'[^\n]*default: true/.test(read('overlay/plugins-settings-ui.js')) && /'Queue and Tasks': \['slaySpecials'/.test(read('overlay/plugins-settings-ui.js')), 'the setting is in Settings > Plugins > Queue and Tasks, on by default');
ok(/b\.slayKills\(kills0\)/.test(read('overlay/lever-advisor.js')), 'the Lever Advisor slay page uses the kills you really fight');
ok(/c\.special/.test(read('overlay/hover-info.js')) && /do not count/.test(read('overlay/hover-info.js')), 'the slay hover card says what the special does to the kills');
ok(!/\.click\(|dispatchEvent\(/.test(m[1]), 'the model is read only');

// ---- how big the error was, from the player's own task log (a snapshot of 2026-12-01, 74 completed non-lucky slay tasks logged before the model knew about specials; the live numbers move once
// the logged predictions include the special). Real XP / predicted XP, median: 1.50; real acting time / predicted time, median: 1.32. The loadout 'Dagger Slay' wears a [T2] Extender (35%).
const SNAP = { n: 74, xpRatio: 1.50, timeRatio: 1.32 };
const t2 = K('slay_skip', 0.35, 100) / 100, t1 = K('slay_skip', 0.3, 100) / 100;
ok(SNAP.xpRatio >= t1 - 0.02 && SNAP.xpRatio <= t2 + 0.02, 'the logged XP error (x' + SNAP.xpRatio + ') sits in the band an Extender of 30% to 35% predicts (x' + t1.toFixed(2) + ' to x' + t2.toFixed(2) + ')');
ok(Math.abs(SNAP.timeRatio - t2) / t2 < 0.2, 'the logged time error (x' + SNAP.timeRatio + ') is within 20% of the Extender factor (x' + t2.toFixed(2) + '): the rest is the kill-time model, not the special');

console.log(fails ? '\n' + fails + ' FAILED' : '\nAll slay-special checks passed.');
process.exit(fails ? 1 : 0);
