(function () {
  'use strict';
  // Runs in the page (MAIN world) at document_start, before any game script. Keeps the latest extension settings that the isolated script
  // sends, so main-plugins.js (document_idle) finds them whenever it starts. The ws-hook plugin follows in this same file.
  if (window.__ccExt) return;
  var ext = window.__ccExt = { version: /*{{VERSION}}*/ null, kind: 'extension', cfg: null, cfgAt: 0 };
  window.addEventListener('message', function (e) {
    var d = e && e.data;
    if (e.source !== window || !d || d.__ccExt !== 'cfg') return;
    ext.cfg = d.cfg; ext.cfgAt = Date.now();
  });
  try {
    var a = document.documentElement && document.documentElement.getAttribute('data-cc-ext');
    if (a) { ext.cfg = JSON.parse(a); ext.cfgAt = Date.now(); }
  } catch (e) { /* the message will bring it */ }
})();
