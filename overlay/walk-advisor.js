// ScapeLite Walking Advisor. Display and advice only: how much of your time is walking, what teleporting (Perfect crystals above all) would buy you, what it costs, and where
// Perfect crystals come from. Every figure says what it is based on: the walking is MEASURED from your Task Log, the hop lengths are the game's own path distances between your logged
// tasks, the drop chances are the game's data. It never presses anything and never changes a lever. The arithmetic lives in walk-advisor-core.js (tested offline).
// Opens from the ScapeLite menu.
(function () {
  'use strict';
  const NS = '__ccWalkAdvisor';
  try { window[NS] && window[NS].teardown && window[NS].teardown(); } catch (e) {}
  const on = () => { try { const v = window.__ccPluginSettings && window.__ccPluginSettings.get('walkAdvisorEnabled'); return v === undefined ? true : !!v; } catch (e) { return true; } };
  const core = () => window.__ccWalkCore || null;
  const bridge = () => window.__ccBridge || null;
  const rowsNow = () => { try { const t = window.__ccTaskLog; return t && t.log ? t.log() : null; } catch (e) { return null; } };
  const UI = window.__ccUI;
  if (!UI) return 'cc walk-advisor: UI kit not loaded';

  const P = UI.panel({ id: 'cc-walk-advisor', title: 'Walking Advisor', width: 560, height: 'min(720px,84vh)', closable: true, collapsible: true, resizable: true, onClose: () => setOpen(false) });
  const el = P.el;
  let open = false, model = null;
  const distCache = new Map();
  { const sv0 = UI.store.get('panel:cc-walk-advisor', null); if (sv0 && sv0.open !== undefined) open = !!sv0.open; else P.setOpen(false); }
  function setOpen(v) { open = !!v; P.setOpen(open); render(); }

  const style = document.createElement('style'); style.id = 'cc-walk-advisor-style';
  style.textContent = `
#cc-walk-advisor .cc-stat span,#cc-walk-advisor .cc-stat b{white-space:normal;overflow:visible;text-overflow:clip;overflow-wrap:anywhere;line-height:1.25}
#cc-walk-advisor .wk-note{margin:0 0 calc(8*var(--u,1px));padding:calc(8*var(--u,1px)) calc(10*var(--u,1px));border-radius:calc(8*var(--u,1px));background:var(--cc-bg-2);border:1px solid var(--cc-border);font-size:calc(12*var(--u,1px));line-height:1.45;color:var(--cc-text-dim);overflow-wrap:anywhere}
#cc-walk-advisor .wk-note b{color:var(--cc-text)}
#cc-walk-advisor .wk-verdict{margin:calc(6*var(--u,1px)) 0;padding:calc(9*var(--u,1px)) calc(11*var(--u,1px));border-radius:calc(8*var(--u,1px));background:var(--cc-bg-2);border:1px solid var(--cc-border);border-left-width:calc(4*var(--u,1px));font-size:calc(12.5*var(--u,1px));line-height:1.5;color:var(--cc-text);overflow-wrap:anywhere}
#cc-walk-advisor .wk-verdict[data-t=good]{border-left-color:var(--cc-good,#6fdc8c)}
#cc-walk-advisor .wk-verdict[data-t=ok]{border-left-color:var(--cc-accent,#ffd24a)}
#cc-walk-advisor .wk-verdict[data-t=weak],#cc-walk-advisor .wk-verdict[data-t=none]{border-left-color:var(--cc-text-faint,#777)}
#cc-walk-advisor .wk-row{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,2fr) auto;align-items:center;gap:calc(8*var(--u,1px));padding:calc(3*var(--u,1px)) 0;font-size:calc(12.5*var(--u,1px));font-variant-numeric:tabular-nums}
#cc-walk-advisor .wk-row .nm{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
#cc-walk-advisor .wk-row .v{text-align:right;white-space:nowrap}
#cc-walk-advisor .wk-track{position:relative;height:calc(10*var(--u,1px));border-radius:99px;background:var(--cc-bg-3,rgba(255,255,255,.06));overflow:hidden;min-width:0}
#cc-walk-advisor .wk-fill{position:absolute;left:0;top:0;bottom:0;border-radius:99px;background:var(--cc-accent,#ffd24a)}
#cc-walk-advisor .wk-fill.tp{background:var(--cc-magic,#b58cff)}
#cc-walk-advisor .wk-table{width:100%;border-collapse:collapse;font-size:calc(12*var(--u,1px));font-variant-numeric:tabular-nums}
#cc-walk-advisor .wk-table th{font-weight:600;color:var(--cc-text-dim);text-align:right;padding:calc(3*var(--u,1px)) calc(4*var(--u,1px));font-size:calc(11*var(--u,1px))}
#cc-walk-advisor .wk-table th:first-child,#cc-walk-advisor .wk-table td:first-child{text-align:left}
#cc-walk-advisor .wk-table td{text-align:right;padding:calc(3*var(--u,1px)) calc(4*var(--u,1px));border-top:1px solid var(--cc-border)}
#cc-walk-advisor .wk-fine{margin:calc(4*var(--u,1px)) 0;font-size:calc(11.5*var(--u,1px));color:var(--cc-text-faint);overflow-wrap:anywhere}
#cc-walk-advisor .wk-list{margin:calc(3*var(--u,1px)) 0;padding-left:calc(16*var(--u,1px));font-size:calc(12*var(--u,1px));color:var(--cc-text-dim);overflow-wrap:anywhere}
`;
  document.head.appendChild(style);

  const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const cap = (s) => (s ? String(s).charAt(0).toUpperCase() + String(s).slice(1) : s);
  const n0 = (n) => Math.round(n).toLocaleString('en-US');
  const f1 = (n) => (n < 0.095 ? n.toFixed(2) : n.toFixed(1));
  const name = (id) => cap(String(id || '').replace(/_/g, ' '));
  function stat(parent, v, l, tone, tip) { const s = h('div', 'cc-stat'); if (tone) s.dataset.tone = tone; if (tip) s.title = tip; s.appendChild(h('b', null, v)); s.appendChild(h('span', null, l)); parent.appendChild(s); }

  function context() {
    const b = bridge(); let snap = null; try { snap = b && b.snapshot ? b.snapshot() : null; } catch (e) { snap = null; }
    const sps = snap && snap.speed && snap.speed.sps > 0 ? snap.speed.sps : null;
    const levels = {}; if (snap && snap.skills) { ['slay', 'alms'].forEach((k) => { if (snap.skills[k]) levels[k] = snap.skills[k].level; }); }
    let loc = null; try { const d = window.__ccDiaryCredits; loc = d && d.model && d.model.loc || null; } catch (e) { loc = null; }
    const dist = b && b.dist ? (a, c) => { const k = a + '|' + c; if (distCache.has(k)) return distCache.get(k); let d = null; try { d = b.dist(a, c); } catch (e) { d = null; } d = Number.isFinite(d) ? d : null; distCache.set(k, d); return d; } : null;
    return { sps, levels, held: snap && snap.held || {}, loc, dist };
  }

  function render() {
    const C = core();
    if (!on() || !open || !C) { el.classList.remove('show'); return; }
    const rows = rowsNow();
    el.classList.add('show');
    const body = el.querySelector('.bd'), top = body.scrollTop; body.textContent = '';
    if (!rows || !rows.length) { body.appendChild(h('div', 'cc-hint', 'The Task Log is empty (or switched off in Plugins). It fills up as you finish tasks.')); P.setChip('no data'); return; }
    const ctx = context();
    const W = model = C.analyze(rows, ctx), M = W.measured, T = W.teleports, S = W.supply;

    const note = h('div', 'wk-note');
    note.appendChild(h('b', null, 'What is this? ')); note.appendChild(document.createTextNode('A teleport crystal skips a walk: when the path to the next task is longer than the crystal\'s limit (Faulty 15,000 steps, Stable 12,000, Perfect 10,000) the game teleports you and uses one charge. This page measures how much you walk, how long your hops are, what a Perfect crystal would have saved, and where Perfect crystals can come from. It is advice only; nothing here presses anything.'));
    body.appendChild(note);

    const stats = h('div', 'cc-stats');
    stat(stats, M.share != null ? (M.share * 100).toFixed(0) + '%' : '–', 'of task time is walking', M.share > 0.2 ? 'accent' : null, 'Measured: the moving seconds of ' + n0(M.tasks) + ' tasks in the last ' + W.days + ' days');
    stat(stats, M.minPerHour != null ? f1(M.minPerHour) + ' min' : '–', 'walking per hour of play');
    const per = T && T.tiers.find((x) => x.id === 'perfect_crystal');
    stat(stats, per ? f1(per.minPerHour) + ' min' : '–', 'per hour in hops over 10,000 steps', per && per.minPerHour > 3 ? 'good' : null, 'What a Perfect crystal would replace');
    stat(stats, S.held.perfect + ' / ' + S.held.stable + ' / ' + S.held.faulty, 'Perfect / Stable / Faulty held');
    body.appendChild(stats);

    const v = h('div', 'wk-verdict'); v.dataset.t = W.verdict.tone; v.appendChild(h('b', null, 'Is farming Perfect crystals worth it? ')); v.appendChild(document.createTextNode(W.verdict.text)); body.appendChild(v);

    // 1. where the walking goes
    body.appendChild(h('div', 'cc-sec', 'Where your walking goes (measured)'));
    const maxW = Math.max(0.01, ...M.skills.map((s) => s.share));
    M.skills.slice(0, 8).forEach((s) => {
      const r = h('div', 'wk-row'); r.title = (s.skill === 'slay' ? 'Slay' : cap(s.skill)) + ': ' + n0(s.tasks) + ' tasks, ' + s.minPerTask.toFixed(1) + ' min walking per task';
      r.appendChild(h('span', 'nm', (s.skill === 'slay' ? 'Slay' : cap(s.skill)) + ' · ' + n0(s.tasks)));
      const tr = h('span', 'wk-track'), f = h('span', 'wk-fill'); f.style.width = Math.max(1, Math.round(100 * s.share / maxW)) + '%'; tr.appendChild(f); r.appendChild(tr);
      r.appendChild(h('span', 'v', (s.share * 100).toFixed(0) + '% · ' + s.minPerTask.toFixed(1) + ' min'));
      body.appendChild(r);
    });

    // 2. hops
    body.appendChild(h('div', 'cc-sec', 'How long your hops are'));
    if (!T) body.appendChild(h('div', 'cc-hint', ctx.sps ? 'No two logged tasks in a row yet.' : 'Waiting for the game\'s walking speed (it is read when a character is loaded).'));
    else {
      const maxB = Math.max(0.01, ...T.bins.map((b) => b.minPerHour));
      T.bins.forEach((b) => {
        const lab = b.hi === Infinity ? '15,000+ steps' : n0(b.lo) + '–' + n0(b.hi) + ' steps';
        const r = h('div', 'wk-row'); r.title = n0(b.hops) + ' hops, ' + f1(b.minPerHour) + ' min of walking per hour if walked';
        r.appendChild(h('span', 'nm', lab + ' · ' + n0(b.hops)));
        const tr = h('span', 'wk-track'), f = h('span', 'wk-fill' + (b.lo >= 10000 ? ' tp' : '')); f.style.width = Math.max(b.hops ? 1 : 0, Math.round(100 * b.minPerHour / maxB)) + '%'; tr.appendChild(f); r.appendChild(tr);
        r.appendChild(h('span', 'v', f1(b.minPerHour) + ' min/h'));
        body.appendChild(r);
      });
      body.appendChild(h('div', 'wk-fine', 'Purple bars are hops a crystal teleports (' + n0(T.hops) + ' hops, ' + n0(T.exact) + ' with the game\'s own distance' + (T.exact < T.hops ? '; the rest are estimated from the walking seconds, so a hop you already teleported is not seen' : '') + '). Minutes are what the walk would take at ' + f1(T.sps) + ' steps a second.'));
      const tb = h('table', 'wk-table'), hd = h('thead'), hr = h('tr');
      ['Crystal', 'Limit', 'Hops/h', 'Saves min/h', 'Charges/h', 'Crystals/h'].forEach((t) => hr.appendChild(h('th', null, t))); hd.appendChild(hr); tb.appendChild(hd);
      const tbody = h('tbody');
      T.tiers.slice().reverse().forEach((t) => { const tr = h('tr'); [t.name, n0(t.steps), f1(t.hopsPerHour), f1(t.minPerHour), f1(t.chargesPerHour), t.crystalsPerHour.toFixed(2)].forEach((x) => tr.appendChild(h('td', null, x))); tr.title = t.top.length ? 'Most frequent destinations: ' + t.top.map((d) => name(d.node) + ' ' + d.hops + '×').join(', ') : ''; tbody.appendChild(tr); });
      tb.appendChild(tbody); body.appendChild(tb);
      const pf = T.tiers.find((x) => x.id === 'perfect_crystal');
      if (pf && pf.top.length) body.appendChild(h('div', 'wk-fine', 'Where the long hops go: ' + pf.top.map((d) => name(d.node) + ' (' + d.hops + '×, ~' + n0(d.avgSteps) + ' steps)').join(', ') + '.'));
      if (T.covered != null) {
        const R = W.runway;
        body.appendChild(h('div', 'wk-fine', 'You hold crystals with a ' + n0(T.covered) + '-step limit, so hops over it are teleported while the charges last' + (R ? ': ' + n0(R.crystals) + ' crystals are about ' + n0(R.charges) + ' charges, and your hops over ' + n0(R.limit) + ' steps use ' + f1(R.chargesPerHour) + ' an hour, so about ' + n0(R.hours) + ' hours of play (' + f1(R.hours / Math.max(0.1, W.measured.hours / Math.max(1, W.days))) + ' days at your recent pace)' : '') + '. ' + (pf.extraHops ? 'A Perfect crystal on top would add ' + f1(pf.extraMinPerHour) + ' min per hour (' + pf.extraHops + ' hops).' : 'A Perfect crystal on top would add nothing: you already hold the lowest limit.')));
      }
    }

    // 3. supply
    body.appendChild(h('div', 'cc-sec', 'Where Perfect crystals come from'));
    const A = S.ancient;
    const ul = h('ul', 'wk-list');
    ul.appendChild(h('li', null, 'Ancient Lich: 1 in 400 kills (needs Slay ' + A.slayNeeded + (A.slayLevel != null ? ', you are ' + A.slayLevel : '') + '). ' + (A.killsPerHour != null ? 'At ' + n0(A.killsPerHour) + ' kills an hour' + (A.measured ? ' (your own Ancient Lich tasks)' : ' (your ' + name(A.basedOn) + ' rate; the Ancient Lich is not logged yet)') + ' that is ' + A.perfectPerHour.toFixed(2) + ' crystals an hour, one per ' + f1(A.hoursPerCrystal) + ' h (' + f1(A.chargesPerHour) + ' charges an hour).' : 'No Lich task is logged yet, so the kill rate is unknown.') + ' The only renewable source.'));
    ul.appendChild(h('li', null, 'Alms Path (one time): ' + S.alms.map((a) => a.qty + ' at Alms ' + a.level + (a.reached == null ? '' : a.reached ? ' (reached)' : ' (not yet)')).join(', ') + '.'));
    ul.appendChild(h('li', null, 'Quests (one time, ' + S.questTotal + ' in all): ' + S.quests.map((q) => q.name + ' ' + q.qty).join(', ') + '.'));
    body.appendChild(ul);
    const sp = W.spend;
    body.appendChild(h('div', 'wk-fine', 'You use ' + (sp.perDay != null ? f1(sp.perDay) + ' crystals a day' : 'no crystals') + ' lately (Perfect ' + n0(sp.perfect) + ', Stable ' + n0(sp.stable) + ', Faulty ' + n0(sp.faulty) + ' over ' + sp.days + ' days, from the change in your bag and bank per task). One crystal holds 5 charges (game data); a teleport uses one charge per hop.'));

    // 4. levers
    const L = W.levers;
    body.appendChild(h('div', 'cc-sec', 'Cheaper moves: levers and free pips'));
    if (!L || !L.rows.length) body.appendChild(h('div', 'cc-hint', ctx.loc ? 'No lever move would save walking right now.' : 'Open Locations and Free Pips once: it reads the lever data this section uses.'));
    else {
      const t = h('div', 'wk-fine'); t.textContent = 'Free moves save ' + f1(L.freeSecPerTask) + ' s of walking per task' + (L.freeMinPerHour != null ? ' (' + f1(L.freeMinPerHour) + ' min an hour)' : '') + '; with credits ' + f1(L.paidSecPerTask) + ' s' + (L.paidMinPerHour != null ? ' (' + f1(L.paidMinPerHour) + ' min an hour)' : '') + '. The plans are in Locations and Free Pips.'; body.appendChild(t);
      const ul2 = h('ul', 'wk-list');
      L.rows.slice(0, 5).forEach((r) => ul2.appendChild(h('li', null, cap(r.skill) + ': ' + r.freeMoves + ' free move' + (r.freeMoves === 1 ? '' : 's') + ' (' + f1(r.freeSec) + ' s per task overall), ' + r.paidMoves + ' paid (' + f1(r.paidSec) + ' s)')));
      body.appendChild(ul2);
    }
    body.appendChild(h('div', 'cc-hint', 'Estimates: walking is measured; the saving assumes every hop over the limit is teleported at one charge; the Lich rate comes from your own logged kills. A bind or home spot is not a game feature here, so the hops are the lever. Display only.'));
    P.setChip(per ? f1(per.minPerHour) + ' min/h over 10k' : f1(M.minPerHour || 0) + ' min/h walking');
    body.scrollTop = top;
  }
  const timer = setInterval(() => { try { if (open && !(document.hidden || window.__ccEcoOn)) render(); } catch (e) { /* keep ticking */ } }, 12000);
  function teardown() {
    clearInterval(timer); try { style.remove(); } catch (e) { /* gone */ }
    P.destroy();
    if (window[NS] && window[NS].teardown === teardown) delete window[NS];
    return 'cc walk-advisor torn down';
  }
  window[NS] = { version: 1, teardown, render, get isOpen() { return open; }, toggle() { setOpen(!open); }, open() { setOpen(true); }, get model() { return model; } };
  render();
  return 'cc walk-advisor loaded';
})();
