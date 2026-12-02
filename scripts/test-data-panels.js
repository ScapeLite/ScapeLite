// Data panels tests, plain node, no game: node scripts/test-data-panels.js   (npm run test:datapanels)
// The XP Ledger (overlay/xp-ledger-core.js, xp-ledger.js), the Model Check (model-check-core.js, model-check.js) and the Walking Advisor (walk-advisor-core.js, walk-advisor.js):
//   - ledger: task XP against by-hand XP, Alms and Luck apart, stalled tasks left out of the hours, an item used during a task does not raise its rate, the day split;
//   - model check: measured over predicted per area, the Vigor flat extra, slay before and after 1 December, the Q1 rows left out, the chi-square of the roll odds, the verdicts;
//   - walking: hops from the game's distances, what each crystal tier teleports, what a Perfect crystal adds over what is held, the Lich supply, the runway; the crystal sources
//     in the core are the ones in data/raw;
//   - the three plugins load and draw in a stub page (with data, empty, and without a bridge), the watcher, settings and menu know them, and none of them can click, send or write.
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..'), OV = path.join(ROOT, 'overlay');
const LC = require(path.join(OV, 'xp-ledger-core.js')), MC = require(path.join(OV, 'model-check-core.js')), WC = require(path.join(OV, 'walk-advisor-core.js'));

let pass = 0, fail = 0;
function ok(cond, name, detail) { if (cond) pass++; else { fail++; console.log('  FAIL ' + name + (detail ? ' -- ' + detail : '')); } }
const near = (a, b, e) => Math.abs(a - b) <= (e == null ? 1e-6 : e);
function section(t) { console.log('\n' + t); }

// ---------------------------------------------------------------- fixtures
let T0 = Date.UTC(2026, 10, 20, 12, 0, 0) / 1000;
const row = (o) => Object.assign({ v: 3, kind: 'skill', skill: 'mine', act: 'copper_ore', node: 'node_a', qty: 100, done: 100, lucky: false, completed: true, partial: false, end: 'next',
  secs: { total: 1000, moving: 250, acting: 750, banking: 0 }, xp: { mine: 10000 }, ts: (T0 += 1100), te: T0 + 1000 }, o || {});
const withPred = (r, dash, xp) => Object.assign(r, { pred: { dash, xp, dashXp: xp, bonus: 0.3, adv: null } });

section('XP ledger');
{
  const rows = [row(), row(), row({ xp: { mine: 10000, vigor: 40 } })];
  const L = LC.ledger(rows, { tzWestMin: 0 });
  ok(L.used === 3 && near(L.hours, 3000 / 3600), 'three clean tasks, 50 minutes', JSON.stringify([L.used, L.hours]));
  ok(near(L.taskXph, 30040 / (3000 / 3600), 1), 'task XP an hour is the XP over the task time', L.taskXph);
  ok(near(L.inflation, 1, 1e-9), 'a clean log is not inflated', L.inflation);
  ok(L.skills.length === 1 && L.skills[0].skill === 'mine' && near(L.skills[0].walkShare, 0.25), 'per skill: Mine, walking 25% of the time');
  // a craft by hand during the task: other-skill XP over 25% of the own XP is "by hand"
  const hand = row({ xp: { mine: 10000, smith: 40000, vigor: 40 } });
  const S = LC.split(hand);
  ok(S.handXp === 40040 && S.taskXp === 10000, 'XP of another skill is by hand, the vigor of that row goes with it', JSON.stringify([S.handXp, S.taskXp]));
  const small = LC.split(row({ xp: { mine: 10000, vigor: 900 } }));
  ok(small.handXp === 0 && small.taskXp === 10900, 'a small by-product (Vigor from walking) stays in the task');
  const man = LC.split(row({ manual: true, xp: { mine: 10000, craft: 50 } }));
  ok(man.handXp === 50, 'the logger\'s manual flag makes any other-skill XP by hand');
  const al = LC.split(row({ xp: { mine: 10000, alms: 70000, luck: 500 } }));
  ok(al.taskXp === 10000 && al.alms === 70000 && al.luck === 500 && al.handXp === 0, 'Alms and Luck are apart, never task XP, never by hand');
  const mixed = LC.ledger([row(), row({ xp: { mine: 10000, smith: 90000, alms: 100000 } })], { tzWestMin: 0 });
  ok(mixed.inflation > 3 && near(mixed.taskXph, 20000 / (2000 / 3600), 1), 'the plain average is far above the ledger when hand XP is in the log', JSON.stringify([mixed.inflation, mixed.taskXph]));
  ok(mixed.handXp === 90000 && mixed.alms === 100000, 'the hand and Alms totals are reported');
  // stalled: 3 hours that nobody can explain
  const st = LC.ledger([row(), row({ secs: { total: 11800, moving: 200, acting: 800, banking: 0 }, xp: { mine: 10000 } })], { tzWestMin: 0 });
  ok(st.used === 1 && st.stalled.n === 1 && near(st.stalled.hours, 11800 / 3600, 1e-6), 'a stalled task is left out of the hours and counted on its own', JSON.stringify([st.used, st.stalled]));
  ok(st.taskXph === 10000 / (1000 / 3600), 'the stalled task\'s XP does not raise the rate');
  // an item used during the task: own-skill XP far above the prediction
  const lamp = withPred(row({ xp: { mine: 350000 } }), 750, 10000);
  const Sl = LC.split(lamp);
  ok(near(Sl.taskXp, 10000 * 1.05, 1) && near(Sl.handXp, 350000 - 10500, 1), 'XP far above the prediction (a lamp) is by hand, the task keeps what was predicted', JSON.stringify([Sl.taskXp, Sl.handXp]));
  const lucky = withPred(row({ lucky: true, xp: { mine: 20000 } }), 750, 20000);
  ok(LC.split(lucky).handXp === 0, 'a lucky task that paid its doubled prediction is not capped');
  const stale = withPred(row({ v: 2, xp: { mine: 300000 } }), 8, 400);
  ok(LC.split(stale).handXp === 0, 'a stale prediction (the previous task\'s, 100x away from the real time) is not used to cap');
  // slay: combat skills are the task's own
  const sl = LC.split(row({ kind: 'slay', skill: undefined, act: 'x', xp: { strike: 4000, life: 1300, slay: 700, luck: 3000, smith: 100 } }));
  ok(sl.key === 'slay' && sl.taskXp === 6100 && sl.luck === 3000, 'slay: combat skills are the task, a small other skill stays in, Luck is apart', JSON.stringify(sl));
  // per day
  const d = LC.dayOf(Date.UTC(2026, 10, 20, 23, 30) / 1000, 0), d2 = LC.dayOf(Date.UTC(2026, 10, 20, 23, 30) / 1000, -120);
  ok(d === '2026-11-20' && d2 === '2026-11-21', 'the day follows the time zone (minutes west of UTC)', d + ' ' + d2);
  const t1 = Date.UTC(2026, 10, 20, 10) / 1000, t2 = Date.UTC(2026, 10, 21, 10) / 1000;
  const D = LC.ledger([row({ ts: t1 }), row({ ts: t2, xp: { mine: 20000 } })], { tzWestMin: 0 });
  ok(D.days.length === 2 && D.days[0].day === '2026-11-20' && D.days[1].xph > D.days[0].xph, 'rows split by day, oldest first');
  ok(LC.ledger([row({ ts: t1 }), row({ ts: t2 })], { tzWestMin: 0, sinceTs: t2 }).used === 1, 'a range keeps only the newer rows');
  ok(LC.ledger([], {}).taskXph === 0 && LC.ledger(null, {}).used === 0, 'no rows: zeros, no throw');
}

section('Model check');
{
  // exact skilling rows: predicted = real
  const exact = [];
  for (let i = 0; i < 40; i++) exact.push(withPred(row({ secs: { total: 1000, moving: 250, acting: 750, banking: 0 } }), 750, 10000 * 1));
  const R = MC.check(exact, {});
  const A = (id, rr) => (rr || R).areas.find((a) => a.id === id);
  ok(A('skill-time').verdict === 'good' && near(A('skill-time').median, 1, 1e-9) && A('skill-time').n === 40, 'exact time: good, ratio 1.000, 40 rows', JSON.stringify(A('skill-time')));
  ok(A('skill-xp').verdict === 'good' && near(A('skill-xp').median, 1, 1e-9), 'exact XP: good');
  ok(A('drops').verdict === 'none' && A('walk').verdict === 'none', 'drops and walking have no data: not enough data');
  // short sample: watch, not good
  ok(MC.check(exact.slice(0, 12), {}).areas.find((a) => a.id === 'skill-time').verdict === 'watch', 'twelve exact rows: use a margin (too few for good)');
  ok(MC.check(exact.slice(0, 5), {}).areas.find((a) => a.id === 'skill-time').verdict === 'none', 'five rows: not enough data');
  // 20% off: bad
  const off = exact.map((r) => Object.assign({}, r, { secs: { total: 1200, moving: 250, acting: 900, banking: 0 } }));
  ok(A('skill-time', MC.check(off, {})).verdict === 'bad' && near(A('skill-time', MC.check(off, {})).bias, 0.2, 1e-9), '20% longer than predicted: do not trust');
  // Vigor flat extra per action
  const vig = []; for (let i = 0; i < 20; i++) vig.push(withPred(row({ skill: 'vigor', act: 'pushups', done: 100, qty: 100, secs: { total: 800, moving: 20, acting: 782, banking: 0 }, xp: { vigor: 5000 } }), 700, 5000));
  const V = MC.check(vig, {}).areas.find((a) => a.id === 'vigor-time');
  ok(near(V.extraPerAction, 0.82, 1e-9) && V.verdict === 'bad' && V.problems.length === 1, 'Vigor: 0.82 s extra per action, flagged', JSON.stringify([V.extraPerAction, V.verdict]));
  // Q1: stale predictions are left out and counted
  const stale = []; for (let i = 0; i < 20; i++) stale.push(withPred(row(), 8, 100));
  const Q = MC.check(exact.concat(stale), {});
  ok(Q.quality.q1 === 20 && A('skill-time', Q).n === 40 && Q.quality.problems.some((t) => /previous task/.test(t)), 'stale predictions: not in any check, and reported');
  // slay before / after 1 December, with and without a correction in force
  const ext = MC.EXT_TS, slay = (ts, k) => withPred(row({ kind: 'slay', skill: undefined, act: 'savage_lich', node: null, ts, secs: { total: 2000, moving: 100, acting: 1900, banking: 0 }, xp: { strike: 20000 * k, life: 5000 } }), 1000, 25000 * 1.0);
  const sl = []; for (let i = 0; i < 12; i++) sl.push(slay(ext - 86400 * (i + 2), 1.4));
  for (let i = 0; i < 6; i++) sl.push(slay(ext + 3600 * (i + 1), 1.0));
  const S = MC.check(sl, { slayK: { time: 1.0, xp: 1.0 } });
  ok(S.areas.find((a) => a.id === 'slay-time').n === 12 && S.areas.find((a) => a.id === 'slay-time-new').n === 6, 'slay rows split at 1 December 2026');
  ok(near(S.areas.find((a) => a.id === 'slay-time').median, 1.9, 1e-9), 'slay time ratio is real over predicted');
  ok(S.areas.find((a) => a.id === 'slay-time-new').problems.some((t) => /Only 6 slay tasks/.test(t)), 'fewer than 8 new slay tasks: the correction needs more');
  const S2 = MC.check(sl, { slayK: { time: 1.31, xp: 1.49 } });
  ok(S2.areas.find((a) => a.id === 'slay-time-new').verdict === 'none' || S2.areas.find((a) => a.id === 'slay-time-new').problems.length >= 1, 'a correction in force is reported with the new tasks');
  const dbl = []; for (let i = 0; i < 24; i++) dbl.push(Object.assign(slay(ext + 3600 * (i + 1), 1.0), { secs: { total: 1100, moving: 100, acting: 1000, banking: 0 } }));
  const D2 = MC.check(dbl, { slayK: { time: 1.31, xp: 1.49 } }).areas.find((a) => a.id === 'slay-time-new');
  ok(D2.verdict === 'bad' && D2.problems.some((t) => /already count/.test(t)), 'new model + old correction still multiplying: flagged as applied twice', JSON.stringify(D2.problems));
  // roll odds: balanced vs skewed
  const set = (skill) => ({ sp: { fish: 20, mine: 20, cook: 20, smith: 20, vigor: 20 }, o: [{ k: 'skill', s: skill }] });
  const bal = []; for (let i = 0; i < 1000; i++) bal.push(set(['fish', 'mine', 'cook', 'smith', 'vigor'][i % 5]));
  const skew = []; for (let i = 0; i < 1000; i++) skew.push(set(i % 3 === 0 ? 'fish' : ['mine', 'cook', 'smith', 'vigor'][i % 4]));
  const rb = MC.rollOdds(bal), rs = MC.rollOdds(skew);
  ok(rb.p > 0.9 && rb.n === 1000, 'balanced offers: p near 1', rb.p);
  ok(rs.p < 0.001 && rs.rows[0].skill === 'fish', 'skewed offers: p tiny, fish is the largest miss', JSON.stringify([rs.p, rs.rows[0]]));
  ok(MC.check(exact, { optionSets: bal }).areas.find((a) => a.id === 'roll').verdict === 'good', 'roll odds area from option sets');
  ok(MC.check(exact, {}).areas.find((a) => a.id === 'roll').reference === true, 'without the option log the roll area says it is the last analysis');
  // data quality: done = qty - 1
  const q = []; for (let i = 0; i < 30; i++) q.push(withPred(row({ done: 99, qty: 100 }), 750, 10000));
  ok(MC.check(q, {}).quality.problems.some((t) => /qty - 1/.test(t)), 'done = qty - 1 is reported');
  ok(MC.check([], {}).areas.length > 0 && MC.check(null, {}).trusted === 0, 'no rows: areas with no data, no throw');
  ok(MC.verdict(50, 0.01, 0.05) === 'good' && MC.verdict(50, 0.06, 0.05) === 'watch' && MC.verdict(50, 0.2, 0.05) === 'bad' && MC.verdict(5, 0, 0) === 'none', 'verdict thresholds');
}

section('Walking advisor');
{
  // data/raw is the source of the supply constants
  const raw = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'raw', f), 'utf8'));
  const mobs = raw('mobs.json').encounters, drops = {};
  mobs.forEach((e) => (e.rareDrops || []).forEach((d) => { if (/crystal/.test(d.itemId)) (drops[e.taskId] = drops[e.taskId] || {})[d.itemId] = d.oneInChance; }));
  ok(JSON.stringify(Object.keys(drops).sort()) === JSON.stringify(WC.LICH.map((l) => l.id).sort()), 'the Lich tiers are the only mobs that drop crystals', Object.keys(drops).join());
  WC.LICH.forEach((l) => ok(JSON.stringify(drops[l.id]) === JSON.stringify(l.drops), l.id + ' drop chances match data/raw/mobs.json', JSON.stringify(drops[l.id])));
  const enc = mobs.find((e) => e.taskId === 'ancient_lich'); ok(enc.slayRequired === 99, 'Ancient Lich needs Slay 99');
  const C = fs.readFileSync(path.join(ROOT, 'data', 'raw', 'Constants.js'), 'utf8');
  WC.ALMS_PATH.forEach((a) => ok(new RegExp('level: ' + a.level + ',\\s+itemId: \'perfect_crystal\',\\s+qty: ' + a.qty).test(C), 'Alms Path ' + a.level + ' gives ' + a.qty + ' Perfect crystals'));
  ok(/TELEPORT_TIER_THRESHOLDS: \{ 1: 15000, 2: 12000, 3: 10000 \}/.test(C) && WC.TIERS.every((t) => ({ 1: 15000, 2: 12000, 3: 10000 })[t.tier] === t.steps), 'tier limits match Constants.js');
  const items = raw('items.json'); const itm = items.items || items; ok(['faulty_crystal', 'stable_crystal', 'perfect_crystal'].every((k) => (itm[k] || (itm.items && itm.items[k])).chargesPerUse === WC.CHARGES_PER_CRYSTAL), 'five charges a crystal matches items.json');
  const qs = raw('quests.json').quests, qa = Array.isArray(qs) ? qs : Object.entries(qs).map(([k, v]) => Object.assign({ id: k }, v));
  const fromData = {}; qa.forEach((x) => { const m = JSON.stringify(x.rewards || {}).match(/"itemId":"perfect_crystal","quantity":(\d+)/); if (m) fromData[x.id] = +m[1]; });
  ok(JSON.stringify(Object.keys(fromData).sort()) === JSON.stringify(WC.QUESTS.map((x) => x.id).sort()) && WC.QUESTS.every((x) => fromData[x.id] === x.qty), 'the seven Perfect crystal quests match quests.json', JSON.stringify(fromData));

  // hops: a node chain with known distances
  const D = { 'a|b': 4000, 'b|c': 11000, 'c|d': 13000, 'd|e': 16000, 'e|f': 900 };
  const dist = (x, y) => (D[x + '|' + y] != null ? D[x + '|' + y] : null);
  const mk = (node, i) => row({ node, ts: 1000000 + i * 1000, te: 1000000 + i * 1000 + 900, secs: { total: 900, moving: 200, acting: 700, banking: 0 } });
  const rows = ['a', 'b', 'c', 'd', 'e', 'f'].map(mk);
  const W = WC.analyze(rows, { sps: 40, dist, held: {}, levels: { slay: 74, alms: 70 }, nowTs: 1010000 });
  const tp = W.teleports;
  ok(tp.hops === 5 && tp.exact === 5, 'five hops, all with the game\'s distance', JSON.stringify([tp.hops, tp.exact]));
  const per = tp.tiers.find((t) => t.id === 'perfect_crystal'), sta = tp.tiers.find((t) => t.id === 'stable_crystal'), fau = tp.tiers.find((t) => t.id === 'faulty_crystal');
  ok(per.hops === 3 && sta.hops === 2 && fau.hops === 1, 'Perfect teleports hops over 10,000, Stable over 12,000, Faulty over 15,000', JSON.stringify([per.hops, sta.hops, fau.hops]));
  const hours = 6 * 900 / 3600;
  ok(near(per.minPerHour, (11000 + 13000 + 16000) / 40 / 60 / hours, 1e-6), 'minutes saved an hour = walking time of those hops over the hours played', per.minPerHour);
  ok(near(per.chargesPerHour, 3 / hours, 1e-9) && near(per.crystalsPerHour, 3 / hours / 5, 1e-9), 'one charge a hop, five charges a crystal');
  ok(per.top[0].hops >= 1 && /^[c-e]$/.test(per.top[0].node), 'the destinations of the long hops are listed');
  ok(tp.bins.reduce((t, b) => t + b.hops, 0) === 5, 'the histogram holds every hop');
  // what is held changes what Perfect adds
  const W2 = WC.analyze(rows, { sps: 40, dist, held: { stable_crystal: 4 }, levels: {}, nowTs: 1010000 });
  const per2 = W2.teleports.tiers.find((t) => t.id === 'perfect_crystal');
  ok(W2.teleports.covered === 12000 && per2.extraHops === 1 && near(per2.extraMinPerHour, 11000 / 40 / 60 / hours, 1e-6), 'holding Stable: Perfect adds only the hops between 10,000 and 12,000', JSON.stringify([W2.teleports.covered, per2.extraHops]));
  ok(W2.runway && W2.runway.crystals === 4 && W2.runway.charges === 20 && near(W2.runway.hours, 20 / (2 / hours), 1e-6), 'runway: held charges over the charges an hour', JSON.stringify(W2.runway));
  const W3 = WC.analyze(rows, { sps: 40, dist, held: { perfect_crystal: 1 }, levels: {}, nowTs: 1010000 });
  ok(W3.teleports.tiers.find((t) => t.id === 'perfect_crystal').extraHops === 0, 'holding Perfect: a Perfect crystal adds nothing');
  // without the game's distance: estimated from the walking seconds, and said so
  const W4 = WC.analyze(rows, { sps: 40, held: {}, nowTs: 1010000 });
  ok(W4.teleports.exact === 0 && W4.teleports.hops === 5 && near(W4.teleports.hops && W4.teleports.walkedMinPerHour, 5 * 200 / 60 / hours, 1e-6), 'no distance function: steps come from the measured walking seconds');
  const lg = rows.map((r) => Object.assign({}, r, { pred: { steps: 12345, dash: 700, xp: 1 } }));
  ok(WC.analyze(lg, { sps: 40, nowTs: 1010000 }).teleports.exact === 5, 'rows that carry the game\'s steps need no distance function');
  ok(WC.analyze(rows, { nowTs: 1010000 }).teleports === null, 'no walking speed: no hop analysis, no throw');
  // gaps between sessions are not hops
  const gap = [mk('a', 0), Object.assign(mk('b', 1), { ts: 1000000 + 5000, te: 1000000 + 5900 })];
  ok(WC.analyze(gap, { sps: 40, dist, nowTs: 1010000 }).teleports === null, 'a gap of more than 10 minutes between tasks is not a hop');
  // measured walking
  const M = W.measured; ok(near(M.share, 200 / 900, 1e-9) && near(M.minPerHour, 60 * 200 / 900, 1e-9), 'measured walking share and minutes an hour');
  // supply
  const lich = (act, kills, secs, g) => row({ kind: 'slay', skill: undefined, act, node: null, done: kills, qty: kills + 1, secs: { total: secs + 60, moving: 60, acting: secs, banking: 0 }, gain: g });
  const sup = WC.supply([lich('savage_lich', 150, 3600, { stable_crystal: 2, faulty_crystal: 4 }), lich('savage_lich', 150, 3600)], { levels: { slay: 74, alms: 61 }, held: { perfect_crystal: 5 } });
  const sv = sup.tiers.find((t) => t.id === 'savage_lich');
  ok(near(sv.killsPerHour, 150, 1e-9) && sv.gained.stable_crystal === 2 && sv.can === true, 'measured kills an hour and crystals gained on a Lich tier');
  ok(!sup.ancient.measured && sup.ancient.basedOn === 'savage_lich' && near(sup.ancient.perfectPerHour, 150 / 400, 1e-9) && near(sup.ancient.hoursPerCrystal, 400 / 150, 1e-9), 'the Ancient Lich rate is taken from the best measured tier and says so');
  ok(sup.ancient.slayLevel === 74 && sup.alms[0].reached === true && sup.alms[1].reached === false && sup.oneTime === 30 + 25 && sup.held.perfect === 5, 'levels, the Alms Path, the one-time total and the held crystals');
  const sp = WC.spend([row({ ts: 1000, use: { perfect_crystal: 2 } }), row({ ts: 1000 + 86400, use: { stable_crystal: 3, faulty_crystal: 1 } }), row({ ts: 1000 + 3 * 86400 })], 1000 + 3 * 86400 + 5, 14);
  ok(sp.perfect === 2 && sp.stable === 3 && sp.faulty === 1 && near(sp.perDay, 6 / 14, 1e-9), 'crystals used over the window', JSON.stringify(sp));
  // verdict
  ok(W.verdict.tone === 'none' && /Lich/.test(W.verdict.text), 'no Lich task logged: the verdict says what is missing');
  const Wv = WC.analyze(rows.concat([lich('ancient_lich', 100, 3600)].map((r, i) => Object.assign(r, { ts: 1000000 + 7000 + i, te: 1000000 + 7100 }))), { sps: 40, dist, held: {}, levels: { slay: 99 }, nowTs: 1020000 });
  ok(Wv.supply.ancient.measured === true && !/need Slay 99/.test(Wv.verdict.text), 'with Slay 99 and a measured Ancient Lich rate the verdict does not say to level up', Wv.verdict.text);
  ok(WC.analyze([], {}).verdict.tone === 'none', 'no rows: no verdict, no throw');
}

section('Plugins in a stub page');
{
  // a small fake DOM: enough for the panels' own drawing code
  class El {
    constructor(tag) { this.tagName = tag; this.className = ''; this.children = []; this._text = ''; this.dataset = {}; this.style = {}; this.attrs = {}; this.title = ''; this.listeners = {}; this.parent = null; this.scrollTop = 0; this.classes = new Set();
      const self = this; this.classList = { add: (c) => self.classes.add(c), remove: (c) => self.classes.delete(c), contains: (c) => self.classes.has(c), toggle: (c, f) => (f ? self.classes.add(c) : self.classes.delete(c)) }; }
    set textContent(v) { this._text = String(v); this.children = []; }
    get textContent() { return this._text + this.children.map((c) => c.textContent).join(' '); }
    set innerHTML(v) { this._text = ''; this.children = []; }
    appendChild(c) { c.parent = this; this.children.push(c); return c; }
    append(...cs) { cs.forEach((c) => (typeof c === 'string' ? this.appendChild(Object.assign(new El('#text'), { _text: c })) : this.appendChild(c))); }
    setAttribute(k, v) { this.attrs[k] = v; } getAttribute(k) { return this.attrs[k]; }
    addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); }
    querySelector(s) { return s === '.bd' ? this._bd : null; }
    remove() { this.removed = true; }
    all(out) { out = out || []; out.push(this); this.children.forEach((c) => c.all(out)); return out; }
  }
  function build(file, core, opts) {
    opts = opts || {};
    const els = [], store = {};
    const document = { createTextNode: (t) => Object.assign(new El('#text'), { _text: String(t) }), createElement: (t) => { const e = new El(t); els.push(e); return e; }, head: new El('head'), body: new El('body'), hidden: false, getElementById: () => null };
    const panels = [];
    const UI = { store: { get: (k, d) => (k in store ? store[k] : d), set: (k, v) => { store[k] = v; } },
      panel: (o) => { const el = new El('div'); el._bd = new El('div'); el.id = o.id; const P = { el, chip: '', setChip(t) { P.chip = t; }, setOpen(v) { P.opened = v; }, destroy() { P.destroyed = true; } }; panels.push(P); return P; } };
    const ctx = { document, setInterval: (f) => { ctx.timers.push(f); return ctx.timers.length; }, clearInterval() {}, timers: [], console, JSON, Math, Date, Number, String, Array, Object, Map, Set, Error, Promise, isFinite, parseFloat, parseInt, Infinity, NaN };
    ctx.window = ctx; ctx.globalThis = ctx;
    ctx.__ccUI = UI; ctx.__ccPluginSettings = { get: (k) => (opts.settings && k in opts.settings ? opts.settings[k] : undefined) };
    if (opts.rows !== undefined) ctx.__ccTaskLog = { log: () => opts.rows, slayK: () => ({ t: 1, x: 1 }) };
    if (opts.bridge) ctx.__ccBridge = opts.bridge;
    vm.createContext(ctx);
    const src = fs.readFileSync(path.join(OV, core), 'utf8') + '\n' + fs.readFileSync(path.join(OV, file), 'utf8');
    const r = vm.runInContext(src, ctx, { filename: file });
    return { ctx, r, panels, document };
  }
  const textOf = (P) => P.el._bd.textContent;
  const bigLog = []; { let t = 2000000; for (let i = 0; i < 60; i++) { const r = withPred(row({ ts: (t += 1000), te: t + 900, node: 'n' + (i % 4), secs: { total: 900, moving: 200, acting: 700, banking: 0 }, xp: { mine: 10000 } }), 700, 10000); bigLog.push(r); } }
  const bridge = { snapshot: () => ({ speed: { sps: 40 }, held: { perfect_crystal: 3 }, skills: { slay: { level: 80 }, alms: { level: 60 } } }), dist: (a, b) => (a === b ? 0 : 11000) };

  [['xp-ledger.js', 'xp-ledger-core.js', '__ccXpLedger', 'xpLedgerEnabled', /real XP per hour/, /Real XP per hour by skill/],
    ['model-check.js', 'model-check-core.js', '__ccModelCheckUI', 'modelCheckEnabled', /areas to trust/, /Skilling time/],
    ['walk-advisor.js', 'walk-advisor-core.js', '__ccWalkAdvisor', 'walkAdvisorEnabled', /of task time is walking/, /Where Perfect crystals come from/]].forEach(([file, core, ns, setting, t1, t2]) => {
    const A = build(file, core, { rows: bigLog, bridge });
    ok(/loaded$/.test(A.r), file + ' loads', A.r);
    const api = A.ctx[ns]; ok(api && typeof api.toggle === 'function' && typeof api.teardown === 'function', file + ' exposes toggle and teardown under ' + ns);
    let threw = null; try { api.open(); } catch (e) { threw = e; }
    ok(!threw && api.isOpen, file + ' opens and draws', threw && threw.stack);
    const txt = textOf(A.panels[0]); ok(t1.test(txt) && t2.test(txt), file + ' shows its sections', txt.slice(0, 200));
    ok(A.panels[0].el.classes.has('show'), file + ' shows the panel');
    ok(/\d/.test(txt), file + ' shows numbers');
    // a stalled timer tick must not throw
    A.ctx.timers.forEach((f) => { try { f(); } catch (e) { threw = e; } }); ok(!threw, file + ' timer tick');
    // empty log
    const E = build(file, core, { rows: [], bridge }); E.ctx[ns].open(); ok(/Task Log is empty/.test(textOf(E.panels[0])), file + ' says the Task Log is empty');
    // no task log plugin at all, no bridge
    const N = build(file, core, {}); let t2e = null; try { N.ctx[ns].open(); } catch (e) { t2e = e; } ok(!t2e, file + ' survives without a Task Log or a bridge', t2e && t2e.stack);
    // switched off
    const O = build(file, core, { rows: bigLog, bridge, settings: { [setting]: false } }); O.ctx[ns].open(); ok(!O.panels[0].el.classes.has('show'), file + ' stays hidden when switched off in Settings');
    // teardown
    A.ctx[ns].teardown(); ok(A.panels[0].destroyed && !A.ctx[ns], file + ' tears down cleanly');
    // toggle
    const T = build(file, core, { rows: bigLog, bridge }); T.ctx[ns].open(); T.ctx[ns].toggle(); ok(!T.ctx[ns].isOpen, file + ' toggles closed');
  });
  // the walking panel with the bridge: the verdict and the hop table are there
  const Wk = build('walk-advisor.js', 'walk-advisor-core.js', { rows: bigLog, bridge }); Wk.ctx.__ccWalkAdvisor.open();
  ok(/Is farming Perfect crystals worth it/.test(textOf(Wk.panels[0])) && /Hops\/h/.test(textOf(Wk.panels[0])) && /Alms Path/.test(textOf(Wk.panels[0])), 'the walking panel has the verdict, the tier table and the supply');
  ok(Wk.ctx.__ccWalkAdvisor.model.teleports.exact > 0, 'the panel asked the bridge for the game\'s distance');
  // the model check lists every area
  const Mk = build('model-check.js', 'model-check-core.js', { rows: bigLog }); Mk.ctx.__ccModelCheckUI.open();
  ok(['Skilling time', 'Vigor time', 'Skilling XP', 'Slay time', 'Slay XP per hour', 'Walking', 'Drops', 'Roll odds'].every((a) => textOf(Mk.panels[0]).indexOf(a) >= 0), 'the model check lists every area');
}

section('Registration and display-only guards');
{
  const watcher = fs.readFileSync(path.join(OV, 'panel-resize-watcher.js'), 'utf8'), settings = fs.readFileSync(path.join(OV, 'plugins-settings-ui.js'), 'utf8'), menu = fs.readFileSync(path.join(OV, 'scapelite-menu.js'), 'utf8');
  [['xp-ledger', '__ccXpLedger', 'xp-ledger-core.js', 'xp-ledger.js', 'xpLedgerEnabled'], ['model-check', '__ccModelCheckUI', 'model-check-core.js', 'model-check.js', 'modelCheckEnabled'], ['walk-advisor', '__ccWalkAdvisor', 'walk-advisor-core.js', 'walk-advisor.js', 'walkAdvisorEnabled']].forEach(([id, ns, core, file, key]) => {
    ok(new RegExp("\\{ id: '" + id + "', label: '[^']+', ns: '" + ns + "'").test(watcher), id + ' is in the watcher plugin list');
    ok(watcher.indexOf("'" + core + "'") > 0 && watcher.indexOf("'" + file + "'") > 0, id + ' scripts are read by the watcher');
    ok(settings.indexOf("key: '" + key + "'") > 0, key + ' is a setting');
    ok(menu.indexOf("'" + ns + "'") > 0, ns + ' is in the ScapeLite menu');
    const src = fs.readFileSync(path.join(OV, file), 'utf8') + fs.readFileSync(path.join(OV, core), 'utf8');
    ok(!/\.click\s*\(|dispatchEvent|\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|localStorage\.setItem|\.submit\s*\(/.test(src), id + ' cannot click, send or write anything');
    ok(/white-space:normal/.test(fs.readFileSync(path.join(OV, file), 'utf8')), id + ' lets the stat labels wrap (nothing cut off)');
  });
  for (const f of ['xp-ledger-core.js', 'model-check-core.js', 'walk-advisor-core.js']) {
    const code = fs.readFileSync(path.join(OV, f), 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
    ok(!/\bdocument\.|\bwindow\.|\blocalStorage\b/.test(code), f + ' touches no DOM, no storage and no game');
  }
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
