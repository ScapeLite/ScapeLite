// ScapeLite Walking Advisor core: pure code (no DOM, no game access). Works in the page (window.__ccWalkCore) and in Node (module.exports), so it is tested offline.
//
// The question it answers: "how much of my time is walking, and what would teleporting (Perfect crystals above all) buy me, and what does it cost?"
//   * MEASURED  walking is the `moving` seconds of every task in the Task Log (about 27% of skilling time, 6% of slay time in the December 2026 analysis).
//   * TELEPORTS the game teleports a leg when its path is longer than the threshold of the crystal being drained (Faulty 15000, Stable 12000, Perfect 10000 steps; data/raw/Constants.js
//               TELEPORT_TIER_THRESHOLDS) and costs one charge per such leg. A task walks node -> bank and back (two legs of `d` steps, d from the Locations and Free Pips panel).
//               So a Perfect crystal at the head of the list turns every task at a node with d >= 10000 into two teleports and zero walking.
//   * SUPPLY    where Perfect crystals come from (game data): Ancient Lich 1 in 400 kills (Slay 99), the Alms Path (Alms 60: 10, Alms 80: 20), seven quests (25 in all). Only the
//               Lich is renewable, so "consistently farm Perfect crystals" means killing Ancient Liches, and the question is whether the walking it saves is worth it.
// Display and advice only: nothing here presses a button or changes a lever. The numbers are estimates and every one says what it is based on.
(function (root) {
  'use strict';
  const TIERS = [
    { id: 'perfect_crystal', name: 'Perfect', tier: 3, steps: 10000 },
    { id: 'stable_crystal', name: 'Stable', tier: 2, steps: 12000 },
    { id: 'faulty_crystal', name: 'Faulty', tier: 1, steps: 15000 },
  ];
  const CHARGES_PER_CRYSTAL = 5;                       // data/raw/items.json: chargesPerUse 5 on every teleport crystal
  const LICH = [                                       // data/raw/mobs.json rareDrops (one in N kills)
    { id: 'dire_lich', slay: 48, drops: { faulty_crystal: 50 } },
    { id: 'savage_lich', slay: 66, drops: { faulty_crystal: 50, stable_crystal: 150 } },
    { id: 'ancient_lich', slay: 99, drops: { faulty_crystal: 50, stable_crystal: 150, perfect_crystal: 400 } },
  ];
  const ALMS_PATH = [{ level: 60, qty: 10 }, { level: 80, qty: 20 }];        // data/raw/Constants.js ALMS_PATH_REWARDS, perfect crystals only
  const QUESTS = [                                                              // data/raw/quests.json rewards, perfect crystals only
    { id: 'ancient_evil_unbound', name: 'Ancient Evil Unbound', qty: 5 }, { id: 'syndicate_kingpin', name: 'The Kingpin', qty: 5 },
    { id: 'winteredge_polite_audience', name: 'A Polite Audience', qty: 5 }, { id: 'ancient_demon_pact_broken', name: 'The Ancient Pact Broken', qty: 3 },
    { id: 'timberchill_polar_summit', name: 'The Polar Summit', qty: 3 }, { id: 'ancient_polite_farewell', name: 'A Polite Farewell', qty: 3 },
    { id: 'stillbark_tomb_echoes', name: 'Echoes Under Stillbark', qty: 1 },
  ];
  const STALL_S = 1800;
  const DEFAULT_DAYS = 14;

  const n0 = (v) => (Number.isFinite(v) ? v : 0);
  const median = (a) => { a = a.filter(Number.isFinite).sort((x, y) => x - y); if (!a.length) return null; const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };

  // clean rows of the last `days` days, with their hours (stalled rows are not task time)
  function clean(rows, nowTs, days) {
    const since = nowTs ? nowTs - days * 86400 : 0, out = [];
    (rows || []).forEach((r) => {
      if (!r || (r.kind !== 'skill' && r.kind !== 'slay') || !r.secs || !(r.secs.total >= 10)) return;
      if (since && r.ts < since) return;
      if (r.secs.total - (n0(r.secs.moving) + n0(r.secs.acting) + n0(r.secs.banking)) > STALL_S) return;
      out.push(r);
    });
    return out;
  }

  // measured walking: overall and per skill (slay together)
  function measured(rs) {
    let tot = 0, mov = 0; const by = {};
    rs.forEach((r) => { const k = r.kind === 'slay' ? 'slay' : r.skill; const B = by[k] = by[k] || { skill: k, tasks: 0, secs: 0, moving: 0 }; B.tasks++; B.secs += r.secs.total; B.moving += n0(r.secs.moving); tot += r.secs.total; mov += n0(r.secs.moving); });
    return { tasks: rs.length, hours: tot / 3600, walkHours: mov / 3600, share: tot > 0 ? mov / tot : null, minPerHour: tot > 0 ? 60 * mov / tot : null,
      tasksPerHour: tot > 0 ? rs.length / (tot / 3600) : null,
      skills: Object.values(by).map((B) => ({ skill: B.skill, tasks: B.tasks, share: B.secs > 0 ? B.moving / B.secs : 0, minPerTask: B.tasks ? B.moving / B.tasks / 60 : 0, hours: B.secs / 3600, walkHours: B.moving / 3600 })).sort((a, b) => b.walkHours - a.walkHours) };
  }

  // The legs you really walk: one hop from each logged task's node to the next one (rows are in order; a gap of more than 10 minutes between two tasks is a new session, not a hop).
  // The game prints the same figure next to every queued task (the path distance in steps). `dist(a, b)` is the game's own path distance (the bridge; the page passes it); without it the
  // steps are estimated from the walking seconds the log measured, which only works for hops that were walked, so a teleported hop is then invisible.
  const nodeOf = (r) => r.node || (r.kind === 'slay' ? r.act : null) || null;
  function hops(rs, ctx) {
    const sps = ctx.sps > 0 ? ctx.sps : null, dist = typeof ctx.dist === 'function' ? ctx.dist : null, out = []; let prev = null;
    rs.forEach((r) => {
      const node = nodeOf(r);
      if (prev && node && prev.node && prev.node !== node && r.ts - (prev.te || prev.ts) <= 600) {
        let steps = null, exact = false;
        if (r.pred && r.pred.steps > 0) { steps = r.pred.steps; exact = true; }   // schema 3 rows carry the game's own path distance for this hop
        if (steps == null && dist) { try { const d = dist(prev.node, node); if (Number.isFinite(d) && d >= 0) { steps = d; exact = true; } } catch (e) { /* unknown pair */ } }
        if (steps == null && sps) steps = n0(r.secs.moving) * sps;
        if (steps != null) out.push({ from: prev.node, to: node, skill: r.kind === 'slay' ? 'slay' : r.skill, steps, exact, moving: n0(r.secs.moving) });
      }
      prev = { node, ts: r.ts, te: r.te };
    });
    return out;
  }
  // What each crystal tier teleports: the hops over its threshold. `covered` is the lowest threshold of a crystal you hold now (null = none); a Perfect crystal then adds the hops
  // between 10000 and that. Per hour = per hour of logged task time. Walking time of a hop = steps / your speed.
  function teleports(rs, M, ctx) {
    const sps = ctx.sps > 0 ? ctx.sps : null; if (!sps || !M.hours) return null;
    const hs = hops(rs, ctx); if (!hs.length) return null;
    const held = ctx.held || {}; let covered = null;
    TIERS.forEach((T) => { if (n0(held[T.id]) > 0 && (covered == null || T.steps < covered)) covered = T.steps; });
    const exact = hs.filter((h) => h.exact).length;
    const tiers = TIERS.slice().sort((x, y) => y.steps - x.steps).map((T) => {
      const over = hs.filter((h) => h.steps >= T.steps), extra = hs.filter((h) => h.steps >= T.steps && (covered == null || h.steps < covered));
      const secs = (a) => a.reduce((t, h) => t + h.steps / sps, 0);
      const byTo = {}; over.forEach((h) => { const B = byTo[h.to] = byTo[h.to] || { node: h.to, n: 0, steps: 0 }; B.n++; B.steps += h.steps; });
      return { id: T.id, name: T.name, tier: T.tier, steps: T.steps, hops: over.length, hopsPerHour: over.length / M.hours, minPerHour: secs(over) / M.hours / 60,
        extraHops: extra.length, extraMinPerHour: secs(extra) / M.hours / 60, chargesPerHour: over.length / M.hours, crystalsPerHour: over.length / M.hours / CHARGES_PER_CRYSTAL,
        avgMin: over.length ? secs(over) / over.length / 60 : 0,
        top: Object.values(byTo).sort((x, y) => y.n - x.n).slice(0, 5).map((B) => ({ node: B.node, hops: B.n, avgSteps: B.steps / B.n })) };
    });
    // a plain histogram of the hop lengths, to see where the walking is
    const bins = [[0, 2000], [2000, 5000], [5000, 10000], [10000, 12000], [12000, 15000], [15000, Infinity]].map(([lo, hi]) => { const a = hs.filter((h) => h.steps >= lo && h.steps < hi); return { lo, hi, hops: a.length, minPerHour: a.reduce((t, h) => t + h.steps / sps, 0) / M.hours / 60 }; });
    const walkedMin = hs.reduce((t, h) => t + h.steps / sps, 0) / M.hours / 60;
    return { sps, hops: hs.length, exact, hopsPerHour: hs.length / M.hours, walkedMinPerHour: walkedMin, covered, tiers, bins };
  }

  // Perfect crystal supply: renewable (Ancient Lich) and one-time (Alms Path, quests), what you have, and what farming the Lich pays.
  function supply(rows, ctx) {
    ctx = ctx || {};
    const levels = ctx.levels || {}, held = ctx.held || {};
    // measured kills an hour on any Lich task, newest tier first
    const stat = {};
    (rows || []).forEach((r) => { if (r.kind !== 'slay' || !/lich/.test(r.act || '') || !(r.secs && r.secs.acting > 0) || !(r.done > 0)) return; if (r.partial && r.secs.acting < 60) return;
      const S = stat[r.act] = stat[r.act] || { act: r.act, tasks: 0, kills: 0, secs: 0, gain: {} };
      S.tasks++; S.kills += r.done; S.secs += r.secs.acting; for (const k in (r.gain || {})) if (/crystal/.test(k)) S.gain[k] = (S.gain[k] || 0) + r.gain[k]; });
    const tiers = LICH.map((L) => { const S = stat[L.id] || null; return { id: L.id, slay: L.slay, drops: L.drops, can: levels.slay == null ? null : levels.slay >= L.slay, tasks: S ? S.tasks : 0, kills: S ? S.kills : 0,
      killsPerHour: S && S.secs > 0 ? S.kills / (S.secs / 3600) : null, gained: S ? S.gain : {} }; });
    const ancient = tiers.find((t) => t.id === 'ancient_lich');
    let rate = ancient.killsPerHour, based = 'ancient_lich', measuredAncient = true;
    if (rate == null) { const alt = tiers.filter((t) => t.killsPerHour != null).sort((a, b) => b.slay - a.slay)[0]; rate = alt ? alt.killsPerHour : null; based = alt ? alt.id : null; measuredAncient = false; }
    const perHour = rate != null ? rate / 400 : null;
    const out = { tiers, ancient: { slayNeeded: 99, slayLevel: levels.slay == null ? null : levels.slay, killsPerHour: rate, basedOn: based, measured: measuredAncient, perfectPerHour: perHour, hoursPerCrystal: perHour ? 1 / perHour : null,
      chargesPerHour: perHour ? perHour * CHARGES_PER_CRYSTAL : null },
      alms: ALMS_PATH.map((a) => ({ level: a.level, qty: a.qty, reached: levels.alms == null ? null : levels.alms >= a.level })),
      quests: QUESTS.slice(), questTotal: QUESTS.reduce((t, q) => t + q.qty, 0), held: { perfect: n0(held.perfect_crystal), stable: n0(held.stable_crystal), faulty: n0(held.faulty_crystal) } };
    out.oneTime = out.alms.reduce((t, a) => t + a.qty, 0) + out.questTotal;
    return out;
  }

  // crystals the player has used per day (net item loss over each task, bag and bank), the newest `days` days
  function spend(rows, nowTs, days) {
    const since = nowTs ? nowTs - days * 86400 : 0, tot = { perfect_crystal: 0, stable_crystal: 0, faulty_crystal: 0 }; let first = null;
    (rows || []).forEach((r) => { if (since && r.ts < since) return; let hit = false; for (const k in tot) { const u = r.use && r.use[k]; if (u) { tot[k] += u; hit = true; } } if (hit && (first == null || r.ts < first)) first = r.ts; });
    const span = nowTs && since ? days : (first ? Math.max(1, ((rows[rows.length - 1].ts - first) / 86400)) : null);
    return { days: span, perfect: tot.perfect_crystal, stable: tot.stable_crystal, faulty: tot.faulty_crystal, perDay: span ? (tot.perfect_crystal + tot.stable_crystal + tot.faulty_crystal) / span : null };
  }

  // levers: the free and paid plans the Locations panel already computed, turned into minutes an hour with the measured task rate
  function levers(loc, tasksPerHour) {
    if (!loc || !loc.skills) return null;
    const rows = loc.skills.map((S) => ({ skill: S.skill, pct: S.pct, freeSec: S.free && S.free.savedAll || 0, paidSec: S.paid && S.paid.savedAll || 0, freeMoves: S.free ? S.free.moves.length : 0, paidMoves: S.paid ? S.paid.moves.length : 0, freePips: S.freePips || 0 }));
    const free = rows.reduce((t, r) => t + r.freeSec, 0), paid = rows.reduce((t, r) => t + r.paidSec, 0);
    return { rows: rows.filter((r) => r.freeSec > 0.05 || r.paidSec > 0.05).sort((a, b) => (b.freeSec + b.paidSec) - (a.freeSec + a.paidSec)), freeSecPerTask: free, paidSecPerTask: paid,
      freeMinPerHour: tasksPerHour ? free * tasksPerHour / 60 : null, paidMinPerHour: tasksPerHour ? paid * tasksPerHour / 60 : null };
  }

  // the verdict in words: does farming the Ancient Lich for crystals pay for the walking it removes?
  function verdict(W) {
    const t = W.teleports && W.teleports.tiers.find((x) => x.id === 'perfect_crystal'), a = W.supply && W.supply.ancient;
    if (!t || !a || a.perfectPerHour == null) return { tone: 'none', text: 'Not enough data yet: it needs your Locations model (the game\'s lever data) and some logged Lich tasks.' };
    if (!(t.minPerHour > 0)) return { tone: 'none', text: 'None of your locations is over 10,000 steps from its bank, so a Perfect crystal would save no walking.' };
    // one hour on the Lich earns a*5 charges; the charges spent per hour of play are c; so an hour of Lich pays for (a*5)/c hours of play on the Perfect list, each hour saving m minutes
    const earnedCh = a.chargesPerHour, needCh = t.chargesPerHour;
    const hoursCovered = needCh > 0 ? earnedCh / needCh : null;
    const savedPerLichHour = hoursCovered != null ? hoursCovered * t.minPerHour : null;
    const slow = !a.slayLevel || a.slayLevel < 99;
    let text = 'Hops over 10,000 steps cost you about ' + t.minPerHour.toFixed(1) + ' min of walking per hour of play and a Perfect crystal would replace them for ' + t.chargesPerHour.toFixed(1) + ' charges an hour (' + t.crystalsPerHour.toFixed(2) + ' crystals). '
      + 'An hour of Ancient Lich gives about ' + a.perfectPerHour.toFixed(2) + ' crystals (' + earnedCh.toFixed(1) + ' charges' + (a.measured ? '' : ', rate taken from ' + String(a.basedOn).replace('_', ' ') + ' kills') + '), enough for ' + (hoursCovered != null ? hoursCovered.toFixed(1) : '?') + ' hours of play, which saves ' + (savedPerLichHour != null ? savedPerLichHour.toFixed(0) : '?') + ' min of walking.';
    let tone = savedPerLichHour != null && savedPerLichHour >= 60 ? 'good' : savedPerLichHour != null && savedPerLichHour >= 20 ? 'ok' : 'weak';
    if (slow) { text += ' You need Slay 99 for the Ancient Lich' + (a.slayLevel != null ? ' (you are ' + a.slayLevel + ')' : '') + '; until then the quests (' + W.supply.questTotal + ' crystals) and the Alms Path (' + ALMS_PATH.reduce((s, x) => s + x.qty, 0) + ') are the supply.'; if (tone === 'good') tone = 'ok'; }
    return { tone, text, hoursCovered, savedPerLichHour };
  }

  // rows: Task Log rows. ctx: { nowTs, days, loc (diary core locations()), levels:{slay,alms}, held:{itemId:qty} }
  function analyze(rows, ctx) {
    ctx = ctx || {};
    const days = ctx.days || DEFAULT_DAYS, nowTs = ctx.nowTs || (rows && rows.length ? rows[rows.length - 1].ts : 0);
    const rs = clean(rows, nowTs, days), M = measured(rs);
    const W = { days, nowTs, measured: M, teleports: teleports(rs, M, ctx), supply: supply(rows, ctx), spend: spend(rows, nowTs, days), levers: levers(ctx.loc, M.tasksPerHour) };
    // runway: the crystals you hold now (5 charges each, assumed full) against the charges your hops over the lowest limit you hold use an hour
    if (W.teleports) { const held = W.supply.held, cr = held.perfect + held.stable + held.faulty; const lim = W.teleports.covered; const t = lim != null ? W.teleports.tiers.find((x) => x.steps === lim) : null;
      W.runway = t && t.chargesPerHour > 0 ? { crystals: cr, charges: cr * CHARGES_PER_CRYSTAL, chargesPerHour: t.chargesPerHour, hours: cr * CHARGES_PER_CRYSTAL / t.chargesPerHour, limit: lim } : null; }
    W.verdict = verdict(W);
    return W;
  }

  const api = { TIERS, CHARGES_PER_CRYSTAL, LICH, ALMS_PATH, QUESTS, clean, measured, teleports, supply, spend, levers, verdict, analyze };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.__ccWalkCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
