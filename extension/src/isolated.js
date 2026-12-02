// ScapeLite extension, isolated world. The page scripts cannot use chrome.* APIs: this script carries the settings from chrome.storage into
// the page and the page's questions (game data bridge, status) to the service worker and the popup. It does nothing else.
(function () {
  'use strict';
  var DEFAULTS = { enabled: true, disabled: null, bridge: true };
  var ORIGIN = window.location.origin;
  var cfg = DEFAULTS;

  function publish(c) {
    cfg = Object.assign({}, DEFAULTS, c || {});
    try { document.documentElement.setAttribute('data-cc-ext', JSON.stringify(cfg)); } catch (e) { /* no documentElement yet: the message below still works */ }
    window.postMessage({ __ccExt: 'cfg', cfg: cfg }, ORIGIN);
  }
  function load() { chrome.storage.local.get(DEFAULTS, publish); }
  load();
  chrome.storage.onChanged.addListener(function (ch, area) { if (area === 'local' && Object.keys(ch).some(function (k) { return k in DEFAULTS; })) load(); });   // (the service worker keeps its files in this storage too: those writes are not settings)
  // the page may not have its listener yet when the first message goes out: send again once the document is interactive and loaded
  document.addEventListener('DOMContentLoaded', function () { publish(cfg); });
  window.addEventListener('load', function () { publish(cfg); });

  // page -> extension
  var waiting = {};
  window.addEventListener('message', function (e) {
    var d = e && e.data;
    if (e.source !== window || !d || typeof d !== 'object') return;
    if (d.__ccExtOut === 'bridge') {
      chrome.runtime.sendMessage({ type: 'bridge', why: String(d.why || '') }, function (r) {
        var err = chrome.runtime.lastError;
        window.postMessage({ __ccExt: 'bridge-result', ok: !!(r && r.ok), error: err ? 'no-service-worker' : (r && r.error) || null, ms: r && r.ms }, ORIGIN);
      });
    } else if (d.__ccExtOut === 'status' && waiting[d.id]) {
      var cb = waiting[d.id]; delete waiting[d.id]; cb(d.data);
    } else if (d.__ccExtOut === 'op' && waiting[d.id]) {
      var ob = waiting[d.id]; delete waiting[d.id]; ob({ ok: !!d.ok, data: d.data === undefined ? null : d.data, error: d.error || null });
    }
  });

  // popup / options -> page
  chrome.runtime.onMessage.addListener(function (m, sender, send) {
    if (!m || sender.id !== chrome.runtime.id) return;
    if (m.type === 'status') {
      var id = 's' + Math.random().toString(36).slice(2);
      var timer = setTimeout(function () { delete waiting[id]; send({ error: 'The ScapeLite host is not running on this page yet.' }); }, 1500);
      waiting[id] = function (data) { clearTimeout(timer); send(data); };
      window.postMessage({ __ccExt: 'status-req', id: id }, ORIGIN);
      return true;
    }
    if (m.type === 'op') {   // the Discord features in the service worker ask the page a FIXED question (see OPS in main-plugins.js)
      var oid = 'o' + Math.random().toString(36).slice(2);
      var otimer = setTimeout(function () { delete waiting[oid]; send({ ok: false, error: 'The game page did not answer.' }); }, 15000);
      waiting[oid] = function (r) { clearTimeout(otimer); send(r); };
      window.postMessage({ __ccExt: 'op', id: oid, op: String(m.op || ''), args: Array.isArray(m.args) ? m.args : [] }, ORIGIN);
      return true;
    }
    if (m.type === 'reload') { window.postMessage({ __ccExt: 'reload' }, ORIGIN); send({ ok: true }); return; }
    if (m.type === 'bridge-now') { window.postMessage({ __ccExt: 'bridge-now' }, ORIGIN); send({ ok: true }); return; }
  });

  // A port to the service worker, open for as long as this game tab lives. It does two things: it tells the worker "a game is open here" (the Discord features run
  // while a game tab is connected, like the Electron app's watcher while the game is connected), and a message every 20 s keeps the worker awake. If the worker is
  // restarted by the browser the port closes and this tab opens a new one, which wakes it up again.
  var port = null, pingTimer = null, tries = 0;
  function connectPort() {
    try { port = chrome.runtime.connect({ name: 'cc-game' }); tries = 0; } catch (e) { if (++tries < 6) setTimeout(connectPort, 3000); return; }   // extension reloaded: this script is orphaned, stop
    port.onDisconnect.addListener(function () { port = null; if (pingTimer) { clearInterval(pingTimer); pingTimer = null; } setTimeout(connectPort, 1000); });
    try { port.postMessage({ hello: 1 }); } catch (e) { /* closed again */ }
    pingTimer = setInterval(function () { try { port.postMessage({ ping: Date.now() }); } catch (e) { /* onDisconnect reconnects */ } }, 20000);
  }
  connectPort();
})();
