// ScapeLite Crafting Potential. DISPLAY-ONLY: in the Smith / Craft / Imbue / Brew windows the XP bar at the top also shows
// what you COULD reach if you crafted with every material in your bank, using the most XP-efficient recipes first.
//   - Within a level: the part of the bar the extra XP would fill (gold stripes after your current progress).
//   - Whole levels: the bar is filled to the end and a row of level chips shows each level you would gain, the last chip
//     showing how far into the next level you would be ("+3 levels and 40%").
// Recipes come from the game's own constants and your bank from the Game Data Bridge. Nothing is crafted for you.
(function () {
  'use strict';
  const NS = '__ccCraftPot';
  try { window[NS] && window[NS].teardown && window[NS].teardown(); } catch (e) {}
  const on = () => { try { const s = window.__ccPluginSettings; return !(s && s.get && s.get('craftPotential') === false); } catch (e) { return true; } };
  const TABS = { 'tab-smith': 'smith', 'tab-craft': 'craft', 'tab-imbue': 'imbue', 'tab-brew': 'brew' };

  let tbl = null, loading = false;
  async function loadTbl() {
    if (tbl || loading) return; loading = true;
    try { tbl = (await (await fetch('https://play.scapewatch.com/shared/data/xp-table.json')).json()).xpForLevel || null; } catch (e) { /* retry next tick */ } finally { loading = false; }
  }
  function levelOf(xp) { let l = 1; while (tbl[l + 1] != null && tbl[l + 1] <= xp) l++; return l; }
  function frac(xp) { const l = levelOf(xp), lo = tbl[l], hi = tbl[l + 1]; return { lvl: l, p: hi != null && hi > lo ? Math.max(0, Math.min(1, (xp - lo) / (hi - lo))) : 1, max: hi == null }; }

  // Potions that help every task (movement: Swift / Fleet / Haste, and Potions of Discovery) are crafted before XP-efficient ones.
  const PRIORITY = /^(swift|fleet|haste)_potion|^potion_of_discovery/;
  const prio = (r) => (r.id && PRIORITY.test(r.id) ? 6 : 1);
  // Greedy fractional-knapsack over the recipes of one skill: most XP per material unit first.
  // k = how many crafts one unit of material is worth: 1 with no saves, 1 / (1 - save chance) on average (a craft that saves keeps its materials).
  // The XP is what the game really pays: base x (1 + the skill's XP bonus), the same bonus the queue and the XP tracker use.
  function potentialXp(skill, d, k) {
    k = k > 1 ? k : 1;
    const mul = 1 + ((d.bonus && d.bonus[skill]) || 0);
    const stock = {}; Object.keys(d.held || {}).forEach((id) => { stock[id] = d.held[id] * k; });
    let recipes = [];
    if (skill === 'brew') {
      recipes = (d.finishing || []).map((r) => ({ id: r.resultId, tier: r.tier, mats: [[r.unfPotionId, 1], [r.rawId, 1], r.procId ? [r.procId, 1] : null].filter((m) => m && m[0]), xp: r.xp }));
    } else {
      recipes = Object.keys(d.equip || {}).map((k) => d.equip[k]).filter((r) => r && r.skill === skill).map((r) => ({ mats: (r.materials || []).map((m) => [m.itemId, m.qty]), xp: r.xpPerCraft, id: Object.keys(d.equip).find((k) => d.equip[k] === r), tier: null }));
      recipes.forEach((r) => { if (r.id && d.tiers) r.tier = d.tiers[r.id]; });
    }
    // A recipe needs its tier's level in this skill: T0 = 1, T1 = 10, T2 = 20 ... T10 = 99 (the Material Tiers list in the window).
    const lvl = (d.levels && d.levels[skill]) || 99;
    const need = (t) => (t == null ? 1 : t <= 0 ? 1 : Math.min(99, t * 10));
    recipes = recipes.filter((r) => need(r.tier) <= lvl);
    recipes = recipes.filter((r) => r.xp > 0 && r.mats.length).sort((a, b) => prio(b) * b.xp / b.mats.reduce((s, m) => s + m[1], 0) - prio(a) * a.xp / a.mats.reduce((s, m) => s + m[1], 0));
    let total = 0, crafts = 0, base = 0; const lines = [], byId = {};
    const take = (r, n, coll) => {
      r.mats.forEach(([id, q]) => { stock[id] -= n * q; });
      total += n * r.xp * mul; base += n * r.xp; crafts += n;
      const key = r.id || JSON.stringify(r.mats);
      let ln = byId[key];
      if (!ln) { ln = byId[key] = { id: r.id, n: 0, xpEach: r.xp * mul, baseEach: r.xp, xp: 0, mats: {}, coll: false }; lines.push(ln); }
      ln.n += n; ln.xp += n * r.xp * mul; ln.coll = ln.coll || !!coll;
      r.mats.forEach(([id, q]) => { ln.mats[id] = (ln.mats[id] || 0) + q * n; });
    };
    const can = (r) => { let n = Infinity; r.mats.forEach(([id, q]) => { n = Math.min(n, Math.floor((stock[id] || 0) / q)); }); return isFinite(n) ? n : 0; };
    // 1) Anything that is not in your collection log yet comes first: one craft of each logs it.
    if (d.logged) recipes.slice().sort((a, b) => b.xp - a.xp).forEach((r) => { if (r.id && d.logged[r.id] === false && can(r) >= 1) take(r, 1, true); });
    // 2) The rest: most XP per material first.
    for (const r of recipes) {
      const n = can(r);
      if (!(n > 0)) continue;
      take(r, n, false);
    }
    lines.forEach((ln) => { ln.mats = Object.keys(ln.mats).map((k) => [k, ln.mats[k]]); });
    lines.sort((x, y) => (y.coll ? 1 : 0) - (x.coll ? 1 : 0) || y.xp - x.xp);
    return { xp: total, baseXp: base, crafts, lines, k };
  }
  // The potential as a range. Your chance to save materials makes the same bank last longer, but only on average: with no saves at all the crafts are exactly
  // what the materials allow (low = guaranteed); expected = every unit is worth 1 / (1 - s) crafts; high = a lucky streak (the 90th percentile of a negative binomial,
  // normal approximation). Low is the no-save plan, high is capped at the game's save cap through the chance itself.
  function potentialRange(skill, d) {
    const s = Math.max(0, Math.min(0.95, (d.save && d.save[skill]) || 0));
    const none = potentialXp(skill, d, 1);
    if (!(s > 0) || !(none.crafts > 0)) return { low: none, lo: none, exp: none, hi: none, high: none, s };
    const M = none.crafts, mean = M / (1 - s), sd = Math.sqrt(M * s) / (1 - s), z = 1.2816;
    const exp = potentialXp(skill, d, 1 / (1 - s));
    const lo = potentialXp(skill, d, Math.max(1, (mean - z * sd) / M));   // 10th percentile: bad luck on the saves
    const hi = potentialXp(skill, d, Math.max(1 / (1 - s), (mean + z * sd) / M));   // 90th percentile: good luck
    return { low: none, lo, exp, hi, high: hi, s };
  }

  const style = document.createElement('style');
  style.id = 'cc-craftpot-style';
  style.textContent = `
.header-xp-bar{position:relative}
.header-xp-bar .header-xp-bar-label{position:relative;z-index:2;text-shadow:0 0 4px #000,0 0 3px #000}
.cc-pot-fill{z-index:1;position:absolute;top:0;bottom:0;pointer-events:none;border-radius:0 2px 2px 0;background:repeating-linear-gradient(135deg,rgba(255,210,74,.55) 0 7px,rgba(255,160,40,.55) 7px 14px);background-size:20px 20px;animation:ccPotMove 1.4s linear infinite;box-shadow:0 0 8px rgba(255,200,60,.55)}
@keyframes ccPotMove{to{background-position:20px 0}}
.cc-pot-lbl{position:absolute;right:8px;top:50%;transform:translateY(-50%);font:600 12px/1 system-ui,sans-serif;color:#fff1c2;text-shadow:0 0 4px #000,0 0 3px #000;pointer-events:none;white-space:nowrap;z-index:3}
.cc-pot-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:5px 12px 4px;font:12px/1 system-ui,sans-serif;color:#cfd3dc}
.cc-pot-row .hd{color:var(--cc-accent);font-weight:700;letter-spacing:.06em;text-transform:uppercase;font-size:11px;margin-right:4px}
.cc-pot-chip{display:inline-flex;align-items:center;justify-content:center;min-width:34px;height:18px;padding:0 7px;border-radius:9px;background:linear-gradient(180deg,var(--cc-accent),#e0a82a);color:#2a1a0a;font-weight:700;font-size:11px;box-shadow:0 0 6px rgba(255,200,60,.5)}
.cc-pot-chip.part{position:relative;overflow:hidden;background:var(--cc-border);color:#fff1c2;min-width:64px;box-shadow:none;border:1px solid rgba(255,210,74,.5)}
.cc-pot-chip.part i{position:absolute;left:0;top:0;bottom:0;background:linear-gradient(90deg,#e0a82a,var(--cc-accent));opacity:.85}
.cc-pot-chip.part span{position:relative;text-shadow:0 0 3px #000}
.cc-pot-more{color:var(--cc-text-dim)}
.cc-pot-sum{margin-left:6px;color:#9aa4b8}
.cc-pot-fill,.cc-pot-lbl{pointer-events:auto;cursor:help}
.cc-pot-row{cursor:help}
.proc-detail-xp[data-cc-xp]{white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis}
.cc-pot-tip .cb{padding:6px 12px 7px;border-bottom:1px solid rgba(255,255,255,.08);font-size:12px}
.cc-pot-tip .cb .fm{color:var(--cc-text-dim);font-size:11.5px;margin-bottom:5px}
.cc-pot-tip .cb .kv{display:grid;grid-template-columns:max-content 1fr;gap:2px 12px}
.cc-pot-tip .cb .k{color:var(--cc-text-dim)}
.cc-pot-tip .cb .v{color:#e6e9f0;font-weight:600;min-width:0}
.cc-pot-tip .cb .nt{color:var(--cc-text-dim);font-size:11px;margin-top:5px}
.cc-pot-tip{position:fixed;z-index:100010;width:460px;max-width:calc(100vw - 12px);max-height:68vh;display:flex;flex-direction:column;background:var(--cc-bg-2);border:1px solid rgba(255,210,74,.45);border-radius:10px;box-shadow:0 12px 36px rgba(0,0,0,.7);color:var(--cc-text);font:13px/1.35 system-ui,sans-serif;overflow:hidden}
.cc-pot-tip .th{padding:9px 12px;background:#1b1b26;border-bottom:1px solid rgba(255,255,255,.08)}
.cc-pot-tip .th b{color:var(--cc-accent);font-weight:600}
.cc-pot-tip .th div{color:var(--cc-text-dim);font-size:11.5px;margin-top:2px}
.cc-pot-tip .tb{overflow-y:auto;padding:4px 6px;scrollbar-width:thin;scrollbar-color:var(--cc-border-strong) transparent}
.cc-pot-tip .r{display:grid;grid-template-columns:24px 1fr 52px 62px;gap:8px;align-items:center;padding:4px 6px;border-radius:6px}
.cc-pot-tip .r:hover{background:rgba(255,255,255,.06)}
.cc-pot-tip .r img{width:22px;height:22px;image-rendering:pixelated}
.cc-pot-tip .r .nm{min-width:0}
.cc-pot-tip .r .nm span{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cc-pot-tip .r .nm small{display:flex;align-items:center;gap:4px;color:var(--cc-text-dim);font-size:11px;flex-wrap:wrap}
.cc-pot-tip .r .nm small img{width:13px;height:13px}
.cc-pot-tip .r .n{text-align:right;color:#cfd3dc}
.cc-pot-tip .r .x{text-align:right;color:var(--cc-accent);font-weight:600}
.cc-pot-tip .tf{white-space:pre-line;padding:8px 12px;background:#1b1b26;border-top:1px solid rgba(255,255,255,.08);color:#cfd3dc;font-size:12px}
@media (prefers-reduced-motion:reduce){.cc-pot-fill{animation:none}}`;
  document.head.appendChild(style);

  const fmt = (n) => (n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e4 ? (n / 1e3).toFixed(1) + 'k' : Math.round(n).toLocaleString('en-US'));
  // " (likely A to B XP, C without saves)" when the save chance makes a difference
  function rangeText(rg, long) {
    if (!rg || !(rg.s > 0) || rg.hi.xp <= rg.low.xp) return '';
    return (long ? '\n' : ' · ') + 'Your ' + Math.round(rg.s * 100) + '% save chance: likely ' + fmt(rg.exp.xp) + ' (' + fmt(rg.lo.xp) + ' to ' + fmt(rg.hi.xp) + '), ' + fmt(rg.low.xp) + ' with no saves at all';
  }
  // The recipe cards of the game show the BASE XP of a craft. Add what you really get: "+297 XP" (the game lists 225).
  function decorateCards(skill, d) {
    const mul = 1 + ((d.bonus && d.bonus[skill]) || 0);
    const tab = document.querySelector('.modal-main .tab-content.active, .modal-main [id^="tab-"].active') || document;
    tab.querySelectorAll('.proc-detail-xp, .brew-detail-xp').forEach((e) => {
      const cur0 = (e.textContent || '').trim(); if (e.dataset.ccXp === cur0) return;   // already rewritten by us; a card the game redraws is plain again and is rewritten again
      const m = /^\+([\d,]+) XP$/.exec(cur0); if (!m) return;
      const b = parseInt(m[1].replace(/,/g, ''), 10); if (!(b > 0) || !(mul > 1)) return;
      e.textContent = '+' + Math.round(b * mul).toLocaleString('en-US') + ' XP'; e.dataset.ccXp = e.textContent;      e.title = 'XP you get with your ' + skillName[skill] + ' XP bonus: ' + b.toLocaleString('en-US') + ' x ' + mul.toFixed(3) + '. The game lists ' + b.toLocaleString('en-US') + ' (before the bonus).';
    });
  }
  let lastKey = '', row = null, cur = null, tip = null, tipT = 0, deco = null, cardMo = null;
  // The game redraws a card's XP text now and then: put the real XP back at once (a mutation callback runs before the next paint), not on the next 0.7 s tick.
  function watchCards() {
    if (cardMo) return;
    const main = document.querySelector('.modal-main'); if (!main) return;
    const isXp = (n) => { const e = n && n.nodeType === 3 ? n.parentElement : n; return !!(e && e.closest && (e.closest('.proc-detail-xp, .brew-detail-xp') || (e.querySelector && e.querySelector('.proc-detail-xp, .brew-detail-xp')))); };
    try { cardMo = new MutationObserver((list) => { if (deco && on() && list.some((m) => isXp(m.target) || Array.from(m.addedNodes).some(isXp))) { try { decorateCards(deco.skill, deco.d); } catch (e) { /* next tick */ } } }); cardMo.observe(main, { subtree: true, childList: true, characterData: true }); } catch (e) { cardMo = null; }
  }
  const skillName = { smith: 'Smith', craft: 'Craft', imbue: 'Imbue', brew: 'Brew' };
  const pctText = (v, dp) => (v * 100).toFixed(dp == null ? 1 : dp).replace(/\.0+$/, '') + '%';
  // The calculation, compact: the two percentages, the formula, the totals, and what is not counted.
  function calcRows(skill, pot, rg, bonus) {
    const nf = (n) => Math.round(n).toLocaleString('en-US'), s = rg && rg.s > 0 ? rg.s : 0;
    const rows = [
      ['XP bonus', '+' + pctText(bonus) + ' (' + skillName[skill] + ')'],
      ['Save materials', s > 0 ? pctText(s) : 'none'],
      ['Base XP', nf(pot.baseXp || 0)],
      ['Bonus XP added', '+' + nf(Math.max(0, pot.xp - (pot.baseXp || 0)))],
      ['Total XP', '+' + nf(pot.xp)],
      ['Crafts expected', nf(pot.crafts) + (s > 0 && rg.hi.crafts > rg.lo.crafts ? ' (likely ' + nf(rg.lo.crafts) + ' to ' + nf(rg.hi.crafts) + ', ' + nf(rg.low.crafts) + ' with no saves)' : '')]
    ];
    return rows;
  }
  function calcBlock(skill, pot, rg, bonus) {
    const box = document.createElement('div'); box.className = 'cb';
    const f = document.createElement('div'); f.className = 'fm';
    f.textContent = 'XP per craft = base × (1 + bonus). Each material unit counts as 1 ÷ (1 − save chance) crafts.';
    box.appendChild(f);
    const g = document.createElement('div'); g.className = 'kv';
    calcRows(skill, pot, rg, bonus).forEach(([k, v]) => { const a = document.createElement('span'); a.className = 'k'; a.textContent = k; const b = document.createElement('span'); b.className = 'v'; b.textContent = v; g.appendChild(a); g.appendChild(b); });
    box.appendChild(g);
    const nt = document.createElement('div'); nt.className = 'nt';
    nt.textContent = 'Not included: lucky tasks (double XP), other XP sources, materials you do not hold yet.';
    box.appendChild(nt);
    return box;
  }
  const iconOf = (id) => '/assets/icons/items/' + id + '.png';
  function closeTip() { clearTimeout(tipT); if (tip) { tip.remove(); tip = null; } }
  function openTip(anchor) {
    clearTimeout(tipT);
    if (tip || !cur) return;
    const { skill, pot, rg, a, z, names } = cur;
    const el = document.createElement('div'); el.className = 'cc-pot-tip';
    const nm = (id) => (names && names[id]) || id;
    const gained = z.lvl - a.lvl;
    el.innerHTML = '<div class="th"><b></b><div></div></div><div class="calc"></div><div class="tb"></div><div class="tf"></div>';
    el.querySelector('.calc').appendChild(calcBlock(skill, pot, rg, cur.bonus || 0));
    el.querySelector('.th b').textContent = skillName[skill] + ' \u2013 crafting potential';
    el.querySelector('.th div').textContent = 'Crafting with everything in your bank. New collection log entries (★) first, then the most XP per material. Nothing is crafted for you.';
    const tb = el.querySelector('.tb');
    pot.lines.forEach((ln) => {
      const r = document.createElement('div'); r.className = 'r';
      const im = document.createElement('img'); im.src = iconOf(ln.id); im.addEventListener('error', () => { im.style.visibility = 'hidden'; }); r.appendChild(im);
      const c = document.createElement('div'); c.className = 'nm';
      const t = document.createElement('span'); t.textContent = (ln.coll ? '★ ' : '') + nm(ln.id); t.title = nm(ln.id) + (ln.coll ? ' – new collection log entry' : ''); if (ln.coll) t.style.color = '#ffe27a'; c.appendChild(t);
      const sm = document.createElement('small');
      ln.mats.forEach(([id, q]) => { const mi = document.createElement('img'); mi.src = iconOf(id); mi.title = nm(id); mi.addEventListener('error', () => { mi.style.display = 'none'; }); sm.appendChild(mi); sm.appendChild(document.createTextNode(q.toLocaleString('en-US') + '  ')); });
      c.appendChild(sm); r.appendChild(c);
      const n = document.createElement('div'); n.className = 'n'; n.textContent = '\u00d7' + ln.n.toLocaleString('en-US'); n.title = fmt(ln.xpEach) + ' XP each (' + ln.baseEach + ' base)'; r.appendChild(n);
      const x = document.createElement('div'); x.className = 'x'; x.textContent = '+' + fmt(ln.xp); r.appendChild(x);
      tb.appendChild(r);
    });
    el.querySelector('.tf').textContent = pot.crafts.toLocaleString('en-US') + ' crafts \u00b7 +' + Math.round(pot.xp).toLocaleString('en-US') + ' XP \u00b7 Lv ' + a.lvl + ' (' + Math.round(a.p * 100) + '%) \u2192 Lv ' + z.lvl + (z.max ? ' (max)' : ' (' + Math.round(z.p * 100) + '%)') + (gained > 0 ? '  =  +' + gained + (gained === 1 ? ' level' : ' levels') : '') + rangeText(rg, true);
    el.addEventListener('mouseenter', () => clearTimeout(tipT)); el.addEventListener('mouseleave', () => { tipT = setTimeout(closeTip, 200); });
    document.body.appendChild(el);
    const r = anchor.getBoundingClientRect(), K = window.__ccUI;
    if (K && K.place) K.place(el, r, { mode: 'stack', align: 'center', gap: 8, margin: 6 });   // the shared placement: on screen, and apart from any other open tip or card
    else {
      const er = el.getBoundingClientRect();
      el.style.left = Math.max(6, Math.min(innerWidth - er.width - 6, r.left + r.width / 2 - er.width / 2)) + 'px';
      el.style.top = Math.min((window.__ccVH ? window.__ccVH() : window.innerHeight) - er.height - 6, r.bottom + 8) + 'px';
    }
    tip = el;
  }
  const hoverOn = (e) => { const t = e.target && e.target.closest ? e.target.closest('.cc-pot-fill, .cc-pot-lbl, .cc-pot-row') : null; if (t) openTip(t); };
  const hoverOff = (e) => { const t = e.target && e.target.closest ? e.target.closest('.cc-pot-fill, .cc-pot-lbl, .cc-pot-row') : null; if (t) tipT = setTimeout(closeTip, 250); };
  document.addEventListener('mouseover', hoverOn, true); document.addEventListener('mouseout', hoverOff, true);
  function clear() { closeTip(); document.querySelectorAll('.cc-pot-fill, .cc-pot-lbl, .cc-pot-row').forEach((e) => e.remove()); row = null; lastKey = ''; cur = null; }

  function tick() {
    if (!on()) { clear(); return; }
    const ov = document.querySelector('.modal-overlay');
    if (!ov || getComputedStyle(ov).display === 'none') { if (lastKey) clear(); return; }
    const act = window.__ccDom.modalTab();
    const skill = act ? TABS[act.id] : null;
    const bar = document.querySelector('.modal-main .header-xp-bar');
    if (!skill || !bar || getComputedStyle(bar).display === 'none') { if (lastKey) clear(); return; }
    loadTbl();
    const b = window.__ccBridge;
    if (!tbl || !b || !b.craft) return;
    const d = b.craft();
    if (!d || d.xp == null || d.xp[skill] == null) return;
    const curXp = d.xp[skill];
    const rg = potentialRange(skill, d), pot = rg.exp;
    decorateCards(skill, d);
    deco = { skill, d }; watchCards();
    const key = [skill, Math.round(curXp), pot.xp, pot.crafts, rg.low.xp, rg.lo.xp, rg.hi.xp].join('|');
    if (key === lastKey && bar.querySelector('.cc-pot-fill, .cc-pot-lbl') != null === (pot.xp > 0)) return;
    lastKey = key;
    bar.querySelectorAll('.cc-pot-fill, .cc-pot-lbl').forEach((e) => e.remove());
    if (row) { row.remove(); row = null; }
    if (!(pot.xp > 0)) { cur = null; return; }
    const a = frac(curXp), z = frac(curXp + pot.xp);
    cur = { skill, pot, rg, a, z, names: d.names || {}, bonus: (d.bonus && d.bonus[skill]) || 0 };
    const gained = z.lvl - a.lvl;
    const fillEl = bar.querySelector('.header-xp-bar-fill');
    const startPct = fillEl && fillEl.style.width ? parseFloat(fillEl.style.width) : a.p * 100;
    const f = document.createElement('div'); f.className = 'cc-pot-fill';
    f.style.left = startPct + '%';
    f.style.width = (gained >= 1 ? 100 - startPct : Math.max(0.4, (z.p - a.p) * 100)) + '%';
    bar.appendChild(f);
    const l = document.createElement('div'); l.className = 'cc-pot-lbl';
    l.textContent = gained >= 1 ? '✦ +' + gained + (gained === 1 ? ' level' : ' levels') + (z.max ? ' (max)' : ' + ' + Math.round(z.p * 100) + '%') : '✦ +' + fmt(pot.xp) + ' XP → ' + Math.round(z.p * 100) + '%';
    l.title = 'If you craft with every material in your bank: ' + pot.crafts.toLocaleString('en-US') + ' crafts, +' + Math.round(pot.xp).toLocaleString('en-US') + ' XP' + rangeText(rg);
    bar.appendChild(l);
    if (gained >= 1) {
      row = document.createElement('div'); row.className = 'cc-pot-row';
      const hd = document.createElement('span'); hd.className = 'hd'; hd.textContent = 'Potential'; row.appendChild(hd);
      const lv = []; for (let x = a.lvl + 1; x <= z.lvl; x++) lv.push(x);
      const chip = (n) => { const c = document.createElement('span'); c.className = 'cc-pot-chip'; c.textContent = 'Lv ' + n; return c; };
      const show = lv.length > 7 ? lv.slice(0, 3).concat([null], lv.slice(-3)) : lv;
      show.forEach((n) => { if (n == null) { const m = document.createElement('span'); m.className = 'cc-pot-more'; m.textContent = '… +' + (lv.length - 6) + ' more …'; row.appendChild(m); } else row.appendChild(chip(n)); });
      if (!z.max) { const pc = document.createElement('span'); pc.className = 'cc-pot-chip part'; pc.title = 'Progress into level ' + (z.lvl + 1); pc.innerHTML = '<i></i><span></span>'; pc.firstChild.style.width = Math.round(z.p * 100) + '%'; pc.lastChild.textContent = Math.round(z.p * 100) + '% → ' + (z.lvl + 1); row.appendChild(pc); }
      const sm = document.createElement('span'); sm.className = 'cc-pot-sum'; sm.textContent = '+' + Math.round(pot.xp).toLocaleString('en-US') + ' XP from ' + pot.crafts.toLocaleString('en-US') + ' crafts' + rangeText(rg);
      row.appendChild(sm);
      bar.parentElement.insertBefore(row, bar.nextSibling);
    }
  }
  const timer = setInterval(() => { try { if (!(document.hidden || window.__ccEcoOn)) tick(); } catch (e) { /* keep ticking */ } }, 700);
  setTimeout(tick, 400);

  function teardown() {
    clearInterval(timer); clear(); style.remove(); if (cardMo) { cardMo.disconnect(); cardMo = null; }
    document.removeEventListener('mouseover', hoverOn, true); document.removeEventListener('mouseout', hoverOff, true);
    if (window[NS] && window[NS].teardown === teardown) delete window[NS];
    return 'cc craft-potential torn down';
  }
  window[NS] = { version: 2, teardown, potentialXp, potentialRange, decorateCards, calcRows, tick };
  console.log('[cc] craft-potential loaded');
  return 'cc craft-potential loaded';
})();
