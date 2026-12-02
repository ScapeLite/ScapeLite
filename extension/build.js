#!/usr/bin/env node
// Builds the ScapeLite browser extension (Chrome / Edge, Manifest V3) into extension/dist/.
//
//   node extension/build.js          (or: npm run ext:build)
//
// Nothing in overlay/ is copied or forked by hand. The plugin list, its ORDER and the way every plugin source is put together (baked-in data
// tables, card files, ...) are read from overlay/panel-resize-watcher.js, the single source of truth for the Electron app: this script cuts the
// PLUGIN_DEFS table and buildActivityTables() out of that file and evaluates them in a sandbox. If the watcher changes shape, this build fails
// loudly instead of shipping a stale list.
//
// Output (all generated, git-ignored):
//   dist/main-early.js    MAIN world, document_start: the extension host shim + ws-hook (must wrap WebSocket before the game makes its own)
//   dist/main-plugins.js  MAIN world, document_idle: every other plugin as a function, run in watcher order, toggled live
//   dist/isolated.js      ISOLATED world: settings (chrome.storage) <-> page, bridge requests -> service worker
//   dist/game-bridge.js   the page-side game bridge, verbatim copy of overlay/game-bridge.js
//   dist/sw-discord.js    service worker: the watcher's Discord features (relay, digest, hiscores, raid summary, clan board) built by extension/build-discord.js
//   dist/bridge-decl.json the watcher's own "find G and D with Runtime.queryObjects" function, split around the bridge source
//   dist/plugins.json     id / label / description / core / default for the popup and the options page
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const OVERLAY = path.join(ROOT, 'overlay');
const SRC = path.join(__dirname, 'src');
const DIST = path.join(__dirname, 'dist');
const WATCHER = path.join(OVERLAY, 'panel-resize-watcher.js');

// Plugins that need the Electron app's local watcher (the status light, the local dashboard, /sl commands, the tour, usage ping) and have nothing to do in a browser.
// The Discord collectors (chat-relay, clan-board) and the setup wizard DO run here: their posting side is the service worker (extension/build-discord.js).
// Everything else the watcher injects is injected here too.
const EXCLUDE = {
  'status-indicator': 'shows the watcher / Discord health: there is no watcher',
  'usage-ping': 'anonymous usage count goes through the local dashboard',
  'chat-commands': '/sl commands are executed by the watcher',
  'welcome-tour': 'first-run tour about the local dashboard and marketplace',
};
const EARLY = 'ws-hook'; // needs document_start

const src = fs.readFileSync(WATCHER, 'utf8');
const fail = (m) => { console.error('extension build FAILED: ' + m); process.exit(1); };

// ---- 1. cut the pieces we need out of the watcher ---------------------------------------------------------------------------------------
const consts = {};
for (const m of src.matchAll(/^const (\w+_(?:PATH|DIR)) = path\.join\(__dirname, '([^']+)'\);/gm)) consts[m[1]] = path.join(OVERLAY, m[2]);
if (Object.keys(consts).length < 50) fail('found only ' + Object.keys(consts).length + ' *_PATH constants in the watcher (expected 60+); its layout changed.');

function sliceBetween(startRe, endRe, what) {
  const s = src.search(startRe); if (s < 0) fail('cannot find ' + what + ' in the watcher.');
  const rest = src.slice(s); const m = rest.match(endRe); if (!m) fail('cannot find the end of ' + what + ' in the watcher.');
  return rest.slice(0, m.index + m[0].length);
}
const defsText = sliceBetween(/^const PLUGIN_DEFS = \[/m, /^\];\s*$/m, 'PLUGIN_DEFS');
const tablesText = sliceBetween(/^function buildActivityTables\(\) \{/m, /^const ACTIVITY_TABLES = buildActivityTables\(\);/m, 'buildActivityTables');
const declText = (() => {
  const s = src.indexOf('functionDeclaration: ');
  if (s < 0) fail('cannot find the game bridge function in the watcher.');
  const m = /,\s*returnByValue: true/.exec(src.slice(s));
  if (!m) fail('cannot find the end of the game bridge function in the watcher.');
  return src.slice(s + 'functionDeclaration: '.length, s + m.index);
})();

// ---- 2. evaluate them -----------------------------------------------------------------------------------------------------------------
const P = require(path.join(OVERLAY, 'paths'));
const warnings = [];
const log = (...a) => { const t = a.join(' '); if (/WARNING/.test(t)) warnings.push(t); };
const readScript = (f) => fs.readFileSync(f, 'utf8');
const sandbox = Object.assign({}, consts, {
  ACTIVITIES_DIR: path.join(P.dataRaw, 'activities'), RAIDS_DATA_PATH: path.join(P.dataRaw, 'raids.json'),
  fs, path, P, log, readScript, __dirname: OVERLAY, JSON, Object, Array, Math, Number, String, console,
  // public author credits only (no local contact overrides in a built file)
  require: (name) => {
    if (name === './authors') return { loadAuthors: () => { try { return JSON.parse(fs.readFileSync(path.join(OVERLAY, 'catalog.json'), 'utf8')).authors || {}; } catch (e) { return {}; } } };
    fail('the watcher code we evaluate wants require(' + name + ')');
  },
});
vm.createContext(sandbox);
vm.runInContext(tablesText + '\nthis.ACTIVITY_TABLES = ACTIVITY_TABLES;', sandbox, { filename: 'watcher-tables' });
vm.runInContext(defsText + '\nthis.PLUGIN_DEFS = PLUGIN_DEFS;', sandbox, { filename: 'watcher-defs' });
const defs = sandbox.PLUGIN_DEFS;
if (!Array.isArray(defs) || defs.length < 50) fail('PLUGIN_DEFS evaluated to ' + (defs && defs.length) + ' entries (expected 60+).');
const SRCMARK = '\u0000BRIDGE-SOURCE\u0000';
const decl = vm.runInNewContext(declText, { src: SRCMARK });
const parts = String(decl).split(SRCMARK);
if (parts.length !== 2) fail('the game bridge function does not contain the bridge source exactly once.');

let defaultsOff = new Set();
try { defaultsOff = new Set((JSON.parse(readScript(path.join(OVERLAY, 'catalog.json'))).plugins || []).filter((p) => !p.core && p.default === false).map((p) => p.id)); } catch (e) { /* none */ }

// ---- 3. assemble ----------------------------------------------------------------------------------------------------------------------
fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });

const version = JSON.parse(readScript(path.join(ROOT, 'package.json'))).version;
const bridgeSrc = readScript(path.join(OVERLAY, 'game-bridge.js'));
const bridgeHash = crypto.createHash('sha1').update(bridgeSrc).digest('hex').slice(0, 16);

const list = [], skipped = [];
let early = null;
for (const d of defs) {
  if (d.community) continue;
  if (d.id === EARLY) { early = d; continue; }
  if (EXCLUDE[d.id]) { skipped.push(d.id); continue; }
  list.push(d);
}
if (!early) fail('no ws-hook plugin found.');
const missingExcl = Object.keys(EXCLUDE).filter((id) => !defs.some((d) => d.id === id));
if (missingExcl.length) console.warn('note: excluded ids not in the watcher any more: ' + missingExcl.join(', '));

const plugins = list.map((d) => ({ id: d.id, label: d.label, desc: d.desc, core: !!d.core, ns: d.ns || null, defaultOn: !!d.core || !defaultsOff.has(d.id) }));
fs.writeFileSync(path.join(DIST, 'plugins.json'), JSON.stringify({ version, bridgeHash, plugins, skipped: skipped.map((id) => ({ id, why: EXCLUDE[id] })) }, null, 1));

const template = (f) => readScript(path.join(SRC, f));
const sub = (t, map) => t.replace(/\/\*\{\{(\w+)\}\}\*\/\s*(?:null|\[\]|\{\}|'')/g, (m, k) => (k in map ? map[k] : fail('template key ' + k)));

// main-early.js
fs.writeFileSync(path.join(DIST, 'main-early.js'),
  '// ScapeLite extension, page side (early). Generated by extension/build.js: do not edit.\n' +
  sub(template('main-early.js'), { VERSION: JSON.stringify(version) }) +
  '\n;(function(){try{\n' + early.build() + '\n}catch(e){console.error("[ScapeLite] ws-hook failed",e);}})();\n');

// main-plugins.js
const body = list.map((d) =>
  '{id:' + JSON.stringify(d.id) + ',ns:' + JSON.stringify(d.ns || null) + ',core:' + (d.core ? 'true' : 'false') + ',defaultOn:' + (!d.core && defaultsOff.has(d.id) ? 'false' : 'true') +
  ',run:function(){\n' + d.build() + '\n}}').join(',\n');
fs.writeFileSync(path.join(DIST, 'main-plugins.js'),
  '// ScapeLite extension, page side. Generated by extension/build.js from the plugin table of overlay/panel-resize-watcher.js: do not edit.\n' +
  sub(template('main-plugins.js'), { VERSION: JSON.stringify(version), BRIDGEHASH: JSON.stringify(bridgeHash), DEFS: '[\n' + body + '\n]' }));

// isolated.js, service worker, pages
fs.writeFileSync(path.join(DIST, 'isolated.js'), template('isolated.js'));
fs.writeFileSync(path.join(DIST, 'sw-discord.js'), require('./build-discord')({ watcherSrc: src, overlayDir: OVERLAY, srcDir: SRC, fail, version }));
fs.writeFileSync(path.join(DIST, 'game-bridge.js'), bridgeSrc);
fs.writeFileSync(path.join(DIST, 'bridge-decl.json'), JSON.stringify({ prefix: parts[0], suffix: parts[1], hash: bridgeHash }));
for (const f of ['background.js', 'popup.html', 'popup.js', 'options.html', 'options.js', 'ui.css']) fs.copyFileSync(path.join(SRC, f), path.join(DIST, f));
fs.mkdirSync(path.join(DIST, 'icons'), { recursive: true });
for (const n of [16, 32, 64, 128]) { const p = path.join(ROOT, 'branding', 'png', 'logo-' + n + '.png'); if (fs.existsSync(p)) fs.copyFileSync(p, path.join(DIST, 'icons', n + '.png')); }

const manifest = JSON.parse(template('manifest.json'));
manifest.version = version.replace(/[^0-9.]/g, '') || '0.0.0';
manifest.version_name = version;
fs.writeFileSync(path.join(DIST, 'manifest.json'), JSON.stringify(manifest, null, 2));

const kb = (f) => Math.round(fs.statSync(path.join(DIST, f)).size / 1024) + ' KB';
console.log('ScapeLite extension v' + version + ' built into extension/dist');
console.log('  ' + list.length + ' plugins (' + plugins.filter((p) => p.core).length + ' core), main-plugins.js ' + kb('main-plugins.js') + ', ws-hook + shim ' + kb('main-early.js'));
console.log('  left out (need the Electron app): ' + skipped.join(', '));
warnings.forEach((w) => console.warn('  ' + w));
const tbl = sandbox.ACTIVITY_TABLES;
if (!tbl || !Object.keys(tbl.xpTable).length) console.warn('  WARNING: data/raw/activities is missing (run npm run extract-data): hover XP previews will be empty.');
console.log('Load it: edge://extensions (or chrome://extensions) > Developer mode > Load unpacked > ' + DIST);
