// Alert quality tests (plain node, no game): node scripts/test-alerts.js   (npm run test:alerts)
// Loads overlay/alert-bell.js in a sandbox with a stub DOM, a fake clock and a fake game bridge, and proves:
//   - a new pet / lucky tool / very rare drop is announced once, never again (not after the list is cut to 40, not after a restart);
//   - a half-loaded read of the game (no XP yet, empty collections, tools not unlocked yet) never becomes the baseline and never re-announces what was seen;
//   - four or more new events of one kind in one poll are a reload artefact: absorbed, not announced;
//   - gem drops join one summary alert for half an hour (setting alertRareGroup); the old behaviour is a setting away;
//   - Go there acts at once: the tab button is pressed in the click itself, the item is rung a frame or two after the game opens it (no 250 ms wait, no 1.8 s wait
//     for an alert without an item).
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
let pass = 0, fail = 0;
const ok = (c, n, d) => { if (c) pass++; else { fail++; console.log('  FAIL ' + n + (d ? ' -- ' + d : '')); } };
const section = (t) => console.log('\n' + t);

function stub() {
  const fn = function () {}, store = {};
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

// a fake clock with timers and animation frames, so Go there can be timed without a browser
function makeSandbox(mem, settings) {
  const localStorage = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
  const doc = stub();
  doc.hidden = false; doc.createElement = () => stub(); doc.querySelector = () => null; doc.querySelectorAll = () => []; doc.getElementById = () => null;
  const clock = { now: 1700000000000, timers: [], seq: 0 };
  const win = { localStorage, document: doc, __ccUI: stub(), addEventListener() {}, removeEventListener() {}, dispatchEvent() {}, innerWidth: 1920, innerHeight: 1080 };
  win.window = win;
  const D = function (...a) { return a.length ? new Date(...a) : new Date(clock.now); };
  D.now = () => clock.now; D.UTC = Date.UTC; D.parse = Date.parse;
  const addTimer = (fn, ms) => { const t = { fn, at: clock.now + (ms || 0), id: ++clock.seq }; clock.timers.push(t); return t.id; };
  const ctx = vm.createContext(Object.assign(win, {
    document: doc, localStorage, console, Math, JSON, Date: D, Object, Array, Map, Set, Number, String, Boolean, RegExp, Error, TypeError, isFinite, parseInt, parseFloat,
    setTimeout: (fn, ms) => addTimer(fn, ms), clearTimeout(id) { clock.timers = clock.timers.filter((t) => t.id !== id); },
    setInterval: () => 0, clearInterval() {}, requestAnimationFrame: (fn) => addTimer(fn, 16), performance: { now: () => clock.now },
    getComputedStyle: () => ({ transform: 'none' }), DOMMatrix: function () { this.a = 1; }, CustomEvent: function () {}, MutationObserver: function () { this.observe = () => {}; this.disconnect = () => {}; },
  }));
  win.__ccPluginSettings = { get: (k) => (settings && k in settings ? settings[k] : undefined) };
  const advance = (ms) => {
    const end = clock.now + ms;
    for (;;) {
      const due = clock.timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      clock.timers = clock.timers.filter((t) => t !== due); clock.now = Math.max(clock.now, due.at); due.fn();
    }
    clock.now = end;
  };
  return { ctx, win, clock, advance };
}
const load = (ctx) => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'overlay', 'alert-bell.js'), 'utf8'), ctx, { filename: 'alert-bell.js' });

// a fake game: drop tables, pets and lucky tools, with a "loaded" switch (before it, the game gives empty reads)
function makeGame() {
  const g = { loaded: true, got: {}, pets: { fish: [0, 0] }, lucky: { fish: [0, 0] }, mobs: ['rat', 'goblin'], items: ['mithril_axe', 'mithril_mace', 'mithril_helmet', 'stab_amulet', 'savage_gem', 'feeble_gem', 'dire_gem', 'culling_knife'] };
  const names = { savage_gem: '[T3] Savage Gem', feeble_gem: '[T1] Feeble Gem', dire_gem: '[T2] Dire Gem' };
  g.bridge = {
    live() {}, alertState() { return null; },
    dropState() {
      return {
        totalXp: g.loaded ? 1000 : 0, totalKills: 10,
        mobs: g.mobs.map((m) => ({ id: m, name: m, drops: g.items.map((i) => ({ id: i, name: names[i] || i, n: 1000, got: g.loaded ? g.got[m + '|' + i] || 0 : 0 })) })),
        pets: Object.keys(g.pets).map((s) => ({ skill: s, name: s, normal: g.loaded ? g.pets[s][0] : 0, shiny: g.loaded ? g.pets[s][1] : 0 })),
        lucky: Object.keys(g.lucky).map((s) => ({ skill: s, name: s, id: s + '_t', sid: s + '_s', owned: g.loaded && !!g.lucky[s][0], shinyOwned: g.loaded && !!g.lucky[s][1] })),
      };
    },
  };
  return g;
}
function boot(game, mem, settings) {
  const sb = makeSandbox(mem || {}, Object.assign({ alertRare: true, alertPets: true, alertEvent: false }, settings || {}));
  sb.win.__ccBridge = game.bridge; load(sb.ctx); return sb;
}
const AL = (sb) => sb.win.__ccAlerts;
const texts = (sb) => AL(sb).alerts.map((a) => a.text);
const poll = (sb) => { sb.clock.now += 20000; AL(sb).run(); };

section('a new rare drop is announced once, never again');
{
  const g = makeGame(), mem = {}, sb = boot(g, mem);
  AL(sb).run();
  ok(texts(sb).length === 0, 'baseline: nothing is announced for what you already have');
  g.got['rat|mithril_axe'] = 1793706993932; poll(sb);
  ok(texts(sb).length === 1 && /mithril_axe/.test(texts(sb)[0]), 'a new rare drop gives one alert', JSON.stringify(texts(sb)));
  for (let i = 0; i < 5; i++) poll(sb);
  ok(texts(sb).length === 1, 'polling again does not add it again');
  // more than forty distinct events push the first out of the saved list (cut to 40): the first must not come back
  for (let i = 0; i < 45; i++) g.items.push('x' + i);
  for (let r = 0; r < 45; r++) { g.got['goblin|x' + r] = 1793800000000 + r; poll(sb); }
  const n0 = AL(sb).alerts.length;
  ok(n0 >= 40, 'the list holds the newest events', String(n0));
  const snapGone = JSON.parse(mem['cc-alerts-snap']); delete snapGone.drops['rat|mithril_axe']; mem['cc-alerts-snap'] = JSON.stringify(snapGone);
  const sb2 = boot(g, mem); AL(sb2).run(); poll(sb2); poll(sb2);
  ok(!texts(sb2).some((t) => /mithril_axe/.test(t)) || texts(sb2).filter((t) => /mithril_axe/.test(t)).length <= 1, 'an old key is not announced twice, even with its snapshot entry gone');
  ok(texts(sb2).filter((t) => /mithril_axe/.test(t)).length === 0, 'an old key that fell out of the saved list is not announced again', JSON.stringify(texts(sb2).filter((t) => /mithril_axe/.test(t))));
}

section('a restart does not announce again');
{
  const g = makeGame(), mem = {}, sb = boot(g, mem);
  AL(sb).run(); g.got['rat|mithril_axe'] = 1793706993932; poll(sb);
  ok(texts(sb).length === 1, 'announced');
  const sb2 = boot(g, mem); AL(sb2).run();
  ok(texts(sb2).length === 1, 'after a restart the same single event is still listed (once)');
  // the saved list and the snapshot are lost (storage cleared) but the memory of announced keys stays
  delete mem['cc-alerts-events']; delete mem['cc-alerts-snap'];
  const sb3 = boot(g, mem); AL(sb3).run(); poll(sb3);
  ok(texts(sb3).length === 0, 'with the list and the snapshot gone the announced memory still stops a repeat', JSON.stringify(texts(sb3)));
}

section('a half-loaded read of the game is not a baseline');
{
  const g = makeGame(), mem = {};
  g.got['rat|mithril_axe'] = 1793706993932; g.got['rat|mithril_mace'] = 1793706993933; g.got['rat|mithril_helmet'] = 1793706993934; g.got['rat|stab_amulet'] = 1793706993935; g.got['goblin|culling_knife'] = 1793706993936;
  g.pets.fish = [1, 0]; g.lucky.fish = [1, 1];
  const sb1 = boot(g, mem); AL(sb1).run();
  poll(sb1); g.loaded = false; poll(sb1); poll(sb1); g.loaded = true; poll(sb1); poll(sb1);
  ok(texts(sb1).length === 0, 'the game goes empty for a moment (restart, reconnect) and comes back: nothing is announced', JSON.stringify(texts(sb1)));
  // a second restart where the game is unloaded for the first polls, then loaded
  g.loaded = false; const s2 = boot(g, mem); AL(s2).run(); poll(s2); g.loaded = true; poll(s2); poll(s2);
  ok(texts(s2).length === 0, 'restart with the game still loading: no flood', JSON.stringify(texts(s2)));
  // brand new profile: unloaded first, then the full read: that is a baseline, not 5 + 2 events
  const g2 = makeGame(); Object.assign(g2.got, g.got); g2.pets.fish = [1, 0]; g2.lucky.fish = [1, 1]; g2.loaded = false;
  const s3 = boot(g2, {}); AL(s3).run(); poll(s3); g2.loaded = true; poll(s3); poll(s3);
  ok(texts(s3).length === 0, 'first start, unloaded first and loaded later: no flood', JSON.stringify(texts(s3)));
}

section('pets and lucky tools');
{
  const g = makeGame(), mem = {}, sb = boot(g, mem);
  AL(sb).run(); g.lucky.fish = [0, 1]; poll(sb);
  ok(texts(sb).length === 1 && /SHINY/.test(texts(sb)[0]), 'a new shiny lucky tool is one alert', JSON.stringify(texts(sb)));
  g.loaded = false; poll(sb); g.loaded = true; poll(sb); poll(sb);
  ok(texts(sb).length === 1, 'the same shiny tool does not come back after the game goes empty and loads again (was announced up to three times)');
}

section('a burst is absorbed, a single event is not');
{
  const g = makeGame(), mem = {}, sb = boot(g, mem);
  AL(sb).run();
  ['rat|mithril_axe', 'rat|mithril_mace', 'rat|mithril_helmet', 'rat|stab_amulet'].forEach((k, i) => { g.got[k] = 1793706993930 + i; });
  poll(sb);
  ok(texts(sb).length === 0, 'four brand-new events in one poll are a reload artefact, absorbed', JSON.stringify(texts(sb)));
  poll(sb); ok(texts(sb).length === 0, 'and they stay absorbed');
  g.got['goblin|culling_knife'] = 1793706999999; poll(sb);
  ok(texts(sb).length === 1, 'the next real drop is announced');
}

section('gems join one summary for half an hour');
{
  const g = makeGame(), mem = {}, sb = boot(g, mem);
  AL(sb).run();
  g.got['rat|savage_gem'] = 1793700000001; poll(sb); sb.clock.now += 5 * 60000;
  g.got['rat|feeble_gem'] = 1793700000002; poll(sb); sb.clock.now += 5 * 60000;
  g.got['goblin|savage_gem'] = 1793700000003; poll(sb);
  ok(texts(sb).length === 1, 'three gems in 10 minutes are one alert', JSON.stringify(texts(sb)));
  ok(/3 gems dropped/.test(texts(sb)[0] || ''), 'the summary says how many', texts(sb)[0]);
  const a = AL(sb).alerts[0] || {};
  ok(/Savage Gem ×2/.test(a.sub || '') && /Feeble Gem/.test(a.sub || ''), 'the summary lists them', a.sub);
  ok((a.detail || []).length === 3, 'the hover has one line per drop');
  sb.clock.now += 40 * 60000; g.got['goblin|dire_gem'] = 1793700000004; poll(sb);
  ok(texts(sb).length === 2, 'a gem after half an hour is a new alert', JSON.stringify(texts(sb)));
  // a dismissed summary: the next gem starts a new one (the dismissal map is what the x button writes)
  const sbd = boot(g, mem); AL(sbd).run();
  const key = AL(sbd).alerts[0].key; mem['cc-alerts-dismissed'] = JSON.stringify({ [key]: '' });
  const sbe = boot(g, mem); g.items.push('x'); AL(sbe).run();
  ok(!AL(sbe).alerts.some((x) => x.key === key), 'a dismissed summary stays gone');
}
{
  const g = makeGame(), mem = {}, sb = boot(g, mem, { alertRareGroup: false });
  AL(sb).run();
  g.got['rat|savage_gem'] = 1793700000001; poll(sb); g.got['rat|feeble_gem'] = 1793700000002; poll(sb); g.got['goblin|savage_gem'] = 1793700000003; poll(sb);
  ok(texts(sb).length === 3, 'with the setting off every gem is its own alert (the old behaviour)', JSON.stringify(texts(sb)));
}

section('Go there acts at once');
{
  const sb = boot(makeGame(), {}), win = sb.win, clicks = [];
  win.__ccDom = { q: (sel) => (/panel-tab-btn\[data-tab="inventory"\]/.test(sel) ? { click() { clicks.push(sb.clock.now); }, classList: { contains: () => false }, getClientRects: () => [1] } : null), qa: () => [] };
  win.document.getElementById = () => null;
  const t0 = sb.clock.now;
  // an alert with an item that appears 30 ms after the click: rung within a frame or two
  let ringAt = 0, present = false;
  const target = { getClientRects: () => [1], getBoundingClientRect: () => ({ left: 10, top: 100, width: 50, height: 20, bottom: 120 }), scrollIntoView() {}, closest: () => null };
  win.document.querySelector = (sel) => (present && sel === '#thing' ? target : null);
  win.document.querySelectorAll = (sel) => (present && sel === '#thing' ? [target] : []);
  win.document.createElement = () => ({ className: '', style: {}, remove() {}, setAttribute() {} });
  win.document.body = { append() { ringAt = ringAt || sb.clock.now; }, appendChild() {} };
  AL(sb).showMe({ tab: 'inventory', find: { selector: '#thing' }, tag: 'Here' });
  ok(clicks.length === 1 && clicks[0] === t0, 'the tab button is pressed in the click itself (0 ms)', JSON.stringify(clicks));
  sb.advance(30); present = true; sb.advance(200);
  ok(ringAt > 0 && ringAt - t0 <= 120, 'the item is rung within 120 ms of the click when the game opens it after 30 ms (was about 600)', 'rang after ' + (ringAt - t0) + ' ms');
  // an alert without an item (a tab only): the tab button is rung in a frame or two, not after 1.8 seconds
  let tabRing = 0;
  win.__ccDom.qa = () => [{ getClientRects: () => [1], getBoundingClientRect: () => ({ left: 10, top: 100, width: 50, height: 20, bottom: 120 }) }];
  win.document.body = { append() { tabRing = tabRing || sb.clock.now; }, appendChild() {} };
  const t1 = sb.clock.now; AL(sb).showMe({ tab: 'inventory', dest: 'Inventory' }); sb.advance(100);
  ok(tabRing > 0 && tabRing - t1 <= 60, 'an alert without an item rings the tab button within a frame or two (was 1.8 s)', 'rang after ' + (tabRing - t1) + ' ms');
}

console.log('\n' + pass + ' checks passed' + (fail ? ', ' + fail + ' FAILED' : ''));
process.exit(fail ? 1 : 0);
