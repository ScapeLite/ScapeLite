// ScapeLite XP Ledger core: pure code (no DOM, no game access). Works in the page (window.__ccLedgerCore) and in Node (module.exports), so it is tested offline.
//
// The question it answers: "how much XP an hour do my TASKS really give?" A plain average over the Task Log is about 3x too high, because the log adds
// everything that happened while a task ran to that task: crafting or smelting by hand, donating items to the Alms, Luck XP from drops (docs/DATA-ANALYSIS-2026-12.md,
// Q4 and Q5). The ledger splits every logged task into
//   * task XP      what the task itself earned: its own skill (a slay task: the combat skills) plus the small by-products (Vigor from walking)
//   * by hand      XP of other skills when it is big enough (over SIDE_RATIO of the task's own XP) to be something you did yourself, not a by-product
//   * alms, luck   shown apart on purpose: donations and drops are not a rate of the task
// and it takes the clock only from clean time: a task that stalled (more than STALL_S seconds nobody can explain: the page hidden, the game paused) is left out of
// the hours and the XP, and counted on its own line.
// Display only: it reads rows and returns numbers.
(function (root) {
  'use strict';
  const COMBAT = ['strike', 'heft', 'sight', 'draw', 'focus', 'surge', 'dodge', 'defend', 'life', 'spirit', 'slay', 'fortify', 'delve'];
  const APART = ['alms', 'luck'];        // never a rate of the task
  const SIDE_RATIO = 0.25;               // other-skill XP above this share of the task's own XP is "by hand"
  const STALL_S = 1800;                  // unexplained seconds (total minus moving, acting and banking) above this = the clock kept running while nothing happened
  const OVER = 1.6;                      // own-skill XP above this many times the prediction (plus 1000) has an excess that was not the task's
  const MIN_S = 10;                      // shorter rows are skipped (a task that was left at once)

  const n0 = (v) => (Number.isFinite(v) ? v : 0);
  const sumOf = (o, keys) => { let s = 0; if (o) for (const k in o) if (!keys || keys.indexOf(k) >= 0) s += n0(o[k]); return s; };

  // YYYY-MM-DD of a unix second in the time zone given as minutes WEST of UTC (what Date#getTimezoneOffset returns); default is the machine's own.
  function dayOf(ts, tzWestMin) {
    const west = tzWestMin == null ? (typeof Date !== 'undefined' ? new Date(ts * 1000).getTimezoneOffset() : 0) : tzWestMin;
    const d = new Date((ts - west * 60) * 1000);
    return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0');
  }

  // One task row -> its split. Returns null for rows that cannot be used (not a task, no time).
  function split(r) {
    if (!r || (r.kind !== 'skill' && r.kind !== 'slay') || !r.secs || !(r.secs.total >= MIN_S)) return null;
    const xp = r.xp || {}, slay = r.kind === 'slay';
    const own = slay ? COMBAT : [r.skill];
    const ownXp = sumOf(xp, own);
    // everything else is "side" XP: Vigor from walking is a few XP and stays inside the task, a big Vigor (or any other skill) figure is something done by hand
    let sideXp = 0; const sideBy = {};
    for (const k in xp) { if (own.indexOf(k) >= 0 || APART.indexOf(k) >= 0) continue; sideBy[k] = n0(xp[k]); sideXp += n0(xp[k]); }
    const byHand = sideXp > 0 && (r.manual === true || sideXp > SIDE_RATIO * Math.max(1, ownXp));   // the logger's own manual flag (schema 3) wins; older rows use the ratio
    // XP in the task's OWN skill that is far above what the prediction says (a lamp, a scroll, an item used while the task ran) is not the task's rate. The check only runs on rows whose
    // prediction belongs to this task (schema 3, or a prediction within 6x of the real time: older rows often hold the previous task's, Q1) and leaves room for a lucky task.
    let ownCap = ownXp, excess = 0;
    const px = r.pred && r.pred.xp, pd = r.pred && r.pred.dash, ac = n0(r.secs.acting);
    if (px > 0 && pd > 0 && ac > 0 && (r.v >= 3 || (ac / pd <= 6 && ac / pd >= 1 / 6)) && ownXp > OVER * px + 1000) { ownCap = px * Math.max(1, Math.min(1.05, n0(r.done) / Math.max(1, n0(r.qty)) * 1.05)); excess = ownXp - ownCap; }
    const explained = n0(r.secs.moving) + n0(r.secs.acting) + n0(r.secs.banking);
    const unexplained = Math.max(0, r.secs.total - explained);
    return {
      key: slay ? 'slay' : r.skill, kind: r.kind, ts: r.ts, secs: r.secs.total, moving: n0(r.secs.moving),
      taskXp: ownCap + (byHand ? 0 : sideXp), handXp: excess + (byHand ? sideXp : 0), handBy: byHand ? sideBy : {},
      alms: n0(xp.alms), luck: n0(xp.luck), stalled: unexplained > STALL_S, unexplained,
    };
  }

  // rows: Task Log rows (window.__ccTaskLog.log() or the jsonl files). opts: { tzWestMin, sinceTs }
  function ledger(rows, opts) {
    opts = opts || {};
    const L = { rows: 0, used: 0, hours: 0, taskXp: 0, taskXph: 0, naiveXp: 0, naiveXph: 0, inflation: null, handXp: 0, alms: 0, luck: 0,
      stalled: { n: 0, hours: 0 }, skipped: 0, skills: [], days: [], hand: [], first: null, last: null };
    const sk = {}, dy = {}, hand = {};
    (rows || []).forEach((r) => {
      if (opts.sinceTs && r && r.ts < opts.sinceTs) return;
      L.rows++;
      const s = split(r); if (!s) { L.skipped++; return; }
      const day = dayOf(r.ts, opts.tzWestMin);
      // the naive figure is what a plain average over the log says: every XP of every row over every second of every row
      L.naiveXp += s.taskXp + s.handXp + s.alms + s.luck; L.naiveSecs = (L.naiveSecs || 0) + s.secs;
      L.alms += s.alms; L.luck += s.luck;
      const D = dy[day] = dy[day] || { day, tasks: 0, secs: 0, taskXp: 0, hand: 0, alms: 0, luck: 0, stalled: 0 };
      D.alms += s.alms; D.luck += s.luck; D.hand += s.handXp;
      L.handXp += s.handXp; for (const k in s.handBy) hand[k] = (hand[k] || 0) + s.handBy[k];
      if (s.stalled) { L.stalled.n++; L.stalled.hours += s.secs / 3600; D.stalled += s.secs; return; }
      L.used++; L.hours += s.secs / 3600; L.taskXp += s.taskXp;
      const S = sk[s.key] = sk[s.key] || { skill: s.key, tasks: 0, secs: 0, xp: 0, moving: 0, hand: 0 };
      S.tasks++; S.secs += s.secs; S.xp += s.taskXp; S.moving += s.moving; S.hand += s.handXp;
      D.tasks++; D.secs += s.secs; D.taskXp += s.taskXp;
      if (L.first == null || r.ts < L.first) L.first = r.ts; if (L.last == null || r.ts > L.last) L.last = r.ts;
    });
    L.taskXph = L.hours > 0 ? L.taskXp / L.hours : 0;
    L.naiveXph = L.naiveSecs > 0 ? L.naiveXp / (L.naiveSecs / 3600) : 0;
    L.inflation = L.taskXph > 0 ? L.naiveXph / L.taskXph : null;
    L.skills = Object.values(sk).map((S) => ({ skill: S.skill, tasks: S.tasks, hours: S.secs / 3600, xp: S.xp, xph: S.secs > 0 ? S.xp / (S.secs / 3600) : 0, walkShare: S.secs > 0 ? S.moving / S.secs : 0, hand: S.hand }))
      .sort((a, b) => b.xph - a.xph);
    L.days = Object.values(dy).map((D) => ({ day: D.day, tasks: D.tasks, hours: D.secs / 3600, xp: D.taskXp, xph: D.secs > 0 ? D.taskXp / (D.secs / 3600) : 0, hand: D.hand, alms: D.alms, luck: D.luck, stalledHours: D.stalled / 3600 }))
      .sort((a, b) => (a.day < b.day ? -1 : 1));
    L.hand = Object.keys(hand).map((k) => ({ skill: k, xp: hand[k] })).sort((a, b) => b.xp - a.xp);
    delete L.naiveSecs;
    return L;
  }

  const api = { COMBAT, APART, SIDE_RATIO, STALL_S, MIN_S, OVER, dayOf, split, ledger };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.__ccLedgerCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
