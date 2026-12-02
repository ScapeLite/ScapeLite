#!/usr/bin/env node
// Live test of the browser extension: builds it, starts Edge (or Chrome) with a THROWAWAY profile and the extension loaded, opens the real game,
// and checks that the plugin host runs, the Info Bar and the queue panel render, the console has no errors from ScapeLite, and the game data bridge
// attaches (when a game state exists). Needs network access to the game. Uses its own browser on its own debugging port: it never touches a running
// ScapeLite / game session or any saved game state.
//
//   node scripts/test-extension.js [--shot out.png] [--visible] [--wait 25] [--url https://play.scapewatch.com/]
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { spawn, execFileSync } = require('child_process');
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i < 0 ? d : (process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : true); };
const shot = arg('shot', null), visible = !!arg('visible', false), waitS = Number(arg('wait', 25)), url = arg('url', 'https://play.scapewatch.com/');
const PORT = 9333;
const root = path.join(__dirname, '..');
execFileSync(process.execPath, [path.join(root, 'extension', 'build.js')], { stdio: 'inherit' });
const extDir = path.join(root, 'extension', 'dist');

const browsers = [process.env.SCAPELITE_TEST_BROWSER, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].filter(Boolean);
const exe = browsers.find((p) => fs.existsSync(p));
if (!exe) { console.error('No Edge / Chrome found (set SCAPELITE_TEST_BROWSER).'); process.exit(2); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'scapelite-ext-test-'));
const args = ['--user-data-dir=' + profile, '--remote-debugging-port=' + PORT, '--remote-allow-origins=*', '--no-first-run', '--no-default-browser-check', '--disable-sync',
  '--load-extension=' + extDir, '--disable-extensions-except=' + extDir, '--disable-features=DisableLoadExtensionCommandLineSwitch,ExtensionManifestV2Unsupported', '--window-size=1600,900', 'about:blank'];
if (!visible) args.unshift('--headless=new');
const br = spawn(exe, args, { stdio: 'ignore' });
let fails = 0;
const ok = (c, m) => { console.log((c ? '  ok   ' : '  FAIL ') + m); if (!c) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const done = async (code) => { try { br.kill(); } catch (e) { /* gone */ } await sleep(800); try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* locked */ } process.exit(code); };

(async () => {
  let targets = null;
  for (let i = 0; i < 40 && !targets; i++) { try { targets = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json(); } catch (e) { await sleep(500); } }
  if (!targets) { console.error('browser did not start'); return done(2); }
  const page = targets.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  let id = 0; const pend = new Map(); const consoleMsgs = []; const exceptions = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    else if (m.method === 'Runtime.consoleAPICalled') consoleMsgs.push({ type: m.params.type, text: (m.params.args || []).map((a) => a.value !== undefined ? String(a.value) : a.description || '').join(' ') });
    else if (m.method === 'Runtime.exceptionThrown') exceptions.push((m.params.exceptionDetails.exception && m.params.exceptionDetails.exception.description) || m.params.exceptionDetails.text);
  });
  const send = (method, params) => new Promise((res) => { const i = ++id; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); return r.result && r.result.result ? r.result.result.value : undefined; };
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
  console.log('Opening ' + url + ' in ' + path.basename(exe) + ' (throwaway profile) ...');
  await send('Page.navigate', { url });

  // wait for the host
  let st = null;
  for (let i = 0; i < waitS * 2 && !(st && st.plugins); i++) { await sleep(500); st = await ev('window.__ccExtHost && window.__ccExtHost.status ? window.__ccExtHost.status() : null'); }
  ok(!!st, 'the extension host runs in the game page');
  if (!st) { console.log(consoleMsgs.slice(0, 8)); return done(1); }
  const running = st.plugins.filter((p) => p.state === 'running'), failed = st.plugins.filter((p) => p.state === 'failed');
  ok(failed.length === 0, running.length + ' plugins running, ' + failed.length + ' failed' + (failed.length ? ': ' + failed.map((p) => p.id + ' (' + p.error + ')').join('; ') : ''));
  ok(await ev('typeof window.__ccGameSocket !== "undefined"'), 'ws-hook installed at document_start');
  await sleep(6000);
  const bar = await ev('(function(){var b=document.querySelectorAll(".cc-bar, [class*=cc-bar]");return b.length})()');
  ok(bar > 0, 'Info Bar elements exist in the page (' + bar + ')');
  const q = await ev('!!(window.__ccQueue)');
  ok(q, 'task queue plugin loaded (window.__ccQueue)');
  // game data bridge: needs a character; give it time
  let br2 = null;
  for (let i = 0; i < 30; i++) { br2 = await ev('window.__ccExtHost.status().bridge'); if (br2 && br2.ok) break; await sleep(2000); }
  console.log('  info bridge: ' + JSON.stringify(br2));
  console.log('  info bridge in page: ' + JSON.stringify(await ev('(function(){var b=window.__ccBridge;return {present:!!b,ok:!!(b&&b.ok&&b.ok()),hash:window.__ccBridgeHash||null,project:!!(b&&b.project)}})()')));
  console.log('  (a signed-in character is needed for the game state: on the sign-in screen the bridge can attach but reports not ok)');
  const bad = consoleMsgs.filter((m) => (m.type === 'error' || m.type === 'assert') && /scapelite|\[cc|__cc|cc-plugin/i.test(m.text));
  const ex = exceptions.filter((t) => /__cc|cc-plugin|ScapeLite/i.test(t));
  ok(bad.length === 0, 'no ScapeLite console errors' + (bad.length ? ': ' + bad.slice(0, 3).map((m) => m.text.slice(0, 160)).join(' | ') : ''));
  ok(ex.length === 0, 'no uncaught exceptions from plugins' + (ex.length ? ': ' + ex.slice(0, 3).map((t) => t.slice(0, 200)).join(' | ') : ''));
  // live toggle: switch a plugin off and on through the same path the popup uses
  const t1 = await ev('(function(){window.__ccExt.cfg=Object.assign({},window.__ccExt.cfg,{disabled:["goals"]});window.__ccExtHost.apply();return window.__ccExtHost.status().plugins.find(function(p){return p.id==="goals"}).state})()');
  ok(t1 === 'off', 'a plugin can be stopped live (goals -> ' + t1 + ')');
  const t2 = await ev('(function(){window.__ccExt.cfg=Object.assign({},window.__ccExt.cfg,{disabled:[]});window.__ccExtHost.apply();return window.__ccExtHost.status().plugins.find(function(p){return p.id==="goals"}).state})()');
  ok(t2 === 'running', 'and started again (goals -> ' + t2 + ')');
  // popup and options page of the extension itself
  // the service worker sleeps when idle: wake it with a bridge request and find its address (= the extension's origin)
  await ev('window.__ccExtHost && window.postMessage({ __ccExt: "bridge-now" }, location.origin)');
  let sw = null;
  for (let i = 0; i < 20 && !sw; i++) { const all = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json(); sw = all.find((t) => t.type === 'service_worker' && /extension:\/\//.test(t.url)); if (!sw) await sleep(300); }
  ok(!!sw, 'the service worker answers (bridge request wakes it)');
  if (sw) {
    const origin = sw.url.replace(/^((?:chrome|edge)-extension:\/\/[^/]+)\/.*$/, '$1');
    for (const [file, probe, what] of [['options.html', 'document.querySelectorAll("#plugins .row").length', 'options page lists the plugins'], ['popup.html', 'document.getElementById("tab").textContent', 'popup renders'],
      ['options.html', 'chrome.runtime.sendMessage({ type: "discord", cmd: "status" }).then(function (s) { return s && s.role === "never" && s.features && s.features.length === 6 && !s.features.some(function (f) { return f.configured; }) && !/webhooks\\/\\d/.test(JSON.stringify(s)) ? "discord-ok:" + s.connected + ":" + s.gameTabs : "bad:" + JSON.stringify(s).slice(0, 120); })', 'Discord features start in the service worker (role never, nothing configured, no address in the status)']]) {
      const t = await (await fetch('http://127.0.0.1:' + PORT + '/json/new?' + origin + '/' + file, { method: 'PUT' })).json();
      const w2 = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => w2.addEventListener('open', r)); await sleep(1500);
      const val = await new Promise((res) => { w2.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id === 1) res(m.result && m.result.result && m.result.result.value !== undefined ? m.result.result.value : 'err:' + JSON.stringify(m.result || m.error).slice(0, 300)); }); w2.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: probe, returnByValue: true, awaitPromise: true } })); });
      ok(/^Discord/.test(what) ? /^discord-ok:true:[1-9]/.test(String(val)) : file === 'options.html' ? val >= 50 : !!val && val !== 'checking...', what + ' (' + String(val).slice(0, 60) + ')');
      w2.close();
    }
  }
  if (shot) { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(shot, Buffer.from(r.result.data, 'base64')); console.log('  screenshot: ' + shot); }
  console.log(fails ? '\n' + fails + ' check(s) failed' : '\nall checks passed');
  done(fails ? 1 : 0);
})().catch((e) => { console.error(e); done(1); });
