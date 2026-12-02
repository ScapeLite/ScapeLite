// ScapeLite extension service worker. Its one job: install the game data bridge into a game tab.
//
// The Electron app finds the game's own state objects (bundle scoped, not on window) with the Chrome DevTools Protocol call
// Runtime.queryObjects and hands them to overlay/game-bridge.js. In a browser the only way to make that call is chrome.debugger. So for each
// install the worker attaches to the tab, runs exactly the watcher's function, and DETACHES again (the "ScapeLite started debugging this
// browser" bar is only up for a second or two). The bridge is read only: it exposes the game's own projection helpers, nothing writes.
'use strict';

importScripts('sw-discord.js');   // the Discord features (extension/build-discord.js): defines self.__ccDiscordCreate

let declP = null, srcP = null;
const decl = () => declP || (declP = fetch(chrome.runtime.getURL('bridge-decl.json')).then((r) => r.json()));
const bridgeSrc = () => srcP || (srcP = fetch(chrome.runtime.getURL('game-bridge.js')).then((r) => r.text()));

const busy = new Set();
const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(what + ' timed out')), ms))]);
const cmd = (target, method, params, ms) => withTimeout(chrome.debugger.sendCommand(target, method, params || {}), ms || 15000, method);

async function installBridge(tabId) {
  const t0 = Date.now();
  const [d, src] = await Promise.all([decl(), bridgeSrc()]);
  const target = { tabId };
  try { await chrome.debugger.attach(target, '1.3'); }
  catch (e) { return { ok: false, error: /another debugger|already attached/i.test(String(e.message)) ? 'debugger-busy (close DevTools on this tab)' : 'attach: ' + e.message }; }
  try {
    await cmd(target, 'Runtime.enable');
    const already = await cmd(target, 'Runtime.evaluate', { expression: '!!(window.__ccBridge && window.__ccBridge.ok && window.__ccBridge.ok()) && window.__ccBridgeHash === ' + JSON.stringify(d.hash), returnByValue: true });
    if (already && already.result && already.result.value === true) return { ok: true, ms: Date.now() - t0, already: true };
    const proto = await cmd(target, 'Runtime.evaluate', { expression: 'Object.prototype', objectGroup: 'ccbridge' });
    const protoId = proto && proto.result && proto.result.objectId;
    if (!protoId) return { ok: false, error: 'no Object.prototype handle' };
    const qo = await cmd(target, 'Runtime.queryObjects', { prototypeObjectId: protoId, objectGroup: 'ccbridge' }, 30000);
    const arrId = qo && qo.objects && qo.objects.objectId;
    if (!arrId) return { ok: false, error: 'queryObjects failed' };
    const r = await cmd(target, 'Runtime.callFunctionOn', { objectId: arrId, functionDeclaration: d.prefix + src + d.suffix, returnByValue: true }, 30000);
    await cmd(target, 'Runtime.releaseObjectGroup', { objectGroup: 'ccbridge' }).catch(() => {});
    const ok = !!(r && r.result && r.result.value === true);
    if (!ok) return { ok: false, error: 'game state objects not found yet (is a character loaded?)', ms: Date.now() - t0 };
    await cmd(target, 'Runtime.evaluate', { expression: 'window.__ccBridgeHash = ' + JSON.stringify(d.hash) });
    return { ok: true, ms: Date.now() - t0 };
  } catch (e) {
    return { ok: false, error: String(e && e.message || e) };
  } finally {
    try { await chrome.debugger.detach(target); } catch (e) { /* tab gone */ }
  }
}

chrome.runtime.onMessage.addListener((m, sender, send) => {
  if (!m || m.type !== 'bridge') return;
  if (sender.id !== chrome.runtime.id || !sender.tab || !sender.url || !/^https:\/\/(alt\.)?play\.scapewatch\.com\//.test(sender.url)) { send({ ok: false, error: 'not a game tab' }); return; }
  const tabId = sender.tab.id;
  chrome.storage.local.get({ enabled: true, bridge: true }, (c) => {
    if (c.enabled === false || c.bridge === false) { send({ ok: false, error: 'bridge-off' }); return; }
    if (busy.has(tabId)) { send({ ok: false, error: 'already installing' }); return; }
    busy.add(tabId);
    installBridge(tabId).then(send, (e) => send({ ok: false, error: String(e && e.message || e) })).finally(() => busy.delete(tabId));
  });
  return true;
});

// ---- Discord features (relay, digest, clan hiscores, raid summary, clan board) ------------------------------------------------------------------------
// The code of the Electron app's watcher runs here (see extension/build-discord.js); this part only connects it to the browser: the game tabs (each holds a port open,
// isolated.js), the question channel to the page, chrome.storage for its files and the options page. Nothing here ever hands a webhook address to a page or a popup.
const GAME_URL = /^https:\/\/(alt\.)?play\.scapewatch\.com\//;
const storage = { get: (k) => chrome.storage.local.get(k), set: (o) => chrome.storage.local.set(o), remove: (k) => chrome.storage.local.remove(k) };
const gameTabs = new Map();   // tabId -> number of ports

function askPage(tabId, op, args) {
  return new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(tabId, { type: 'op', op, args: args || [] }, (r) => {
      const err = chrome.runtime.lastError;
      if (err) { reject(new Error(err.message)); return; }
      if (!r) { reject(new Error('The game page did not answer.')); return; }
      if (r.ok) resolve(r.data); else reject(new Error(r.error || 'page error'));
    });
  });
}

let discordP = null;
function discord() {
  if (!discordP) {
    discordP = (async () => {
      const s = await chrome.storage.local.get({ discordRole: 'never' });
      const h = await self.__ccDiscordCreate({ storage, page: askPage, version: chrome.runtime.getManifest().version_name || chrome.runtime.getManifest().version });
      await h.init({ discordRole: s.discordRole });
      return h;
    })().catch((e) => { discordP = null; throw e; });
  }
  return discordP;
}
function followTab() {
  discord().then((h) => {
    const ids = Array.from(gameTabs.keys());
    if (!ids.length) { h.disconnect(null); return; }
    if (!h.isConnected() || ids.indexOf(h.tabId()) < 0) h.connect(ids[ids.length - 1]);
  }).catch((e) => console.error('[ScapeLite] discord features failed to start:', e));
}
chrome.runtime.onConnect.addListener((port) => {
  const tab = port.sender && port.sender.tab;
  if (port.name !== 'cc-game' || !tab || !port.sender.url || !GAME_URL.test(port.sender.url)) return;
  gameTabs.set(tab.id, (gameTabs.get(tab.id) || 0) + 1);
  followTab();
  port.onMessage.addListener(() => { /* a message is all it takes to keep the worker awake */ });
  port.onDisconnect.addListener(() => {
    const n = (gameTabs.get(tab.id) || 1) - 1;
    if (n > 0) gameTabs.set(tab.id, n); else gameTabs.delete(tab.id);
    followTab();
  });
});

// the options page: status, webhook fields (write only), test message, role. Answers never contain a webhook address.
chrome.runtime.onMessage.addListener((m, sender, send) => {
  if (!m || m.type !== 'discord' || sender.id !== chrome.runtime.id || (sender.tab && !/^(chrome|edge)-extension:/.test(sender.url || ''))) return;
  (async () => {
    const h = await discord();
    switch (m.cmd) {
      case 'status': return Object.assign(h.status(), { secrets: h.secretsSet(), fields: h.secretFields(), gameTabs: gameTabs.size });
      case 'setSecret': return h.setSecret(String(m.key || ''), typeof m.value === 'string' ? m.value : '');
      case 'test': return h.test(String(m.id || ''));
      case 'setRole': { const r = h.setRole(String(m.role || '')); await chrome.storage.local.set({ discordRole: r }); return { ok: true, role: r }; }
      default: return { ok: false, error: 'unknown command' };
    }
  })().then(send, (e) => send({ ok: false, error: String(e && e.message || e) }));
  return true;
});

// a minute tick: wakes the worker so its files are written out and a game tab that opened while it slept is picked up
chrome.alarms.create('cc-tick', { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'cc-tick') discord().then((h) => h.flush()).catch(() => {}); });
chrome.runtime.onStartup.addListener(() => { discord().catch(() => {}); });
chrome.runtime.onInstalled.addListener(() => { discord().catch(() => {}); });
