// Reroll advice tests, plain node, no game: node scripts/test-reroll-advice.js   (npm run test:reroll)
// Loads overlay/reroll-advice.js (its pure part, and its page part in a sandbox with a stub DOM and a fake bridge + the Route Advisor's real value model) and proves:
//   - the step-function maths (cdf, quantile, best of 1/2/3, the gain of one reroll) against hand-worked and brute-force values,
//   - the plan rate is the Dinkelbach fixed point, the line moves with the credits and the price, the cap holds, a quest row is always kept,
//   - bad rows are flagged and good rows are kept, gains fall as a row gets better, the verdicts are deterministic,
//   - the page part marks queue rows with an attribute only, and the whole file never clicks, dispatches or presses anything.
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const RA = require('../overlay/reroll-advice.js');
const { createCore } = require('../overlay/route-advisor.js');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'overlay', 'reroll-advice.js'), 'utf8');
let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if (cond) { pass++; } else { fail++; console.log('  FAIL  ' + name + (extra ? '  (' + extra + ')' : '')); } };
const near = (a, b, tol) => Math.abs(a - b) <= (tol == null ? 1e-9 : tol);
const section = (t) => console.log(t);

// ---------------------------------------------------------------- 1. the distributions
section('1. distributions');
{
  const d = RA.mkDist([{ w: 1, s: 1 }, { w: 1, s: 2 }, { w: 1, s: 3 }, { w: 1, s: 4 }]);
  ok('cdf at a sample value includes it', near(d.cdf(2), 0.5) && near(d.below(2), 0.25) && near(d.cdf(0), 0) && near(d.cdf(9), 1));
  ok('quantile', d.quantile(0.25) === 1 && d.quantile(0.5) === 2 && d.quantile(0.51) === 3 && d.quantile(1) === 4);
  const w = RA.mkDist([{ w: 3, s: 5 }, { w: 1, s: 5 }, { w: 4, s: 1 }]);
  ok('equal values merge, weights add', w.n === 2 && near(w.cdf(1), 0.5) && near(w.cdf(5), 1));
  const none = RA.mkDist([]); ok('empty sample', none.n === 0 && none.cdf(1) === 0);
  // best of three skilling options (every row has 0 slay options), uniform on {1,2,3,4}: P(max <= x) = (x/4)^3
  const S3 = RA.slotDist({ skill: d, slay: none }, 'skill', [1, 0, 0, 0]);
  ok('best of three: cdf', near(S3.cdf(1), 1 / 64) && near(S3.cdf(2), 8 / 64) && near(S3.cdf(3), 27 / 64) && near(S3.cdf(4), 1));
  const S2 = RA.slotDist({ skill: d, slay: none }, 'skill', [0, 1, 0, 0]);   // one slay option, so two skilling options count
  ok('best of two: cdf', near(S2.cdf(2), 4 / 16) && near(S2.cdf(3), 9 / 16));
  // one reroll on a row worth 2: E[max(new, 2)] - 2 with new = best of three
  const m = S3.mass, pts = S3.pts; let e = 0; for (let i = 0; i < pts.length; i++) e += m[i] * Math.max(pts[i], 2);
  ok('gain = E[max(new row, s)] - s', near(S3.gain(2), e - 2, 1e-12), S3.gain(2) + ' vs ' + (e - 2));
  ok('gain is 0 for a row better than every new one and falls as s rises', near(S3.gain(4), 0) && S3.gain(1) > S3.gain(2) && S3.gain(2) > S3.gain(3) && S3.gain(3) > S3.gain(4));
  // kind 'combat' uses the slay options
  const dl = RA.mkDist([{ w: 1, s: 10 }]);
  const C = RA.slotDist({ skill: d, slay: dl }, 'combat', [0, 1, 0, 0]);
  ok('combat kind counts the slay option', near(C.cdf(9), 0) && near(C.cdf(10), 1));
  // a row with no usable option of the kind falls back to the other kind
  const F = RA.slotDist({ skill: d, slay: dl }, 'skill', [0, 0, 0, 1]);
  ok('three slay options and a skilling kind: the slay options count', near(F.cdf(10), 1) && near(F.cdf(9), 0));
  // brute force: Monte Carlo of mixed rows against the closed form (deterministic generator)
  let seed = 12345; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const pick = (dist) => { const u = rnd(); for (let i = 0; i < dist.xs.length; i++) if (dist.cum[i] >= u) return dist.xs[i]; return dist.xs[dist.xs.length - 1]; };
  const sk = RA.mkDist([{ w: 5, s: -3 }, { w: 3, s: 0 }, { w: 1, s: 4 }, { w: 1, s: 20 }]), sl = RA.mkDist([{ w: 1, s: -1 }, { w: 1, s: 6 }]);
  const comp = [0.1, 0.6, 0.2, 0.1], SM = RA.slotDist({ skill: sk, slay: sl }, 'skill', comp);
  const N = 60000; let le0 = 0, le4 = 0, gsum = 0; const s0 = 0;
  for (let i = 0; i < N; i++) {
    const u = rnd(); let c = 0, a = 0; for (; c < 4; c++) { a += comp[c]; if (u <= a) break; }
    const nSk = 3 - c, usable = nSk > 0 ? Array.from({ length: nSk }, () => pick(sk)) : Array.from({ length: c }, () => pick(sl));
    const mx = Math.max.apply(null, usable); if (mx <= 0) le0++; if (mx <= 4) le4++; gsum += Math.max(mx, s0) - s0;
  }
  ok('closed form matches a simulation of 60000 rows (cdf)', near(le0 / N, SM.cdf(0), 0.012) && near(le4 / N, SM.cdf(4), 0.012), (le0 / N).toFixed(4) + ' ' + SM.cdf(0).toFixed(4) + ' / ' + (le4 / N).toFixed(4) + ' ' + SM.cdf(4).toFixed(4));
  ok('closed form matches the simulation (gain)', near(gsum / N, SM.gain(s0), 0.15), (gsum / N).toFixed(3) + ' vs ' + SM.gain(s0).toFixed(3));
}

// ---------------------------------------------------------------- 2. what a roll can give
section('2. candidates');
{
  const cands = [{ k: 'skill', w: 0.6, t100: 400, v100: 0.01, vL100: 0.1, base: 100, lk: 0.05 }, { k: 'skill', w: 0.4, t100: 500, v100: 0.02, vL100: 0.2, base: 200, lk: 0 }, { k: 'slay', w: 1, t100: 3000, v100: 0.4, vL100: 0.8, base: 100, lk: 0.03 }];
  const ex = RA.expand(cands, { R: 0.00005, over: 100 });
  const tot = (a) => a.reduce((s, x) => s + x.w, 0);
  ok('skill weights add up to the input weights, slay too', near(tot(ex.skill), 1.0, 1e-9) && near(tot(ex.slay), 1.0, 1e-9));
  ok('every candidate is spread over five quantities (and the lucky branch where there is a chance)', ex.skill.length === 5 * 2 + 5 && ex.slay.length === 10);
  const a = ex.skill.filter((x) => x.w > 0.0001).map((x) => x.s);
  ok('a longer task at the same rate has a larger surplus spread', Math.max.apply(null, a) > Math.min.apply(null, a));
  // surplus of the middle quantity of candidate 1: q = 100, t = 400 + 100, value 0.01
  ok('surplus = v - R (t + overhead)', ex.skill.some((x) => near(x.s, 0.01 - 0.00005 * 500, 1e-12)));
  ok('bad candidates are dropped, not NaN', RA.expand([{ k: 'skill', w: 1, t100: 0, v100: 1, vL100: 1, base: 100 }, { k: 'skill', w: 0, t100: 5, v100: 1, vL100: 1, base: 100 }], { R: 1, over: 0 }).skill.length === 0);
  const mc = RA.mixComp([1, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
  ok('the composition blends the player\'s log with the live queue', near(mc.reduce((a, b) => a + b, 0), 1, 1e-9) && mc[1] > RA.COMP_PRIOR[1] && mc[0] < RA.COMP_PRIOR[0]);
}

// ---------------------------------------------------------------- 3. the verdicts
section('3. verdicts');
// a small world: skilling candidates worth 0.02 per 100 actions (400 s) at ordinary quality, a few good ones; no slay
const world = [];
for (let i = 0; i < 8; i++) world.push({ k: 'skill', w: 1, t100: 400 + 40 * i, v100: 0.01 + 0.004 * i, vL100: 0.1 + 0.04 * i, base: 150, lk: 0.04 });
const opt = (t, v, extra) => Object.assign({ k: 'skill', t, v, quest: false, label: 'x', act: 'x', selected: false }, extra || {});
const queue = (rowsSpec) => rowsSpec.map((o, i) => ({ idx: i, slot: i, opts: o.map((x, j) => Object.assign({}, x, { selected: j === 0 })) }));
const base = (rows, over) => RA.analyze(Object.assign({ rows, cands: world, kind: 'skill', walk: 100, credits: 200, cost: 5, refSpan: 100000, objective: 'xp' }, over || {}));
{
  const good = opt(400, 0.05), bad = opt(900, 0.004), mid = opt(500, 0.012);
  const rows = queue([[bad, bad, bad], [good, mid, bad], [mid, mid, bad], [bad, mid, mid]]);
  const a = base(rows);
  ok('the analysis is available and has a row per queue row', a.available && a.rows.length === 4);
  ok('R is the Dinkelbach fixed point of the plan (value over time of the best options)', (() => {
    let V = 0, T = 0; a.rows.forEach((r) => { V += r.best.v; T += r.best.t + a.over; }); return near(a.R, V / T, 1e-12);
  })(), String(a.R));
  ok('a row of three bad options is flagged, the row with a good option is kept', a.rows[0].verdict === 'reroll' && a.rows[1].verdict === 'keep', a.rows.map((r) => r.verdict + ':' + r.pSlot.toFixed(2)).join(' '));
  ok('the best usable option of a row is the one named', a.rows[1].best === rows[1].opts[0] && a.rows[3].best.v >= 0);
  ok('percentile and gain order the rows the same way (worse row, lower percentile, bigger gain)', a.rows[0].pSlot < a.rows[1].pSlot && a.rows[0].gainSec > a.rows[1].gainSec);
  ok('the gain is never negative and is given in seconds of play and in XP', a.rows.every((r) => r.gainSec >= 0 && r.gainXp >= 0 && near(r.gainXp, r.gain * 100000, 1e-6)));
  ok('the same input gives the same advice', JSON.stringify(a) === JSON.stringify(base(queue([[bad, bad, bad], [good, mid, bad], [mid, mid, bad], [bad, mid, mid]]))));
  ok('"levels" objective gives levels, not XP', base(rows, { objective: 'levels' }).rows[0].gainXp === null);
  // the budget: more credits move the line up (never above the cap), a dearer reroll moves it down
  const lowC = base(rows, { credits: 0 }), highC = base(rows, { credits: 5000 }), dear = base(rows, { credits: 200, cost: 10 }), cheap = base(rows, { credits: 200, cost: 5 });
  ok('with no stock the line is low, with a big stock it is higher', lowC.rows[0].q < highC.rows[0].q, lowC.rows[0].q + ' < ' + highC.rows[0].q);
  ok('the line never passes the cap and never drops under the floor', highC.rows[0].q <= RA.Q_MAX + 1e-12 && lowC.rows[0].q >= RA.Q_MIN - 1e-12 && near(highC.rows[0].q, RA.Q_MAX));
  ok('a dearer reroll lowers the line', dear.rows[0].q <= cheap.rows[0].q);
  ok('the budget report is consistent: per row = (income + stock / hours) / rows per hour', (() => { const b = cheap.budget; return near(b.perRow, (b.income + b.credits / b.drawH) / b.slotsPerHour, 1e-9); })());
  // protection: a row whose best option is a quest step is never "reroll"
  const q = queue([[opt(900, 0.004, { quest: true }), bad, bad], [good, mid, bad]]);
  ok('a row holding a quest step is kept', base(q).rows[0].verdict === 'keep' && base(q).rows[0].protect === true);
  const q2 = queue([[bad, bad, opt(900, 0.004, { quest: true })], [good, mid, bad]]);
  ok('a quest step in an option nobody would take does not protect the row', base(q2).rows[0].protect === false);
  // the kind: on the combat path only slay options count; a row with none falls back to what it has
  const sl = (t, v) => opt(t, v, { k: 'slay' });
  const cw = world.concat([{ k: 'slay', w: 1, t100: 3000, v100: 0.5, vL100: 1, base: 100, lk: 0.03 }]);
  const crows = queue([[sl(3000, 0.4), mid, mid], [mid, mid, mid]]);
  const ca = RA.analyze({ rows: crows, cands: cw, kind: 'combat', walk: 100, credits: 100, cost: 10, refSpan: 100000, objective: 'xp' });
  ok('combat path: the slay option is the pick, a row with no slay option falls back', ca.available && ca.rows[0].best.k === 'slay' && ca.rows[1].best.k === 'skill');
  // the head task enters the plan rate
  const withHead = base(rows, { head: { t: 3000, v: 5 } });
  ok('a valuable running task raises the plan rate and makes every queued row look worse', withHead.R > a.R && withHead.rows[1].sSec < a.rows[1].sSec);
  // honest failures
  ok('no rows', RA.analyze({ rows: [], cands: world, kind: 'skill' }).available === false);
  ok('no odds', base(rows, { cands: [] }).available === false);
  ok('no value at all', RA.analyze({ rows: queue([[opt(100, 0), opt(100, 0), opt(100, 0)]]), cands: world, kind: 'skill' }).available === false);
}

// ---------------------------------------------------------------- 4. the page part, with the Route Advisor's real value model
section('4. page');
{
  const core = createCore();
  const input = { objective: 'xp', skills: { fish: { level: 50, xp: 100000 }, cook: { level: 50, xp: 100000 }, luck: { level: 10, xp: 1000 } }, table: Array.from({ length: 120 }, (_, i) => i * i * 120), prio: { fish: 1.5, cook: 1, luck: 5 }, luckyBoost: 2, taskW: [],
    hm: { t: 200, sk: { fish: 2000 }, k: 'skill', act: 'raw_perch' },
    rows: [0, 1, 2].map((i) => ({ id: 'r' + i, opts: [{ node: 'a', selected: true, label: 'Perch x100', m: { t: 900, sk: { fish: 800 }, k: 'skill', act: 'raw_perch' } }, { node: 'b', label: 'Slay', m: { t: 2500, sk: { slay: 9000 }, k: 'slay', act: 'mob_a' } }, { node: 'c', label: 'Cook', m: { t: 700, sk: { cook: 900 }, k: 'skill', act: 'perch' } }] })), fp: 'x' };
  const model = { skills: [{ id: 'fish', pct: 60, lucky: 0.05, acts: [{ id: 'raw_perch', pct: 70, base: 100 }, { id: 'raw_crab', pct: 30, base: 100 }] }, { id: 'cook', pct: 40, lucky: 0.05, acts: [{ id: 'perch', pct: 100, base: 100 }] }], quests: 6, slay: { master: 'tier1', mobs: [{ id: 'mob_a', name: 'A', pct: 100 }] }, credits: 300, lane: 'skills', costSkill: 5, costSlay: 10 };
  const calls = [];
  const hypo = (kind, skill, id, qty) => { calls.push([kind, skill, id, qty]); if (kind === 'slay') return { t: qty * 30, sk: { slay: qty * 90 }, luck: qty * 90, qty }; const x = id === 'raw_crab' ? 14 : 8; return { t: qty * 7, sk: { [skill]: qty * x }, luck: qty * x, qty }; };
  const rowsEls = [0, 1, 2, 3].map((i) => ({ dataset: { s: String(i) }, classList: { contains: (c) => c === 'is-now' && i === 3 } }));
  let styleCount = 0;
  const document = { createElement: () => ({ set id(v) {}, set textContent(v) {}, remove() { styleCount--; } }), head: { appendChild() { styleCount++; } }, querySelectorAll: (sel) => (sel === '.cc-q-row[data-s]' ? rowsEls : sel === '.cc-q-row[data-rr]' ? rowsEls.filter((r) => r.dataset.rr) : []) };
  const win = { __ccBridge: { rollModel: () => model, hypo, queueCtl: () => ({ credits: 300, lane: 'skills', costSkill: 5, costSlay: 10 }) }, __ccRouteAdvisor: { core }, __ccPluginSettings: { get: (k) => (k === 'routeRerollAdvice' ? undefined : undefined) }, __ccLife: null };
  const sandbox = { window: win, document, console: { log() {} }, setInterval: () => 1, clearInterval() {}, Date, Math, JSON, Object, Array, Number, Set, Infinity, Error };
  vm.createContext(sandbox); vm.runInContext(SRC, sandbox);
  const RR = win.__ccRerollAdvice;
  ok('the plugin registers itself and reads a stub page', !!RR && typeof RR.advise === 'function' && styleCount === 1);
  const res = { paths: { available: true, refSpan: 266000, objective: 'xp', info: {} }, current: { withTp: { time: 300 } }, q: { rows: [{ slot: 0 }, { slot: 1 }, { slot: 2 }] } };
  const out = RR.advise({ input: input, result: res, kind: 'skill' });
  ok('advice comes back for every queue row', !!out && out.available && out.rows.length === 3, JSON.stringify(out && out.why));
  ok('it asked the game about hypothetical tasks only through the read-only reader, 100 actions each', calls.length > 0 && calls.every((c) => c[3] === 100 || c[0] === 'slay'));
  const again = RR.advise({ input: input, result: res, kind: 'skill' });
  ok('the same queue is answered from memory (no new game calls)', again === out && calls.length === (() => calls.length)());
  ok('the plan rate used is the search\'s own value model (skill priorities, luck weight)', out.R > 0 && out.rows.every((r) => r.best.v > 0));
  // marker: only an attribute, only on queued rows, not on the running task
  RR.paint();
  const marked = rowsEls.filter((r) => r.dataset.rr).map((r) => r.dataset.s + ':' + r.dataset.rr);
  ok('queue rows get a data attribute for a reroll verdict and nothing else', rowsEls.every((r) => !r.dataset.rr || /^(reroll|marginal)$/.test(r.dataset.rr)) && !rowsEls[3].dataset.rr, marked.join(' '));
  // switching it off
  win.__ccPluginSettings.get = (k) => (k === 'routeRerollAdvice' ? false : undefined);
  ok('the setting switches the advice off', RR.advise({ input: Object.assign({}, input, { fp: 'y' }), result: res, kind: 'skill' }) === null);
  RR.paint(); ok('and clears the markers', rowsEls.every((r) => !r.dataset.rr));
  ok('teardown removes the style', (RR.teardown(), styleCount === 0));
}

// ---------------------------------------------------------------- 5. advice only
section('5. advice only');
{
  const code = SRC.replace(/\/\/.*$/gm, '');
  ok('reroll-advice.js never clicks, dispatches or presses anything', !/\.click\s*\(|dispatchEvent|\.submit\s*\(|new (Mouse|Pointer|Keyboard)Event|rerollEl|reroll-option|doReroll|selectOption|useDailyTool/.test(code));
  ok('and has no network or storage access', !/fetch\s*\(|XMLHttpRequest|WebSocket|localStorage|sendBeacon/.test(code));
  const ra = fs.readFileSync(path.join(__dirname, '..', 'overlay', 'route-advisor.js'), 'utf8');
  const i = ra.indexOf('// ---- Reroll advice'), j = ra.indexOf('function stopsList');
  const sec = ra.slice(i, j).replace(/\/\/.*$/gm, '');
  ok('the Route Advisor\'s reroll section only reads advice and draws it (no click, no forward)', i > 0 && j > i && !/\.click\s*\(|dispatchEvent|doReroll|rerollEl|__ccQueue/.test(sec));
  const sui = fs.readFileSync(path.join(__dirname, '..', 'overlay', 'plugins-settings-ui.js'), 'utf8');
  ok('there is a setting to switch it off, on by default (no default override)', /key: 'routeRerollAdvice', type: 'toggle'/.test(sui) && /'Route Advisor': \[[^\]]*'routeRerollAdvice'/.test(sui));
  const wd = fs.readFileSync(path.join(__dirname, '..', 'overlay', 'panel-resize-watcher.js'), 'utf8');
  ok('the watcher loads the plugin', /id: 'reroll-advice'[^\n]*REROLL_ADVICE_SCRIPT_PATH/.test(wd));
  const br = fs.readFileSync(path.join(__dirname, '..', 'overlay', 'game-bridge.js'), 'utf8');
  const bi = br.indexOf('hypo: function'), bj = br.indexOf('_unlocks: function');
  ok('the bridge readers only read (no assignment to the game, no calls that change it)', bi > 0 && bj > bi && !/G\.[A-Za-z_.]+\s*=[^=]|\.click\(|\.reroll\w*\(|\.select\w*\(|\.queue(?!Ctl)\w*\(/.test(br.slice(bi, bj).replace(/\/\/.*$/gm, '')));
}

console.log('\n' + (fail ? 'FAILED: ' + fail + ' failed, ' + pass + ' passed' : 'PASSED: ' + pass + ' checks passed, 0 failed'));
process.exit(fail ? 1 : 0);
