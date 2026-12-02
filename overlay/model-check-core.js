// ScapeLite Model Check core: pure code (no DOM, no game access). Works in the page (window.__ccModelCheck) and in Node (module.exports), so it is tested offline.
//
// The question it answers: "how far can I trust each ScapeLite estimate?" For every area it sets what was MEASURED (your own Task Log) against what was PREDICTED, with the
// number of rows behind it, the bias, how wide the spread is, and the known quality problems of the data (docs/DATA-ANALYSIS-2026-12.md, Q1 to Q9). Areas:
//   skilling time, Vigor time, skilling XP, slay time and XP (before and after The Extender / Reducer change of 1 December 2026), walking, drops, roll odds.
// The verdict per area is one of: good (use it), watch (use it with a margin), bad (do not trust it to the minute), none (not enough data or nothing logged).
// Display only: it reads rows and returns numbers; it never changes a weight (those are proposals in the analysis document).
(function (root) {
  'use strict';
  const EXT_TS = Date.UTC(2026, 11, 1) / 1000;     // 2026-12-01: slay time and XP started to include The Extender and The Reducer
  const Q1_RATIO = 6;                               // a prediction more than 6x away from the real time is the previous task's (Q1), not a model miss
  const MIN_N = 10, GOOD_N = 30;
  const GOOD = 0.03, WATCH = 0.10;                  // |bias| up to 3% = good, up to 10% = watch, more = bad

  const median = (a) => { a = a.filter(Number.isFinite).sort((x, y) => x - y); if (!a.length) return null; const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
  const quant = (a, q) => { a = a.filter(Number.isFinite).sort((x, y) => x - y); if (!a.length) return null; return a[Math.min(a.length - 1, Math.max(0, Math.round(q * (a.length - 1))))]; };

  function verdict(n, bias, spread) {
    if (n < MIN_N) return 'none';
    const b = Math.abs(bias);
    if (b <= GOOD && (spread == null || spread <= 0.15) && n >= GOOD_N) return 'good';
    if (b <= GOOD && n < GOOD_N) return 'watch';
    if (b <= WATCH) return 'watch';
    return 'bad';
  }
  const SAY = {
    good: 'Trust it: it matches what really happened.',
    watch: 'Use it with a margin: a small, steady miss or too few rows.',
    bad: 'Do not trust it to the minute: it misses by a lot.',
    none: 'Not enough data to say.',
  };

  // usable for a prediction check: finished, seen from its start, with a prediction that belongs to this task (Q1) and real acting time
  function usable(r) {
    if (!r || !r.pred || !(r.pred.dash > 0) || !r.secs || !(r.secs.acting > 0)) return null;
    if (!r.completed || r.partial || r.lucky) return null;
    const ratio = r.secs.acting / r.pred.dash;
    return { r, ratio, q1: ratio > Q1_RATIO || ratio < 1 / Q1_RATIO };
  }
  const xpMain = (r) => (r.kind === 'slay' ? ((r.xp && (r.xp.strike || 0) + (r.xp.heft || 0) + (r.xp.sight || 0) + (r.xp.draw || 0) + (r.xp.focus || 0) + (r.xp.surge || 0) + (r.xp.dodge || 0) + (r.xp.defend || 0) + (r.xp.life || 0) + (r.xp.spirit || 0) + (r.xp.slay || 0)) || 0) : (r.xp && r.xp[r.skill]) || 0);

  function area(id, label, what, ratios, extra) {
    const n = ratios.length, med = median(ratios);
    const bias = med == null ? null : med - 1;
    const spread = n ? (quant(ratios, 0.75) - quant(ratios, 0.25)) : null;
    const v = bias == null ? 'none' : verdict(n, bias, spread);
    return Object.assign({ id, label, what, n, median: med, bias, p10: quant(ratios, 0.1), p25: quant(ratios, 0.25), p75: quant(ratios, 0.75), p90: quant(ratios, 0.9), spread, verdict: v, say: SAY[v], problems: [] }, extra || {});
  }

  // Chi-square of how often each skill was offered against the model's share, from Task Option Log sets (the scripts read them from disk; the page does not hold them).
  function rollOdds(sets) {
    const obs = {}, exp = {}; let nOpt = 0;
    (sets || []).forEach((s) => {
      const sp = s.sp || {}; let tot = 0; for (const k in sp) tot += sp[k]; if (!(tot > 0)) return;
      (s.o || []).forEach((o) => { if (o.k !== 'skill') return; nOpt++; obs[o.s] = (obs[o.s] || 0) + 1; for (const k in sp) exp[k] = (exp[k] || 0) + sp[k] / tot; });
    });
    let chi = 0, df = -1; const rows = [];
    for (const k in exp) { if (exp[k] < 5) continue; const o = obs[k] || 0; chi += (o - exp[k]) * (o - exp[k]) / exp[k]; df++; rows.push({ skill: k, observed: o, expected: exp[k], z: (o - exp[k]) / Math.sqrt(exp[k]) }); }
    rows.sort((a, b) => Math.abs(b.z) - Math.abs(a.z));
    // p-value of chi-square by the Wilson-Hilferty normal approximation (good enough for a status light)
    const z = df > 0 ? (Math.pow(chi / df, 1 / 3) - (1 - 2 / (9 * df))) / Math.sqrt(2 / (9 * df)) : 0;
    const p = 0.5 * (1 - erf(z / Math.SQRT2));
    return { n: nOpt, sets: (sets || []).length, chi, df, p, rows };
  }
  function erf(x) { const t = 1 / (1 + 0.3275911 * Math.abs(x)); const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x); return x >= 0 ? y : -y; }

  // rows: Task Log rows. opts: { slayK: { time, xp } (what the queue multiplies slay ETAs by now), optionSets: Task Option Log sets (optional),
  //   dropRows: number of notable drops logged outside the Fortress, extTs }
  function check(rows, opts) {
    opts = opts || {};
    rows = (rows || []).filter((r) => r && (r.kind === 'skill' || r.kind === 'slay'));
    const U = rows.map(usable).filter(Boolean);
    const q1 = U.filter((u) => u.q1).length, clean = U.filter((u) => !u.q1);
    const skilling = clean.filter((u) => u.r.kind === 'skill'), slay = clean.filter((u) => u.r.kind === 'slay');
    const areas = [];

    // skilling time (Vigor on its own: its error is a flat extra per action, not a share)
    const sk = skilling.filter((u) => u.r.skill !== 'vigor'), vg = skilling.filter((u) => u.r.skill === 'vigor');
    areas.push(area('skill-time', 'Skilling time', 'Acting seconds over the prediction, every skill but Vigor', sk.map((u) => u.ratio)));
    {
      const a = area('vigor-time', 'Vigor time', 'Acting seconds over the prediction, Vigor tasks', vg.map((u) => u.ratio));
      const per = vg.map((u) => (u.r.secs.acting - u.r.pred.dash) / Math.max(1, u.r.done));
      a.extraPerAction = median(per); a.extraN = per.length;
      if (a.extraPerAction != null && a.n >= MIN_N) a.problems.push('Every Vigor action takes about ' + a.extraPerAction.toFixed(2) + ' s longer than predicted, a flat extra per action, so a task is ' + Math.round(a.bias * 100) + '% longer. The Route Advisor over-values Vigor by about that much.');
      areas.push(a);
    }
    // skilling XP: main-skill XP over the prediction scaled to the items done (the log stores done = qty - 1 for a finished task, Q2)
    const xr = skilling.filter((u) => u.r.pred.xp > 0 && u.r.qty > 0 && u.r.done > 0).map((u) => xpMain(u.r) / (u.r.pred.xp * (u.r.done / u.r.qty))).filter((x) => x > 0);
    areas.push(area('skill-xp', 'Skilling XP', 'Main-skill XP over the predicted XP for the items done', xr));

    // slay: before and after The Extender / Reducer entered the model
    const ext = opts.extTs || EXT_TS;
    const before = slay.filter((u) => u.r.ts < ext), after = slay.filter((u) => u.r.ts >= ext);
    const sTime = area('slay-time', 'Slay time', 'Acting seconds over the prediction, slay tasks that were predicted before 1 December 2026', before.map((u) => u.ratio));
    const sTimeAfter = area('slay-time-new', 'Slay time since 1 December', 'Same, for tasks predicted with The Extender and The Reducer counted', after.map((u) => u.ratio));
    const sXp = area('slay-xp', 'Slay XP', 'Combat XP over the predicted XP, slay tasks before 1 December', before.filter((u) => u.r.pred.xp > 0).map((u) => xpMain(u.r) / u.r.pred.xp).filter((x) => x > 0));
    const sRate = area('slay-rate', 'Slay XP per hour', 'XP an hour over the predicted XP an hour (the Route Advisor and Lever Advisor use the raw rate)', before.filter((u) => u.r.pred.xp > 0).map((u) => (xpMain(u.r) / u.r.secs.acting) / (u.r.pred.xp / u.r.pred.dash)).filter((x) => x > 0));
    const k = opts.slayK || null;
    if (k && k.time && sTimeAfter.n >= 5 && sTimeAfter.median != null && sTimeAfter.median < 1.1 && k.time > 1.2) {
      sTimeAfter.problems.push('Predictions since 1 December already count The Extender and The Reducer, but the queue still multiplies slay ETAs by ' + k.time.toFixed(2) + ' (learned from older tasks): about ' + Math.round((k.time - 1) * 100) + '% too long until enough new slay tasks are logged.');
      sTimeAfter.verdict = 'bad'; sTimeAfter.say = SAY.bad;
    }
    if (sTimeAfter.n < 8) sTimeAfter.problems.push('Only ' + sTimeAfter.n + ' slay tasks since 1 December: the correction needs about 8 to relearn.');
    if (k && k.time && k.time < 1.02 && sTime.median != null) { sTime.problems.push('The queue applies no slay correction right now (the new model counts The Extender and The Reducer itself and the correction is learned again from new tasks), so this shows what the old correction of about ' + sTime.median.toFixed(2) + ' fixed, not the error of today. The Route Advisor and the Lever Advisor use no correction either.'); }
    else if (k && k.time && sTime.median != null) { sTime.residual = sTime.median / k.time - 1; sTime.problems.push('The game\'s own number is ' + Math.round(sTime.bias * 100) + '% off; the queue multiplies slay times by ' + k.time.toFixed(2) + ', which leaves ' + (sTime.residual >= 0 ? '+' : '') + (sTime.residual * 100).toFixed(1) + '%. The Route Advisor and the Lever Advisor use no correction.'); }
    if (k && k.xp && k.xp >= 1.02 && sXp.median != null) { sXp.residual = sXp.median / k.xp - 1; sXp.problems.push('The queue multiplies slay XP by ' + k.xp.toFixed(2) + ', which leaves ' + (sXp.residual >= 0 ? '+' : '') + (sXp.residual * 100).toFixed(1) + '%.'); }
    if (sRate.median != null && sRate.n >= MIN_N) sRate.problems.push('Slay pays about ' + Math.round(sRate.bias * 100) + '% more XP an hour than predicted and no advisor corrects the rate, so slay is under-valued in every comparison with skilling.');
    areas.push(sTime, sTimeAfter, sXp, sRate);

    // walking: only the share is measured; the walk is not predicted by the log (Q8) unless a row carries pred.walk
    const wk = rows.filter((r) => r.secs && r.secs.total >= 10 && r.pred && r.pred.walk > 0 && r.completed && !r.partial);
    const walkAll = rows.filter((r) => r.secs && r.secs.total >= 10);
    const share = walkAll.length ? walkAll.reduce((a, r) => a + (r.secs.moving || 0), 0) / walkAll.reduce((a, r) => a + r.secs.total, 0) : null;
    {
      const a = area('walk', 'Walking', 'Walking seconds over the predicted walk', wk.map((r) => (r.secs.moving || 0) / r.pred.walk));
      a.share = share; a.n = wk.length;
      if (!wk.length) { a.verdict = 'none'; a.say = SAY.none; a.problems.push('The Task Log does not store a walking prediction, so the walk estimate cannot be checked' + (share != null ? ' (measured: walking is ' + (share * 100).toFixed(1) + '% of task time)' : '') + '.'); }
      areas.push(a);
    }
    // drops: notable drops outside the Fortress are never logged (Q7)
    {
      const a = area('drops', 'Drops', 'Drop luck against the drop tables', []);
      a.n = opts.dropRows || 0; a.verdict = 'none'; a.say = SAY.none;
      a.problems.push(a.n ? a.n + ' drops are logged.' : 'No notable drops outside the Fortress are logged, so drop rates cannot be checked against the tables.');
      areas.push(a);
    }
    // roll odds: from the option log when it is given, otherwise the result of the last analysis
    {
      let a;
      if (opts.optionSets && opts.optionSets.length) {
        const R = rollOdds(opts.optionSets);
        a = area('roll', 'Roll odds (which skill is offered)', 'Skills offered against the model share, chi-square', []);
        a.n = R.n; a.p = R.p; a.rows = R.rows.slice(0, 4);
        a.verdict = R.n < 300 ? 'none' : R.p >= 0.05 ? 'good' : R.p >= 0.001 ? 'watch' : 'bad'; a.say = SAY[a.verdict];
        a.problems.push('Chi-square ' + R.chi.toFixed(1) + ' on ' + R.df + ' df, p = ' + (R.p < 0.001 ? '<0.001' : R.p.toFixed(3)) + ' over ' + R.sets + ' option sets.');
      } else {
        a = area('roll', 'Roll odds (which skill is offered)', 'Skills offered against the model share (result of the December 2026 analysis)', []);
        a.n = 2329; a.p = 0.006; a.verdict = 'watch'; a.say = SAY.watch; a.reference = true;
        a.problems.push('From the analysis of 2,329 offered options (the page does not keep the option log): the skill mix has p = 0.006. Bard, Invoke and Forage are offered more often than the model says, Smith and Mine less; the activity and mob rolls (p = 0.086, 0.59) are right.');
      }
      areas.push(a);
    }

    // data quality of the rows themselves
    const total = rows.length, partial = rows.filter((r) => r.partial).length, notDone = rows.filter((r) => !r.completed).length;
    const fin = rows.filter((r) => r.completed && r.qty > 1 && r.done > 0);
    const qm1 = fin.filter((r) => r.done === r.qty - 1).length;
    const stalls = rows.filter((r) => r.secs && r.secs.total - ((r.secs.moving || 0) + (r.secs.acting || 0) + (r.secs.banking || 0)) > 1800).length;
    const quality = { total, partial, notDone, usable: U.length, clean: clean.length, q1, q1Share: U.length ? q1 / (U.length || 1) : 0, doneMinusOne: qm1, finished: fin.length, stalls,
      bankingZero: rows.length > 0 && rows.every((r) => !(r.secs && r.secs.banking)), problems: [] };
    if (q1) quality.problems.push(q1 + ' of ' + U.length + ' rows with a prediction (' + Math.round(100 * q1 / U.length) + '%) carry the previous task\'s prediction and are left out of every check above.');
    if (fin.length && qm1 / fin.length > 0.5) quality.problems.push('A finished task is logged as ' + 'qty - 1' + ' items done in ' + Math.round(100 * qm1 / fin.length) + '% of rows, so XP ratios read about 0.7% low until the logger is fixed (they are scaled by done / qty here).');
    if (stalls) quality.problems.push(stalls + ' rows have more than 30 minutes nobody can explain (the page hidden or the game paused); their hours are not task time.');
    if (quality.bankingZero && total > 20) quality.problems.push('Banking time is always 0 in the log: it is counted inside walking or not at all.');
    if (total) quality.problems.push(Math.round(100 * partial / total) + '% of rows are partial (the logger started mid-task) and ' + Math.round(100 * notDone / total) + '% never finished: they cannot check a prediction.');
    return { areas, quality, trusted: areas.filter((a) => a.verdict === 'good').length, watch: areas.filter((a) => a.verdict === 'watch').length, bad: areas.filter((a) => a.verdict === 'bad').length };
  }

  const api = { EXT_TS, Q1_RATIO, GOOD, WATCH, median, quant, verdict, usable, rollOdds, check, SAY };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.__ccModelCheck = api;
})(typeof window !== 'undefined' ? window : globalThis);
