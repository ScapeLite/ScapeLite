// ScapeLite Model Check. Display only: how far each ScapeLite estimate can be trusted, measured against your own Task Log.
// Per area (skilling time, skilling XP, Vigor, slay time and XP, walking, drops, roll odds): what was measured against what was predicted, how many rows are behind it, the bias,
// a plain verdict (trust it / use a margin / do not trust it / not enough data), and the known problems of the data. The arithmetic lives in model-check-core.js (tested offline).
// Opens from the ScapeLite menu. Nothing is changed in the game and no weight is changed: proposals are in docs/DATA-ANALYSIS-2026-12.md.
(function () {
  'use strict';
  const NS = '__ccModelCheckUI';
  try { window[NS] && window[NS].teardown && window[NS].teardown(); } catch (e) {}
  const on = () => { try { const v = window.__ccPluginSettings && window.__ccPluginSettings.get('modelCheckEnabled'); return v === undefined ? true : !!v; } catch (e) { return true; } };
  const core = () => window.__ccModelCheck || null;
  const rowsNow = () => { try { const t = window.__ccTaskLog; return t && t.log ? t.log() : null; } catch (e) { return null; } };
  const slayK = () => { try { const t = window.__ccTaskLog, k = t && t.slayK && t.slayK(); return k && k.t ? { time: k.t, xp: k.x } : null; } catch (e) { return null; } };
  const UI = window.__ccUI;
  if (!UI) return 'cc model-check: UI kit not loaded';

  const P = UI.panel({ id: 'cc-model-check', title: 'Model Check', width: 540, height: 'min(700px,84vh)', closable: true, collapsible: true, resizable: true, onClose: () => setOpen(false) });
  const el = P.el;
  let open = false, model = null;
  { const sv0 = UI.store.get('panel:cc-model-check', null); if (sv0 && sv0.open !== undefined) open = !!sv0.open; else P.setOpen(false); }
  function setOpen(v) { open = !!v; P.setOpen(open); render(); }

  const style = document.createElement('style'); style.id = 'cc-model-check-style';
  style.textContent = `
#cc-model-check .cc-stat span,#cc-model-check .cc-stat b{white-space:normal;overflow:visible;text-overflow:clip;overflow-wrap:anywhere;line-height:1.25}
#cc-model-check .mc-note{margin:0 0 calc(8*var(--u,1px));padding:calc(8*var(--u,1px)) calc(10*var(--u,1px));border-radius:calc(8*var(--u,1px));background:var(--cc-bg-2);border:1px solid var(--cc-border);font-size:calc(12*var(--u,1px));line-height:1.45;color:var(--cc-text-dim);overflow-wrap:anywhere}
#cc-model-check .mc-note b{color:var(--cc-text)}
#cc-model-check .mc-card{margin:calc(6*var(--u,1px)) 0;padding:calc(8*var(--u,1px)) calc(10*var(--u,1px));border-radius:calc(8*var(--u,1px));background:var(--cc-bg-2);border:1px solid var(--cc-border);border-left-width:calc(4*var(--u,1px));min-width:0}
#cc-model-check .mc-card[data-v=good]{border-left-color:var(--cc-good,#6fdc8c)}
#cc-model-check .mc-card[data-v=watch]{border-left-color:var(--cc-accent,#ffd24a)}
#cc-model-check .mc-card[data-v=bad]{border-left-color:var(--cc-bad,#ff6b5e)}
#cc-model-check .mc-card[data-v=none]{border-left-color:var(--cc-text-faint,#777)}
#cc-model-check .mc-hd{display:flex;align-items:baseline;gap:calc(8*var(--u,1px));flex-wrap:wrap}
#cc-model-check .mc-hd b{font-size:calc(13.5*var(--u,1px));color:var(--cc-text)}
#cc-model-check .mc-v{font-size:calc(11*var(--u,1px));font-weight:700;letter-spacing:.04em;text-transform:uppercase}
#cc-model-check .mc-card[data-v=good] .mc-v{color:var(--cc-good,#6fdc8c)}
#cc-model-check .mc-card[data-v=watch] .mc-v{color:var(--cc-accent,#ffd24a)}
#cc-model-check .mc-card[data-v=bad] .mc-v{color:var(--cc-bad,#ff6b5e)}
#cc-model-check .mc-card[data-v=none] .mc-v{color:var(--cc-text-faint,#999)}
#cc-model-check .mc-num{margin-left:auto;font-variant-numeric:tabular-nums;font-size:calc(12*var(--u,1px));color:var(--cc-text-dim);white-space:nowrap}
#cc-model-check .mc-what{margin-top:calc(2*var(--u,1px));font-size:calc(11.5*var(--u,1px));color:var(--cc-text-faint);overflow-wrap:anywhere}
#cc-model-check .mc-say{margin-top:calc(3*var(--u,1px));font-size:calc(12*var(--u,1px));color:var(--cc-text);overflow-wrap:anywhere}
#cc-model-check .mc-prob{margin:calc(3*var(--u,1px)) 0 0;padding-left:calc(16*var(--u,1px));font-size:calc(11.5*var(--u,1px));color:var(--cc-text-dim);overflow-wrap:anywhere}
#cc-model-check .mc-prob li{margin:calc(2*var(--u,1px)) 0}
`;
  document.head.appendChild(style);

  const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const n0 = (n) => Math.round(n).toLocaleString('en-US');
  const WORD = { good: 'Trust it', watch: 'Use a margin', bad: 'Do not trust it', none: 'Not enough data' };
  const pct = (b) => (b >= 0 ? '+' : '−') + Math.abs(b * 100).toFixed(1) + '%';

  function card(a) {
    const c = h('div', 'mc-card'); c.dataset.v = a.verdict;
    const hd = h('div', 'mc-hd'); hd.appendChild(h('b', null, a.label)); hd.appendChild(h('span', 'mc-v', WORD[a.verdict]));
    let num = n0(a.n) + ' rows';
    if (a.median != null) num = (a.n < 1 ? '' : 'real ÷ predicted ' + a.median.toFixed(3) + ' (' + pct(a.bias) + ') · ') + num;
    else if (a.share != null && a.id === 'walk') num = 'walking is ' + (a.share * 100).toFixed(1) + '% of task time · ' + num;
    else if (a.p != null) num = 'p = ' + (a.p < 0.001 ? '<0.001' : a.p.toFixed(3)) + ' · ' + num + (a.reference ? ' (last analysis)' : '');
    const nn = h('span', 'mc-num', num); nn.title = a.p25 != null ? 'Middle half of the rows: ' + a.p25.toFixed(3) + ' to ' + a.p75.toFixed(3) + '; 10th to 90th percentile: ' + a.p10.toFixed(3) + ' to ' + a.p90.toFixed(3) : ''; hd.appendChild(nn);
    c.appendChild(hd);
    c.appendChild(h('div', 'mc-what', a.what));
    c.appendChild(h('div', 'mc-say', a.say));
    if (a.problems.length) { const ul = h('ul', 'mc-prob'); a.problems.forEach((t) => ul.appendChild(h('li', null, t))); c.appendChild(ul); }
    return c;
  }

  function render() {
    const C = core();
    if (!on() || !open || !C) { el.classList.remove('show'); return; }
    const rows = rowsNow();
    el.classList.add('show');
    const body = el.querySelector('.bd'), top = body.scrollTop; body.textContent = '';
    if (!rows || !rows.length) { body.appendChild(h('div', 'cc-hint', 'The Task Log is empty (or switched off in Plugins). It fills up as you finish tasks.')); P.setChip('no data'); return; }
    const m = model = C.check(rows, { slayK: slayK() });
    const note = h('div', 'mc-note');
    note.appendChild(h('b', null, 'What is this? ')); note.appendChild(document.createTextNode('ScapeLite predicts how long a task takes and how much XP it gives. Every finished task is logged with what really happened, so each prediction can be checked. "Real ÷ predicted" of 1.000 is a perfect match; 1.150 means it really took 15% more. A coloured bar says how far to trust each estimate.'));
    body.appendChild(note);
    const stats = h('div', 'cc-stats');
    [[m.trusted, 'areas to trust', 'good'], [m.watch, 'use a margin', m.watch ? 'accent' : null], [m.bad, 'do not trust', m.bad ? 'bad' : null], [n0(m.quality.clean), 'clean rows checked', null]].forEach(([v, l, tone]) => { const s = h('div', 'cc-stat'); if (tone) s.dataset.tone = tone; s.appendChild(h('b', null, String(v))); s.appendChild(h('span', null, l)); stats.appendChild(s); });
    body.appendChild(stats);
    body.appendChild(h('div', 'cc-sec', 'Per area'));
    m.areas.forEach((a) => body.appendChild(card(a)));
    body.appendChild(h('div', 'cc-sec', 'The data itself'));
    const q = m.quality, c = h('div', 'mc-card'); c.dataset.v = q.problems.length > 3 ? 'watch' : 'good';
    const hd = h('div', 'mc-hd'); hd.appendChild(h('b', null, 'Task Log rows')); hd.appendChild(h('span', 'mc-num', n0(q.total) + ' rows · ' + n0(q.usable) + ' with a prediction · ' + n0(q.clean) + ' clean')); c.appendChild(hd);
    const ul = h('ul', 'mc-prob'); q.problems.forEach((t) => ul.appendChild(h('li', null, t))); c.appendChild(ul); body.appendChild(c);
    body.appendChild(h('div', 'cc-hint', 'Display only: no weight is changed here. The proposed changes (Vigor extra seconds, slay correction, lever base) are in docs/DATA-ANALYSIS-2026-12.md. Updates every few seconds while open.'));
    P.setChip(m.trusted + ' good · ' + m.watch + ' margin · ' + m.bad + ' bad');
    body.scrollTop = top;
  }
  const timer = setInterval(() => { try { if (open && !(document.hidden || window.__ccEcoOn)) render(); } catch (e) { /* keep ticking */ } }, 10000);
  function teardown() {
    clearInterval(timer); try { style.remove(); } catch (e) { /* gone */ }
    P.destroy();
    if (window[NS] && window[NS].teardown === teardown) delete window[NS];
    return 'cc model-check torn down';
  }
  window[NS] = { version: 1, teardown, render, get isOpen() { return open; }, toggle() { setOpen(!open); }, open() { setOpen(true); }, get model() { return model; } };
  render();
  return 'cc model-check loaded';
})();
