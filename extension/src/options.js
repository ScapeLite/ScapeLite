'use strict';
const $ = (id) => document.getElementById(id);
const DEFAULTS = { enabled: true, disabled: null, bridge: true };
let meta = null, cfg = DEFAULTS;

function disabledSet() { return new Set(cfg.disabled || meta.plugins.filter((p) => !p.defaultOn).map((p) => p.id)); }

function draw() {
  $('enabled').checked = cfg.enabled !== false;
  $('bridge').checked = cfg.bridge !== false;
  const off = disabledSet(), box = $('plugins');
  box.textContent = '';
  meta.plugins.forEach((p) => {
    const row = document.createElement('div'); row.className = 'row';
    const g = document.createElement('div'); g.className = 'grow';
    const n = document.createElement('div'); n.className = 'name'; n.textContent = p.label + (p.core ? ' (core)' : '');
    const s = document.createElement('div'); s.className = 'sub'; s.textContent = p.desc || '';
    g.append(n, s);
    const lab = document.createElement('label'); lab.className = 'sw';
    const inp = document.createElement('input'); inp.type = 'checkbox'; inp.checked = p.core || !off.has(p.id); inp.disabled = !!p.core;
    inp.addEventListener('change', () => { const d = disabledSet(); if (inp.checked) d.delete(p.id); else d.add(p.id); save({ disabled: [...d] }); });
    lab.append(inp, document.createElement('i'));
    row.append(g, lab); box.append(row);
  });
  $('skipped').textContent = meta.skipped.map((s) => s.id + ': ' + s.why).join('\n');
  $('skipped').style.whiteSpace = 'pre-line';
}
async function save(patch) { cfg = Object.assign({}, cfg, patch); await chrome.storage.local.set(patch); draw(); }

$('enabled').addEventListener('change', () => save({ enabled: $('enabled').checked }));
$('bridge').addEventListener('change', () => save({ bridge: $('bridge').checked }));
$('reset').addEventListener('click', () => save({ disabled: null }));

fetch('plugins.json').then((r) => r.json()).then(async (j) => {
  meta = j; $('ver').textContent = 'Version ' + j.version + ' · ' + j.plugins.length + ' plugins';
  cfg = Object.assign({}, DEFAULTS, await chrome.storage.local.get(DEFAULTS));
  draw();
});

// ---- Discord -------------------------------------------------------------------------------------------------------------------------------
const FEATURE_OF = { relayClanWebhook: 'relay-clan', relayGlobalWebhook: 'relay-global', hiscoresWebhook: 'hiscores', raidSummaryWebhook: 'raid', digestWebhook: 'digest', boardWebhook: 'board' };
const ROLE_TEXT = {
  never: 'This browser never posts shared messages. Safe default when a ScapeLite PC (or another user) already relays the clan channels: nothing is posted twice.',
  auto: 'This browser takes part in the shared lease: only one ScapeLite posts the shared messages, the others stand by and take over. Needs the shared lease webhook below.',
  own: 'This browser posts only the events of its own player (not what the clan chat shows about others).',
  always: 'This browser posts everything it sees. Use only when it is the only one posting for these channels.',
};
function ask(m) { return new Promise((res) => chrome.runtime.sendMessage(Object.assign({ type: 'discord' }, m), (r) => res(chrome.runtime.lastError ? { ok: false, error: 'The background worker did not answer.' } : r))); }
function fmtAgo(t) { if (!t) return 'never'; const s = Math.round((Date.now() - t) / 1000); return s < 90 ? s + ' s ago' : s < 5400 ? Math.round(s / 60) + ' min ago' : Math.round(s / 3600) + ' h ago'; }
async function drawDiscord() {
  const st = await ask({ cmd: 'status' });
  if (!st || st.ok === false) { $('dstatus').textContent = (st && st.error) || 'Not available.'; return; }
  $('role').value = st.role; $('roleSub').textContent = ROLE_TEXT[st.role] || '';
  const box = $('hooks');
  if (!box.dataset.built) {
    box.dataset.built = '1';
    st.fields.forEach((f) => {
      const row = document.createElement('div'); row.className = 'row'; row.dataset.key = f.key;
      const g = document.createElement('div'); g.className = 'grow';
      const n = document.createElement('div'); n.className = 'name'; n.textContent = f.label;
      const s = document.createElement('div'); s.className = 'sub'; s.dataset.role = 'state';
      const inp = document.createElement('input'); inp.type = 'password'; inp.placeholder = 'https://discord.com/api/webhooks/...'; inp.autocomplete = 'off'; inp.spellcheck = false; inp.style.cssText = 'width:100%;margin-top:6px;box-sizing:border-box';
      g.append(n, s, inp);
      const b = document.createElement('div'); b.className = 'btns';
      const save = document.createElement('button'); save.textContent = 'Save';
      const clear = document.createElement('button'); clear.textContent = 'Clear';
      b.append(save); b.append(clear);
      if (FEATURE_OF[f.key]) { const t = document.createElement('button'); t.textContent = 'Send test'; t.addEventListener('click', async () => { t.disabled = true; const r = await ask({ cmd: 'test', id: FEATURE_OF[f.key] }); t.disabled = false; $('dstatus').textContent = r && r.ok ? 'Test message sent to ' + f.label + '.' : 'Test failed: ' + ((r && r.error) || 'unknown error'); drawDiscord(); }); b.append(t); }
      save.addEventListener('click', async () => { const r = await ask({ cmd: 'setSecret', key: f.key, value: inp.value }); inp.value = ''; if (!r || !r.ok) $('dstatus').textContent = (r && r.error) || 'Could not save.'; drawDiscord(); });
      clear.addEventListener('click', async () => { await ask({ cmd: 'setSecret', key: f.key, value: '' }); inp.value = ''; drawDiscord(); });
      row.append(g, b); box.append(row);
    });
  }
  box.querySelectorAll('.row').forEach((row) => {
    const on = !!st.secrets[row.dataset.key], feat = st.features.find((x) => x.id === FEATURE_OF[row.dataset.key]);
    row.querySelector('[data-role=state]').textContent = on ? 'Saved' + (feat ? ' · last post ' + fmtAgo(feat.lastOkAt) + (feat.lastError ? ' · last problem: ' + feat.lastError : '') : '') : 'Not set';
  });
  $('dstatus').textContent = (st.connected ? 'A game tab is connected.' : 'No game tab is connected (the features run while one is open).') + ' Relay outbox: ' + st.relay.outbox + ' waiting. Digest: ' + st.digest.players + ' player(s) collected.' + (st.problems ? ' ' + st.problems + ' channel(s) report problems.' : '');
  $('dlog').textContent = st.log.map((e) => new Date(e.t).toLocaleTimeString() + '  ' + e.text).join(String.fromCharCode(10)) || 'Nothing yet.';
}
$('role').addEventListener('change', async () => { await ask({ cmd: 'setRole', role: $('role').value }); drawDiscord(); });
drawDiscord(); setInterval(drawDiscord, 4000);
