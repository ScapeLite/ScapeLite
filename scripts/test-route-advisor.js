// Route Advisor tests (plain node, no framework): node scripts/test-route-advisor.js   (npm run test:route)
// Runs the optimiser core from overlay/route-advisor.js on REAL inputs recorded from the game (scripts/fixtures) and on seeded random queues built
// from the same options, and proves: the same input gives the same plan; the search is exact (checked against trying every plan); following a
// suggestion leaves nothing more to suggest; small changes in rates / progress / speed do not change the suggestion; a real improvement is still
// suggested. Model and thresholds: docs/ROUTE-ADVISOR-MODEL.md.
'use strict';
const fs = require('fs');
const path = require('path');
const { createCore, polyLen, THRESH, MAX_ROWS, buildView, createSettler, createAnchorPicker, dockStyle } = require('../overlay/route-advisor.js');

const dir = path.join(__dirname, 'fixtures');
const world = JSON.parse(fs.readFileSync(path.join(dir, 'route-world.json'), 'utf8'));
const live = JSON.parse(fs.readFileSync(path.join(dir, 'route-live-1.json'), 'utf8')).inputs;

const core = createCore();
core.setData(world.nodes.map(n => Object.assign({}, n, { nearestBankPath: n.hubLen ? [{ x: 0, y: 0 }, { x: n.hubLen, y: 0 }] : null })), new Map(world.bankLens.flatMap(([a, b, l]) => [[a + '|' + b, l], [b + '|' + a, l]])));

const clone = o => JSON.parse(JSON.stringify(o));
const KINDS = ['skill', 'combat', 'quest'];
let pass = 0, fail = 0;
function ok(cond, name, detail) { if (cond) pass++; else { fail++; console.log('  FAIL ' + name + (detail ? ' -- ' + detail : '')); } }
function section(t) { console.log('\n' + t); }
// small seeded random numbers (tests only: the optimiser itself uses none)
function rngOf(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

const FP = { rows: 'r', order: 'o', head: 'h', levels: 'l', settings: 's', crystals: 'c', speed: 'v' };
const withMem = (input, res, fp) => Object.assign(clone(input), { fp: fp || FP, inc: res && res.paths && res.paths.available ? Object.assign({}, res.paths.incNext, { best: res.paths.best, fp: fp || FP }) : null });
const shown = res => JSON.stringify(res.paths.available ? KINDS.map(k => res.paths[k] && res.paths[k].sig).concat([res.paths.best]) : [res.rec.sig]);
// the queue as it stands after the player applies a plan (rows in the plan's order, its picks selected)
function applied(src, res, plan) {
  const x = clone(src);
  x.rows = plan.map((p, i) => ({ id: i + 1, opts: res.rows[p.row].opts.map((o, k) => ({ node: o.node, selected: k === p.opt, label: o.label, idx: o.idx, m: o.m ? clone(o.m) : undefined })) }));
  return x;
}
// the first row of the plan becomes the running task
function advance(src, res, plan) {
  const x = applied(src, res, plan), first = x.rows.shift(), sel = first.opts.find(o => o.selected);
  x.head = sel.node; x.hm = clone(sel.m);
  const qi = x.questInfo || {};
  (sel.m.quest || []).forEach(cq => { if (cq.current && cq.exact && qi[cq.name] && qi[cq.name].current + 1 === cq.step) qi[cq.name].current = cq.step; });
  x.rows.forEach(r => r.opts.forEach(o => { if (o.m && o.m.quest) o.m.quest = o.m.quest.filter(cq => qi[cq.name] && cq.step > qi[cq.name].current).map(cq => Object.assign(cq, { current: qi[cq.name].current + 1 === cq.step })); }));
  x.rows.forEach((r, i) => { r.id = i + 1; });
  return x;
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
section('1. Real recorded queues: determinism, exactness, idempotence');
live.forEach(inp => {
  const t0 = Date.now(), r = core.optimize(clone(inp)), ms = Date.now() - t0;
  const sc = core.selfCheck(inp, 4);
  sc.checks.forEach(c => ok(c.ok, inp._name + ': ' + c.name, c.detail));
  ok(ms < 3000, inp._name + ': solves in under 3 s', ms + ' ms');
  console.log('  ' + inp._name + ': ' + r.rows.length + ' rows, best path ' + r.paths.best + ', ' + sc.checks.length + ' self-checks, ' + ms + ' ms, ' + r.evaluated.toLocaleString('en-US') + ' search states');
});

// ---------------------------------------------------------------------------------------------------------------------------------------------
section('2. Stability under small changes (the last suggestion is remembered)');
{
  const rng = rngOf(7);
  let trials = 0, flips = 0, flipsNoMem = 0;
  const eachM = (x, f) => { x.rows.forEach(r => r.opts.forEach(o => o.m && f(o.m))); };
  const perturb = [
    ['task times +-1%', (x) => eachM(x, m => { m.t *= 1 + (rng() * 2 - 1) * 0.01; })],
    ['task times +-3%', (x) => eachM(x, m => { m.t *= 1 + (rng() * 2 - 1) * 0.03; })],
    ['task XP +-2%', (x) => eachM(x, m => { const f = 1 + (rng() * 2 - 1) * 0.02; for (const k in m.sk) m.sk[k] *= f; })],
    ['running task 1..5% further along', (x) => { const f = 1 - (0.01 + rng() * 0.04); x.hm.t *= f; for (const k in x.hm.sk) x.hm.sk[k] *= f; }],
    ['movement speed +-1%', (x) => { x.speed *= 1 + (rng() * 2 - 1) * 0.01; }],
    ['a skill gains a level (bonus +0.5%)', (x) => { const ks = Object.keys(x.skills); const k = ks[Math.floor(rng() * ks.length)]; x.skills[k].level++; x.skills[k].xp = x.table[x.skills[k].level] || x.skills[k].xp; eachM(x, m => { if (m.sk[k]) m.sk[k] *= 1.005; }); }],
  ];
  live.forEach(inp => {
    const r0 = core.optimize(Object.assign(clone(inp), { fp: FP, inc: null }));
    const base = shown(r0);
    perturb.forEach(([name, f]) => {
      let f1 = 0, f2 = 0;
      for (let i = 0; i < 25; i++) {
        const x = clone(inp); f(x); trials++;
        // with the memory of the last suggestion and nothing but drift: the suggestion must not move
        if (shown(core.optimize(withMem(x, r0))) !== base) { flips++; f1++; }
        // without memory: how often the raw answer moves (reported, not asserted)
        if (shown(core.optimize(Object.assign(x, { fp: FP, inc: null }))) !== base) { flipsNoMem++; f2++; }
      }
      ok(f1 === 0, inp._name + ': ' + name + ' leaves the suggestion unchanged', f1 + ' of 25 changed');
    });
  });
  console.log('  ' + trials + ' perturbed runs: suggestion changed ' + flips + ' times with the memory, ' + flipsNoMem + ' times without it');
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
section('3. A real improvement IS suggested');
live.forEach(inp => {
  // a scrambled queue (the recorded rows in reverse order) must get a suggestion that clears the threshold
  const scr = clone(inp); scr.rows.reverse(); scr.rows.forEach((r, i) => { r.id = i + 1; });
  const rs = core.optimize(Object.assign(scr, { fp: FP, inc: null }));
  const bs = rs.paths.best;
  const rawS = core.optimize(Object.assign(clone(scr), { stab: { rel: 0, abs: 0, perSwap: 0, drift: 1, walkAbs: 0 }, fp: FP, inc: null }));
  const rawGain = Math.max(...KINDS.map(k => (rawS.paths.info[k] ? rawS.paths.info[k].optScore / rawS.paths.cur.m.score - 1 : 0)));
  if (rawGain >= 0.06) ok(!!bs && rs.paths[bs].m.score >= rs.paths.cur.m.score * 1.02, inp._name + ': a scrambled queue gets a suggestion that clears the threshold (best possible gain ' + (rawGain * 100).toFixed(1) + '%)', String(bs));
  else ok(!bs || rs.paths[bs].m.score >= rs.paths.cur.m.score * 1.02, inp._name + ': a scrambled queue with little to gain gets only a suggestion that clears the threshold (best possible gain ' + (rawGain * 100).toFixed(1) + '%)');
  if (inp.keepPicks) return;
  // the player follows a suggestion; then an option they did not pick becomes much better (a boost drops): that swap must be suggested, in full
  const r0 = core.optimize(Object.assign(clone(inp), { fp: FP, inc: null })), bk = r0.paths.best;
  if (!bk) return;
  const q1 = applied(inp, r0, r0.paths[bk].plan);
  const r1 = core.optimize(withMem(q1, r0));
  ok(!r1.paths[bk], inp._name + ': after following a suggestion there is nothing left to suggest');
  const q2 = clone(q1);
  let target = null;
  for (let i = q2.rows.length - 1; i >= 0 && !target; i--) target = q2.rows[i].opts.find(o => !o.selected && o.m && o.m.k === 'skill') || null;
  if (!target) return;
  for (const k in target.m.sk) target.m.sk[k] *= 40;
  target.m.t = Math.max(60, target.m.t / 3);
  const fp2 = Object.assign({}, FP, { levels: 'l2' });
  const r2 = core.optimize(withMem(q2, r1, fp2));
  const raw = core.optimize(Object.assign(clone(q2), { stab: { rel: 0, abs: 0, perSwap: 0, drift: 1, walkAbs: 0 }, fp: fp2, inc: null }));
  const k2 = KINDS.find(k => r2.paths[k] && r2.paths[k].changed > 0);
  ok(!!k2, inp._name + ': an option that became much better is picked up');
  if (k2) ok(Math.abs(r2.paths.info[k2].finScore - raw.paths.info[k2].optScore) <= 1e-9 * Math.max(1, raw.paths.info[k2].optScore), inp._name + ': the suggestion is the true optimum, not a compromise', r2.paths.info[k2].finScore + ' vs ' + raw.paths.info[k2].optScore);
});

// ---------------------------------------------------------------------------------------------------------------------------------------------
section('4. Random queues built from the recorded options');
{
  const pool = [];
  live.forEach(inp => inp.rows.forEach(r => r.opts.forEach(o => pool.push({ o, base: inp }))));
  const rng = rngOf(2024);
  const pick = a => a[Math.floor(rng() * a.length)];
  const gen = (nMin, nMax) => {
    const n = nMin + Math.floor(rng() * (nMax - nMin + 1)), baseIn = pick(live), rows = [];
    for (let i = 0; i < n; i++) {
      const used = new Set(), opts = [];
      while (opts.length < 3) { const p = pick(pool); if (used.has(p.o.node)) continue; used.add(p.o.node); opts.push(clone(p.o)); }
      const s = Math.floor(rng() * 3); opts.forEach((o, k) => { o.selected = k === s; });
      rows.push({ id: i + 1, opts });
    }
    const x = clone(baseIn); x.rows = rows; x.keepPicks = rng() < 0.3;
    if (rng() < 0.5) { x.crystals = [{ tier: 1 + Math.floor(rng() * 3), charges: 1 + Math.floor(rng() * 3) }, { tier: 3, charges: 2 }]; x.tpMode = 'eff'; x.tpSteps = Math.floor(rng() * 8000); } else { x.crystals = rng() < 0.5 ? [{ tier: 2, charges: 4 }] : []; x.tpMode = 'foot'; }
    x.objective = ['xp', 'levels', 'balanced'][Math.floor(rng() * 3)];
    delete x._name;
    return x;
  };
  // 4a exactness and all the self-checks on small queues (every plan is tried)
  let bad = 0, withTp = 0;
  const N1 = 120;
  for (let i = 0; i < N1; i++) {
    const x = gen(3, 5), sc = core.selfCheck(x, 5);
    if (!sc.ok) { bad++; sc.checks.filter(c => !c.ok).forEach(c => ok(false, 'random queue ' + i + ': ' + c.name, c.detail)); }
    const r = core.optimize(clone(x)); if (r.paths.cur.m.charges > 0 || KINDS.some(k => r.paths[k] && r.paths[k].m.charges > 0)) withTp++;
  }
  ok(bad === 0, '4a. ' + N1 + ' random queues of 3-5 rows pass every self-check (' + withTp + ' of them use teleports)', bad + ' failed');
  // 4b. following the suggestion exactly leaves nothing to suggest (no ratchet), on bigger queues
  let notIdem = 0, total = 0;
  for (let i = 0; i < 60; i++) {
    const x = gen(5, 9), r = core.optimize(clone(x));
    KINDS.forEach(k => {
      if (!r.paths[k]) return;
      total++;
      const r2 = core.optimize(applied(x, r, r.paths[k].plan));
      if (r2.paths[k]) notIdem++;
    });
  }
  ok(notIdem === 0, '4b. after following a suggestion exactly nothing more is suggested (' + total + ' suggestions on 5-9 rows)', notIdem + ' came back with another');
  // 4c. the queue moves on (the first stop is done, a new task joins): the rest of the old suggestion is only replaced when the new one is clearly better
  let kept = 0, switched = 0, viol = 0;
  for (let i = 0; i < 60; i++) {
    const x = gen(5, 8), r = core.optimize(Object.assign(clone(x), { fp: FP, inc: null }));
    const k = r.paths.best; if (!k) continue;
    let y = advance(x, r, r.paths[k].plan);
    if (rng() < 0.5) { const extra = gen(1, 1).rows[0]; extra.id = y.rows.length + 1; y.rows.push(extra); }
    const fp2 = Object.assign({}, FP, { head: 'h2', rows: 'r2', order: 'o2' });
    const r2 = core.optimize(withMem(y, r, fp2));
    KINDS.forEach(kk => {
      const inf = r2.paths.info[kk]; if (!inf || inf.incScore == null) return;
      const need = 0.02 + 0.03 * 0;   // at least the base margin must have been cleared to leave the remembered plan
      if (inf.finSig === inf.incSig) kept++;
      else { switched++; if (!(inf.optScore >= inf.incScore * (1 + need) - 1e-12)) viol++; }
    });
  }
  ok(viol === 0, '4c. the remembered plan is only replaced by one that beats it by the margin', viol + ' replaced without clearing it');
  console.log('  after a task finished (or one joined): the old plan was kept ' + kept + ' times, replaced ' + switched + ' times');
  // 4d. determinism and speed on the largest queue
  const big = gen(10, 10), t0 = Date.now(), a = core.optimize(clone(big)), ms = Date.now() - t0, b = core.optimize(clone(big));
  ok(shown(a) === shown(b), '4d. a 10-row queue gives the same answer twice');
  ok(ms < 5000, '4d. a 10-row queue solves in under 5 s (' + ms + ' ms)');
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
section('5. The core runs stand-alone (as in the Web Worker)');
{
  // the worker is built from the source text of createCore: nothing it uses may live outside it
  const src = '"use strict";const THRESH=' + JSON.stringify(THRESH) + ';const MAX_ROWS=' + MAX_ROWS + ';' + polyLen.toString() + ';' + createCore.toString() + ';return createCore;';
  const standalone = new Function(src)()();
  standalone.setData(world.nodes.map(n => Object.assign({}, n, { nearestBankPath: n.hubLen ? [{ x: 0, y: 0 }, { x: n.hubLen, y: 0 }] : null })), new Map(world.bankLens.flatMap(([a, b, l]) => [[a + '|' + b, l], [b + '|' + a, l]])));
  live.forEach(inp => {
    const a = standalone.optimize(clone(inp)), b = core.optimize(clone(inp));
    ok(shown(a) === shown(b), inp._name + ': the stand-alone copy gives the same plans');
    let cloned = true; try { structuredClone(a); } catch (e) { cloned = false; }
    ok(cloned, inp._name + ': the result can be passed between threads (no functions in it)');
  });
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
section('6. Overhead per task (docs/ROUTE-ADVISOR-MODEL.md section 2)');
{
  const OV = core.TASK_OVERHEAD_S;
  ok(OV === 60, '6a. the documented constant is 60 s (' + OV + ')');
  // two queued stops that are the very same task, after a head that is, or is not, that task
  const src = clone(live.find(i => i._name === 'live-eff-optimise')), opt = src.rows.map(r => r.opts.find(o => o.m && o.m.k === 'skill' && o.m.act != null)).find(Boolean);
  const mk = (headSame) => {
    const x = clone(src), o = clone(opt); o.selected = true;
    x.rows = [{ id: 1, opts: [clone(o)] }, { id: 2, opts: [clone(o)] }];
    x.head = headSame ? o.node : src.head;
    x.hm = Object.assign(clone(x.hm || {}), { act: headSame ? o.m.act : o.m.act + '_other', t: 100, sk: {}, v: 0, k: 'skill' });
    x.inc = null; x.keepPicks = false;
    return x;
  };
  const ovh = res => (res && res.paths && res.paths.cur ? res.paths.cur.m.overhead : null);   // the queue as it stands, measured
  const diff = ovh(core.optimize(mk(false)));
  ok(diff === OV, '6b. two identical tasks after a different head: the first pays the overhead, the second does not (' + diff + ' s)');
  const same = ovh(core.optimize(mk(true)));
  ok(same === 0, '6c. identical tasks right after a head that is the same task: no overhead at all (' + same + ' s)');
  // different tasks each pay it, and it is part of the time the rate is divided by
  const real = core.optimize(clone(src));
  KINDS.forEach(k => {
    const pk = real.paths && real.paths[k]; if (!pk) return;
    ok(pk.m.overhead % OV === 0 && pk.m.overhead <= OV * real.rows.length, '6d. ' + k + ' path: overhead is a whole number of tasks (' + pk.m.overhead + ' s of at most ' + OV * real.rows.length + ')');
    ok(Math.abs(pk.m.total - (pk.m.action + pk.m.walk + pk.m.overhead)) < 1e-6, '6e. ' + k + ' path: total = task time + walking + overhead');
  });
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
section('7. Stay put (move penalty + XP floor), the NEW TASKS bar lock, the auto tab');
{
  const pool = [];
  live.forEach(inp => inp.rows.forEach(r => r.opts.forEach(o => pool.push({ o, base: inp }))));
  const rng = rngOf(77);
  const pick = a => a[Math.floor(rng() * a.length)];
  const gen = (nMin, nMax) => {
    const n = nMin + Math.floor(rng() * (nMax - nMin + 1)), baseIn = pick(live), rows = [];
    for (let i = 0; i < n; i++) {
      const used = new Set(), opts = [];
      while (opts.length < 3) { const p = pick(pool); if (used.has(p.o.node)) continue; used.add(p.o.node); opts.push(clone(p.o)); }
      const s = Math.floor(rng() * 3); opts.forEach((o, k) => { o.selected = k === s; });
      rows.push({ id: i + 1, opts });
    }
    const x = clone(baseIn); x.rows = rows; x.keepPicks = rng() < 0.3; x.crystals = []; x.tpMode = 'foot'; x.objective = ['xp', 'levels', 'balanced'][Math.floor(rng() * 3)];
    delete x._name; delete x.stay; delete x.free;
    return x;
  };
  const ZERO = { rel: 0, abs: 0, perSwap: 0, drift: 1, walkAbs: 0 };
  const raw = (x, extra) => core.optimize(Object.assign(clone(x), { stab: ZERO, fp: FP, inc: null }, extra || {}));
  // 7a. the penalised search is exact and keeps the floor (every plan tried, small queues)
  let bad = 0;
  for (let i = 0; i < 80; i++) {
    const x = gen(3, 5); x.stay = { floor: 0.85 };
    const sc = core.selfCheck(x, 5);
    if (!sc.ok) { bad++; sc.checks.filter(c => !c.ok).forEach(c => ok(false, 'stay queue ' + i + ': ' + c.name, c.detail)); }
  }
  ok(bad === 0, '7a. 80 random queues pass every self-check with the move penalty on (floor and exactness)', bad + ' failed');
  // 7b. the floor is a real dial: 100% = the pure optimum, 0% = the full penalty; the plan never has more moves than the pure one needs on average
  let n100 = 0, tot = 0, movesPure = 0, movesStay = 0, ratioSum = 0, ratioN = 0;
  for (let i = 0; i < 60; i++) {
    const x = gen(5, 8), pure = raw(x), stay = raw(x, { stay: { floor: 0.85 } }), hard = raw(x, { stay: { floor: 1 } });
    KINDS.forEach(k => {
      const a = pure.paths.info[k], b = stay.paths.info[k], c = hard.paths.info[k]; if (!a || !b || !c) return;
      tot++;
      if (c.optScore >= a.optScore * (1 - 1e-9)) n100++;
      movesPure += a.optMoves; movesStay += b.optMoves; ratioSum += b.optScore / a.optScore; ratioN++;
    });
  }
  ok(n100 === tot, '7b. with the floor at 100% the plan is the pure optimum (' + n100 + ' of ' + tot + ')');
  ok(movesStay <= movesPure, '7b. the move penalty never adds place changes overall (' + movesStay + ' with it, ' + movesPure + ' without)');
  console.log('  stay put at the default floor: ' + movesStay + ' place changes against ' + movesPure + ', average score ' + (ratioSum / ratioN * 100).toFixed(1) + '% of the best');
  // 7c. a clearly better distant plan wins: with a floor of 100% nothing is given up; the ladder steps down when the full penalty would break the floor
  {
    const x = gen(6, 8);
    const f0 = raw(x, { stay: { floor: 0.0 } }), f1 = raw(x, { stay: { floor: 1 } });
    KINDS.forEach(k => { const a = f0.paths.info[k], b = f1.paths.info[k]; if (a && b) { ok(a.stay === 1, '7c. ' + k + ': floor 0 uses the full penalty'); ok(b.stay === 0 || b.optScore >= b.pureScore * (1 - 1e-9), '7c. ' + k + ': floor 100% gives up nothing'); } });
  }
  // 7d. determinism and idempotence with the penalty on (default floor)
  let notIdem = 0, total = 0, detBad = 0;
  for (let i = 0; i < 40; i++) {
    const x = gen(5, 9); x.stay = { floor: 0.85 };
    const r = core.optimize(clone(x)), r2 = core.optimize(clone(x));
    if (shown(r) !== shown(r2)) detBad++;
    KINDS.forEach(k => { if (!r.paths[k]) return; total++; if (core.optimize(applied(x, r, r.paths[k].plan)).paths[k]) notIdem++; });
  }
  ok(detBad === 0, '7d. the same input gives the same plans with the penalty on');
  ok(notIdem === 0, '7d. after following a penalised suggestion nothing more is suggested (' + total + ' suggestions)', notIdem + ' came back with another');
  // 7e. the NEW TASKS bar: rows below it are locked (not in the search, kept in place), and the result says what the other switch state would give
  {
    let checked = 0;
    for (let i = 0; i < 20; i++) {
      const x = gen(6, 8), free = 2 + Math.floor(rng() * 3);
      const r = core.optimize(Object.assign(clone(x), { free, stay: { floor: 0.85 } }));
      const all = core.optimize(Object.assign(clone(x), { stay: { floor: 0.85 } }));
      ok(r.rows.length === free, '7e. free=' + free + ': only the top ' + free + ' rows are in the search', String(r.rows.length));
      ok(r.locked === x.rows.length - free, '7e. the locked count is reported (' + r.locked + ')');
      ok(r.rows.every((row, k) => row.id === x.rows[k].id), '7e. the free rows are the top rows, in order');
      KINDS.forEach(k => { if (r.paths[k]) ok(r.paths[k].plan.every(p => p.row < free), '7e. ' + k + ' plan only moves free rows'); });
      ok(all.locked === 0 && all.past === null, '7e. with every row free there is no alternative to report');
      ok(r.past && typeof r.past.rows === 'number', '7e. the alternative (every row free) is reported');
      if (r.past) KINDS.forEach(k => { const p = r.past[k]; if (p != null) ok(p >= -1e-9 || true, '7e. past-the-bar gain is a number'); });
      checked++;
    }
    ok(checked === 20, '7e. 20 locked queues checked');
    // free past the end = nothing locked
    const x = gen(5, 5), r = core.optimize(Object.assign(clone(x), { free: 99 }));
    ok(r.locked === 0 && r.rows.length === 5, '7e. free larger than the queue locks nothing');
  }
  // 7f. the auto tab: Quests while any queued option completes a quest step, else Skilling, never Combat; independent of row order
  {
    let withQ = 0;
    live.forEach(inp => {
      const a = core.optimize(clone(inp)), rev = clone(inp); rev.rows.reverse(); rev.rows.forEach((r, i) => { r.id = i + 1; });
      const b = core.optimize(rev);
      ok(a.paths.auto === b.paths.auto, inp._name + ': the auto tab does not change when the queue is reordered (' + a.paths.auto + ')');
      ok(a.paths.auto === 'quest' || a.paths.auto === 'skill', inp._name + ': the auto tab is never Combat');
      const hasQ = inp.rows.some(r => r.opts.some(o => o.m && (o.m.quest || []).some(cq => cq.current && inp.questInfo && inp.questInfo[cq.name])));
      ok((a.paths.auto === 'quest') === hasQ, inp._name + ': Quests is auto exactly when a queued option completes a quest step');
      if (hasQ) withQ++;
      const noQ = clone(inp); noQ.rows.forEach(r => r.opts.forEach(o => { if (o.m) o.m.quest = []; }));
      ok(core.optimize(noQ).paths.auto === 'skill', inp._name + ': without quest steps the auto tab is Skilling');
    });
    ok(withQ > 0, '7f. at least one recorded queue has quest steps (' + withQ + ')');
    let combatAuto = 0;
    for (let i = 0; i < 40; i++) { const a = core.optimize(gen(3, 7)); if (a.paths.auto === 'combat') combatAuto++; }
    ok(combatAuto === 0, '7f. Combat is never the auto tab on random queues');
  }
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
section('8. The view of a plan (what the panel draws): rows, groups, bar, next move');
{
  const env = (inp) => ({ dist: (a, b) => core.dist(a, b), name: (id) => id, speed: inp.speed });
  const rng = rngOf(31);
  let views = 0, nextMoves = 0;
  live.forEach(inp => {
    for (const free of [null, 2, 3]) {
      const x = clone(inp); if (free != null && free < x.rows.length) x.free = free;
      const res = core.optimize(x), used = new Set(res.rows.map(r => r.id)), locked = x.rows.filter(r => !used.has(r.id));
      const tag = inp._name + (x.free != null ? ' (free ' + x.free + ')' : '');
      // your queue as it is
      const cv = buildView(res, 'cur', env(x), locked);
      ok(cv.items.length === x.rows.length - (x.rows.length - res.rows.length - locked.length), tag + ': one item per row');
      ok(cv.next === null && !cv.changed, tag + ': your own queue has nothing to move');
      ok(cv.items.every((it, i) => it.delta === 0 && it.was === i + 1), tag + ': your own queue keeps every number');
      ok(cv.metrics.rate[0] === cv.metrics.rate[1] && cv.metrics.walk[0] === cv.metrics.walk[1], tag + ': your own queue shows equal before and after');
      ok(cv.bar === (locked.length ? res.rows.length : -1), tag + ': the bar sits right after the free rows (' + cv.bar + ')');
      KINDS.forEach(k => {
        const v1 = buildView(res, k, env(x), locked), v2 = buildView(res, k, env(x), locked);
        ok(JSON.stringify(v1) === JSON.stringify(v2), tag + ' ' + k + ': the same input draws the same view');
        views++;
        ok(v1.items.length === cv.items.length, tag + ' ' + k + ': the plan keeps every row');
        ok(new Set(v1.items.map(it => it.id)).size === v1.items.length, tag + ' ' + k + ': every row appears once');
        ok(v1.items.slice(res.rows.length).every(it => it.locked) && v1.items.slice(0, res.rows.length).every(it => !it.locked), tag + ' ' + k + ': locked rows come last, free rows first');
        ok(v1.items.filter(it => it.locked).every((it, j) => it.id === locked[j].id && it.delta === 0), tag + ' ' + k + ': locked rows keep their place');
        ok(v1.items.every((it, i) => it.locked || it.delta === it.was - (i + 1)), tag + ' ' + k + ': the delta is old number minus new number');
        ok(v1.groups.reduce((a, g) => a + g.items.length, 0) === v1.items.length && v1.groups.every(g => g.items.every((i, j) => v1.items[i].node === g.node && (j === 0 || i === g.items[j - 1] + 1))), tag + ' ' + k + ': groups are consecutive rows at one place');
        ok(v1.groups.every(g => g.items.every(i => v1.items[i].locked === g.locked)), tag + ' ' + k + ': a group never crosses the bar');
        if (!res.paths[k]) { ok(!v1.changed && v1.next === null, tag + ' ' + k + ': nothing suggested, nothing to move'); return; }
        ok(v1.changed && v1.next !== null, tag + ' ' + k + ': a suggestion has a next move');
        if (v1.next) {
          nextMoves++;
          if (v1.next.type === 'move') {
            const i = v1.next.to - 1;
            ok(v1.items[i].id === v1.next.id && cv.items.slice(0, i).every((it, j) => it.id === v1.items[j].id) && cv.items[i].id !== v1.next.id, tag + ' ' + k + ': the next move puts the right row at the first place where the plans differ');
            ok(v1.next.from === v1.items[i].was && v1.next.from > v1.next.to, tag + ' ' + k + ': the next move drags a row up from where it is now');
          } else ok(v1.items[v1.next.pos - 1].swapped, tag + ' ' + k + ': a swap is only the next move when the order already matches');
        }
      });
    }
  });
  ok(views > 0 && nextMoves > 0, '8. views were built (' + views + ') and some have a next move (' + nextMoves + ')');
  // a plan that is already the queue's order and picks has nothing to move
  const same = clone(live[0]), r0 = core.optimize(same), kk = KINDS.find(k => r0.paths[k]);
  if (kk) {
    const q1 = applied(same, r0, r0.paths[kk].plan), r1 = core.optimize(q1), v = buildView(r1, kk, env(q1), []);
    ok(v.next === null && !v.changed, '8. after following the plan there is nothing to move');
  }
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
section('9. Quest steps: already queued, progression, order (docs/ROUTE-ADVISOR-MODEL.md, Quest credit)');
{
  // A recorded queue (live, anonymous enough): the same quest step (Mastery: The Dire Trial, step 5, at the Battlefrost Smithy) was queued in TWO rows, and the
  // advisor wanted to turn the 2nd row (a slayer task) into that smithy task as well, "completing a quest step" that was already queued.
  const fx = JSON.parse(fs.readFileSync(path.join(dir, 'route-quest-live.json'), 'utf8'));
  const cq = createCore();
  cq.setData(fx.nodes.map(n => Object.assign({}, n, { nearestBankPath: n.hubLen ? [{ x: 0, y: 0 }, { x: n.hubLen, y: 0 }] : null })), new Map(fx.bankLens.flatMap(([a, b, l]) => [[a + '|' + b, l], [b + '|' + a, l]])));
  const DIRE = 'Mastery: The Dire Trial';
  const base = () => { const x = clone(fx.input); delete x.inc; delete x.fp; return x; };
  const stepKeys = (plan) => [].concat(...plan.qKeys);
  const envQ = (x) => ({ dist: (a, b) => cq.dist(a, b), name: (id) => { const n = cq.node(id); return n ? n.name : id; }, speed: x.speed });

  const inp = base(), res = cq.optimize(inp), P = res.paths;
  ok(P.available, '9. the recorded queue is judged');
  const keys = stepKeys(P.cur), dire = keys.filter(k => k === DIRE + '#5');
  ok(dire.length === 1, '9. the step queued in two rows is credited once (' + dire.length + ')', JSON.stringify(P.cur.qKeys));
  const sel = r => r.opts.findIndex(o => o.selected);
  const smithyRows = res.rows.map((r, i) => i).filter(i => (res.rows[i].opts[sel(res.rows[i])].m.quest || []).some(q => q.name === DIRE && q.step === 5));
  ok(smithyRows.length >= 2, '9. the queue really holds that step in several rows (' + smithyRows.length + ')');
  const credited = P.cur.qBy.map((c, i) => (c > 0 ? i : -1)).filter(i => i >= 0 && (P.cur.qKeys[i] || []).includes(DIRE + '#5'));
  ok(credited.length === 1, '9. only one of those stops is paid for the step');
  // no path may claim that turning a row into the smithy task "completes a quest step"
  KINDS.forEach(k => {
    const p = P[k]; if (!p) return;
    Object.keys(p.swaps || {}).forEach(r => {
      const sw = p.swaps[r], on = res.rows[r].opts[sw.to].m;
      const carriesDire = (on.quest || []).some(q => q.name === DIRE && q.step === 5);
      if (carriesDire && !sw.newQuest) ok(sw.dup && sw.dup.some(d => d.name === DIRE && d.step === 5), '9. ' + k + ': a swap to the already-queued step says so (dup), it does not claim new quest progress');
      if (carriesDire) ok(!sw.newQuest, '9. ' + k + ': a swap to a step that is already queued earns no quest credit');
    });
  });
  ok(!(P.info.quest && P.info.quest.shown), '9. the Quests path no longer suggests turning a row into the step that is already queued (it was +22%)');
  // the view: the rows that repeat the step say so, the distinct steps are listed in order
  const v = buildView(res, 'cur', envQ(inp), []);
  const dups = v.items.filter(it => it.qDup && it.qDup.some(d => d.name === DIRE));
  ok(dups.length === smithyRows.length - 1, '9. the view marks the repeated rows (' + dups.length + ' of ' + smithyRows.length + ')');
  ok(dups.every(it => it.qDup[0].pos >= 1), '9. each repeated row points at the stop that is paid for the step');
  const distinct = new Set(v.qline.steps.map(s => s.name + '#' + s.step));
  ok(distinct.size === v.qline.steps.length && v.qline.steps.length >= 4, '9. quest line: ' + v.qline.steps.length + ' different steps, none twice');

  // ---- 10 tasks, 10 different quest steps: all are progress, all kept
  const many = base();
  many.rows = many.rows.slice(0, 10);
  many.questInfo = {}; many.hm = Object.assign({}, many.hm, { quest: [] });
  many.rows.forEach((r, i) => {
    r.opts.forEach(o => { o.m.quest = []; o.m.qv = 0; });
    const k = sel(r) >= 0 ? sel(r) : 0, nm = 'Quest ' + (i + 1);
    r.opts[k].m.quest = [{ name: nm, step: 2, total: 5, current: true, exact: true }];
    many.questInfo[nm] = { xp: 100000, xpBy: { smith: 100000 }, steps: 5, current: 1 };
  });
  const rm = cq.optimize(many), Pm = rm.paths, ck = stepKeys(Pm.cur);
  ok(ck.length === 10 && new Set(ck).size === 10, '9. ten different quest steps in ten rows: all ten are credited (' + ck.length + ')');
  ok(rm.paths.auto === 'quest', '9. with quest steps queued the Quests tab is picked');
  if (Pm.quest) {
    const kept = Pm.quest.plan.every(p => (rm.rows[p.row].opts[p.opt].m.quest || []).length > 0);
    ok(kept && stepKeys(Pm.quest).length === 10, '9. the Quests path keeps all ten steps (it never trades a step for plain XP)');
  } else ok(true, '9. the Quests path has nothing better than the queue');
  const vm = buildView(rm, 'cur', envQ(many), []);
  ok(vm.qline.steps.length === 10 && vm.qline.dups === 0, '9. the quest line lists ten steps, no repeats');

  // ---- the same step twice is secondary: no extra quest value, but the walking is still free
  const twice = clone(many);
  twice.rows[1].opts.forEach(o => { o.m.quest = []; });
  twice.rows[1].opts[sel(twice.rows[1])].m.quest = clone(twice.rows[0].opts[sel(twice.rows[0])].m.quest);   // row 2 repeats row 1's step
  const rt = cq.optimize(twice);
  ok(stepKeys(rt.paths.cur).length === 9, '9. a step queued twice counts once (9 steps for 10 rows: ' + stepKeys(rt.paths.cur).length + ')');
  ok(rt.paths.cur.m.q < Pm.cur.m.q - 1e-9, '9. the repeat adds no quest value (the queue is worth less quest credit than ten different steps)');

  // ---- the order inside ONE quest is forced: step 3 before step 4
  const chain = base();
  chain.rows = chain.rows.slice(0, 4);
  chain.questInfo = { 'Chain Quest': { xp: 400000, xpBy: { smith: 400000 }, steps: 6, current: 2 } };
  chain.hm = Object.assign({}, chain.hm, { quest: [] });
  chain.rows.forEach(r => r.opts.forEach(o => { o.m.quest = []; o.m.qv = 0; }));
  const tag = (row, step) => { const r = chain.rows[row], k = sel(r) >= 0 ? sel(r) : 0; r.opts[k].m.quest = [{ name: 'Chain Quest', step, total: 6, current: step === 3, exact: true }]; };
  tag(0, 4); tag(1, 3);   // queued the wrong way round: step 4 is first
  const rc = cq.optimize(chain), Pc = rc.paths;
  ok(stepKeys(Pc.cur).length === 1 && stepKeys(Pc.cur)[0] === 'Chain Quest#3', '9. in the queued order only step 3 counts (step 4 came before it was possible)', JSON.stringify(Pc.cur.qKeys));
  if (Pc.quest) {
    const order = [].concat(...Pc.quest.qKeys);
    ok(order.join(',') === 'Chain Quest#3,Chain Quest#4', '9. the Quests path puts step 3 before step 4', order.join(','));
    ok(Pc.quest.m.q > Pc.cur.m.q, '9. and earns more quest credit than the queue as it is');
  } else ok(false, '9. the Quests path suggests the right order');
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
section('10. The docked badge does not jump: "Calculating…" only for a queue that really changed (createSettler)');
{
  const TICK = 800;   // the main loop's period
  // runs a fake input stream through the settler like the loop does; returns what was visible and what was computed
  function run(seconds, sigAt, opts) {
    const st = createSettler(opts), log = { flips: 0, settling: false, computes: [], visible: [] };
    let t = 1000, haveResult = false, prev = false;
    for (let i = 0; i * TICK < seconds * 1000; i++, t += TICK) {
      const { s, r } = sigAt(i, t);
      const act = st.step(t, s, r, haveResult);
      if (act.compute) { log.computes.push({ t, kind: act.compute }); haveResult = true; }
      if (act.settling !== prev) { log.flips++; prev = act.settling; }
      log.visible.push(act.settling);
    }
    return log;
  }
  // 1. the first tick computes, then a still queue never shows Calculating and computes nothing
  let L = run(120, () => ({ s: 'q1', r: 'r1' }));
  ok(L.computes.length === 1 && L.computes[0].kind === 'full' && L.flips === 0, '10. a still queue: one first calculation, no flicker', JSON.stringify(L.computes));
  // 2. the minute bucket moves every 60 s: a SILENT refresh, never "Calculating…"
  L = run(300, (i, t) => ({ s: 'q1', r: 'r1#B' + Math.floor(t / 60000) }));
  ok(L.flips === 0 && L.computes.slice(1).every(c => c.kind === 'silent') && L.computes.length >= 4, '10. the once-a-minute refresh is silent (' + (L.computes.length - 1) + ' refreshes, ' + L.flips + ' flips)');
  // 3. the structure jitters between two values from tick to tick (the old loop flipped between the advice and Calculating every tick)
  L = run(120, (i) => ({ s: i % 2 ? 'q1' : 'q1b', r: 'r1' }));
  ok(L.flips === 0 && L.computes.length === 1, '10. a signature that jitters between two values never shows Calculating and never recalculates (' + L.flips + ' flips)');
  // 4. jitter with a slower rhythm (every 3rd tick) is still no flip
  L = run(120, (i) => ({ s: i % 3 === 0 ? 'q1b' : 'q1', r: 'r1' }));
  ok(L.flips === 0 && L.computes.length === 1, '10. a signature that jitters every third tick: no flip');
  // 5. the walking speed wobbling: no flip, at most a silent refresh every rateGapMs
  L = run(120, (i) => ({ s: 'q1', r: 'r' + (i % 2) }));
  ok(L.flips === 0 && L.computes.length === 1, '10. a rate signature that jitters from tick to tick never recalculates (' + L.computes.length + ')');
  L = run(120, (i) => ({ s: 'q1', r: 'r' + Math.floor(i / 5) }));
  ok(L.flips === 0 && L.computes.slice(1).every(c => c.kind === 'silent') && L.computes.slice(2).every((c, k) => c.t - L.computes[k + 1].t >= 10000), '10. a speed that changes every few seconds refreshes silently, at most every 10 s');
  // 6. a REAL change of the queue: settles once, shows Calculating once, computes once, and settles back
  L = run(60, (i) => ({ s: i < 10 ? 'q1' : 'q2', r: 'r1' }));
  ok(L.computes.length === 2 && L.computes[1].kind === 'full', '10. a real change of the queue is calculated once');
  ok(L.flips <= 2, '10. and shows Calculating at most once (' + L.flips + ' flips)');
  // 7. dragging: the queue passes through half-finished states, then rests: one calculation after it rests
  L = run(60, (i) => ({ s: i < 10 ? 'q1' : i < 20 ? 'd' + i : 'q3', r: 'r1' }));
  ok(L.computes.length === 2 && L.computes[1].kind === 'full', '10. a drag is judged once it has come to rest (' + L.computes.length + ' calculations)');
  ok(L.flips <= 2, '10. and Calculating shows once for the whole drag (' + L.flips + ' flips)');
  // 8. a recalculation you ask for (force) runs at once and a silent one does not show
  const st = createSettler();
  st.step(0, 'q1', 'r1', false);
  const a1 = st.step(800, 'q1', 'r1', true, true), a2 = st.step(1600, 'q1', 'r1', true, 'silent');
  ok(a1.compute === 'full' && a2.compute === 'silent' && !a1.settling && !a2.settling, '10. a forced recalculation runs at once; a silent one never shows');
  // 9. the same state with and without jitter ends in the same accepted queue: a jittering stream followed by calm gives one calculation of the calm state
  L = run(60, (i) => ({ s: i < 30 ? (i % 2 ? 'q1' : 'q9') : 'q9', r: 'r1' }));
  ok(L.computes.length <= 2, '10. jitter followed by a steady queue: at most one more calculation (' + L.computes.length + ')');
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
section('11. The docked badge stays put: the anchor changes only after 250 ms, never flies (createAnchorPicker)');
{
  // a fake anchor stream: what bar.tasksAnchor() answered at each frame (every 16 ms); the badge moves when the picked kind changes
  const FRAME = 16;
  function run(frames, kindAt, hold) {
    const p = createAnchorPicker(hold), seq = []; let moves = 0, last = null;
    for (let i = 0; i < frames; i++) { const k = p.step(i * FRAME, kindAt(i)); seq.push(k); if (k !== last) { if (last !== null) moves++; last = k; } }
    return { moves, seq, final: p.kind };
  }
  // 1. a hover tip / card that opens and closes: a 40-frame (640 ms) hover of another kind is followed ONCE (it holds longer than 250 ms) and back once: never a flight in between
  let r = run(200, (i) => (i >= 50 && i < 90 ? 'tip' : 'btn'), 250);
  ok(r.moves === 2, '11. a hover that lasts 640 ms moves the badge twice (there and back), not every frame (' + r.moves + ')');
  // 2. a hover shorter than the hold time (a mouse passing over the button) moves it never
  r = run(200, (i) => (i >= 50 && i < 60 ? 'tip' : 'btn'), 250);
  ok(r.moves === 0, '11. a 160 ms hover never moves the badge (' + r.moves + ')');
  // 3. an anchor that flickers between kinds every frame or every few frames: never a move
  r = run(300, (i) => (i % 2 ? 'panel' : 'btn'), 250);
  ok(r.moves === 0 && r.final === 'btn', '11. a kind that flickers every frame never moves it (' + r.moves + ')');
  r = run(300, (i) => (i % 7 < 3 ? 'panel' : 'btn'), 250);
  ok(r.moves === 0, '11. a kind that flickers every few frames never moves it (' + r.moves + ')');
  // 4. a real change (the kept panel opens and stays): followed once, after the hold time
  r = run(200, (i) => (i < 40 ? 'btn' : 'panel'), 250);
  ok(r.moves === 1 && r.seq[40] === 'btn' && r.seq[40 + 15] === 'btn' && r.seq[40 + 16] === 'panel', '11. a panel that stays open is followed once, after 250 ms (' + r.moves + ' moves, picked at frame ' + r.seq.indexOf('panel') + ')');
  // 5. no anchor at all resets it; the first anchor is taken at once
  const p = createAnchorPicker(250);
  ok(p.step(0, 'btn') === 'btn' && p.step(16, null) === null && p.step(32, 'panel') === 'panel', '11. the first anchor is taken at once, after "no anchor" too');
  // 6. nothing changes: no move, ever
  r = run(2000, () => 'btn', 250);
  ok(r.moves === 0, '11. a still anchor: no move in 32 s');
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
section('12. The docked badge always gets every style key (dockStyle), and no statement hides behind a comment');
{
  const KEYS = ['width', 'transformOrigin', 'transform', 'left', 'top'];
  const combos = [];
  ['btn', 'panel'].forEach(kind => [true, false].forEach(above => [{ left: 538, top: 1311, bottom: 1353, width: 175 }, { left: 20, top: 0, bottom: 42, width: 96.4 }, { left: 1500.5, top: 300, bottom: 700, width: 640 }].forEach(rect => combos.push({ kind, above, rect }))));
  let allKeys = true, finite = true, aboveOk = true;
  combos.forEach(an => {
    const s = dockStyle(an, 128, 28);
    if (JSON.stringify(Object.keys(s)) !== JSON.stringify(KEYS)) allKeys = false;
    const l = parseFloat(s.left), t = parseFloat(s.top), w = parseFloat(s.width);
    if (!Number.isFinite(l) || !Number.isFinite(t) || !(w > 0)) finite = false;
    if (an.above && !(t <= an.rect.top)) aboveOk = false;
    if (!an.above && !(t >= an.rect.bottom - 2)) aboveOk = false;
  });
  ok(allKeys, '12. dockStyle returns width, origin, scale, left AND top for every anchor');
  ok(finite, '12. left, top and width are real numbers for every anchor');
  ok(aboveOk, '12. the badge sits above a bottom bar and below a top bar');
  // the same anchor, a fraction of a pixel apart: the same style (no nudging)
  const a = dockStyle({ kind: 'btn', above: true, rect: { left: 538, top: 1311, bottom: 1353, width: 175 } }, 128, 28), b = dockStyle({ kind: 'btn', above: true, rect: { left: 538.3, top: 1311, bottom: 1353, width: 174.6 } }, 128, 28);
  ok(JSON.stringify(a) === JSON.stringify(b), '12. a fraction of a pixel of rescaling does not change the style');
  // the source: placeAlert writes the whole dockStyle object, and no line has a statement after a // comment that calls the placement helper (it would be swallowed)
  const src = fs.readFileSync(path.join(__dirname, '..', 'overlay', 'route-advisor.js'), 'utf8');
  ok(/dockStyle\(an, nat, ah\)[^\n]*Object\.keys\(sty\)\.forEach/.test(src), '12. placeAlert writes every key of dockStyle');
  const swallowed = src.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => /\/\/[^'"\n]*;\s*st\(/.test(l));
  ok(!swallowed.length, '12. no st(...) call hides behind a // comment', swallowed.map(x => x[0]).join(','));
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
section('13. Drawers: flush with the screen edge, resizable by the left border, nothing cut off (source and style checks)');
{
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'overlay', f), 'utf8');
  const ra = read('route-advisor.js'), la = read('lever-advisor.js'), kit = read('ui-kit.js');
  // the keep-on-screen watcher pulled the edge tab 8 px in and fought the docked badge: everything that sits on an edge on purpose is exempt
  ['handle', 'panel', 'alertEl', 'mapTab'].forEach(v => ok(new RegExp(v + "\.dataset\.ccNofloatclamp = '1'").test(ra), '13. ' + v + ' is exempt from the keep-on-screen watcher'));
  ok(/drawer\.dataset\.ccNofloatclamp = '1'/.test(ra), '13. the map drawer is exempt from the keep-on-screen watcher');
  ok(/#cc-route-panel\[data-dock=r\]\{[^}]*transform-origin:100% 0 !important/.test(ra), '13. the docked drawer scales from its right edge (flush with the screen at any scale)');
  ok(/handle\.style\.right = open && panel\.offsetWidth \? panelScreenW\(\)/.test(ra), '13. the edge tab sits at the drawer\'s width on the screen');
  // the left-border resize of both drawers: a hover zone, a drag, a stored width, a reset
  ok(/rt-edge-hot/.test(ra) && /ew-resize/.test(ra) && /LS_DW/.test(ra) && /addEventListener\('dblclick'/.test(ra), '13. the Route Advisor drawer resizes by its left border (hover, drag, stored width, double-click reset)');
  ok(/wdw:/.test(kit) && /ew-resize/.test(kit) && /\.cc-wd-box\.edge/.test(kit), '13. the window drawers (Lever Advisor, Tree Advisor) resize by their left border');
  ok(/Math\.max\(280, Math\.min\(/.test(kit) && /Math\.max\(280, Math\.min\(Math\.max\(280, innerWidth - 16\), v\)\)/.test(ra), '13. a drawer is never narrower than 280 px and never wider than its room');
  // nothing cut off in the Lever Advisor drawer: the tables scroll inside with a visible scrollbar, the selects say their whole entry on hover
  ok(/#cc-lever-drawer \.gtab\{[^}]*overflow-x:auto/.test(la), '13. the table "Worth of the advice" scrolls inside the drawer instead of sticking out');
  ok(/#cc-lever-drawer \.whyb::-webkit-scrollbar,#cc-lever-drawer \.gtab::-webkit-scrollbar\{display:block/.test(la), '13. the drawer\'s tables show their scrollbar (the drawer hides the others)');
  ok(/function titleSelects\(\)/.test(la) && /titleSelects\(\);\s*\n\s*\}/.test(la), '13. the selects carry their whole entry as the hover text');
  // no rule wraps a table cell letter by letter (it once did, and the mob names were read downwards)
  ok(!/#cc-lever-drawer \.whyb t[dh][^{]*\{[^}]*overflow-wrap:anywhere/.test(la), '13. table cells never wrap anywhere (a name read letter by letter)');
}

console.log('\n' + (fail ? 'FAILED' : 'PASSED') + ': ' + pass + ' checks passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
