// Daily tools (Lucky Stamp, Bounty Seal, Master's Writ) tests, plain node, no game: node scripts/test-daily-tools.js   (npm run test:dailytools)
// Loads overlay/daily-tools.js and overlay/alert-bell.js in a sandbox with a stub DOM and a fake game bridge, and proves:
//   - the best target per tool (Stamp: most XP and not lucky yet; Seal: extra time pays best against the queue average; Writ: slowest task -> best activity);
//   - a task takes ONE tool: the Stamp and the Seal never pick the same task, the Writ takes what is left, and tasks that already carry a tool are never offered;
//   - tools that are used today / not earned / unknown are reported as such and get no target;
//   - the Info Bar text and card, the reset time, the "alert" and its answers (seen by hovering the card, used, a new day);
//   - the tools icon on the queue rows (which rows get it, the best target's highlight, the hover card, only a real click of the player is handed on);
//   - nothing in the plugin can click or apply anything (no .click / dispatchEvent in daily-tools.js), and the bridge function is read only.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0, fail = 0;
function ok(cond, name, detail) { if (cond) pass++; else { fail++; console.log('  FAIL ' + name + (detail ? ' -- ' + detail : '')); } }
function section(t) { console.log('\n' + t); }

function stub() {
  const fn = function () {};
  const store = {};
  return new Proxy(fn, {
    get(t, k) {
      if (k === Symbol.toPrimitive) return () => '';
      if (k === 'then') return undefined;
      if (k in store) return store[k];
      if (k === 'length') return 0;
      if (k === 'querySelectorAll' || k === 'getClientRects') return () => [];
      if (k === 'querySelector' || k === 'getElementById') return () => stub();
      if (k === 'classList') return { add() {}, remove() {}, toggle() {}, contains() { return false; } };
      if (k === 'style') return { setProperty() {} };
      return (store[k] = stub());
    },
    set(t, k, v) { store[k] = v; return true; },
    apply() { return stub(); },
    construct() { return stub(); },
  });
}
function makeSandbox() {
  const mem = {};
  const localStorage = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
  const doc = stub();
  doc.hidden = false; doc.createElement = () => stub(); doc.querySelector = () => null; doc.querySelectorAll = () => []; doc.getElementById = () => null;
  const win = { localStorage, document: doc, __ccUI: stub(), addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, innerWidth: 1920, innerHeight: 1080 };
  win.window = win;
  const ctx = vm.createContext(Object.assign(win, {
    document: doc, localStorage, console: { log() {}, warn() {}, error() {} }, Math, JSON, Date, Object, Array, Map, Set, Number, String, Boolean, RegExp, Error, TypeError, isFinite, parseInt, parseFloat,
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {}, requestAnimationFrame: () => 0, performance: { now: () => Date.now() },
    getComputedStyle: () => ({ transform: 'none' }), DOMMatrix: function () { this.a = 1; }, CustomEvent: function () {}, MutationObserver: function () { this.observe = () => {}; this.disconnect = () => {}; },
  }));
  return { ctx, win, mem };
}
const SRC = (f) => fs.readFileSync(path.join(__dirname, '..', 'overlay', f), 'utf8');
function load(ctx, file) { vm.runInContext(SRC(file), ctx, { filename: file }); }

const DAY = 864e5;
// a queue row: xp, sec (time), flags
const row = (index, name, xp, sec, extra) => Object.assign({ index, name, node: 'n', kind: 'skill', skill: 'smith', act: name.toLowerCase(), qty: 100, lucky: false, tool: null, tutorial: false, xp, sec, xpHr: xp / sec * 3600, slay: false }, extra || {});
function makeDay(over) {
  const d = {
    ok: true, day: 20790, nextResetMs: 20791 * DAY, now: 20790 * DAY + 5 * 3600e3,
    tools: { stamp: { owned: true, ready: true, usedToday: null }, seal: { owned: true, ready: true, usedToday: null }, writ: { owned: true, ready: true, usedToday: null } },
    rows: [row(0, 'Copper Bar', 1000, 600), row(1, 'Big Slay', 90000, 3600, { kind: 'slay', slay: true }), row(2, 'Fast Smith', 30000, 1200), row(3, 'Slow Bard', 800, 1800)],
    writBest: [{ skill: 'mine', skillName: 'Mining', act: 'ore', name: 'Titanium Ore', xpHr: 50000, secPerAction: 6 }],
  };
  return Object.assign(d, over || {});
}
function boot(day, settings) {
  const sb = makeSandbox();
  const g = { day };
  sb.win.__ccBridge = { live() {}, dailyTools() { return g.day; } };
  sb.win.__ccPluginSettings = { get: (k) => (settings && k in settings ? settings[k] : undefined) };
  load(sb.ctx, 'daily-tools.js');
  load(sb.ctx, 'alert-bell.js');
  return { sb, g, DT: () => sb.win.__ccDailyTools, AL: () => sb.win.__ccAlerts };
}

section('best targets');
{
  const DT = boot(makeDay()).DT();
  const p = DT.pickTargets(makeDay());
  ok(p.ready.length === 3, 'all three tools are ready', JSON.stringify(p.ready));
  ok(p.targets.stamp && p.targets.stamp.row.name === 'Big Slay', 'Stamp: the task where doubling pays most (90k XP, no extra time)', p.targets.stamp && p.targets.stamp.row.name);
  ok(p.targets.seal && p.targets.seal.row.name !== 'Big Slay', 'Seal: never the task the Stamp took', p.targets.seal && p.targets.seal.row.name);
  ok(p.targets.seal && p.targets.seal.row.name === 'Fast Smith', 'Seal: the task whose extra time pays best against the queue average', p.targets.seal && p.targets.seal.row.name);
  ok(p.targets.writ && p.targets.writ.row.name === 'Slow Bard', 'Writ: swaps your slowest task (800 XP in 30 min)', p.targets.writ && p.targets.writ.row.name);
  ok(p.targets.writ && p.targets.writ.best.name === 'Titanium Ore' && p.targets.writ.qty === 300, 'Writ: the best activity, and a quantity that takes the same time (1800 s / 6 s)', JSON.stringify(p.targets.writ && p.targets.writ.qty));
  const rows = Object.keys(p.targets).map((k) => p.targets[k].row.index);
  ok(new Set(rows).size === rows.length, 'a task takes one tool only: three different targets', JSON.stringify(rows));
  ok(/XP/.test(p.targets.stamp.why) && /slay/i.test(p.targets.stamp.why), 'the reason carries the numbers and the slay rule for a slay task', p.targets.stamp.why);
}
section('only one tool ready');
{
  const DT = boot(makeDay()).DT();
  const d1 = makeDay({ tools: { stamp: { owned: true, ready: true }, seal: { owned: true, ready: false, usedToday: true }, writ: { owned: false, ready: false } } });
  const p = DT.pickTargets(d1);
  ok(p.ready.join() === 'stamp' && p.used.join() === 'seal' && p.none.join() === 'writ', 'ready / used / not earned are told apart', JSON.stringify([p.ready, p.used, p.none]));
  ok(p.targets.stamp && !p.targets.seal && !p.targets.writ, 'only the ready tool has a target');
  const d2 = makeDay({ tools: { stamp: { owned: true, ready: false, usedToday: true }, seal: { owned: true, ready: true }, writ: { owned: false, ready: false } } });
  const p2 = DT.pickTargets(d2);
  ok(p2.targets.seal && p2.targets.seal.row.name === 'Big Slay', 'Seal alone (Stamp used): the task whose extra time pays best, now the big one', p2.targets.seal && p2.targets.seal.row.name);
  const d3 = makeDay({ tools: { stamp: { owned: null, ready: null }, seal: { owned: null, ready: null }, writ: { owned: null, ready: null } } });
  const p3 = DT.pickTargets(d3);
  ok(p3.unknown.length === 3 && !Object.keys(p3.targets).length, 'unknown fields (the game renamed something): nothing ready, no target, no crash');
}
section('tasks that cannot take a tool');
{
  const DT = boot(makeDay()).DT();
  const d = makeDay({ rows: [row(0, 'Already Lucky', 80000, 3600, { lucky: true }), row(1, 'Stamped', 70000, 3600, { tool: 'stamp' }), row(2, 'Tutorial', 99999, 60, { tutorial: true }), row(3, 'Plain', 5000, 1200)] });
  const p = DT.pickTargets(d);
  ok(p.targets.stamp && p.targets.stamp.row.name === 'Plain', 'Stamp: not an already lucky task, not one that holds a tool, not the tutorial', p.targets.stamp && p.targets.stamp.row.name);
  ok(!p.targets.seal || p.targets.seal.row.name !== 'Plain' || p.targets.stamp.row.name !== 'Plain', 'Seal and Stamp never share a task');
  const lone = makeDay({ rows: [row(0, 'Only', 5000, 1200)] });
  const q = DT.pickTargets(lone);
  ok(q.targets.stamp && q.targets.stamp.row.name === 'Only' && !q.targets.seal, 'one task: the Stamp (no extra time) takes it, the Seal has nothing left');
  const lucky = makeDay({ rows: [row(0, 'L1', 5000, 1200, { lucky: true }), row(1, 'L2', 6000, 1200, { lucky: true })] });
  const r = DT.pickTargets(lucky);
  ok(!r.targets.stamp && r.targets.seal, 'every task lucky: no Stamp target, the Seal still has one');
  const none = DT.pickTargets(makeDay({ rows: [] }));
  ok(!Object.keys(none.targets).length, 'empty queue: no targets');
}
section('the Writ needs a real gain');
{
  const DT = boot(makeDay()).DT();
  const d = makeDay({ writBest: [{ skill: 'mine', skillName: 'Mining', act: 'a', name: 'Meh', xpHr: 100, secPerAction: 6 }] });
  const p = DT.pickTargets(d);
  ok(!p.targets.writ, 'no activity beats the slowest queued task: no Writ target', JSON.stringify(p.targets.writ));
  const line = DT.lineOf('writ', d, p);
  ok(/nothing to swap/.test(line.sub), 'the card says why: ' + line.sub);
}

section('Info Bar module and card');
{
  const t = boot(makeDay());
  const b = t.DT().bar({ reset: true });
  ok(b && /Stamp ready/.test(b.t) && /Seal ready/.test(b.t) && /Writ ready/.test(b.t), 'the bar text lists the ready tools', b && b.t);
  ok(b && /\d+h \d\dm|\d+m$/.test(b.t), 'and the time to the reset', b && b.t);
  const nb = t.DT().bar({ reset: false });
  ok(nb && !/\dh \d\dm/.test(nb.t), 'the reset time can be switched off', nb && nb.t);
  const tg = t.DT().bar({ reset: false, target: true });
  ok(tg && /→ Big Slay/.test(tg.t), 'the best target can be shown in the bar', tg && tg.t);
  ok(b && b.rich && b.rich.blocks[0].kind === 'rows' && b.rich.blocks[0].rows.length === 3, 'the card has a row per tool');
  ok(b && JSON.stringify(b.rich.blocks).indexOf('Make this task lucky') >= 0 && JSON.stringify(b.rich.blocks).indexOf('only one of these daily tools') >= 0, 'the card quotes the game’s rules');
  ok(b && b.tone === 'good', 'ready tools make the module green');
  t.g.day = makeDay({ tools: { stamp: { owned: true, ready: false, usedToday: true }, seal: { owned: false, ready: false }, writ: { owned: false, ready: false } } });
  const used = boot(t.g.day).DT().bar({});
  ok(used && /Stamp used/.test(used.t) && !used.tone, 'used today: "Stamp used", no green', used && used.t);
  const none = boot(makeDay({ tools: { stamp: { owned: false }, seal: { owned: false }, writ: { owned: false } } })).DT().bar({});
  ok(none && /none yet/.test(none.t), 'nothing earned: "none yet" with a hover that says where they come from', none && none.t);
}

section('the alert');
{
  const t = boot(makeDay(), { alertDailyTool: true });
  t.AL().run();
  const a = t.AL().alerts.find((x) => x.key === 'daily-tools');
  ok(a && /3 daily tools ready/.test(a.text), 'one alert while tools are ready', a && a.text);
  ok(a && /Big Slay/.test(a.sub), 'it names the target', a && a.sub);
  ok(a && a.sig === '20790:LBW', 'the signature is the day and the tools you own', a && a.sig);
  t.DT().markSeen();
  t.AL().run();
  ok(!t.AL().alerts.some((x) => x.key === 'daily-tools'), 'seen (the card was hovered): the alert is gone');
  // using a tool changes what is ready: the alert is about the new situation
  t.g.day = makeDay({ tools: { stamp: { owned: true, ready: false, usedToday: true }, seal: { owned: true, ready: true }, writ: { owned: true, ready: true } } });
  t.DT().flush(); t.AL().run();
  ok(!t.AL().alerts.some((x) => x.key === 'daily-tools'), 'a tool used after the card was seen: still quiet (nothing new became ready)');
  // a new day: everything is ready again, the alert returns
  t.g.day = makeDay({ day: 20791, nextResetMs: 20792 * DAY });
  t.DT().flush(); t.AL().run();
  ok(t.AL().alerts.some((x) => x.key === 'daily-tools'), 'a new day brings the alert back');
  // everything used: nothing to say
  t.g.day = makeDay({ day: 20791, nextResetMs: 20792 * DAY, tools: { stamp: { owned: true, ready: false, usedToday: true }, seal: { owned: true, ready: false, usedToday: true }, writ: { owned: false, ready: false } } });
  t.DT().flush(); t.AL().run();
  ok(!t.AL().alerts.some((x) => x.key === 'daily-tools'), 'every tool used: no alert');
  // one tool: the single-tool text
  const one = boot(makeDay({ tools: { stamp: { owned: true, ready: true }, seal: { owned: false }, writ: { owned: false } } }), { alertDailyTool: true });
  one.AL().run();
  const a1 = one.AL().alerts.find((x) => x.key === 'daily-tools');
  ok(a1 && a1.text === 'Lucky Stamp ready' && /Best on Big Slay/.test(a1.sub), 'single tool: "Lucky Stamp ready" with the best target', a1 && JSON.stringify([a1.text, a1.sub]));
  // switched off in the settings
  const off = boot(makeDay(), { alertDailyTool: false });
  off.AL().run();
  ok(!off.AL().alerts.some((x) => x.key === 'daily-tools'), 'the setting switches the alert off');
}

section('the tools icon on the queue rows');
{
  // a tiny fake DOM: just enough to see which rows get an icon, where it sits, what it looks like, what the hover card lists and what a click does
  const mkEl = (tag) => {
    const e = { tag, className: '', dataset: {}, children: [], listeners: {}, attrs: {}, title: '', textContent: '', removed: false, type: '', src: '', alt: '', isConnected: true };
    const cl = () => e.className.split(/\s+/).filter(Boolean);
    e.classList = { contains: (c) => cl().indexOf(c) >= 0, toggle: (c, on) => { const l = cl().filter((x) => x !== c); if (on) l.push(c); e.className = l.join(' '); } };
    e.appendChild = (c) => { e.children.push(c); c.parent = e; return c; };
    e.remove = () => { e.removed = true; if (e.parent) e.parent.children = e.parent.children.filter((x) => x !== e); };
    e.addEventListener = (t, fn) => { (e.listeners[t] = e.listeners[t] || []).push(fn); };
    e.setAttribute = (k, v) => { e.attrs[k] = v; };
    return e;
  };
  const mkRow = (idx, cls) => { const r = mkEl('div'); r.className = 'cc-q-row ' + (cls || ''); r.dataset.s = String(idx); return r; };
  const sbx = makeSandbox();
  const rowsDom = [mkRow(0), mkRow(1), mkRow(2), mkRow(3), mkRow(4, 'is-now')];
  const tips = [];
  sbx.win.document.createElement = mkEl; sbx.win.document.head = mkEl('head'); sbx.win.document.createTextNode = (x) => ({ className: '', textContent: x, children: [] });
  const scope = { querySelectorAll: (sel) => (/cc-q-row/.test(sel) ? rowsDom : []) };
  sbx.win.document.querySelectorAll = scope.querySelectorAll;
  sbx.win.__ccUI = { ccTip: (el, fn) => { tips.push({ el, fn }); } };
  const day = makeDay({ rows: [row(0, 'Lucky Mob', 5000, 600, { lucky: true }), row(1, 'Stamped Bar', 900, 600, { tool: 'stamp' }), row(2, 'Big Slay', 90000, 3600, { kind: 'slay', slay: true }), row(3, 'Tutorial', 100, 60, { tutorial: true })] });
  day.tools = { stamp: { owned: true, ready: true, usedToday: null }, seal: { owned: true, ready: false, usedToday: true }, writ: { owned: false, ready: false, usedToday: null } };
  sbx.win.__ccBridge = { live() {}, dailyTools() { return day; } };
  sbx.win.__ccPluginSettings = { get: () => undefined };
  const calls = [];
  sbx.win.__ccQueue = { useDailyTool: (i) => { calls.push(i); return true; } };
  load(sbx.ctx, 'daily-tools.js');
  sbx.win.__ccDailyTools.paintChips();
  const iconOf = (r) => r.children.find((c) => /cc-dt-(tool|applied)/.test(c.className)) || null;
  ok(iconOf(rowsDom[0]) === null, 'a lucky task gets no Lucky Stamp icon (the game’s own rule)');
  ok(iconOf(rowsDom[1]) && /cc-dt-applied/.test(iconOf(rowsDom[1]).className), 'a task that already holds a tool shows it as applied (not clickable)');
  ok(iconOf(rowsDom[2]) && /cc-dt-tool/.test(iconOf(rowsDom[2]).className) && /is-best/.test(iconOf(rowsDom[2]).className), 'the best target has the icon with the highlight', iconOf(rowsDom[2]) && iconOf(rowsDom[2]).className);
  ok(iconOf(rowsDom[3]) === null, 'the tutorial task gets none');
  ok(iconOf(rowsDom[4]) === null, 'the current task gets none');
  ok(rowsDom.slice(0, 4).every((r) => r.classList.contains('has-dt')) && !rowsDom[4].classList.contains('has-dt'), 'every queued row reserves the same slot (has-dt), so the icons line up; the current task does not');
  ok(rowsDom[2].children.indexOf(iconOf(rowsDom[2])) >= 0, 'the icon is a child of the row itself (a dedicated slot, not inside the title)');
  const b = iconOf(rowsDom[2]);
  ok(b.children.length === 1 && /lucky_stamp\.png$/.test(b.children[0].src), 'it carries the game’s own Lucky Stamp icon (only the ready tools)', b.children.map((c) => c.src).join(','));
  ok(tips.length === 2 && tips[0].el === iconOf(rowsDom[1]) && tips[1].el === b, 'both the icon and the applied mark have a hover card');
  // the hover card lists every tool you have earned (never the unearned one) with its state on THIS task
  const flat = (n) => [n.className + ':' + (n.textContent || '')].concat((n.children || []).map(flat).flat());
  const tn = tips[1].fn(); const txt = flat(tn).join(' | ');
  ok(/Lucky Stamp/.test(txt) && /Bounty Seal/.test(txt) && !/Master/.test(txt), 'the card lists the Stamp and the Seal (earned) and not the Writ (not earned)', txt.slice(0, 300));
  ok(/Ready/.test(txt) && /2x slay XP, 2x combat XP/.test(txt), 'a tool that can be applied says Ready with the game’s effect text (slay wording for a slay task)');
  ok(/Used today/.test(txt) && /Back in \d/.test(txt), 'a tool used today says so and when it is back (time to 00:00 UTC)', txt.slice(0, 400));
  ok(/Best target for the Lucky Stamp/.test(txt) && /nothing is applied until you confirm/.test(txt), 'the best-target reason and the confirmation note are there');
  const tl = tips[0].fn(); const txtA = flat(tl).join(' | ');
  ok(/Applied/.test(txtA) && /Already applied to this task/.test(txtA) && /Used today/.test(txtA), 'the card of a task that holds a tool: applied here, the other tool used today', txtA.slice(0, 300));
  // why a tool cannot be applied: lucky, holds a tool, tutorial
  const lucky = tips.length; sbx.win.__ccDailyTools.flush();
  const st = (r) => { const t = sbx.win.__ccDailyTools.state(); return t; };
  b.listeners.click[0]({ isTrusted: false, stopPropagation() {} });
  ok(calls.length === 0, 'a click that is not the player’s own (a script, a timer) does nothing');
  b.listeners.click[0]({ isTrusted: true, stopPropagation() {} });
  ok(calls.length === 1 && calls[0] === 2, 'the player’s own click goes to the queue panel once, for that row', JSON.stringify(calls));
  let stopped = false; b.listeners.pointerdown[0]({ stopPropagation() { stopped = true; } });
  ok(stopped, 'a press on the icon does not start a card drag');
  sbx.win.__ccDailyTools.paintChips();
  ok(rowsDom[2].children.filter((c) => /cc-dt-/.test(c.className) && !c.removed).length === 1, 'painting again does not add a second icon');
  // a hover card is painted in the FIRST paint: paintChips(root) works on a root that is not in the page yet (the Info Bar builds its card before attaching it)
  const detached = { querySelectorAll: (sel) => (/cc-q-row/.test(sel) ? [mkRow(2), mkRow(3)] : []) };
  const rr = detached.querySelectorAll('.cc-q-row'); detached.querySelectorAll = () => rr;
  sbx.win.document.querySelectorAll = () => [];   // the page itself has no rows: only the scope has
  sbx.win.__ccDailyTools.paintChips(detached);
  ok(rr[0].children.some((c) => /cc-dt-tool/.test(c.className)), 'paintChips(root) draws the icon into a card that is not attached yet (no waiting for the next tick)');
  sbx.win.document.querySelectorAll = scope.querySelectorAll;
  // the answer is kept until the bridge signature changes
  let n = 0, sigv = 'a'; const day2 = makeDay();
  const sb2 = makeSandbox(); sb2.win.__ccBridge = { live() {}, dailyTools() { n++; return day2; }, dailyToolsSig() { return sigv; } };
  const memos = new Map(); sb2.win.__ccCardSync = { memo(key, sigFn, fn) { const sg = String(sigFn()), m = memos.get(key); if (m && m.sg === sg) return m.v; const v = fn(); memos.set(key, { sg, v }); return v; }, memoDrop(k) { memos.delete(k); } };
  sb2.win.__ccPluginSettings = { get: () => undefined };
  load(sb2.ctx, 'daily-tools.js'); const D2 = sb2.win.__ccDailyTools;
  D2.state(); D2.state(); D2.state();
  ok(n === 1, 'the state is computed once and shared until the signature changes', String(n));
  sigv = 'b'; D2.state();
  ok(n === 2, 'a new signature (the queue or a tool changed) recomputes it', String(n));
  // switched off in the settings
  const off = makeSandbox(); const rows2 = [mkRow(0), mkRow(1), mkRow(2)];
  off.win.document.createElement = mkEl; off.win.document.head = mkEl('head'); off.win.document.querySelectorAll = (sel) => (/cc-q-row/.test(sel) ? rows2 : []);
  off.win.__ccBridge = { live() {}, dailyTools() { return day; } }; off.win.__ccPluginSettings = { get: (k) => (k === 'dailyToolsBadge' ? false : undefined) };
  load(off.ctx, 'daily-tools.js'); off.win.__ccDailyTools.paintChips();
  ok(rows2.every((r) => !iconOf(r) && !r.classList.contains('has-dt')), 'the setting switches the icons off');
}

section('the queue panel passes the click on (source)');
{
  const q = SRC('ui-queue.js').replace(/\r\n/g, '\n');
  const at = q.indexOf('function useDailyTool'), body = q.slice(at, q.indexOf('\n  }\n', at));
  ok(at > 0, 'useDailyTool exists in ui-queue.js');
  ok((body.match(/\.click\(\)/g) || []).length === 1 && /fwd-ok/.test(body), 'it clicks exactly one game element, marked fwd-ok', String((body.match(/\.click\(\)/g) || []).length));
  ok(/uq-stamp/.test(body) && /rowsFresh\(\)/.test(body) && /moveQ\.active\(\)/.test(body), 'it targets the game’s own tools icon, after the same freshness check as every other forward, and not while moves are syncing');
  ok(!/confirm|querySelector\('\.uq-tool|uq-tools-confirm|Stamp'\)/.test(body.replace(/\/\/.*$/gm, '')), 'it never touches the game’s confirmation window');
  const dt = SRC('daily-tools.js');
  ok(/isTrusted/.test(dt) && /useDailyTool/.test(dt), 'daily-tools.js only hands over a click that is isTrusted');
  const bell = SRC('alert-bell.js');
  ok(!/useDailyTool/.test(bell) && !/useDailyTool/.test(SRC('ui-bar.js')), 'neither the alert nor the Info Bar module can apply a tool');
}

section('display only: nothing is pressed');
{
  const src = SRC('daily-tools.js');
  ok(!/\.click\s*\(/.test(src) && !/dispatchEvent\s*\(/.test(src) && !/\.submit\s*\(/.test(src), 'daily-tools.js never clicks or dispatches an event');
  ok(!/fetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon/.test(src), 'and never talks to the network');
  const br = SRC('game-bridge.js');
  const at = br.indexOf('dailyTools: function'), end = br.indexOf('// ---- Roll odds', at);
  const body = br.slice(at, end);
  ok(at > 0 && end > at, 'the bridge function was found');
  ok(!/G\.use|G\.apply|G\.confirm|\.click\s*\(|dispatchEvent|G\.[a-zA-Z_]+\s*=[^=]/.test(body.replace(/G\[dayKey\]/g, '')), 'the bridge function only reads (no game call that changes anything, no assignment to the game)');
  ok(/luckyStampReady|hasLuckyStamp/.test(body) && /bountySealReady/.test(body) && /mastersWritReady/.test(body), 'it asks the game’s own ready checks');
}

console.log('\n' + (fail ? fail + ' FAILED, ' : '') + pass + ' checks passed');
process.exit(fail ? 1 : 0);
