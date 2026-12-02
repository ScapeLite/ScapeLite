// ScapeLite Daily Tools (Lucky Stamp, Bounty Seal, Master's Writ; the once-a-day queue tools of game patch v1.0.6).
// It reads which of the three tools you own and which are ready today (Game Data Bridge: dailyTools), works out the BEST TARGET for each ready tool from
// your queue, and offers that to the "Daily tools" module of the Info Bar, to the "Daily tool ready" alert and to a tools icon on each ScapeLite queue row.
// This file is DISPLAY ONLY: it never clicks, dispatches an event or applies anything in the game. The icon on a queue row hands YOUR OWN real click (isTrusted,
// never a script, a timer, an alert or a hover) to the queue panel (ui-queue.js useDailyTool), which passes it on, one click for one click, to the game's own tools icon
// on the same row. The game then asks for its own confirmation (or lets you choose a tool / the Writ activity): ScapeLite never confirms or chooses for you.
//
// The game's own rules (quoted from its tooltips and patch notes):
//   Lucky Stamp:   "Make this task lucky": 2x xp, 2x rewards, no failed actions (slay: 2x slay XP, 2x combat XP for your training focus, +Luck XP equal to both).
//   Bounty Seal:   "Twice the quantity": 2x XP and 2x rewards (slay: twice the kills).
//   Master's Writ: "Replace this task": any skilling activity you have the level for, at the quantity you pick.
//   Each task can take only one of these tools; each tool works once a day, a new one comes at 00:00 UTC.
(function () {
  'use strict';
  const NS = '__ccDailyTools';
  try { window[NS] && window[NS].teardown && window[NS].teardown(); } catch (e) { /* old copy gone */ }
  const setting = (k, d) => { try { const v = window.__ccPluginSettings && window.__ccPluginSettings.get(k); return v === undefined ? d : v; } catch (e) { return d; } };
  const bridge = () => { const b = window.__ccBridge; return b && typeof b.dailyTools === 'function' ? b : null; };
  const LS_SEEN = 'cc-daily-seen';
  const KEYS = ['stamp', 'seal', 'writ'];
  const TOOL = {
    stamp: { name: 'Lucky Stamp', short: 'Stamp', chip: '★ St', rule: 'Make this task lucky: 2x xp, 2x rewards, no failed actions (slay: 2x slay XP, 2x combat XP for your training focus, +Luck XP equal to both).' },
    seal: { name: 'Bounty Seal', short: 'Seal', chip: '★ Se', rule: 'Twice the quantity: 2x XP and 2x rewards (slay: twice the kills and the loot).' },
    writ: { name: 'Master’s Writ', short: 'Writ', chip: '★ Wr', rule: 'Replace a queued task by any skilling activity you have the level for, at the quantity you pick.' },
  };
  const ONE_PER_TASK = 'Each task can take only one of these daily tools. A new one comes at 00:00 UTC.';

  // ------------------------------------------------------------------ pure part: what is the best target
  const fmtN = (n) => { n = Math.round(n || 0); const a = Math.abs(n); return a >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : a >= 1e4 ? (n / 1e3).toFixed(1) + 'k' : n.toLocaleString('en-US'); };
  const dur = (ms) => { const m = Math.max(0, Math.round(ms / 60000)), h = Math.floor(m / 60); return h > 0 ? h + 'h ' + String(m % 60).padStart(2, '0') + 'm' : m + 'm'; };
  const durS = (s) => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60); return h > 0 ? h + 'h ' + String(m).padStart(2, '0') + 'm' : m + 'm'; };
  const label = (r) => r.name + (r.qty ? ' ×' + r.qty : '');

  // d = bridge.dailyTools(). Returns { ready, used, none, unknown, avg, targets: { stamp?, seal?, writ? } }.
  // Stamp: the queued task that is not lucky yet where doubling pays most (+its XP and rewards, no extra time).
  // Seal: the queued task where twice the quantity pays most above what the same time earns at your queue's average XP an hour.
  // Writ: the queued task with the lowest XP an hour, swapped for the best skilling activity (same time).
  // A task takes one tool only: when Stamp and Seal are both ready the pair is chosen together, and the Writ takes what is left.
  function pickTargets(d) {
    const out = { ready: [], used: [], none: [], unknown: [], avg: 0, targets: {} };
    if (!d || !d.tools) return out;
    KEYS.forEach((k) => {
      const t = d.tools[k] || {};
      if (t.ready) out.ready.push(k);
      else if (t.owned === true) out.used.push(k);
      else if (t.owned === false) out.none.push(k);
      else out.unknown.push(k);
    });
    const rows = (d.rows || []).filter((r) => !r.tool && !r.tutorial && r.xp > 0 && r.sec > 0);
    let sx = 0, ss = 0; rows.forEach((r) => { sx += r.xp; ss += r.sec; });
    out.avg = ss > 0 ? sx / ss * 3600 : 0;
    const stampV = (r) => (r.lucky ? -Infinity : r.xp);
    const sealV = (r) => r.xp - out.avg * r.sec / 3600;
    const wantStamp = out.ready.includes('stamp'), wantSeal = out.ready.includes('seal');
    let ps = null, pb = null;
    if (wantStamp && wantSeal) {
      let best = -Infinity;
      rows.forEach((a) => rows.forEach((b) => { if (a === b) return; const v = stampV(a) + sealV(b); if (v > best) { best = v; ps = a; pb = b; } }));
      if (!ps && rows.length === 1) { if (!rows[0].lucky) ps = rows[0]; else pb = rows[0]; }   // one task only: the Stamp (no extra time) takes it unless it is lucky already
      else if (!ps) pb = rows.slice().sort((x, y) => sealV(y) - sealV(x))[0] || null;           // every queued task is lucky already: only the Seal has a target
    } else if (wantStamp) ps = rows.filter((r) => !r.lucky).sort((x, y) => stampV(y) - stampV(x))[0] || null;
    else if (wantSeal) pb = rows.slice().sort((x, y) => sealV(y) - sealV(x))[0] || null;
    if (ps) {
      out.targets.stamp = { tool: 'stamp', row: ps, gainXp: ps.xp,
        why: 'Doubles ' + label(ps) + ': about +' + fmtN(ps.xp) + ' XP and 2x rewards' + (ps.slay ? ' (slay and combat XP double, Luck XP on top)' : ', no failed actions') + ', no extra time. It is the queued task that is not lucky yet and pays most.' };
    }
    if (pb) {
      const per = pb.sec > 0 ? pb.xp / pb.sec * 3600 : 0;
      out.targets.seal = { tool: 'seal', row: pb, gainXp: pb.xp, extraSec: pb.sec,
        why: 'Twice the quantity of ' + label(pb) + ': about +' + fmtN(pb.xp) + ' XP and 2x rewards for +' + durS(pb.sec) + ' more time (' + fmtN(per) + ' XP/h here, your queue averages ' + fmtN(out.avg) + ' XP/h). It is the queued task where the extra time pays best.' };
    }
    if (out.ready.includes('writ')) {
      const best = (d.writBest || [])[0];
      const left = rows.filter((r) => r !== ps && r !== pb).sort((x, y) => (x.xp / x.sec) - (y.xp / y.sec));
      const row = left[0];
      if (best && row) {
        const now = row.xp / row.sec * 3600;
        if (best.xpHr > now * 1.05) {
          const qty = best.secPerAction > 0 ? Math.max(1, Math.round(row.sec / best.secPerAction)) : null;
          out.targets.writ = { tool: 'writ', row, best, qty, gainXp: (best.xpHr - now) * row.sec / 3600,
            why: 'Swap ' + label(row) + ' (' + fmtN(now) + ' XP/h) for ' + best.name + ' (' + best.skillName + ', about ' + fmtN(best.xpHr) + ' XP/h with your bonus)' + (qty ? ', about ' + qty + ' actions for the same time' : '') + ': about +' + fmtN((best.xpHr - now) * row.sec / 3600) + ' XP. It is your slowest queued task. Check the place and the level in the picker.' };
        }
      }
    }
    return out;
  }
  // text of one tool's line in the card
  function lineOf(k, d, p) {
    const T = TOOL[k], t = (d.tools && d.tools[k]) || {}, tg = p.targets[k];
    if (t.ready) {
      if (tg) return { name: T.name, sub: 'Best: ' + (k === 'writ' ? tg.row.name + ' → ' + tg.best.name : label(tg.row)) + ' · about +' + fmtN(tg.gainXp) + ' XP', right: 'Ready', tone: 'good' };
      return { name: T.name, sub: k === 'writ' ? 'No queued task is slower than the best activity: nothing to swap' : 'No queued task to use it on (all are lucky, already stamped or empty queue)', right: 'Ready', tone: 'good' };
    }
    if (t.owned === true) return { name: T.name, sub: 'Used today', right: 'Used', dim: true, spent: true };
    if (t.owned === false) return { name: T.name, sub: 'Not earned yet (a Mastery trial reward)', right: '–', dim: true };
    return { name: T.name, sub: 'Not known', right: '?', dim: true };
  }
  const LETTER = { stamp: 'L', seal: 'B', writ: 'W' };   // Lucky stamp, Bounty seal, Writ
  // the day and the tools you own: stable while tools are used during the day (using one must not bring the alert back), new on a new day or when you earn another tool
  const sigOf = (d) => (d ? d.day : '') + ':' + KEYS.filter((k) => d && d.tools[k] && d.tools[k].owned === true).map((k) => LETTER[k]).join('');

  // ------------------------------------------------------------------ state (cached for a moment: the module, the alert and the chips share one calculation)
  // The answer is kept in the shared card layer (card-sync.js memo) until the bridge's cheap signature changes (UTC day, tool state, the queue's picks and flags) or 15 s pass,
  // so the queue card, the Info Bar hover card, the module and the alert all get it at once, before anything is drawn.
  let cache = null;
  const compute = () => { const b = bridge(); let d = null; try { d = b ? b.dailyTools() : null; } catch (e) { d = null; } return d && d.ok ? { d, p: pickTargets(d) } : null; };
  function state() {
    const b = bridge(), S = window.__ccCardSync;
    if (b && typeof b.dailyToolsSig === 'function' && S && typeof S.memo === 'function') return S.memo('daily-tools', () => b.dailyToolsSig(), compute, 15000);
    const now = Date.now();
    if (cache && now - cache.at < 1500) return cache.v;
    cache = { at: now, v: compute() };
    return cache.v;
  }
  let seen = ''; try { seen = localStorage.getItem(LS_SEEN) || ''; } catch (e) { seen = ''; }
  function markSeen() {
    const s = state(); if (!s || !s.p.ready.length) return;
    seen = sigOf(s.d); try { localStorage.setItem(LS_SEEN, seen); } catch (e) { /* storage blocked */ }
  }
  const owned = (s) => KEYS.some((k) => s.d.tools[k] && s.d.tools[k].owned === true);

  // The Info Bar module: what is ready, when it resets, and a card with every tool and its best target.
  function bar(o) {
    o = o || {};
    const s = state(); if (!s) return null;
    const { d, p } = s, left = d.nextResetMs - Date.now();
    if (!owned(s)) {
      return { t: 'Daily tools: none yet', short: '–', tip: 'Lucky Stamp, Bounty Seal and Master’s Writ are rewards of the Mastery trials (Feeble, Dire, Savage).',
        rich: { title: 'Daily tools', note: 'None earned yet', blocks: [{ kind: 'text', text: 'Lucky Stamp (Feeble trial), Bounty Seal (Dire trial) and Master’s Writ (Savage trial) are earned from the Mastery trials. Each works once a day.' }] } };
    }
    const parts = [];
    KEYS.forEach((k) => { const t = d.tools[k]; if (!t || t.owned !== true) return; parts.push(TOOL[k].short + (t.ready ? ' ready' : ' used')); });
    let txt = parts.join(' · '); const first = p.ready.map((k) => p.targets[k]).filter(Boolean)[0];
    if (o.target && first) txt += ' → ' + first.row.name;
    if (o.reset !== false) txt += ' · ' + dur(left);
    const blocks = [{ kind: 'rows', rows: KEYS.map((k) => lineOf(k, d, p)) }];
    p.ready.forEach((k) => { const tg = p.targets[k]; if (tg) blocks.push({ kind: 'text', text: TOOL[k].name + ': ' + tg.why }); });
    blocks.push({ kind: 'label', text: 'Rules (the game’s own text)' });
    KEYS.forEach((k) => { if (d.tools[k] && d.tools[k].owned === true) blocks.push({ kind: 'text', text: TOOL[k].name + ' – ' + TOOL[k].rule }); });
    blocks.push({ kind: 'text', text: ONE_PER_TASK + ' The tools icon on a ScapeLite queue row opens the game’s own tools window for that task (the best target has a gold outline and a star): nothing is applied until you confirm in the game.' });
    return { t: txt, short: p.ready.length ? String(p.ready.length) : '–', tone: p.ready.length ? 'good' : undefined,
      tip: (p.ready.length ? p.ready.length + ' daily tool' + (p.ready.length > 1 ? 's' : '') + ' ready. ' : 'All daily tools used. ') + 'New ones in ' + dur(left) + ' (00:00 UTC).',
      rich: { title: 'Daily tools', note: 'New ones in ' + dur(left) + ' (00:00 UTC)', blocks }, dropOrder: [parts.length] };
  }
  // The alert: { key, text, sub, sig } for what is ready and not yet seen, or null.
  function alertInfo() {
    const s = state(); if (!s || !s.p.ready.length) return null;
    const sig = sigOf(s.d); if (seen === sig) return null;
    const { d, p } = s, tgs = p.ready.map((k) => p.targets[k]).filter(Boolean);
    const left = dur(d.nextResetMs - Date.now());
    if (p.ready.length === 1) {
      const k = p.ready[0], tg = p.targets[k];
      return { sig, text: TOOL[k].name + ' ready', sub: (tg ? 'Best on ' + (k === 'writ' ? tg.row.name + ' (swap for ' + tg.best.name + ')' : label(tg.row)) + ': about +' + fmtN(tg.gainXp) + ' XP. ' : 'No good target in your queue right now. ') + 'Resets in ' + left + '.' };
    }
    return { sig, text: p.ready.length + ' daily tools ready: ' + p.ready.map((k) => TOOL[k].short).join(', '),
      sub: (tgs.length ? tgs.map((tg) => TOOL[tg.tool].short + ' on ' + tg.row.name).join(', ') + '. ' : '') + 'Resets in ' + left + '.' };
  }

  // ------------------------------------------------------------------ the tools icon on the ScapeLite queue rows (our own rows, never the game's)
  // A dedicated slot at the right end of each queued row, vertically centred, the same size on every row (the rows reserve it: class has-dt). Hover = a card with EVERY tool
  // you have earned, one row each with the game's icon and its state; a click is handed to the queue panel (see the header).
  const ICON = { stamp: '/assets/icons/items/lucky_stamp.png', seal: '/assets/icons/items/bounty_seal.png', writ: '/assets/icons/items/masters_writ.png' };   // the game's own icons
  const ACTION = { stamp: 'Make this task lucky', seal: 'Double this task', writ: 'Replace this task with one you choose' };                                    // the game's own words
  const effectOf = (k, r) => (k === 'stamp' ? (r && r.slay ? '2x slay XP, 2x combat XP for your training focus, +Luck XP equal to both' : '2x xp, 2x rewards, no failed actions')
    : k === 'seal' ? (r && r.slay ? 'Twice the kills: 2x XP and 2x loot' : 'Twice the quantity: 2x XP and 2x rewards') : 'Any activity you have the level for, at any place you have discovered');
  const style = document.createElement('style'); style.id = 'cc-daily-tools-style';
  style.textContent = [
    '.cc-q-row>.cc-dt-tool,.cc-q-row>.cc-dt-applied{position:absolute;right:calc(7*var(--u,1px));top:50%;transform:translateY(-50%);width:calc(34*var(--u,1px));height:calc(34*var(--u,1px));margin:0;padding:0;display:grid;place-items:center;border-radius:calc(8*var(--u,1px));border:1px solid var(--cc-border-strong,#3a3a50);background:var(--cc-bg-2,#161620);font:inherit;color:inherit;box-sizing:border-box}',
    '.cc-q-row.has-dt{padding-right:calc(48*var(--u,1px))}',
    '.cc-dt-tool{cursor:pointer;transition:border-color .12s,box-shadow .12s,background .12s}',
    '.cc-dt-tool:hover{border-color:var(--cc-text,#dcdce8);background:var(--cc-bg-hover,#22222e)}',
    '.cc-dt-tool:focus-visible{outline:2px solid var(--cc-info,#6ab0ff);outline-offset:1px}',
    '.cc-dt-tool img,.cc-dt-applied img{width:calc(26*var(--u,1px));height:calc(26*var(--u,1px));object-fit:contain;image-rendering:pixelated;display:block}',
    '.cc-dt-tool.is-best{border-color:var(--cc-accent,#ffd24a);box-shadow:0 0 0 1px var(--cc-accent,#ffd24a) inset,0 0 8px color-mix(in srgb,var(--cc-accent,#ffd24a) 45%,transparent)}',
    '.cc-dt-tool.is-best::after{content:"\\2605";position:absolute;right:calc(-3*var(--u,1px));top:calc(-7*var(--u,1px));font-size:calc(12*var(--u,1px));line-height:1;color:var(--cc-accent,#ffd24a);text-shadow:0 0 2px #000}',
    '.cc-dt-n{position:absolute;right:calc(-4*var(--u,1px));bottom:calc(-4*var(--u,1px));min-width:calc(14*var(--u,1px));height:calc(14*var(--u,1px));padding:0 calc(3*var(--u,1px));border-radius:99px;box-sizing:border-box;display:grid;place-items:center;font:700 calc(10*var(--u,1px))/1 system-ui,sans-serif;color:var(--cc-accent-ink,#10101a);background:var(--cc-text-dim,#9a9ab0)}',
    '.cc-dt-applied{opacity:.6;border-style:dashed;cursor:help}',
    '.cc-dt-applied::after{content:"\\2713";position:absolute;right:calc(-3*var(--u,1px));bottom:calc(-5*var(--u,1px));font-size:calc(13*var(--u,1px));line-height:1;color:var(--cc-good,#6fdc8c);text-shadow:0 0 2px #000}',
    '.cc-qroot[data-bp=micro] .cc-q-row>.cc-dt-tool,.cc-qroot[data-bp=micro] .cc-q-row>.cc-dt-applied{width:calc(26*var(--u,1px));height:calc(26*var(--u,1px));right:calc(4*var(--u,1px))}',
    '.cc-qroot[data-bp=micro] .cc-dt-tool img,.cc-qroot[data-bp=micro] .cc-dt-applied img{width:calc(20*var(--u,1px));height:calc(20*var(--u,1px))}',
    '.cc-qroot[data-bp=micro] .cc-q-row.has-dt{padding-right:calc(8*var(--u,1px))}',
    '.cc-dt-tip{width:min(23em,calc(100vw - 32px));display:flex;flex-direction:column;gap:6px;font-size:12px;line-height:1.3;color:var(--cc-text-dim,#9a9ab0)}',
    '.cc-dt-tip b{color:var(--cc-text,#dcdce8);font-weight:600}',
    '.cc-dt-th{color:var(--cc-text,#dcdce8);font-weight:600;overflow-wrap:anywhere}',
    '.cc-dt-tr{display:grid;grid-template-columns:28px minmax(0,1fr) auto;gap:1px 8px;align-items:center}',
    '.cc-dt-tr img{grid-row:1 / span 2;width:26px;height:26px;object-fit:contain;image-rendering:pixelated}',
    '.cc-dt-tr .nm{color:var(--cc-text,#dcdce8);font-weight:600}',
    '.cc-dt-tr .st{justify-self:end;font-weight:600;white-space:nowrap}',
    '.cc-dt-tr .why{grid-column:2 / span 2;overflow-wrap:anywhere}',
    '.cc-dt-tr.ok .st{color:var(--cc-good,#6fdc8c)}.cc-dt-tr.no{opacity:.85}.cc-dt-tr.no .st{color:var(--cc-text-dim,#9a9ab0)}',
    '.cc-dt-best{color:var(--cc-accent,#ffd24a);overflow-wrap:anywhere}',
    '.cc-dt-foot{border-top:1px solid var(--cc-border,#2e2e42);padding-top:5px;overflow-wrap:anywhere}',
  ].join('\n');
  try { document.head.appendChild(style); } catch (e) { /* no head */ }
  // the game's own rule (its _canStamp / _canSeal / _canWrite): a task that already carries a tool or is the tutorial takes none; a lucky task takes no Stamp; the tool must be ready
  const toolsFor = (r, ready) => (!r || r.tool || r.tutorial ? [] : KEYS.filter((k) => ready.indexOf(k) >= 0 && !(k === 'stamp' && r.lucky)));
  // one tool on one task: can it be applied here, and if not, why not (only for tools you have earned)
  function stateOf(k, r, s) {
    const t = (s.d.tools && s.d.tools[k]) || {}; if (t.owned !== true) return null;
    const left = s.d.nextResetMs - Date.now();
    if (!t.ready) return { ok: false, text: 'Used today', why: 'Back in ' + dur(left) + ' (00:00 UTC).' };
    if (r.now) return { ok: false, text: 'Not here', why: 'Not available on the running task.' };
    if (r.tutorial) return { ok: false, text: 'Not here', why: 'Tutorial task.' };
    if (r.tool === k) return { ok: false, text: 'Applied', why: 'Already applied to this task.' };
    if (r.tool) return { ok: false, text: 'Not here', why: 'This task already holds a tool (one per task).' };
    if (k === 'stamp' && r.lucky) return { ok: false, text: 'Not here', why: 'This task is already lucky.' };
    return { ok: true, text: 'Ready', why: ACTION[k] + ': ' + effectOf(k, r) };
  }
  // The hover card: every tool you have earned, its state on THIS task, the best-target reason, and the time left to the reset (it counts down while the card is open).
  function tipNode(r, s) {
    const mk = (tag, cls, t) => { const e = document.createElement(tag); if (cls) e.className = cls; if (t != null) e.textContent = t; return e; };
    const d = mk('div', 'cc-dt-tip'); d.appendChild(mk('div', 'cc-dt-th', 'Daily tools · ' + label(r)));
    KEYS.forEach((k) => {
      const st = stateOf(k, r, s); if (!st) return;
      const row = mk('div', 'cc-dt-tr ' + (st.ok ? 'ok' : 'no')), im = mk('img'); im.src = ICON[k]; im.alt = ''; row.appendChild(im);
      row.appendChild(mk('span', 'nm', TOOL[k].name)); row.appendChild(mk('span', 'st', st.text)); row.appendChild(mk('span', 'why', st.why));
      d.appendChild(row);
    });
    KEYS.forEach((k) => { const tg = s.p.targets[k]; if (tg && tg.row.index === r.index && stateOf(k, r, s) && stateOf(k, r, s).ok) d.appendChild(mk('div', 'cc-dt-best', '★ Best target for the ' + TOOL[k].name + ': ' + tg.why)); });
    const foot = mk('div', 'cc-dt-foot'), tm = mk('b', '', dur(s.d.nextResetMs - Date.now()));
    foot.appendChild(document.createTextNode('New daily tools in ')); foot.appendChild(tm); foot.appendChild(document.createTextNode(' (00:00 UTC). ' + ONE_PER_TASK.replace(/ A new one comes at 00:00 UTC\.$/, '') + ' Click opens the game’s own tools window for this task: nothing is applied until you confirm there.'));
    d.appendChild(foot);
    let n = 0; const iv = setInterval(() => { n++; if (!tm.isConnected && n > 3) { clearInterval(iv); return; } tm.textContent = dur(s.d.nextResetMs - Date.now()); }, 1000);
    return d;
  }
  function paintChips(scope) {
    try { if (!style.isConnected) document.head.appendChild(style); } catch (e) { /* no head */ }   // the stylesheet is what keeps the icon out of the row's grid; without it the icon becomes a grid cell and the row falls apart
    let rows; try { rows = (scope && scope.querySelectorAll ? scope : document).querySelectorAll('.cc-q-row[data-s]'); } catch (e) { return; }
    const on = setting('dailyToolsBadge', true) !== false, s = on ? state() : null, byIdx = {};
    if (s) (s.d.rows || []).forEach((r) => { byIdx[r.index] = r; });
    const queued = [];
    let any = false;
    Array.prototype.forEach.call(rows, (row) => {
      if (row.classList.contains('is-now') || row.classList.contains('cc-q-ghost')) return;
      queued.push(row);
      const idx = Number(row.dataset.s), r = s ? byIdx[idx] : null, list = s ? toolsFor(r, s.p.ready) : [];
      const best = s ? list.filter((k) => s.p.targets[k] && s.p.targets[k].row.index === idx) : [];
      const sig = !s || !r ? '' : r.tool ? 'a:' + r.tool : list.length ? list.join(',') + '|' + best.join(',') + '|' + r.xp + '|' + r.qty + '|' + Object.keys(s.d.tools).map((k) => (s.d.tools[k].owned === true ? (s.d.tools[k].ready ? 1 : 0) : 2)).join('') : '';
      const have = Array.prototype.find.call(row.children, (c) => /(^|\s)cc-dt-(tool|applied)(\s|$)/.test(c.className));
      if (sig) any = true;
      if (have && have.dataset.sig === sig) return;
      if (have) have.remove();
      if (!sig) return;
      let b;
      if (r.tool) {
        b = document.createElement('span'); b.className = 'cc-dt-applied';
        const im = document.createElement('img'); im.src = ICON[r.tool]; im.alt = ''; b.appendChild(im);
      } else {
        b = document.createElement('button'); b.type = 'button'; b.className = 'cc-dt-tool' + (best.length ? ' is-best' : '');
        const im = document.createElement('img'); im.src = ICON[best[0] || list[0]]; im.alt = ''; b.appendChild(im);
        if (list.length > 1) { const nn = document.createElement('i'); nn.className = 'cc-dt-n'; nn.textContent = String(list.length); b.appendChild(nn); }
        b.setAttribute('aria-label', list.map((k) => TOOL[k].name).join(', ') + ' for this task');
        b.addEventListener('pointerdown', (ev) => { ev.stopPropagation(); });   // a press on the icon is not the start of a card drag
        b.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (!ev.isTrusted) return;   // only the player's own click: never a script, a timer, an alert or a hover
          try { const Q = window.__ccQueue; if (Q && Q.useDailyTool) Q.useDailyTool(idx); } catch (e) { /* queue panel not there */ }
        });
      }
      b.dataset.tip = '1';
      const UI = window.__ccUI; let tipped = false;
      try { if (UI && UI.ccTip) { UI.ccTip(b, () => { const s2 = state(), r2 = s2 && (s2.d.rows || []).find((x) => x.index === idx); return s2 && r2 ? tipNode(r2, s2) : null; }); tipped = true; } } catch (e) { tipped = false; }
      if (!tipped) b.title = KEYS.filter((k) => s.d.tools[k] && s.d.tools[k].owned === true).map((k) => { const st = stateOf(k, r, s); return TOOL[k].name + ': ' + st.text + ' (' + st.why + ')'; }).join('\n');
      b.dataset.sig = sig; row.appendChild(b);
    });
    queued.forEach((row) => row.classList.toggle('has-dt', any));   // every queued row keeps the same slot, so the columns line up
  }
  function clearChips() { try { document.querySelectorAll('.cc-dt-tool,.cc-dt-applied').forEach((e) => e.remove()); document.querySelectorAll('.cc-q-row.has-dt').forEach((e) => e.classList.remove('has-dt')); } catch (e) { /* nothing */ } }

  const life = window.__ccLife && window.__ccLife.scope ? window.__ccLife.scope('daily-tools') : null;
  let timer = 0;
  if (life) life.every(1200, paintChips); else timer = setInterval(paintChips, 1200);
  function teardown() {
    if (life) life.dispose(); else clearInterval(timer);
    clearChips(); try { style.remove(); } catch (e) { /* gone */ }
    if (window[NS] && window[NS].teardown === teardown) delete window[NS];
    return 'cc daily-tools torn down';
  }
  window[NS] = { version: 1, teardown, state, flush() { cache = null; try { window.__ccCardSync && window.__ccCardSync.memoDrop && window.__ccCardSync.memoDrop('daily-tools'); } catch (e) { /* none */ } }, bar, alertInfo, markSeen, pickTargets, lineOf, paintChips, TOOL };
  console.log('[cc] daily-tools loaded');
  return 'cc daily-tools loaded';
})();
