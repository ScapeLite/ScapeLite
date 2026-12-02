// ScapeLite Task Log: records every task you run, locally, so the Route Advisor can be checked and tuned against what really happens.
// Per task: what it was, how long it took split into walking / acting / banking, the XP it really paid, and what the game's dashboard and
// the Route Advisor predicted. Stored in this browser profile only (localStorage), never sent anywhere. Display-only: it only reads.
// Download or clear it from Settings > Plugins > Task Log.
// Schema (field `v` on each record; records without `v` are version 1 and stay valid):
//   v1: ts (start, s), kind, skill, act, node, qty, done, lucky, completed, partial, end, secs{total,moving,acting,banking}, xp{skill:xp}, xpSum, pred{dash,dashXp,xp,bonus,adv}
//   v2 adds: te (end, s), n (the game's own lifetime counter for this task, only when seen completing: skill tasks = all non-slay tasks,
//        slay tasks = the slay counter), gain{itemId:qty} / use{itemId:qty} (bank+inventory deltas over the task, biggest 20 each, gold
//        excluded), gp (net gold change), pot{style:[potionId, used, endedFlag]} (potion charges / yards / attacks spent).
//   v3 (2026-12): pred is only stored when the game's head projection really is THIS task (v1/v2 rows stored the previous task's projection in 45% of back-to-back tasks, so
//        a row with `v < 3` and a prediction that is more than 6x off the real acting time is not trusted by summary()); done = qty when the game moved on after the last
//        item (it used to read qty - 1); pred adds ext (slay: the Extender/Reducer multiplier the prediction already contains, 1 = none; rows without it are not used to learn the
//        slay correction), walk (seconds the walk to the node was predicted to take when the task began), steps, sk{skill: predicted XP}; manual: true when XP arrived in a skill the
//        task cannot pay (hand crafting, Alms donations) so statistics can leave the row out.
(function () {
  'use strict';
  const NS = '__ccTaskLog';
  try { window[NS] && window[NS].teardown && window[NS].teardown(); } catch (e) {}
  const LS = 'cc-task-log', CAP = 2000, SCHEMA = 3, PRED_TRIES = 8;
  const on = () => { try { const v = window.__ccPluginSettings && window.__ccPluginSettings.get('taskLogEnabled'); return v === undefined ? true : !!v; } catch (e) { return true; } };
  const read = () => { try { return JSON.parse(localStorage.getItem(LS) || '[]') || []; } catch (e) { return []; } };
  const write = (a) => { try { localStorage.setItem(LS, JSON.stringify(a.slice(-CAP))); } catch (e) {} };

  let ep = null, lastTick = 0, firstTick = true, led = null;
  const getLedger = (b) => { try { return b && b.ledger ? b.ledger() : null; } catch (e) { return null; } };
  // Bank+inventory deltas between two ledgers: the biggest 20 gains and 20 losses (gold is reported separately).
  function itemDelta(a, b) {
    const gain = {}, use = {}; let gp = 0;
    if (!a || !b) return { gain, use, gp: null };
    const ids = new Set(Object.keys(a.items).concat(Object.keys(b.items)));
    const g = [], u = [];
    ids.forEach((id) => {
      const d = (b.items[id] || 0) - (a.items[id] || 0);
      if (!d) return;
      if (id === 'gold') { gp = d; return; }
      (d > 0 ? g : u).push([id, Math.abs(d)]);
    });
    const top = (arr, out) => arr.sort((x, y) => y[1] - x[1]).slice(0, 20).forEach((e) => { out[e[0]] = e[1]; });
    top(g, gain); top(u, use);
    return { gain, use, gp };
  }
  // Potion use over the task: first active potion of each style, remaining-charge field (attacks / yards / charges) start vs end.
  function potDelta(a, b) {
    const out = {};
    if (!a || !b) return out;
    for (const st in a.pots) {
      const x = a.pots[st][0]; if (!x) continue;
      const f = Object.keys(x).find((k) => /Remaining$/.test(k) && typeof x[k] === 'number'); if (!f) continue;
      const id = x.potionId || ('tier' + x.tier), y = b.pots[st] && b.pots[st][0];
      const same = y && (y.potionId || ('tier' + y.tier)) === id && typeof y[f] === 'number';
      const used = same ? x[f] - y[f] : x[f];
      if (used > 0.5) out[st] = [id, Math.round(used), same ? 0 : 1];
    }
    return out;
  }
  const bucket = (st) => (st === 'moving' ? 'moving' : st === 'banking' ? 'banking' : st === 'acting' || st === 'combat' ? 'acting' : 'other');

  function snapshot(b) {
    const L = b.live();
    if (!L) return null;
    const t = L.task, s = L.slay;
    let key = null, kind = null, name = null, qty = 0, prog = 0, node = null, skill = null, lucky = false;
    if (s && (L.state === 'combat' || !t)) {
      kind = 'slay'; name = s.taskId; qty = s.killTarget || s.quantity || 0; prog = s.killCount || s.progress || 0; skill = 'slay'; lucky = !!s.lucky; node = s.nodeId || null;
      key = 'slay:' + name + ':' + qty;
    } else if (t) {
      kind = 'skill'; name = t.activityId; qty = t.quantity || 0; prog = t.progress || 0; skill = t.skill; lucky = !!t.lucky; node = t.nodeId || null;
      key = 'skill:' + skill + ':' + name + ':' + node + ':' + qty;
    }
    return { L, key, kind, name, qty, prog, node, skill, lucky };
  }

  // The prediction of the task that is starting. The game's head projection describes the task the game thinks is first in the queue, and for a second or two after a
  // task changes it can still describe the OLD one, so it is only taken when it names this task (same kind, activity or mob, quantity, and not already finished):
  // anything else is retried on the next ticks (PRED_TRIES) and, if it never matches, the row is stored with pred: null rather than with the wrong task's numbers.
  const r1 = (x) => (Number.isFinite(x) ? Math.round(x) : 0);
  function headMatches(h, sn) {
    if (!h || h.kind !== sn.kind || h.act !== sn.name) return false;
    if (sn.qty && h.qty && Math.round(h.qty) !== Math.round(sn.qty)) return false;
    return !((h.done || 0) > (sn.prog || 0) + 2);   // a head that is already (nearly) finished is the previous task
  }
  function capturePred(b, sn, pw) {
    let h = null; try { const p = b.project(); h = p && p.head; } catch (e) { return null; }
    if (!headMatches(h, sn)) return null;
    const pred = { dash: r1(h.timeSec), dashXp: r1(h.rawXp != null ? h.rawXp : h.totalXp), xp: r1(h.totalXp), bonus: h.xpBonus || 0, adv: h.combat && Number.isFinite(h.combat.timeSec) ? r1(h.combat.timeSec) : null };
    const sk = {}, add = (k, v) => { if (k && v > 0) sk[k] = (sk[k] || 0) + r1(v); };
    if (h.combat) {
      const c = h.combat;
      pred.ext = c.special && Number.isFinite(c.special.mult) ? Math.round(c.special.mult * 10000) / 10000 : 1;   // the Extender / Reducer the prediction already counts (1 = none worn)
      add('slay', c.slay); add('spirit', c.spirit); add(c.chosenSkill, c.chosen); add('life', c.life); add(c.secSkill, c.sec);
    } else add(sn.skill, h.totalXp);
    if (Object.keys(sk).length) pred.sk = sk;
    if (pw) { pred.walk = pw.sec; pred.steps = pw.steps; }
    return pred;
  }
  // How long the walk to the task's node was predicted to take at the moment it began: the game's own steps left to the node over the bridge's walking speed.
  function walkPred(b, sn) {
    try {
      const steps = sn.node && b.remain ? b.remain(sn.node) : null, sp = b.speed ? b.speed() : null;
      if (!(steps >= 0) || !sp || !sp.time) return null;
      return { steps: Math.round(steps), sec: Math.round(sp.time(steps)) };
    } catch (e) { return null; }
  }
  // XP that arrived in a skill the task cannot pay is something the player did by hand while it ran (crafting, Alms donations): the row is flagged so statistics can skip it.
  const SLAY_PAYS = ['slay', 'spirit', 'life', 'strike', 'heft', 'sight', 'draw', 'focus', 'surge', 'dodge', 'defend'];
  function isManual(e, xp) {
    if (xp.alms) return true;
    const okSk = e.pred && e.pred.sk ? Object.keys(e.pred.sk) : e.kind === 'slay' ? SLAY_PAYS : [e.skill];
    return Object.keys(xp).some((k) => k !== 'luck' && okSk.indexOf(k) < 0);
  }

  function finalize(why, endLed) {
    if (!ep) return;
    const e = ep; ep = null;
    const total = e.s.moving + e.s.acting + e.s.banking + e.s.other;
    if (total < 20) return; // too short to mean anything
    const xp = {}; let xpSum = 0;
    for (const k in e.xpEnd) { const d = Math.round(e.xpEnd[k] - (e.xp0[k] || 0)); if (d > 0) { xp[k] = d; xpSum += d; } }
    // the game moves on as soon as the last item is done, so the last tick before the change reads one short: when the next task started, every item was done
    const done = why === 'next' && e.qty > 0 && e.prog >= e.qty - 1 ? e.qty : e.prog;
    const d = itemDelta(e.led0, endLed), rec = {
      v: SCHEMA, te: Math.round(Date.now() / 1000), ts: Math.round(e.t0 / 1000), kind: e.kind, skill: e.skill, act: e.name, node: e.node, qty: e.qty, done, lucky: e.lucky,
      completed: e.qty > 0 && done >= e.qty * 0.98, partial: e.partial, end: why,
      secs: { total: Math.round(total), moving: Math.round(e.s.moving), acting: Math.round(e.s.acting), banking: Math.round(e.s.banking) },
      xp, xpSum, pred: e.pred,
    };
    if (isManual(e, xp)) rec.manual = true;
    if (endLed && e.led0) {
      if (rec.completed) { const c1 = e.kind === 'slay' ? endLed.slayDone : endLed.tasksTotal, c0 = e.kind === 'slay' ? e.led0.slayDone : e.led0.tasksTotal; if (c1 > c0 && c1 - c0 <= 1) rec.n = c1; }
      if (Object.keys(d.gain).length) rec.gain = d.gain;
      if (Object.keys(d.use).length) rec.use = d.use;
      if (d.gp) rec.gp = d.gp;
      const pd = potDelta(e.led0, endLed); if (Object.keys(pd).length) rec.pot = pd;
    }
    const a = read(); a.push(rec); write(a);
    // Also hand the finished record to the core logger (Logs/Tasks/, kept as history) when it is loaded.
    try {
      const lg = window.__ccLog && window.__ccLog.channel('Tasks', rec.kind === 'slay' ? 'slayer' : 'skilling');
      if (lg) lg.info((rec.kind === 'slay' ? 'Slayer: ' : 'Task: ') + rec.act + ' x' + rec.qty + ' ' + (rec.completed ? 'done' : 'stopped at ' + rec.done) + ' in ' + rec.secs.total + 's, ' + rec.xpSum + ' xp', { rec });
    } catch (e) {}
  }

  function tick() {
    const b = window.__ccBridge;
    if (!on() || !b || !b.live) { return; }
    const now = Date.now();
    const sn = snapshot(b);
    if (!sn) return;
    led = getLedger(b) || led;
    const dt = lastTick ? Math.min(5, (now - lastTick) / 1000) : 0;
    lastTick = now;
    if (ep && sn.key !== ep.key) finalize('next', led);
    if (!ep && sn.key) {
      ep = { key: sn.key, kind: sn.kind, name: sn.name, qty: sn.qty, node: sn.node, skill: sn.skill, lucky: sn.lucky, prog: sn.prog, t0: now,
        partial: firstTick || sn.prog > Math.max(2, sn.qty * 0.03), s: { moving: 0, acting: 0, banking: 0, other: 0 }, xp0: sn.L.xp, xpEnd: sn.L.xp, pred: null, tries: 0, pw: walkPred(b, sn), led0: led };
    }
    if (ep && !ep.pred && ep.tries < PRED_TRIES) { ep.tries++; try { ep.pred = capturePred(b, sn, ep.pw); } catch (e) { ep.pred = null; } }
    firstTick = false;
    if (ep) { ep.s[bucket(sn.L.state)] += dt; ep.prog = Math.max(ep.prog, sn.prog); ep.xpEnd = sn.L.xp; }
  }
  const timer = setInterval(() => { try { if (!document.hidden) tick(); } catch (e) {} }, 1000);
  const onHide = () => { try { finalize('closed', led); } catch (e) {} };
  window.addEventListener('beforeunload', onHide);

  // Median of actual / predicted acting time per skill, for the Route Advisor's calibration. Only clean rows count: completed, fully observed, with a prediction, not done by
  // hand (manual), and, for rows written before schema 3 (whose prediction is the previous task's in 45% of back-to-back tasks), a prediction within 6x of the real time.
  const trusted = (r) => !!(r && r.completed && !r.partial && !r.manual && r.pred && r.pred.dash > 0 && r.secs && (r.v >= 3 || (r.secs.acting / r.pred.dash <= 6 && r.secs.acting / r.pred.dash >= 1 / 6)));
  function summary() {
    const by = {};
    read().forEach((r) => {
      if (!trusted(r)) return;
      const k = r.kind === 'slay' ? 'slay:' + r.act : r.skill;
      (by[k] = by[k] || []).push({ dash: r.secs.acting / r.pred.dash, adv: r.pred.adv ? r.secs.acting / r.pred.adv : null, xph: r.xpSum / Math.max(1, r.secs.total) * 3600 });
    });
    const med = (a) => { a = a.filter((x) => Number.isFinite(x)).sort((x, y) => x - y); return a.length ? a[Math.floor(a.length / 2)] : null; };
    const out = {};
    for (const k in by) out[k] = { n: by[k].length, actualOverDash: med(by[k].map((x) => x.dash)), actualOverAdv: med(by[k].map((x) => x.adv)), xpPerHour: med(by[k].map((x) => x.xph)) };
    return out;
  }
  // Slay tasks pay and take more than the game's dashboard says (measured 2026-12: time x1.31, XP x1.49, XP an hour x1.14, over 61 clean tasks), so the task totals carry a
  // measured correction. Since 2026-12-01 the bridge counts The Extender / The Reducer in a slay task's kills, time and XP: that is most of what the old correction was
  // making up, so a correction learned from rows predicted WITHOUT it must not be put on numbers that now include it (the old rows looked like x1.31 and the new numbers are
  // already x1.5 on an Extender: the ETA would have been counted twice). Therefore:
  //   * a row teaches the correction only when it says which multiplier its prediction held (pred.ext, schema 3); rows of the same kind of loadout first (special worn or not
  //     worn, as now), then any tagged row;
  //   * until MIN tagged rows exist: with a special worn now there is NO correction (1.00, "not measured yet"); without one the older rows are used as before (measured, marked
  //     legacy) and, with fewer than MIN of those too, the estimate 1.5;
  //   * XP is compared over the skills the prediction covers (pred.sk), so a manual craft or an Alms donation during the task cannot raise it.
  // Time and XP are learned separately; the advisors use the rate x / t. The queue and the option cards put t and x on a slay task's total time and XP; the log keeps the raw prediction.
  const SLAY_N = 15, SLAY_MIN = 5, SLAY_FALLBACK = 1.5, SLAY_LO = 0.8, SLAY_HI = 2.5;
  function slayFactorOf(recs, special) {
    const clamp = (x) => Math.max(SLAY_LO, Math.min(SLAY_HI, x));
    const med = (a) => { a = a.slice().sort((x, y) => x - y); return a[Math.floor((a.length - 1) / 2)]; };
    const base = (recs || []).filter((r) => r && r.kind === 'slay' && r.completed && !r.partial && !r.manual && r.pred && r.pred.dash > 100 && r.pred.xp > 0 && r.secs && r.xp && r.done >= (r.qty || 0) - 2)
      .sort((x, y) => x.ts - y.ts);
    const tagged = base.filter((r) => r.pred.ext != null), legacy = base.filter((r) => r.pred.ext == null);
    const worn = !!special;
    const same = tagged.filter((r) => (r.pred.ext !== 1) === worn);
    const rate = (ok) => {
      ok = ok.slice(-SLAY_N);
      // XP: the skills the prediction covers (older rows: everything except Luck and Alms XP); a lucky task is left out of the XP ratio (it pays double on top)
      const sum = (r) => (r.pred.sk ? Object.keys(r.pred.sk) : Object.keys(r.xp).filter((k) => k !== 'luck' && k !== 'alms')).reduce((t, k) => t + (r.xp[k] || 0), 0);
      const xr = ok.filter((r) => !r.lucky).map((r) => sum(r) / r.pred.xp).filter(isFinite);
      const tr = ok.map((r) => (r.secs.acting || 0) / r.pred.dash).filter(isFinite);   // acting seconds: the task itself, without the walk to it
      const good = tr.length >= SLAY_MIN && xr.length >= SLAY_MIN;
      return { t: tr.length >= SLAY_MIN ? clamp(med(tr)) : SLAY_FALLBACK, x: xr.length >= SLAY_MIN ? clamp(med(xr)) : SLAY_FALLBACK, n: ok.length, measured: good };
    };
    const pool = same.length >= SLAY_MIN ? same : tagged;
    if (pool.length >= SLAY_MIN) { const k = rate(pool); if (k.measured) return Object.assign(k, { special: worn }); }
    if (worn) return { t: 1, x: 1, n: tagged.length, measured: false, special: true, none: true };   // the numbers already count the special and nothing has been measured with it yet
    if (legacy.length >= SLAY_MIN) { const k = rate(legacy); if (k.measured) return Object.assign(k, { special: false, legacy: true }); }
    return { t: SLAY_FALLBACK, x: SLAY_FALLBACK, n: base.length, measured: false, special: false };
  }
  let slayMemo = null;
  function slayK() {
    try {
      const v = window.__ccPluginSettings && window.__ccPluginSettings.get('slayCorrection');
      if (v === false) return { t: 1, x: 1, rate: 1, n: 0, measured: false, off: true, text: '' };
    } catch (e) { /* default: on */ }
    let special = false; try { const b = window.__ccBridge; special = !!(b && b.slaySpecial && b.slaySpecial()); } catch (e) { special = false; }
    const now = Date.now();
    if (!slayMemo || now - slayMemo.at > 30000 || slayMemo.special !== special) slayMemo = { at: now, special, k: slayFactorOf(read(), special) };
    const k = slayMemo.k;
    const f = (x) => '×' + x.toFixed(2), rate = k.x / k.t;
    const text = k.measured
      ? 'Measured correction: time ' + f(k.t) + ', XP ' + f(k.x) + ' (median of your last ' + k.n + ' finished slay tasks' + (k.legacy ? ', recorded before The Extender and The Reducer were counted' : k.special ? ', with your Extender or Reducer counted' : ', no Extender or Reducer worn') + '). Task totals carry it; XP an hour on a card is the game’s, the advisors compare slay at ' + f(rate) + '.'
      : k.none ? 'Not measured yet with your Extender or Reducer (' + k.n + ' of ' + SLAY_MIN + ' finished slay tasks): no correction. The numbers already count it.'
      : 'Estimated correction ' + f(k.t) + ' (too few finished slay tasks to measure: ' + k.n + ' of ' + SLAY_MIN + '). XP an hour is not changed.';
    return Object.assign({ text, rate }, k);
  }
  function exportJson() {
    const blob = new Blob([JSON.stringify({ app: 'ScapeLite task log', schema: SCHEMA, exported: new Date().toISOString(), tasks: read(), summary: summary() }, null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'scapelite-task-log.json';
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function teardown() {
    clearInterval(timer); window.removeEventListener('beforeunload', onHide); onHide();
    if (window[NS] && window[NS].teardown === teardown) delete window[NS];
    return 'cc task-log torn down';
  }
  // Refill from the log files (the watcher calls this only when the browser copy is empty). Merges by start time, newest CAP kept.
  function restore(recs) {
    try {
      if (!Array.isArray(recs)) return 0;
      const cur = read(), seen = new Set(cur.map((r) => r.ts + '|' + r.act));
      const add = recs.filter((r) => r && r.ts && !seen.has(r.ts + '|' + r.act));
      write(cur.concat(add).sort((x, y) => x.ts - y.ts));
      return add.length;
    } catch (e) { return 0; }
  }
  window[NS] = { version: SCHEMA, teardown, log: read, restore, summary, slayK, slayFactorOf, export: exportJson, clear() { write([]); }, get current() { return ep && { key: ep.key, secs: Object.assign({}, ep.s), partial: ep.partial }; } };
  return 'cc task-log loaded';
})();
