'use strict';
const $ = (id) => document.getElementById(id);
const DEFAULTS = { enabled: true, disabled: null, bridge: true };
const GAME = /^https:\/\/(alt\.)?play\.scapewatch\.com\//;
let tab = null;

function pill(el, text, cls) { el.textContent = text; el.className = 'pill ' + cls; }

async function refresh() {
  const c = await chrome.storage.local.get(DEFAULTS);
  $('enabled').checked = c.enabled !== false;
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const onGame = !!(tab && GAME.test(tab.url || ''));
  ['reload', 'attach'].forEach((id) => { $(id).disabled = !onGame; });
  if (!onGame) { $('tab').textContent = 'Open Scapewatch (play.scapewatch.com) in this tab.'; pill($('tabPill'), 'no game', 'mut'); $('bridge').textContent = 'Needs a game tab.'; pill($('bridgePill'), '-', 'mut'); return; }
  let s = null;
  try { s = await chrome.tabs.sendMessage(tab.id, { type: 'status' }); } catch (e) { s = null; }
  if (!s || s.error) { $('tab').textContent = 'Not running here yet. Reload the game tab once after installing or updating the extension.'; pill($('tabPill'), 'reload tab', 'bad'); $('bridge').textContent = '-'; pill($('bridgePill'), '-', 'mut'); return; }
  const run = s.plugins.filter((p) => p.state === 'running').length, failed = s.plugins.filter((p) => p.state === 'failed');
  $('tab').textContent = s.enabled ? run + ' plugins running' + (failed.length ? ', ' + failed.length + ' failed (' + failed.map((p) => p.id).join(', ') + ')' : '') : 'Switched off.';
  pill($('tabPill'), !s.enabled ? 'off' : failed.length ? 'check' : 'on', !s.enabled ? 'mut' : failed.length ? 'bad' : 'ok');
  const b = s.bridge;
  if (!b.wanted) { $('bridge').textContent = 'Switched off (extension settings or Settings > Plugins).'; pill($('bridgePill'), 'off', 'mut'); }
  else if (b.ok) { $('bridge').textContent = 'Attached: Route Advisor, queue times and XP per hour have the game’s own numbers.'; pill($('bridgePill'), 'on', 'ok'); }
  else if (b.pending) { $('bridge').textContent = 'Attaching… (the browser shows its debugging bar for a moment)'; pill($('bridgePill'), '…', 'mut'); }
  else { $('bridge').textContent = b.last && b.last.error ? 'Not attached: ' + b.last.error + '. It retries by itself.' : 'Not attached yet. It tries a few seconds after the game loads.'; pill($('bridgePill'), 'wait', 'bad'); }
}

$('enabled').addEventListener('change', async () => { await chrome.storage.local.set({ enabled: $('enabled').checked }); setTimeout(refresh, 400); });
$('reload').addEventListener('click', async () => { await chrome.tabs.sendMessage(tab.id, { type: 'reload' }).catch(() => {}); setTimeout(refresh, 700); });
$('attach').addEventListener('click', async () => { await chrome.tabs.sendMessage(tab.id, { type: 'bridge-now' }).catch(() => {}); $('bridge').textContent = 'Attaching…'; setTimeout(refresh, 2500); });
$('opts').addEventListener('click', () => { chrome.runtime.openOptionsPage(); window.close(); });
fetch('plugins.json').then((r) => r.json()).then((j) => { $('ver').textContent = 'v' + j.version; }).catch(() => {});
refresh();
