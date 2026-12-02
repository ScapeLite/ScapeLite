// Builds extension/dist/sw-discord.js: the Discord features of the Electron app's watcher, for the extension's service worker.
//
// Nothing is rewritten by hand. The file is made of
//   1. extension/src/sw-node.js           the few Node pieces the modules need (an in-memory fs kept in chrome.storage, path, crypto.createHash, process)
//   2. overlay/*.js                       the Discord modules as they are: discord-sender, relay-events, relay-core, relay-lease, team-sync (lease part), clan-board-*, safe-json, redact
//   3. pieces of overlay/panel-resize-watcher.js, cut out by marker and used as they are: the constants and STATUS, the relay engine, the activity digest, clan hiscores,
//      the raid summary, the clan board, the Discord sender wiring, the secrets
//   4. extension/src/sw-discord-host.js   the loops (what the watcher does inside connectAndWatch), written for a page connection instead of CDP
// A marker that is no longer in the watcher fails the build: this must never ship a half cut.
'use strict';
const fs = require('fs'), path = require('path');

const MODULES = [
  'discord-sender', 'relay-events', 'relay-core', 'relay-lease', 'team-sync', 'clan-board-sync', 'clan-board-card', 'clan-board-roster', 'safe-json', 'logging/redact',
];
const EXAMPLES = ['chat-relay-config.example.json', 'clan-hiscores-config.example.json', 'raid-summary-config.example.json', 'digest-config.example.json', 'clan-board-config.example.json'];

// [start marker, end marker] in the watcher; the text from the start (included) to the end (excluded) is taken
const SLICES = [
  ['const PANEL_SCRIPT_PATH', 'const SUPERVISED = '],                                          // every path and timing constant, STATUS
  ['function loadChatRelayConfig() {', '// Hover info (hover-info.js) needs per-action'],     // the relay config loader
  ['// --- Secrets (webhook URLs) edited in the in-game Plugins tab', '// --- Team settings sync'],   // SECRET_FIELDS, readSecretValue, writeSecretValue
  ['function currentSecrets() {', '// The "Reload ScapeLite" button'],
  ['// The one Discord sender (overlay/discord-sender.js)', '// --- Plugin table (page-side mods)'],     // sender, health, test, clan board
  ['// --- Discord formatting: overlay/relay-events.js', "// Pushes the REAL current config values into the page's displayed toggle"],   // relay engine, hiscores, raid summary, digest, plugin overrides
];

// what the watcher does with these through require() at its top
const STUBS = {
  'relay-legacy-cleanup': 'module.exports = { run: async function () { /* a fresh browser profile has nothing to clean up */ } };',
  'option-log-store': 'module.exports = { createStore: function () { return {}; } };',
  zlib: "var no = function () { throw new Error('zlib is not available in the extension (team settings sync needs the Electron app)'); }; module.exports = { deflateRawSync: no, inflateRawSync: no };",
};

module.exports = function buildDiscord(o) {
  const { watcherSrc, overlayDir, srcDir, fail, version } = o;
  const rd = (f) => fs.readFileSync(f, 'utf8');
  const cut = (a, b) => {
    const s = watcherSrc.indexOf(a); if (s < 0) fail('sw-discord: cannot find "' + a.slice(0, 60) + '" in the watcher.');
    const e = watcherSrc.indexOf(b, s + a.length); if (e < 0) fail('sw-discord: cannot find the end "' + b.slice(0, 60) + '" after it in the watcher.');
    return watcherSrc.slice(s, e);
  };
  const mods = MODULES.map((m) => {
    const f = path.join(overlayDir, m + '.js');
    if (!fs.existsSync(f)) fail('sw-discord: overlay/' + m + '.js is missing.');
    return JSON.stringify('./' + m) + ': function (module, exports, require, __dirname) {\n' + rd(f) + '\n}';
  });
  Object.keys(STUBS).forEach((k) => mods.push(JSON.stringify('./' + k) + ': function (module, exports, require, __dirname) {\n' + STUBS[k] + '\n}'));
  const examples = {};
  EXAMPLES.forEach((n) => { const f = path.join(overlayDir, n); if (!fs.existsSync(f)) fail('sw-discord: overlay/' + n + ' is missing.'); examples[n] = rd(f); });
  const slices = SLICES.map(([a, b]) => cut(a, b));

  const prelude = `
  // ---- what the watcher has at the top of its file -------------------------------------------------------------------------------------
  const __dirname = '/overlay';
  const P = { state: (n) => '/State/' + n, runtime: (n) => '/State/' + n, dataRaw: '/data/raw', icons: '/icons', migrateRuntime: (names) => { const o = { paths: {}, notes: [] }; names.forEach((n) => { o.paths[n] = '/State/' + n; }); return o; } };
  const { getSender, chunkBlocks, deliverChunks } = require('./discord-sender');
  const { createBoard } = require('./clan-board-sync');
  const RelayEvents = require('./relay-events');
  const { createRelay, leaseGate } = require('./relay-core');
  const { createLeaseManager, newInstanceId } = require('./relay-lease');
  const { hashOf: rosterHash } = require('./clan-board-roster');
  const legacyLeaseCleanup = require('./relay-legacy-cleanup');
  const { createStore: createOptionLogStore } = require('./option-log-store');
  const { writeJsonAtomic, readJsonRecover } = require('./safe-json');
  const { redactText } = require('./logging/redact');
  const logstore = { write: function () {} };
  // the watcher's log(): same words, kept in memory for the options page, never a webhook address in it
  function log() {
    const text = redactText(Array.prototype.map.call(arguments, (a) => (typeof a === 'string' ? a : (a && a.message) || String(a))).join(' '));
    const entry = { t: Date.now(), text: text, cat: 'system' };
    try { STATUS.recentLog.push(entry); if (STATUS.recentLog.length > 300) STATUS.recentLog.shift(); } catch (e) { /* before STATUS exists */ }
    try { console.log('[ScapeLite discord] ' + text); } catch (e) { /* no console */ }
  }
  let activeConn = null;
`;
  const body = [prelude].concat(slices).join('\n\n');
  const host = rd(path.join(srcDir, 'sw-discord-host.js'));
  const nodeShim = rd(path.join(srcDir, 'sw-node.js'));

  return `// ScapeLite extension service worker: the Discord features. Generated by extension/build-discord.js from overlay/*.js and the watcher: do not edit.
'use strict';
${nodeShim}

self.__ccDiscordCreate = async function (env) {
  const shims = __ccNodeShims;
  const fs = shims.createFs(env.storage), path = shims.path, process = shims.process;
  await fs.load();
  // files the watcher code expects to find next to itself
  fs.writeFileSync('/package.json', JSON.stringify({ version: String(env.version || ${JSON.stringify(version)}) }));
  const __examples = ${JSON.stringify(examples)};
  Object.keys(__examples).forEach((n) => fs.writeFileSync('/overlay/' + n, __examples[n]));
  // a minimal require(): the modules of overlay/ (bundled below), the Node pieces of sw-node.js, nothing else
  const __defs = {
${mods.join(',\n')}
  };
  const __cache = {}, __builtin = { fs: fs, path: path, process: process, crypto: shims.crypto };
  function require(name) {
    if (__builtin[name]) return __builtin[name];
    if (String(name).charAt(0) !== '.' && __defs['./' + name]) name = './' + name;   // bare names of the stubs (zlib)
    if (name === './paths') return { dataRaw: '/data/raw', state: (n) => '/State/' + n, runtime: (n) => '/State/' + n };
    const key = String(name).replace(/^\\.\\.?\\//, './');
    if (__cache[key]) return __cache[key].exports;
    const def = __defs[key];
    if (!def) throw new Error('sw-discord: no module ' + name);
    const m = { exports: {} }; __cache[key] = m;
    def(m, m.exports, require, '/overlay');
    return m.exports;
  }
${body}

${host}
  return xHost;
};
`;
};
