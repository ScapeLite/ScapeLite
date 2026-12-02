// npm run test:extdiscord -- the Discord features of the browser extension (extension/dist/sw-discord.js), plain node, no browser, no network, no game.
// The generated service worker bundle runs in a VM with a fake chrome.storage, a FAKE Discord (no real webhook is ever contacted) and a fake game page that answers the
// fixed list of ops. Proves:
//   - the node pieces it needs (sha1 / sha256 / fs in storage) behave like node's,
//   - the relay, digest, raid summary, test message and wizard run through the SAME overlay code as the Electron app,
//   - the role 'never' (the extension's default) posts nothing shared, 'always' posts once and never twice, state survives a worker restart,
//   - no webhook address ever appears in the status, the log or anything handed to the options page.
// Names are pseudonyms; the webhook addresses are built at run time from pieces (so no address-shaped text sits in this file).
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const { execFileSync } = require('child_process');
const root = path.join(__dirname, '..');
execFileSync(process.execPath, [path.join(root, 'extension', 'build.js')], { stdio: 'ignore' });
const BUNDLE = fs.readFileSync(path.join(root, 'extension', 'dist', 'sw-discord.js'), 'utf8');
const N = require('../extension/src/sw-node.js');

let pass = 0, fail = 0;
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(cond, ms) { const t0 = Date.now(); while (Date.now() - t0 < (ms || 6000)) { if (await cond()) return true; await sleep(40); } return false; }
const hook = (id, tag) => ['https://', 'discord', '.com/api/', 'webhooks/', id, '/', String(tag).repeat(24)].join('');
const HOOK = { clan: hook('111111111111111111', 'a'), digest: hook('222222222222222222', 'b'), raid: hook('333333333333333333', 'c'), lease: hook('444444444444444444', 'd'), hiscores: hook('555555555555555555', 'e') };

// ---- fakes -----------------------------------------------------------------------------------------------------------------------------------
function fakeStorage(mem) {
  mem = mem || {};
  return { mem, get: async () => JSON.parse(JSON.stringify(mem)), set: async (o) => { Object.assign(mem, JSON.parse(JSON.stringify(o))); }, remove: async (k) => { [].concat(k).forEach((x) => delete mem[x]); } };
}
function fakeDiscord() {
  const calls = [], msgs = new Map(); let n = 5000;
  const res = (status, json) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => null }, text: async () => (json == null ? '' : JSON.stringify(json)), json: async () => json });
  const fetch = async (url, opts) => {
    opts = opts || {};
    const method = String(opts.method || 'GET').toUpperCase(), u = new URL(String(url));
    let body = null; if (typeof opts.body === 'string') { try { body = JSON.parse(opts.body); } catch (e) { body = null; } }
    calls.push({ method, url: String(url), body });
    const m = /\/api\/webhooks\/(\d+)\/([\w-]+)(?:\/messages\/(\d+))?/.exec(u.pathname);
    if (!/(^|\.)discord\.com$/.test(u.hostname) || !m) return res(404, { message: 'unknown' });
    if (method === 'POST') { const id = String(++n); const rec = Object.assign({ id }, body || {}); msgs.set(m[1] + ':' + id, rec); return res(200, rec); }
    const key = m[1] + ':' + m[3];
    if (method === 'PATCH') { if (!msgs.has(key)) return res(404, {}); const rec = Object.assign(msgs.get(key), body || {}); return res(200, rec); }
    if (method === 'GET') { return msgs.has(key) ? res(200, msgs.get(key)) : res(404, {}); }
    if (method === 'DELETE') { msgs.delete(key); return res(204, null); }
    return res(405, {});
  };
  return { fetch, calls, msgs, to: (hookUrl) => calls.filter((c) => c.method === 'POST' && c.url.indexOf(hookUrl.split('/webhooks/')[1].split('/')[0]) >= 0) };
}
function fakePage(state) {
  const log = [];
  const ops = {
    getAll: () => state.plugin || {}, pluginsGet: (k) => (state.plugin || {})[k], pluginsSeed: (o) => { state.seeded = o; return null; }, seedSecrets: (o) => { state.seedSecrets = o; return null; },
    takeSecrets: () => { const s = state.secrets || null; state.secrets = null; return s; },
    relayDrain: () => { const e = state.events || []; state.events = []; return JSON.stringify(e); }, relayRescan: () => '[]', hudName: () => state.name || 'Wulf',
    socketReady: () => !!state.socket, socketRequest: (msg, type, ms) => { log.push(['socketRequest', msg, type, ms]); return state.socket ? state.socket(msg, type) : Promise.reject(new Error('ws-hook is not active')); },
    clanRoster: () => state.roster || null, clanBoardSnapshot: () => null,
    raidDrain: () => { const e = state.raids || []; state.raids = []; return e; }, endedRuns: () => [], lastLobby: () => null,
    setupTake: () => { const t = state.setup || null; state.setup = null; return t; },
    setupResult: (id, r) => { (state.setupResults = state.setupResults || []).push([id, r]); return null; },
    setupTeamResult: (id, r) => { (state.teamResults = state.teamResults || []).push([id, r]); return null; },
    setupState: (o) => { state.setupState = o; return null; },
  };
  const page = async (tabId, op, args) => { log.push([op].concat(args || [])); if (!ops[op]) throw new Error('unknown op ' + op); return ops[op].apply(null, args || []); };
  return { page, log };
}
async function makeHost(o) {
  o = o || {};
  const dis = o.discord || fakeDiscord(), storage = o.storage || fakeStorage(), pageState = o.pageState || {}, fp = fakePage(pageState);
  const ctx = { console: { log() {}, warn() {}, error: console.error }, setTimeout, clearTimeout, setInterval, clearInterval, TextEncoder, TextDecoder, URL, AbortController, Promise, crypto: require('crypto').webcrypto, fetch: dis.fetch };
  ctx.self = ctx; vm.createContext(ctx);
  vm.runInContext(BUNDLE, ctx, { filename: 'sw-discord.js' });
  const host = await ctx.self.__ccDiscordCreate({ storage, page: fp.page, version: '0.4.3' });
  await host.init({ discordRole: o.role || 'never' });
  return { host, dis, storage, pageState, fp };
}
const rareDrop = (player, item, extra) => Object.assign({ id: 'e-' + Math.random().toString(36).slice(2), queuedAt: Date.now(), channel: 'clan', kind: 'rareDrop', player, text: 'received a rare drop: ' + item + ' from Dire Lich!', self: false, time: String(Date.now()) }, extra || {});
const plugin = (extra) => Object.assign({ clanRelayEnabled: true, globalRelayEnabled: false, relayPlainChat: false, pingRareDrops: false, pingUnlocks: false, pingLevelUps: false, pingPets: false, pingQuests: false, digestEnabled: true, digestIntervalHours: 6, raidSummaryEnabled: true, raidSummaryMinMembers: 2 }, extra || {});

// ============================================================================================================================
// 1. the node pieces
// ============================================================================================================================
test('sha1 and sha256 match node\'s crypto on short, long and unicode input', () => {
  const c = require('crypto');
  ['', 'abc', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'x'.repeat(1000), 'Ünïcode ✓ \u0001'.repeat(30)].forEach((t) => ['sha1', 'sha256'].forEach((a) => {
    assert.strictEqual(N.crypto.createHash(a).update(t).digest('hex'), c.createHash(a).update(t).digest('hex'), a + ' of ' + t.length + ' chars');
  }));
  assert.strictEqual(N.crypto.randomBytes(4).toString('hex').length, 8);
});
test('the in-memory fs keeps its files in storage and loads them again; copy / rename / unlink behave like node\'s', async () => {
  const st = fakeStorage(), a = N.createFs(st); await a.load();
  a.writeFileSync('/State/x.json', '{"a":1}'); a.copyFileSync('/State/x.json', '/State/x.json.bak'); a.writeFileSync('/State/y.tmp', 'new'); a.renameSync('/State/y.tmp', '/State/y.json');
  assert.throws(() => a.copyFileSync('/State/x.json', '/State/x.json.bak', a.constants.COPYFILE_EXCL), (e) => e.code === 'EEXIST');
  assert.throws(() => a.readFileSync('/State/none.json'), (e) => e.code === 'ENOENT');
  assert.throws(() => a.statSync('/State/y.tmp'), (e) => e.code === 'ENOENT');
  await a.flush();
  const b = N.createFs(st); await b.load();
  assert.strictEqual(b.readFileSync('/State/x.json', 'utf8'), '{"a":1}'); assert.strictEqual(b.readFileSync('/State/y.json'), 'new'); assert.ok(!b.existsSync('/State/y.tmp'));
  assert.deepStrictEqual(b.readdirSync('/State').sort(), ['x.json', 'x.json.bak', 'y.json']);
  b.unlinkSync('/State/x.json'); await b.flush(); const c = N.createFs(st); await c.load(); assert.ok(!c.existsSync('/State/x.json'));
});

// ============================================================================================================================
// 2. the service worker bundle
// ============================================================================================================================
test('the bundle starts with the Electron app\'s own modules: no webhook, role never, nothing pending', async () => {
  const { host } = await makeHost();
  const st = host.status();
  assert.strictEqual(st.role, 'never'); assert.strictEqual(st.connected, false);
  assert.ok(st.features.length === 6 && st.features.every((f) => !f.configured));
  assert.strictEqual(st.relay.outbox, 0);
  assert.deepStrictEqual(Object.keys(host.secretsSet()).sort(), ['boardWebhook', 'digestWebhook', 'hiscoresWebhook', 'raidSummaryWebhook', 'relayClanWebhook', 'relayGlobalWebhook', 'relayLeaseWebhook']);
});
test('a webhook is saved only when it is a Discord webhook address, and only the "set" flag comes back', async () => {
  const { host, storage } = await makeHost();
  assert.strictEqual((await host.setSecret('relayClanWebhook', 'https://example.com/hook')).ok, false);
  assert.strictEqual((await host.setSecret('nope', HOOK.clan)).ok, false);
  assert.strictEqual((await host.setSecret('relayClanWebhook', HOOK.clan)).ok, true);
  assert.strictEqual(host.secretsSet().relayClanWebhook, true);
  const shown = JSON.stringify(host.status()) + JSON.stringify(host.secretsSet()) + JSON.stringify(host.secretFields());
  assert.ok(!/webhooks\/\d/.test(shown) && shown.indexOf('aaaaaaaa') < 0, 'no address in what the options page gets');
  assert.ok(Object.keys(storage.mem).some((k) => /^fsx:\/State\/chat-relay-config\.json$/.test(k)), 'the config file is in storage');
  assert.strictEqual((await host.setSecret('relayClanWebhook', '')).ok, true); assert.strictEqual(host.secretsSet().relayClanWebhook, false);
});

test('role "never" (the extension\'s default): the clan relay posts nothing, but the digest still collects', async () => {
  const ps = { plugin: plugin(), events: [rareDrop('Member A', '[T3] Dark Gem')] };
  const { host, dis } = await makeHost({ pageState: ps });
  await host.setSecret('relayClanWebhook', HOOK.clan);
  host.connect(7);
  await host._.xChatTick();
  await sleep(700);
  assert.strictEqual(dis.to(HOOK.clan).length, 0, 'nothing posted to the clan channel');
  assert.ok(Object.keys(host._.digestBuffer.players).length >= 1, 'the digest buffer took the event');
  host.disconnect(7);
});

test('role "always": one event is posted once, the same line drained again is not posted twice, and it survives a worker restart', async () => {
  const ev = rareDrop('Member A', '[T3] Dark Gem');
  const storage = fakeStorage(), dis = fakeDiscord();
  const ps = { plugin: plugin(), events: [ev] };
  const a = await makeHost({ role: 'always', storage, discord: dis, pageState: ps });
  await a.host.setSecret('relayClanWebhook', HOOK.clan);
  a.host.connect(7);
  await a.host._.xChatTick();
  assert.ok(await until(() => dis.to(HOOK.clan).length >= 1), 'posted');
  const first = dis.to(HOOK.clan)[0].body;
  assert.ok(/Dark Gem/.test(JSON.stringify(first)) && /Member A/.test(JSON.stringify(first)), 'the post carries the drop');
  ps.events = [Object.assign({}, ev)];   // the page re-drains the same line (DOM rebuild)
  await a.host._.xChatTick(); await sleep(500);
  assert.strictEqual(dis.to(HOOK.clan).length, 1, 'not twice');
  a.host.disconnect(7); await a.host.flush();
  // a new worker over the same storage
  const b = await makeHost({ role: 'always', storage, discord: dis, pageState: { plugin: plugin(), events: [Object.assign({}, ev)] } });
  assert.ok(b.host.secretsSet().relayClanWebhook, 'the webhook is still there');
  assert.ok(b.host._.relay.relayedCount() >= 1, 'the relayed keys came back');
  b.host.connect(7); await b.host._.xChatTick(); await sleep(500);
  assert.strictEqual(dis.to(HOOK.clan).length, 1, 'the restarted worker does not post it again');
  b.host.disconnect(7);
});

test('the activity digest: collected events are posted as one digest and the buffer is emptied', async () => {
  const ps = { plugin: plugin(), events: [rareDrop('Member A', '[T3] Dark Gem'), rareDrop('Member B', '[T2] Old Coin')] };
  const { host, dis } = await makeHost({ role: 'always', pageState: ps });
  await host.setSecret('digestWebhook', HOOK.digest);
  host.connect(7);
  await host._.xChatTick();
  assert.ok(await until(() => Object.keys(host._.digestBuffer.players).length === 2), 'both collected');
  host._.xState.connected = false;   // so the timer does not plan a next one
  host._.xScheduleDigest(10);
  assert.ok(await until(() => dis.to(HOOK.digest).length >= 1), 'digest posted');
  const text = JSON.stringify(dis.to(HOOK.digest)[0].body);
  assert.ok(/Member A/.test(text) && /Dark Gem/.test(text) && /Member B/.test(text), 'both players are in it');
  assert.ok(await until(() => Object.keys(host._.digestBuffer.players).length === 0), 'buffer emptied after Discord accepted it');
});

test('the raid summary: a finished run is posted once; "never" keeps this browser silent', async () => {
  const run = () => ({ raidName: 'The Test Fortress', kind: 'raid', memberCount: 3, guildCount: 1, runMs: 125000, ts: Date.now(), wave: 0,
    perPlayerDamage: [{ playerName: 'Member A', damageDealt: 1200 }, { playerName: 'Member B', damageDealt: 800 }], loot: [{ name: 'Old Coin', quantity: 2, isRare: false }] });
  const quiet = await makeHost({ role: 'never', pageState: { plugin: plugin(), raids: [run()] } });
  await quiet.host.setSecret('raidSummaryWebhook', HOOK.raid);
  quiet.host.connect(7); await quiet.host._.xRaidTick(); await sleep(400);
  assert.strictEqual(quiet.dis.to(HOOK.raid).length, 0, 'never = no shared post');
  quiet.host.disconnect(7);
  const loud = await makeHost({ role: 'always', pageState: { plugin: plugin(), raids: [run()] } });
  await loud.host.setSecret('raidSummaryWebhook', HOOK.raid);
  loud.host.connect(7); await loud.host._.xRaidTick();
  assert.ok(await until(() => loud.dis.to(HOOK.raid).length >= 1), 'posted');
  assert.ok(/The Test Fortress/.test(JSON.stringify(loud.dis.to(HOOK.raid)[0].body)) && /Member A/.test(JSON.stringify(loud.dis.to(HOOK.raid)[0].body)));
  await loud.host._.xRaidTick(); await sleep(300);
  assert.strictEqual(loud.dis.to(HOOK.raid).length, 1, 'the page forgot it and it is not posted again');
  loud.host.disconnect(7);
});

test('the setup wizard: a Test request sends one test message and answers with a state that has no address; team sync says it is not available', async () => {
  const ps = { plugin: plugin(), setup: { tests: [{ id: 'relay-clan' }], want: true, team: [{ id: 't1', op: 'status', args: {} }] } };
  const { host, dis } = await makeHost({ role: 'never', pageState: ps });
  await host.setSecret('relayClanWebhook', HOOK.clan);
  host.connect(7);
  await host._.xServeSetup();
  assert.strictEqual(dis.to(HOOK.clan).length, 1, 'exactly one test message');
  assert.ok(/test message/i.test(JSON.stringify(dis.to(HOOK.clan)[0].body)));
  assert.deepStrictEqual(ps.setupResults.map((r) => [r[0], r[1].ok]), [['relay-clan', true]]);
  assert.ok(ps.setupState.features.find((f) => f.id === 'relay-clan').configured);
  assert.ok(!/webhooks\/\d/.test(JSON.stringify(ps.setupState)), 'no address handed to the page');
  assert.strictEqual(ps.teamResults[0][1].ok, false);
  host.disconnect(7);
});

test('webhooks typed into the in-game Plugins tab are taken over (and a wrong address is ignored)', async () => {
  const ps = { plugin: plugin(), secrets: { digestWebhook: HOOK.digest, hiscoresWebhook: 'https://example.com/x' } };
  const { host } = await makeHost({ pageState: ps });
  host.connect(7);
  await host._.xCollectSecrets();
  assert.strictEqual(host.secretsSet().digestWebhook, true); assert.strictEqual(host.secretsSet().hiscoresWebhook, false);
  assert.ok(!/webhooks\/\d/.test(JSON.stringify(host.status().log)), 'not in the log');
  host.disconnect(7);
});

test('the page expressions of the watcher code become fixed ops; anything else is refused', async () => {
  const ps = { plugin: plugin(), roster: { state: 'ok', members: [] }, socket: (msg) => Promise.resolve({ echoed: msg }) };
  const { host, fp } = await makeHost({ pageState: ps });
  host.connect(7);
  const E = host._.xEval;
  assert.strictEqual(await E('window.__ccGameSocket ? window.__ccGameSocket.isReady() : false'), true);
  assert.strictEqual(JSON.stringify(await E('window.__ccBridge && window.__ccBridge.clanRoster ? window.__ccBridge.clanRoster() : null')), JSON.stringify({ state: 'ok', members: [] }));
  const r = await E("window.__ccGameSocket.request({type:'hiscores_get_ranking',data:{skillId:'overall',page:3}}, 'hiscores_ranking', 8000)");
  assert.strictEqual(JSON.stringify(r.echoed), JSON.stringify({ type: 'hiscores_get_ranking', data: { skillId: 'overall', page: 3 } }));
  assert.strictEqual(JSON.stringify(fp.log.filter((l) => l[0] === 'socketRequest').pop().slice(2)), JSON.stringify(['hiscores_ranking', 8000]));
  await assert.rejects(() => E("document.body.innerHTML = 'x'"), /not available/);
  await assert.rejects(() => E('window.__ccGameSocket.request({type:"x"}, "x", 1); fetch("//evil")'), /not available/);
  host.disconnect(7);
});

test('clan hiscores with no ws-hook ready: skips the poll, posts nothing, does not throw', async () => {
  const ps = { plugin: plugin({ hiscoresEnabled: true }), socket: null };
  const { host, dis } = await makeHost({ role: 'always', pageState: ps });
  await host.setSecret('hiscoresWebhook', HOOK.hiscores);
  host.connect(7);
  await host._.xEval('window.__ccGameSocket ? window.__ccGameSocket.isReady() : false').then((v) => assert.strictEqual(v, false));
  assert.strictEqual(dis.to(HOOK.hiscores).length, 0);
  host.disconnect(7);
});

test('role "auto" with a lease webhook: the browser uses the private lease webhook before it relays', async () => {
  const ps = { plugin: plugin(), events: [] };
  const { host, dis } = await makeHost({ role: 'auto', pageState: ps });
  await host.setSecret('relayClanWebhook', HOOK.clan);
  await host.setSecret('relayLeaseWebhook', HOOK.lease);
  host.connect(7);
  await host._.xChatTick();
  const leaseId = HOOK.lease.split('/webhooks/')[1].split('/')[0];
  assert.ok(await until(() => dis.calls.some((c) => c.url.indexOf(leaseId) >= 0), 8000), 'the browser talked to the lease webhook (it keeps its lease in the webhook itself)');
  assert.strictEqual(dis.to(HOOK.clan).length, 0, 'and nothing to the clan channel');
  const st = host.status();
  assert.ok(st.relay.lease.configured && st.relay.lease.mode === 'auto');
  host.disconnect(7);
  await sleep(200);
});

test('the service worker file the browser loads parses, and the bundle has no undeclared names', () => {
  assert.doesNotThrow(() => new vm.Script(BUNDLE, { filename: 'sw-discord.js' }));
  let ts = null; try { ts = require('typescript'); } catch (e) { /* not installed: the parse above is the check */ }
  if (!ts) return;
  const out = [];
  const host = ts.createCompilerHost({ allowJs: true, checkJs: true, noEmit: true, target: ts.ScriptTarget.ES2022, lib: ['lib.es2022.d.ts', 'lib.webworker.d.ts'], skipLibCheck: true });
  const f = path.join(root, 'extension', 'dist', 'sw-discord.js');
  const prog = ts.createProgram([f], { allowJs: true, checkJs: true, noEmit: true, target: ts.ScriptTarget.ES2022, lib: ['lib.es2022.d.ts', 'lib.webworker.d.ts'], skipLibCheck: true }, host);
  ts.getPreEmitDiagnostics(prog, prog.getSourceFile(f)).forEach((d) => { if (d.code === 2304 || d.code === 2552) { const m = ts.flattenDiagnosticMessageText(d.messageText, ' '); if (!/'window'/.test(m)) out.push(m); } });
  assert.deepStrictEqual(out, []);
});

(async () => {
  for (const t of tests) {
    try { await t.fn(); pass++; console.log('  ok   ' + t.name); }
    catch (e) { fail++; console.log('  FAIL ' + t.name + '\n         ' + String(e && e.stack || e).split('\n').slice(0, 5).join('\n         ')); }
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
