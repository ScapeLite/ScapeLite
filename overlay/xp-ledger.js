// ScapeLite XP Ledger. Display only: the XP an hour your tasks REALLY give, per skill and per day.
// The Task Log adds everything that happens while a task runs to that task: crafting or smelting by hand, donating items to the Alms, Luck XP from drops. A plain average over it
// is about double the truth (more in some weeks). The ledger keeps what the task itself earned, takes the clock only from clean time, and shows the rest on its own lines.
// The arithmetic lives in xp-ledger-core.js (tested offline). Opens from the ScapeLite menu. Nothing is changed in the game.
(function () {
  'use strict';
  const NS = '__ccXpLedger';
  try { window[NS] && window[NS].teardown && window[NS].teardown(); } catch (e) {}
  const on = () => { try { const v = window.__ccPluginSettings && window.__ccPluginSettings.get('xpLedgerEnabled'); return v === undefined ? true : !!v; } catch (e) { return true; } };
  const core = () => window.__ccLedgerCore || null;
  const rowsNow = () => { try { const t = window.__ccTaskLog; return t && t.log ? t.log() : null; } catch (e) { return null; } };
  const UI = window.__ccUI;
  if (!UI) return 'cc xp-ledger: UI kit not loaded';

  const P = UI.panel({ id: 'cc-xp-ledger', title: 'XP Ledger', width: 520, height: 'min(680px,82vh)', closable: true, collapsible: true, resizable: true, onClose: () => setOpen(false) });
  const el = P.el;
  let open = false, range = 14, model = null;
  try { const r = UI.store.get('cc-xp-ledger-range', null); if (r != null) range = r; } catch (e) { /* default */ }
  { const sv0 = UI.store.get('panel:cc-xp-ledger', null); if (sv0 && sv0.open !== undefined) open = !!sv0.open; else P.setOpen(false); }
  function setOpen(v) { open = !!v; P.setOpen(open); render(); }

  const style = document.createElement('style'); style.id = 'cc-xp-ledger-style';
  style.textContent = `
#cc-xp-ledger .cc-stat span,#cc-xp-ledger .cc-stat b{white-space:normal;overflow:visible;text-overflow:clip;overflow-wrap:anywhere;line-height:1.25}
#cc-xp-ledger .lg-note{margin:0 0 calc(8*var(--u,1px));padding:calc(8*var(--u,1px)) calc(10*var(--u,1px));border-radius:calc(8*var(--u,1px));background:var(--cc-bg-2);border:1px solid var(--cc-border);font-size:calc(12*var(--u,1px));line-height:1.45;color:var(--cc-text-dim);overflow-wrap:anywhere}
#cc-xp-ledger .lg-note b{color:var(--cc-text)}
#cc-xp-ledger .lg-row{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,2fr) auto;align-items:center;gap:calc(8*var(--u,1px));padding:calc(3*var(--u,1px)) 0;font-size:calc(12.5*var(--u,1px));font-variant-numeric:tabular-nums}
#cc-xp-ledger .lg-row .nm{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
#cc-xp-ledger .lg-row .v{text-align:right;white-space:nowrap}
#cc-xp-ledger .lg-track{position:relative;height:calc(10*var(--u,1px));border-radius:99px;background:var(--cc-bg-3,rgba(255,255,255,.06));overflow:hidden;min-width:0}
#cc-xp-ledger .lg-fill{position:absolute;left:0;top:0;bottom:0;border-radius:99px;background:var(--cc-accent,#ffd24a)}
#cc-xp-ledger .lg-fill.day{background:var(--cc-good,#6fdc8c)}
#cc-xp-ledger .lg-sub{grid-column:1 / -1;font-size:calc(11*var(--u,1px));color:var(--cc-text-faint);margin-top:calc(-2*var(--u,1px));overflow-wrap:anywhere}
#cc-xp-ledger .lg-ranges{display:flex;flex-wrap:wrap;gap:calc(6*var(--u,1px));margin:calc(8*var(--u,1px)) 0 calc(2*var(--u,1px))}
`;
  document.head.appendChild(style);

  const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
  const n0 = (n) => Math.round(n).toLocaleString('en-US');
  const k1 = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'k' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(Math.round(n)));
  const RANGES = [[7, 'Last 7 days'], [14, 'Last 14 days'], [30, 'Last 30 days'], [0, 'All']];

  function stat(parent, v, l, tone, tip) { const s = h('div', 'cc-stat'); if (tone) s.dataset.tone = tone; if (tip) s.title = tip; s.appendChild(h('b', null, v)); s.appendChild(h('span', null, l)); parent.appendChild(s); }

  function render() {
    const C = core();
    if (!on() || !open || !C) { el.classList.remove('show'); return; }
    const rows = rowsNow();
    el.classList.add('show');
    const body = el.querySelector('.bd'), top = body.scrollTop; body.textContent = '';
    if (!rows || !rows.length) { body.appendChild(h('div', 'cc-hint', 'The Task Log is empty (or switched off in Plugins). It fills up as you finish tasks.')); P.setChip('no data'); return; }
    const last = rows[rows.length - 1].ts;
    const m = model = C.ledger(rows, { sinceTs: range ? last - range * 86400 : 0 });
    const note = h('div', 'lg-note'); note.innerHTML = '';
    note.appendChild(h('b', null, 'What is this? ')); note.appendChild(document.createTextNode('The Task Log gives every task all the XP that happened while it ran, including crafting or smelting you did by hand and items you donated to the Alms. A plain average over it is too high. Here each task keeps only the XP it earned itself, and the hours are only the time that is really task time. Everything else is listed apart below.'));
    body.appendChild(note);
    const stats = h('div', 'cc-stats');
    stat(stats, k1(m.taskXph), 'real XP per hour', 'good', 'XP the tasks themselves earned, over their own clean time');
    stat(stats, m.naiveXph ? k1(m.naiveXph) : '–', 'a plain average says', m.inflation > 1.3 ? 'bad' : null, 'Every XP of every row over every second of every row: what the Task Log summary would show');
    stat(stats, m.inflation ? m.inflation.toFixed(1) + '×' : '–', 'too high', m.inflation > 1.3 ? 'bad' : null);
    stat(stats, m.hours.toFixed(1) + ' h', n0(m.used) + ' tasks counted');
    body.appendChild(stats);
    const rg = h('div', 'lg-ranges');
    RANGES.forEach(([d, label]) => { const c = h('button', 'cc-chip' + (d === range ? ' on' : ''), label); c.type = 'button'; c.setAttribute('aria-pressed', d === range ? 'true' : 'false'); c.addEventListener('click', () => { range = d; try { UI.store.set('cc-xp-ledger-range', d); } catch (e) { /* not kept */ } render(); }); rg.appendChild(c); });
    body.appendChild(rg);

    body.appendChild(h('div', 'cc-sec', 'Real XP per hour by skill'));
    const max = Math.max(1, ...m.skills.map((s) => s.xph));
    m.skills.forEach((s) => {
      const r = h('div', 'lg-row'); r.title = cap(s.skill) + ': ' + n0(s.tasks) + ' tasks, ' + s.hours.toFixed(1) + ' h, ' + n0(s.xp) + ' XP, ' + Math.round(s.walkShare * 100) + '% of the time walking';
      r.appendChild(h('span', 'nm', (s.skill === 'slay' ? 'Slay (combat)' : cap(s.skill)) + ' · ' + n0(s.tasks)));
      const tr = h('span', 'lg-track'), f = h('span', 'lg-fill'); f.style.width = Math.max(1, Math.round(100 * s.xph / max)) + '%'; tr.appendChild(f); r.appendChild(tr);
      r.appendChild(h('span', 'v', k1(s.xph) + '/h'));
      body.appendChild(r);
    });

    body.appendChild(h('div', 'cc-sec', 'By day'));
    const days = m.days.slice(-21).reverse(), maxD = Math.max(1, ...days.map((d) => d.xph));
    if (!days.length) body.appendChild(h('div', 'cc-hint', 'No finished task in this range.'));
    days.forEach((d) => {
      const r = h('div', 'lg-row');
      r.appendChild(h('span', 'nm', d.day.slice(5) + ' · ' + d.hours.toFixed(1) + ' h'));
      const tr = h('span', 'lg-track'), f = h('span', 'lg-fill day'); f.style.width = Math.max(1, Math.round(100 * d.xph / maxD)) + '%'; tr.appendChild(f); r.appendChild(tr);
      r.appendChild(h('span', 'v', k1(d.xph) + '/h'));
      if (d.hand > 0 || d.alms > 0) r.appendChild(h('span', 'lg-sub', 'also by hand ' + k1(d.hand) + ' XP · alms ' + k1(d.alms) + ' XP (not in the rate)'));
      body.appendChild(r);
    });

    body.appendChild(h('div', 'cc-sec', 'Not counted in the rate'));
    const kv = h('dl', 'cc-kv');
    const add = (k, v, tip) => { const a = h('dt', null, k), b = h('dd', null, v); b.style.margin = '0'; if (tip) { a.title = tip; b.title = tip; } kv.appendChild(a); kv.appendChild(b); };
    add('By hand', n0(m.handXp) + ' XP', 'XP of other skills in a task, big enough to be something you did yourself: ' + (m.hand.slice(0, 4).map((x) => cap(x.skill) + ' ' + k1(x.xp)).join(', ') || 'none'));
    add('Alms', n0(m.alms) + ' XP', 'XP from donating items to the Alms while a task ran');
    add('Luck', n0(m.luck) + ' XP', 'Luck XP from drops and unlocks');
    add('Stalled', m.stalled.n + ' tasks, ' + m.stalled.hours.toFixed(1) + ' h', 'More than 30 minutes of the clock nobody can explain (page hidden, game paused): left out of the hours and the XP');
    body.appendChild(kv);
    body.appendChild(h('div', 'cc-hint', 'A task counts as having something done by hand when XP in other skills is over 25% of its own XP. Hover a skill or a line for the numbers. Display only: nothing here changes the game.'));
    P.setChip(k1(m.taskXph) + ' XP/h real');
    body.scrollTop = top;
  }
  const timer = setInterval(() => { try { if (open && !(document.hidden || window.__ccEcoOn)) render(); } catch (e) { /* keep ticking */ } }, 8000);
  function teardown() {
    clearInterval(timer); try { style.remove(); } catch (e) { /* gone */ }
    P.destroy();
    if (window[NS] && window[NS].teardown === teardown) delete window[NS];
    return 'cc xp-ledger torn down';
  }
  window[NS] = { version: 1, teardown, render, get isOpen() { return open; }, toggle() { setOpen(!open); }, open() { setOpen(true); }, setRange(d) { range = d; render(); }, get model() { return model; } };
  render();
  return 'cc xp-ledger loaded';
})();
