(function () {
  'use strict';
  // The extension's plugin host. Runs in the page (MAIN world), after the game has loaded. It does what panel-resize-watcher.js does for the
  // Electron app, minus everything that needs a local process: it runs every plugin of the watcher's plugin table, in the watcher's order,
  // switches them on and off live (extension popup / options page), tears them down and runs them again for a reload, and asks the extension's
  // service worker to attach the game data bridge (the one step that needs the browser's debugger).
  // It never clicks, selects or sends anything in the game. Display only, like every ScapeLite plugin.
  if (window.__ccExtHost && window.__ccExtHost.shutdown) { try { window.__ccExtHost.shutdown(); } catch (e) { /* replaced below */ } }
  var VERSION = /*{{VERSION}}*/ null, BRIDGE_HASH = /*{{BRIDGEHASH}}*/ null;
  var DEFS = /*{{DEFS}}*/ [];
  var ext = window.__ccExt || (window.__ccExt = { kind: 'extension', cfg: null });
  var state = {}, errors = {}, timers = [], stopped = false;

  function cfg() {
    var c = ext.cfg || {};
    return { enabled: c.enabled !== false, disabled: Array.isArray(c.disabled) ? c.disabled : null, bridge: c.bridge !== false };
  }
  function wanted(def) {
    var c = cfg();
    if (!c.enabled) return false;
    if (def.core) return true;
    return c.disabled ? c.disabled.indexOf(def.id) < 0 : def.defaultOn;
  }
  function run(def) {
    try { def.run(); state[def.id] = 'running'; delete errors[def.id]; }
    catch (e) { state[def.id] = 'failed'; errors[def.id] = String(e && e.message || e); try { console.error('[ScapeLite] plugin ' + def.id + ' failed:', e); } catch (e2) { /* console gone */ } }
  }
  function stop(def) {
    try { var m = def.ns && window[def.ns]; if (m && typeof m.teardown === 'function') m.teardown(); } catch (e) { /* a plugin that cannot tear down is left to its next run */ }
    state[def.id] = 'off';
  }
  // Bring the page in line with the settings: start what is wanted and not running, stop what is running and not wanted (reverse order).
  function apply() {
    if (stopped) return;
    for (var i = 0; i < DEFS.length; i++) if (wanted(DEFS[i]) && state[DEFS[i].id] !== 'running') run(DEFS[i]);
    for (var j = DEFS.length - 1; j >= 0; j--) if (!wanted(DEFS[j]) && state[DEFS[j].id] === 'running') stop(DEFS[j]);
  }
  function reload() {
    for (var j = DEFS.length - 1; j >= 0; j--) if (state[DEFS[j].id] === 'running') stop(DEFS[j]);
    state = {}; errors = {};
    apply();
  }

  // ---- game data bridge (service worker does the debugger step) ------------------------------------------------------------------------
  var bridge = { pending: false, attempts: 0, nextAt: Date.now() + 6000, last: null, lastAt: 0 };
  function bridgeOk() { try { var b = window.__ccBridge; return !!(b && b.ok && b.ok() && window.__ccBridgeHash === BRIDGE_HASH); } catch (e) { return false; } }
  function bridgeWanted() {
    var c = cfg();
    if (!c.enabled || !c.bridge) return false;
    try { var s = window.__ccPluginSettings; if (s && s.getAll && s.getAll().gameBridgeEnabled === false) return false; } catch (e) { /* settings not there yet */ }
    return true;
  }
  function askBridge(why) {
    if (bridge.pending) return;
    bridge.pending = true; bridge.lastAsk = why;
    window.postMessage({ __ccExtOut: 'bridge', why: why }, window.location.origin);
    // no answer in 40 s (service worker asleep or gone): allow a new ask
    setTimeout(function () { if (bridge.pending && Date.now() - bridge.askedAt > 39000) bridge.pending = false; }, 40000);
    bridge.askedAt = Date.now();
  }
  var BACKOFF = [15, 30, 60, 120, 300];
  function bridgeTick() {
    if (stopped || !bridgeWanted()) return;
    if (bridgeOk()) { bridge.attempts = 0; return; }
    if (bridge.pending || Date.now() < bridge.nextAt) return;
    askBridge('auto');
  }

  // ---- messages from the isolated script -----------------------------------------------------------------------------------------------
  function status() {
    var plugins = DEFS.map(function (d) { return { id: d.id, state: state[d.id] || 'off', error: errors[d.id] || null }; });
    return { version: VERSION, enabled: cfg().enabled, plugins: plugins, bridge: { ok: bridgeOk(), pending: bridge.pending, attempts: bridge.attempts, last: bridge.last, wanted: bridgeWanted() }, url: location.href };
  }
  // ---- questions from the service worker (the Discord features) ------------------------------------------------------------------------
  // The Electron app's watcher asks the page with CDP expressions; the service worker asks with a name from this FIXED list and plain arguments. Nothing is evaluated,
  // nothing here changes the game: they read the ScapeLite plugins' own state (queues of events to relay, settings) or make the game's own read-only ranking lookups.
  function g(n) { return window[n] || null; }
  var OPS = {
    getAll: function () { var s = g('__ccPluginSettings'); return s && s.getAll ? s.getAll() : null; },
    pluginsGet: function (k) { var s = g('__ccPluginSettings'); return s && s.get ? s.get(String(k)) : null; },
    pluginsSeed: function (o) { var s = g('__ccPluginSettings'); return s && s.seed ? s.seed(o) : null; },
    seedSecrets: function (o) { var s = g('__ccPluginSettings'); return s && s.seedSecrets ? s.seedSecrets(o) : null; },
    takeSecrets: function () { var s = g('__ccPluginSettings'); return s && s.takeSecrets ? s.takeSecrets() : null; },
    relayDrain: function () { var r = g('__ccChatRelay'); return r && r.drain ? JSON.stringify(r.drain()) : '[]'; },
    relayRescan: function () { var r = g('__ccChatRelay'); return r && r.rescan ? JSON.stringify(r.rescan()) : '[]'; },
    hudName: function () { var e = document.querySelector('.ingame-hud-name'); return (e && e.textContent) || ''; },
    socketReady: function () { var s = g('__ccGameSocket'); return s && s.isReady ? !!s.isReady() : false; },
    socketRequest: function (msg, type, ms) { var s = g('__ccGameSocket'); if (!s || !s.request) throw new Error('ws-hook is not active'); return s.request(msg, String(type), Number(ms) || 8000); },
    clanRoster: function () { var b = g('__ccBridge'); return b && b.clanRoster ? b.clanRoster() : null; },
    clanBoardSnapshot: function () { var c = g('__ccClanBoard'); return c && c.snapshot ? c.snapshot() : null; },
    raidDrain: function () { var s = g('__ccGameSocket'); return s && s.drainRaidSummaries ? s.drainRaidSummaries() : []; },
    endedRuns: function () { return (window.__ccEndedRuns || []).splice(0); },
    lastLobby: function () { return window.__ccLastLobby || null; },
    setupTake: function () { var w = g('__ccDiscordSetup'); return w && w.take ? w.take() : null; },
    setupResult: function (id, r) { var w = g('__ccDiscordSetup'); return w && w.result ? w.result(String(id), r) : null; },
    setupTeamResult: function (id, r) { var w = g('__ccDiscordSetup'); return w && w.teamResult ? w.teamResult(String(id), r) : null; },
    setupState: function (o) { var w = g('__ccDiscordSetup'); return w && w.setState ? w.setState(o) : null; },
  };
  function runOp(d) {
    var out = { __ccExtOut: 'op', id: d.id, ok: true };
    function done() { try { window.postMessage(out, window.location.origin); } catch (e) { window.postMessage({ __ccExtOut: 'op', id: d.id, ok: false, error: 'result is not plain data' }, window.location.origin); } }
    try {
      if (!Object.prototype.hasOwnProperty.call(OPS, d.op)) throw new Error('unknown op');
      var r = OPS[d.op].apply(null, Array.isArray(d.args) ? d.args : []);
      if (r && typeof r.then === 'function') { r.then(function (v) { out.data = v === undefined ? null : v; done(); }, function (e) { out.ok = false; out.error = String(e && e.message || e); done(); }); return; }
      out.data = r === undefined ? null : r;
    } catch (e) { out.ok = false; out.error = String(e && e.message || e); }
    done();
  }
  function onMessage(e) {
    var d = e && e.data;
    if (e.source !== window || !d || typeof d !== 'object') return;
    if (d.__ccExt === 'op') { runOp(d); return; }
    if (d.__ccExt === 'cfg') { ext.cfg = d.cfg; ext.cfgAt = Date.now(); apply(); return; }
    if (d.__ccExt === 'status-req') { window.postMessage({ __ccExtOut: 'status', id: d.id, data: status() }, window.location.origin); return; }
    if (d.__ccExt === 'reload') { reload(); return; }
    if (d.__ccExt === 'bridge-now') { bridge.nextAt = 0; askBridge('manual'); return; }
    if (d.__ccExt === 'bridge-result') {
      bridge.pending = false; bridge.last = { ok: !!d.ok, error: d.error || null, ms: d.ms || null }; bridge.lastAt = Date.now();
      // installed but the game has no character yet (sign-in screen): its state objects are the same ones after sign-in, so ask again only rarely
      if (d.ok) bridge.attempts = bridgeOk() ? 0 : BACKOFF.length - 1; else bridge.attempts++;
      bridge.nextAt = Date.now() + BACKOFF[Math.min(bridge.attempts, BACKOFF.length - 1)] * 1000;
      if (d.error === 'no-debugger-permission' || d.error === 'bridge-off') bridge.nextAt = Date.now() + 3600e3;
    }
  }
  window.addEventListener('message', onMessage);

  // The plugins (and the status tooltip of the Electron app) ask for a reload with window.__ccReloadRequest = Date.now(): here that is a
  // clean teardown and a new run of every plugin, no page reload and no watcher.
  timers.push(setInterval(function () { if (window.__ccReloadRequest) { window.__ccReloadRequest = 0; reload(); } }, 3000));
  timers.push(setInterval(bridgeTick, 2000));

  window.__ccExtHost = {
    version: VERSION, defs: DEFS.map(function (d) { return { id: d.id, ns: d.ns, core: d.core }; }),
    status: status, reload: reload, apply: apply,
    shutdown: function () {
      stopped = true; timers.forEach(clearInterval); window.removeEventListener('message', onMessage);
      for (var j = DEFS.length - 1; j >= 0; j--) if (state[DEFS[j].id] === 'running') stop(DEFS[j]);
    },
  };

  // The isolated script sends the settings at document_start; wait up to 2 s for them if they are not here yet, then use the defaults.
  function start() { if (!stopped) { apply(); try { console.info('[ScapeLite] extension v' + VERSION + ': ' + Object.keys(state).filter(function (k) { return state[k] === 'running'; }).length + ' plugins running'); } catch (e) { /* ignore */ } } }
  if (ext.cfg) start();
  else { var t0 = Date.now(), w = setInterval(function () { if (ext.cfg || Date.now() - t0 > 2000) { clearInterval(w); start(); } }, 50); }
})();
