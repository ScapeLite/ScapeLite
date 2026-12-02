// ScapeLite Reroll Advice: is a reroll token worth spending on a queued row?
// DISPLAY AND ADVICE ONLY. This file never presses Reroll, never picks an option, never clicks or dispatches an event, and changes nothing in the game. It reads the queue
// (through the Route Advisor's last input) and the game's own roll odds (Game Data Bridge: rollModel, hypo), and says in words what a reroll would be worth. The player
// decides, with the game's own Reroll button.
//
// The model (docs/ROUTE-ADVISOR-MODEL.md, section 12):
//   * A queue row offers 3 options and the player takes the best one. A reroll throws the row away and rolls 3 new ones (cost: 5 credits on the skilling lane, 10 on the slay lane).
//   * Every option is valued the way the Route Advisor values it: surplus  s = v - R * (t + overhead + walk)  where v is the weighted levels it pays, t its task time, and R the
//     rate (levels per second) the plan reaches. s > 0: the task is faster than the plan's average, s < 0: it drags the plan down. (A plan's rate V/T is best when every task
//     has s >= 0, so s is the right yardstick for "is this task worth its time".)
//   * What a new row could be: every (skill, activity) the game can roll, weighted by the game's own odds, at 5 quantities between half and one and a half times its base (uniform,
//     measured: docs/ROLL-MODEL-CALIBRATION.md), with the lucky chance as a second branch. Three options are drawn; the row's value is the best usable one. The share of rows that
//     have 0, 1, 2 or 3 slay options comes from the player's own Task Option Log (1246 rows: 4% / 82% / 9% / 4%) blended with the live queue.
//   * The gain of a reroll for a row worth s is E[max(new row, s)] - s. It is shown as minutes of play at the plan's rate and as XP.
//   * The price of a credit: credits are only ever spent on rerolls. A budget per hour = what you earn (1 per skilling task) + your stock spread over DRAW_H hours. A row gets
//     b = budget / rows per hour credits. A policy "reroll until the row is above its q-quantile" costs b = c * q / (1 - q) per row on average (c = price of one reroll), so
//     q = b / (b + c). That quantile is the line: a row below it is worth rerolling. With no stock the line is low (only the worst rows), with a big stock it is high.
//   Verdict: Reroll (the row is below that line and a reroll gains at least a minute of play), Marginal (just above the line, or too small a gain), Keep. A row that holds
//   a quest step you need is always Keep.
(function () {
  'use strict';
  const NS = '__ccRerollAdvice';
  if (typeof window !== 'undefined') { try { window[NS] && window[NS].teardown && window[NS].teardown(); } catch (e) { /* old copy gone */ } }

  //#core-begin
  const QMUL = [0.6, 0.8, 1, 1.2, 1.4];             // the middles of five equal slices of "uniform between half and one and a half times the base"
  const OVERHEAD_S = 60;                              // banking and setting off, per task (the Route Advisor's TASK_OVERHEAD_S)
  const GMIN_S = 60;                                  // a reroll must gain at least this many seconds of play, whatever the price
  const DRAW_H = 48;                                  // the stock of credits is spread over this many hours of play
  const Q_MIN = 0.04, Q_MAX = 0.35;                   // the line is never below the worst 4% of new rows and never above the worst third: a row better than that is not worth a click
  const BAND = 0.12;                                  // rows up to this far above the line (in share of new rows) are marginal
  const SLAY_LUCKY = 0.03;                            // the game's cap on a slay task's lucky chance
  const COMP_PRIOR = [0.044, 0.824, 0.088, 0.044];    // share of rows with 0, 1, 2, 3 slay options (the player's Task Option Log, 1246 rows, 2026-10-29 to 2026-12-02)
  const COMP_WEIGHT = 20;                             // the prior counts like this many rows next to the live queue

  // Expand the candidates (what a roll can give) into weighted surpluses.
  // cands: [{ k: 'skill'|'slay', w: probability weight, t100, v100, vL100, base, lk }]  (t100: seconds for 100 actions, v100 / vL100: value of 100 actions / of 100 lucky actions)
  // env: { R, over }  (R: value per second the plan reaches, over: seconds of overhead and walking per task)
  function expand(cands, env) {
    const out = { skill: [], slay: [] };
    (cands || []).forEach((c) => {
      if (!(c.w > 0) || !(c.t100 > 0) || !(c.base > 0)) return;
      const lk = Math.max(0, Math.min(0.5, c.lk || 0)), list = out[c.k === 'slay' ? 'slay' : 'skill'];
      QMUL.forEach((m) => {
        const q = c.base * m, sc = q / 100, t = c.t100 * sc + env.over;
        const w = c.w / QMUL.length;
        if (lk < 1) list.push({ w: w * (1 - lk), s: c.v100 * sc - env.R * t });
        if (lk > 0) list.push({ w: w * lk, s: c.vL100 * sc - env.R * t });
      });
    });
    return out;
  }
  // A weighted sample as a step function.
  function mkDist(items) {
    const a = items.filter((x) => x.w > 0 && Number.isFinite(x.s)).sort((x, y) => x.s - y.s);
    const tot = a.reduce((s, x) => s + x.w, 0), xs = [], cum = [];
    let c = 0;
    a.forEach((x) => { c += x.w; if (xs.length && xs[xs.length - 1] === x.s) cum[cum.length - 1] = c / tot; else { xs.push(x.s); cum.push(c / tot); } });
    // cdf(x) = share of the weight with s <= x; below(x) = share with s < x
    const idx = (x, strict) => { let lo = 0, hi = xs.length; while (lo < hi) { const m = (lo + hi) >> 1; if (strict ? xs[m] < x : xs[m] <= x) lo = m + 1; else hi = m; } return lo; };
    return { n: xs.length, xs, cum, quantile: (p) => { for (let i = 0; i < xs.length; i++) if (cum[i] >= p - 1e-12) return xs[i]; return xs[xs.length - 1]; }, cdf: (x) => { const i = idx(x, false); return i ? cum[i - 1] : 0; }, below: (x) => { const i = idx(x, true); return i ? cum[i - 1] : 0; } };
  }
  // The row's value is the best usable option. `kind` 'skill': the skilling options count (a row without one falls back to its slay options); 'combat': the other way round.
  // comp[c] = chance that a row has c slay options. Returns the distribution of the best usable option of a fresh row, as a step function over the sample values.
  function slotDist(D, kind, comp) {
    const pts = Array.from(new Set(D.skill.xs.concat(D.slay.xs))).sort((a, b) => a - b);
    const F = (x) => {
      const fs = D.skill.n ? D.skill.cdf(x) : 1, fl = D.slay.n ? D.slay.cdf(x) : 1;
      let f = 0;
      for (let c = 0; c <= 3; c++) {
        const p = comp[c] || 0; if (!p) continue;
        let nu, fu;   // number of usable options and their cdf
        if (kind === 'combat') { nu = c > 0 ? c : 3 - c; fu = c > 0 ? fl : fs; } else { nu = 3 - c > 0 ? 3 - c : c; fu = 3 - c > 0 ? fs : fl; }
        f += p * Math.pow(fu, nu);
      }
      return f;
    };
    const cum = pts.map(F), mass = cum.map((c, i) => c - (i ? cum[i - 1] : 0));
    const idx = (x, strict) => { let lo = 0, hi = pts.length; while (lo < hi) { const m = (lo + hi) >> 1; if (strict ? pts[m] < x : pts[m] <= x) lo = m + 1; else hi = m; } return lo; };
    return {
      pts, cum, mass,
      cdf: (x) => { const i = idx(x, false); return i ? cum[i - 1] : 0; },
      below: (x) => { const i = idx(x, true); return i ? cum[i - 1] : 0; },
      quantile: (q) => { for (let i = 0; i < pts.length; i++) if (cum[i] >= q - 1e-12) return pts[i]; return pts[pts.length - 1]; },
      // E[max(new row, s)] - s: what one reroll is expected to add to a row worth s
      gain: (s) => { let e = 0; for (let i = 0; i < pts.length; i++) if (pts[i] > s) e += mass[i] * (pts[i] - s); return e; },
    };
  }
  const mixComp = (queueSlay) => {   // queueSlay: [slay options in each queued row]
    const cnt = [0, 0, 0, 0]; (queueSlay || []).forEach((c) => { if (c >= 0 && c <= 3) cnt[c]++; });
    const n = cnt.reduce((a, b) => a + b, 0), tot = n + COMP_WEIGHT;
    return COMP_PRIOR.map((p, c) => (p * COMP_WEIGHT + cnt[c]) / tot);
  };

  // args: {
  //   rows: [{ idx, opts: [{ k: 'skill'|'slay', t, v, quest: bool, label, act, selected }] }]   (the player's queue, option values already worked out by the caller)
  //   cands, kind ('skill'|'combat'), R (value per second), walk (seconds per task, average), credits, costOf(rowIdx) | cost, refSpan, objective
  // }
  function analyze(args) {
    const rows = args.rows || [];
    if (!rows.length) return { available: false, why: 'No queued rows.' };
    const kind = args.kind === 'combat' ? 'combat' : 'skill', walk = Math.max(0, Number(args.walk) || 0), over = OVERHEAD_S + walk;
    const usable = (r) => { const u = r.opts.filter((o) => (kind === 'combat' ? o.k === 'slay' : o.k !== 'slay')); return u.length ? u : r.opts; };
    // The plan's rate R = value / time of the queue with the best usable option in every row (and the running task), found by Dinkelbach's iteration: pick the
    // option with the most surplus v - R (t + over), recompute R, repeat. R is in value (weighted levels) per second. The caller may force R (tests).
    const hv = args.head ? Math.max(0, Number(args.head.v) || 0) : 0, ht = args.head ? Math.max(0, Number(args.head.t) || 0) : 0;
    let R = Number(args.R) > 0 ? Number(args.R) : 0;
    if (!(R > 0)) {
      let r0 = 0; rows.forEach((r) => usable(r).forEach((o) => { const x = o.v / (o.t + over); if (x > r0) r0 = x; }));
      R = r0 / 2;
      for (let it = 0; it < 8 && R > 0; it++) {
        let V = hv, Tt = ht; rows.forEach((r) => { let b = null, bs = -Infinity; usable(r).forEach((o) => { const s = o.v - R * (o.t + over); if (s > bs) { bs = s; b = o; } }); V += b.v; Tt += b.t + over; });
        const nR = Tt > 0 ? V / Tt : 0; if (Math.abs(nR - R) < 1e-12) { R = nR; break; } R = nR;
      }
    }
    if (!(R > 0)) return { available: false, why: 'The plan has no rate yet.' };
    const D = { skill: mkDist([]), slay: mkDist([]) }, ex = expand(args.cands, { R, over });
    D.skill = mkDist(ex.skill); D.slay = mkDist(ex.slay);
    if (!D.skill.n && !D.slay.n) return { available: false, why: 'The roll odds are not readable yet.' };
    const comp = mixComp(rows.map((r) => r.opts.filter((o) => o.k === 'slay').length));
    const S = slotDist(D, kind, comp);
    const D0 = { skill: mkDist(expand((args.cands || []).map((c) => Object.assign({}, c, { lk: 0 })), { R, over }).skill), slay: mkDist(expand((args.cands || []).map((c) => Object.assign({}, c, { lk: 0 })), { R, over }).slay) }, S0 = slotDist(D0, kind, comp);   // the same without the chance of a lucky task
    const surplus = (o) => o.v - R * (o.t + over);
    // the plan as it is: how long it runs and how many credits it earns
    let T = ht, earn = 0;
    const best = rows.map((r) => { const u = usable(r); let b = u[0]; u.forEach((o) => { if (surplus(o) > surplus(b)) b = o; }); T += b.t + over; if (b.k !== 'slay') earn++; return b; });
    const perHour = T > 0 ? 3600 / T : 0, income = earn * perHour, slotsPerHour = rows.length * perHour;
    const credits = Math.max(0, Number(args.credits) || 0);
    const budgetH = income + credits / DRAW_H, b = slotsPerHour > 0 ? budgetH / slotsPerHour : 0;
    const cost = (r) => Math.max(1, Number(args.costOf ? args.costOf(r) : args.cost) || 5);
    const refSpan = Number(args.refSpan) || 20000, xpUnits = args.objective !== 'levels' && args.objective !== 'balanced';
    const res = rows.map((r, i) => {
      const u = usable(r), bo = best[i], s = surplus(bo), c = cost(r);
      const q = Math.min(Q_MAX, Math.max(Q_MIN, b / (b + c))), line = S.quantile(q);
      const G = S.gain(s), G0 = S0.gain(s), need = R * GMIN_S;
      const sel = r.opts.find((o) => o.selected) || bo, so = surplus(sel);
      const pSlot = S.below(s) + (S.cdf(s) - S.below(s)) / 2;
      const kd = (bo.k === 'slay') ? D.slay : D.skill, pOpt = kd.n ? kd.below(so) + (kd.cdf(so) - kd.below(so)) / 2 : null;
      const protect = !!(bo.quest || sel.quest);   // the option you would take (or have picked) is a quest step: a reroll would throw the step away
      // The line is a percentile of fresh rows (the budget decides where it is). Below it: worth a reroll, if the reroll gains enough to matter. Just above it: marginal.
      let verdict = pSlot <= q ? (G >= need ? 'reroll' : 'marginal') : pSlot <= q + BAND && G >= need ? 'marginal' : 'keep';
      if (protect) verdict = 'keep';
      return { idx: r.idx, slot: r.slot, pick: r.opts.indexOf(bo), best: bo, sel: r.opts.indexOf(sel), s, sSec: s / R, pSlot, pOpt, gain: G, gainSec: G / R, gainSecNoLucky: G0 / R, gainXp: xpUnits ? G * refSpan : null, need, needSec: need / R, line, lineSec: line / R, cost: c, q, protect, verdict };
    });
    return { available: true, kind, R, over, rows: res, budget: { credits, income, perHour, slotsPerHour, perRow: b, drawH: DRAW_H, rerollsPerRow: res.length ? b / res[0].cost : 0 },
      pool: { skill: D.skill.n, slay: D.slay.n, comp }, xpUnits };
  }
  //#core-end

  // ---------------------------------------------------------------- node: the pure part only
  if (typeof module !== 'undefined' && module.exports) { module.exports = { QMUL, OVERHEAD_S, GMIN_S, DRAW_H, Q_MIN, Q_MAX, BAND, COMP_PRIOR, expand, mkDist, slotDist, mixComp, analyze }; return; }

  // ---------------------------------------------------------------- the page
  const setting = (k, d) => { try { const v = window.__ccPluginSettings && window.__ccPluginSettings.get(k); return v === undefined ? d : v; } catch (e) { return d; } };
  const bridge = () => { const b = window.__ccBridge; return b && typeof b.rollModel === 'function' && typeof b.hypo === 'function' ? b : null; };
  const enabled = () => setting('routeRerollAdvice', true) !== false;
  const style = document.createElement('style'); style.id = 'cc-reroll-style';
  // a quiet marker on the ScapeLite queue row: a small round-arrow under the row number. Attribute only, nothing is added to the row.
  style.textContent = '.cc-q-row[data-rr="reroll"] .cc-q-num::after{content:"\\21BB";display:block;text-align:center;font-size:.85em;line-height:1;color:var(--cc-accent,#ffd24a)}'
    + '.cc-q-row[data-rr="marginal"] .cc-q-num::after{content:"\\21BB";display:block;text-align:center;font-size:.85em;line-height:1;color:var(--cc-text-faint,#7a7a90)}';
  try { document.head.appendChild(style); } catch (e) { /* no head */ }

  // A slay task takes and pays what the Task Log measured (task-log.js slayK: time and XP factors; 1 when off or an Extender/Reducer is worn and not measured yet). The Route Advisor
  // puts the same factors on the queued slay options, so a rolled slay option is valued the same way as a queued one.
  const slayAdj = () => { try { const k = window.__ccTaskLog && window.__ccTaskLog.slayK ? window.__ccTaskLog.slayK() : null; return k && !k.off && k.t > 0 && k.x > 0 ? k : { t: 1, x: 1 }; } catch (e) { return { t: 1, x: 1 }; } };
  // What a roll can give, in the Route Advisor's own value units. Kept for a minute (levels and levers change slowly); the surplus is re-worked from it every time.
  let candMemo = null;
  function candidates(model, valuer, slayBase, b) {
    const kc = slayAdj(), sig = model.skills.length + '|' + model.slay.mobs.length + '|' + Math.round(Date.now() / 60000) + '|' + valuer.sig + '|' + kc.t.toFixed(3) + '|' + kc.x.toFixed(3);
    if (candMemo && candMemo.sig === sig && candMemo.slayBase === slayBase) return candMemo.list;
    const list = [], skTot = model.skills.reduce((s, x) => s + x.pct, 0) || 1;
    model.skills.forEach((s) => {
      const lk = s.lucky > 1 ? s.lucky / 100 : s.lucky || 0;
      s.acts.forEach((a) => {
        const h = b.hypo('skill', s.id, a.id, 100); if (!h) return;
        const w = (s.pct / skTot) * (a.pct / 100), m = { act: a.id }, ml = { act: a.id, lucky: true };
        const xl = {}; Object.keys(h.sk).forEach((k) => { xl[k] = h.sk[k] * 2; }); xl.luck = (xl.luck || 0) + 2 * (h.luck || 0);   // a lucky task pays double and Luck XP equal to that
        list.push({ k: 'skill', w, t100: h.t, v100: valuer.lvVal(h.sk) * valuer.actW(m), vL100: valuer.lvVal(xl) * valuer.actW(ml), base: a.base, lk });
      });
    });
    const slTot = model.slay.mobs.reduce((s, x) => s + x.pct, 0) || 1;
    model.slay.mobs.forEach((mo) => {
      const h0 = b.hypo('slay', 'slay', mo.id, 100); if (!h0) return;
      const h = { t: h0.t * kc.t, luck: (h0.luck || 0) * kc.x, sk: {} }; Object.keys(h0.sk).forEach((k) => { h.sk[k] = h0.sk[k] * kc.x; });
      const w = mo.pct / slTot, m = { act: mo.id }, ml = { act: mo.id, lucky: true };
      const xl = {}; Object.keys(h.sk).forEach((k) => { xl[k] = h.sk[k] * 2; }); xl.luck = (xl.luck || 0) + 2 * (h.luck || 0);
      list.push({ k: 'slay', w, t100: h.t, v100: valuer.lvVal(h.sk) * valuer.actW(m), vL100: valuer.lvVal(xl) * valuer.actW(ml), base: slayBase, lk: SLAY_LUCKY });
    });
    candMemo = { sig, slayBase, list };
    return list;
  }

  // args from the Route Advisor: { input (its last optimiser input), result (its last result), kind: 'skill' | 'combat' }
  let memo = null, last = null;
  function advise(args) {
    try {
      if (!enabled()) return null;
      const b = bridge(), inp = args && args.input, res = args && args.result; if (!b || !inp || !res || !res.paths || !res.paths.available) return null;
      const key = args.kind + '|' + (inp.fp || '') + '|' + (b.queueCtl() || {}).credits;
      if (memo && memo.key === key && Date.now() - memo.at < 30000) return memo.out;
      const core = window.__ccRouteAdvisor && window.__ccRouteAdvisor.core; if (!core || !core.makeValuer) return null;
      const valuer = core.makeValuer(inp); valuer.sig = (inp.objective || '') + '|' + Object.keys(inp.skills || {}).length + '|' + Object.keys(inp.skills || {}).reduce((s, k) => s + (inp.skills[k].level || 0), 0);
      const kind = args.kind === 'combat' ? 'combat' : 'skill';
      const hm = inp.hm || null, head = hm ? { t: hm.t || 0, v: valuer.lvVal(hm.sk || {}) * valuer.actW(hm) } : null;
      const model = b.rollModel(); if (!model) return null;
      // the value is the search's own (skill priorities, objective, task weights), not the page's plain m.v
      const rows = inp.rows.map((r, i) => ({ idx: i, slot: (res.q && res.q.rows && res.q.rows[i] && res.q.rows[i].slot != null) ? res.q.rows[i].slot : i, opts: r.opts.map((o) => { const m = o.m || {}; return { k: m.k === 'slay' ? 'slay' : 'skill', t: m.t || 0, v: valuer.lvVal(m.sk || {}) * valuer.actW(m), quest: !!(m.quest && m.quest.some((q) => q.current)), label: o.label || m.act || '', act: m.act || '', selected: !!o.selected }; }) }));
      // the quantity a slay roll is based on: what the queue's own slay options show (they are samples of "half to one and a half times the base")
      let sq = 0, sn = 0; rows.forEach((r, i) => r.opts.forEach((o, k) => { const m = (inp.rows[i].opts[k] || {}).m; if (o.k === 'slay' && m && m.act) { const h = b.hypo('slay', 'slay', m.act, 100); if (h && h.t > 0 && m.t > 0) { sq += m.t / (h.t * slayAdj().t) * 100; sn++; } } }));
      const slayBase = sn >= 2 ? sq / sn : 100;
      const cur = res.current && res.current.withTp ? res.current.withTp.time : 0, walk = rows.length ? cur / rows.length : 0;
      const out = analyze({ rows, cands: candidates(model, valuer, slayBase, b), kind, head, walk, credits: model.credits, cost: model.lane === 'slay' ? model.costSlay : model.costSkill, refSpan: res.paths.refSpan, objective: res.paths.objective });
      if (out.available) { out.credits = model.credits; out.lane = model.lane; out.slayBase = Math.round(slayBase); out.quests = model.quests; }
      memo = { key, at: Date.now(), out }; last = out;
      return out;
    } catch (e) { return null; }
  }

  // the marker on the ScapeLite queue rows: read from the last advice, painted as an attribute (nothing is added to the row, nothing is clicked)
  function paint() {
    try {
      const rows = document.querySelectorAll('.cc-q-row[data-s]'), on = enabled() && last && last.available;
      rows.forEach((r) => {
        const i = Number(r.dataset.s), hit = on ? last.rows.find((x) => x.slot === i) : null, v = hit && !r.classList.contains('is-now') ? hit.verdict : '';
        const want = v === 'reroll' || v === 'marginal' ? v : '';
        if ((r.dataset.rr || '') !== want) { if (want) r.dataset.rr = want; else delete r.dataset.rr; }
      });
    } catch (e) { /* nothing */ }
  }
  const life = window.__ccLife && window.__ccLife.scope ? window.__ccLife.scope('reroll-advice') : null;
  let timer = 0;
  if (life) life.every(1500, paint); else timer = setInterval(paint, 1500);
  function teardown() {
    if (life) life.dispose(); else clearInterval(timer);
    try { document.querySelectorAll('.cc-q-row[data-rr]').forEach((r) => { delete r.dataset.rr; }); } catch (e) { /* gone */ }
    try { style.remove(); } catch (e) { /* gone */ }
    if (window[NS] && window[NS].teardown === teardown) delete window[NS];
    return 'cc reroll-advice torn down';
  }
  window[NS] = { version: 1, teardown, advise, analyze, get last() { return last; }, enabled, paint };
  console.log('[cc] reroll-advice loaded');
  return 'cc reroll-advice loaded';
})();
