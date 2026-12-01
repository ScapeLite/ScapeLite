// Plugins settings must survive a game restart and a ScapeLite restart.
//   * the page store (overlay/plugins-settings-ui.js) is loaded for real with a fake page; a restart is "load it again with a fresh or empty localStorage"
//   * the watcher's seed from the config files only FILLS keys that have no value, it never replaces one (it used to, which reset every switch that is not in a config file)
//   * the State copy (overlay/settings-mirror.js) only adds and updates keys, never holds a webhook, and brings back what an empty page lost
//   node scripts/test-settings-restart.js
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm');
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } else console.log('ok  ', m); };
const M = require('../overlay/settings-mirror');

// ---------------------------------------------------------------- a fake page that is just enough for the settings script to load
function makeNode() {
  const n = new Proxy(function () {}, {
    get(t, k) {
      if (k === 'classList') return { add() {}, remove() {}, toggle() {}, contains: () => false };
      if (k === 'style' || k === 'dataset') return {};
      if (k === 'children' || k === 'childNodes') return [];
      if (k === 'textContent' || k === 'innerHTML' || k === 'className' || k === 'id' || k === 'value') return '';
      if (k === 'querySelector' || k === 'closest' || k === 'parentElement' || k === 'firstChild' || k === 'nextSibling') return () => null;
      if (k === 'querySelectorAll') return () => [];
      if (k === Symbol.toPrimitive) return () => '';
      return makeNode();
    },
    set() { return true; },
    apply() { return makeNode(); },
  });
  return n;
}
function loadPage(storage) {
  const ls = { getItem: (k) => (k in storage ? storage[k] : null), setItem: (k, v) => { storage[k] = String(v); }, removeItem: (k) => { delete storage[k]; } };
  const doc = { createElement: () => makeNode(), querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, addEventListener() {}, removeEventListener() {},
    head: makeNode(), body: makeNode(), documentElement: makeNode(), hidden: false };
  const win = { __ccLife: { scope: () => ({ on() {}, listen() {}, interval: () => 0, timeout: () => 0, observe() {}, add() {}, off() {}, every: () => 0, raf: () => 0, mutation: () => ({ disconnect() {} }) }) },
    localStorage: ls, document: doc, addEventListener() {}, removeEventListener() {}, innerWidth: 1920, innerHeight: 1080, getComputedStyle: () => ({}),
    MutationObserver: function () { this.observe = () => {}; this.disconnect = () => {}; }, console: { log() {}, warn() {}, error() {} } };
  win.window = win; win.globalThis = win;
  const ctx = Object.assign(win, { setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {}, requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    JSON, Math, Object, Array, String, Number, Boolean, RegExp, Date, Set, Map, Promise, parseInt, parseFloat, isFinite, encodeURIComponent, decodeURIComponent, Error, Symbol, Proxy });
  vm.createContext(ctx);
  try { vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'overlay', 'plugins-settings-ui.js'), 'utf8'), ctx); } catch (e) { return { err: e }; }
  return { api: win.__ccPluginSettings, win };
}

const store = {};   // the page's localStorage, kept across "restarts" unless a test empties it
let p = loadPage(store);
ok(!p.err && p.api && typeof p.api.explicit === 'function' && typeof p.api.restore === 'function', 'the settings script loads in the fake page and has explicit() and restore()' + (p.err ? ' -- ' + p.err.message : ''));
if (p.err || !p.api) { console.log(fails + ' FAILED'); process.exit(1); }

// ---------------------------------------------------------------- 1. a game restart (page reloaded, the watcher seeds from the config files)
const seedFromFiles = { clanRelayEnabled: false, globalRelayEnabled: false, relayPlainChat: false, pingRareDrops: true, hiscoresEnabled: false, hiscoresPollMinutes: 20, digestEnabled: false };
p.api.teamApply({ clanRelayEnabled: true });             // the person switches the clan relay on (a team sync writes the same page store as the tab does)
p.api.seed(seedFromFiles);                                // first connection: files say "off", the page already has a choice
ok(p.api.get('clanRelayEnabled') === true, 'a switch set in the tab is not replaced by the config file value when the watcher seeds');
ok(p.api.get('hiscoresPollMinutes') === 20 && p.api.get('digestEnabled') === false, 'keys without a value are still filled from the files');
p.api.teamApply({ digestEnabled: true });
const before = p.api.getAll();
p = loadPage(store);                                      // game restart: the script loads again on the same localStorage
p.api.seed(seedFromFiles);                                // and the watcher seeds again
const after = p.api.getAll();
const diff = Object.keys(before).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
ok(diff.length === 0, 'after a restart + seed every setting is the same as before (changed: ' + diff.join(', ') + ')');
ok(after.clanRelayEnabled === true && after.digestEnabled === true, 'the relay and digest switches stayed on');

// ---------------------------------------------------------------- 2. localStorage lost with the restart: the State copy brings the settings back
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sl-mirror-'));
const FILE = path.join(tmp, 'plugin-settings.json');
const explicit = p.api.explicit();
ok(explicit.clanRelayEnabled === true && !('relayClanWebhook' in explicit), 'explicit() holds the set values and no webhook address');
let m = M.merge(M.load(FILE), explicit); M.save(m.next, FILE);
ok(fs.existsSync(FILE) && JSON.parse(fs.readFileSync(FILE, 'utf8')).clanRelayEnabled === true, 'the copy is written to the State folder');
const wiped = {};                                         // the game's profile came up empty
p = loadPage(wiped);
ok(Object.keys(p.api.explicit()).length === 0, 'a wiped store has no explicit values');
p.api.restore(M.missing(M.load(FILE), p.api.explicit()));
p.api.seed(seedFromFiles);
const back = p.api.getAll();
const lost = Object.keys(before).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(back[k]));
ok(back.clanRelayEnabled === true && back.digestEnabled === true, 'the relay and digest switches come back from the copy even though the files say off');
ok(lost.length === 0, 'every setting that was set is back after the page lost its store (missing: ' + lost.join(', ') + ')');

// ---------------------------------------------------------------- 3. the copy only adds / updates, never empties and never holds a webhook
const empty = M.merge(M.load(FILE), {});
ok(!empty.changed && JSON.stringify(empty.next) === JSON.stringify(M.load(FILE)), 'an empty page does not change or empty the copy');
const upd = M.merge(M.load(FILE), { clanRelayEnabled: false });
ok(upd.changed && upd.next.clanRelayEnabled === false && upd.next.digestEnabled === true, 'a changed value is updated and the others stay');
const sec = M.merge({}, { relayClanWebhook: 'https://discord.com/api/webhooks/1/x', pingRareDrops: false });
ok(!('relayClanWebhook' in sec.next) && sec.next.pingRareDrops === false, 'webhook addresses are never copied');
ok(M.save({ big: 'x'.repeat(500 * 1024) }, FILE) === false && JSON.parse(fs.readFileSync(FILE, 'utf8')).clanRelayEnabled === true, 'an oversized copy is refused and the last good file stays');
const miss = M.missing({ a: 1, b: 2 }, { a: 5 });
ok(JSON.stringify(miss) === '{"b":2}', 'only keys the page lacks come back');
fs.writeFileSync(FILE, '{"clanRelayEnabled": tru');
ok(typeof M.load(FILE) === 'object', 'a damaged copy does not throw (it reads the .bak or an empty object)');

// ---------------------------------------------------------------- 4. the old behaviour is really gone (source check)
const ui = fs.readFileSync(path.join(__dirname, '..', 'overlay', 'plugins-settings-ui.js'), 'utf8');
const seedFn = /seed\(obj\) \{([\s\S]*?)\n    \},/.exec(ui);
ok(!!seedFn && !/Object\.assign\(values/.test(seedFn[1]), 'seed() no longer assigns over the stored values');
const w = fs.readFileSync(path.join(__dirname, '..', 'overlay', 'panel-resize-watcher.js'), 'utf8');
ok(/mirrorPluginSettings\(evalAwait\)/.test(w) && /await restorePluginSettings\(evalAwait\)/.test(w), 'the watcher restores before it seeds and mirrors every 3 s');
ok(/if \(!mirrorReady\) return;/.test(w), 'the copy is not written before the restore of the connection is done');

fs.rmSync(tmp, { recursive: true, force: true });
console.log(fails ? '\n' + fails + ' FAILED' : '\nAll settings-restart checks passed.');
process.exit(fails ? 1 : 0);
