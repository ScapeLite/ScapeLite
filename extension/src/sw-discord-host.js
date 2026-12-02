// ScapeLite extension, service worker: the LOOP part of the Electron app's watcher, for the Discord features.
//
// This file is pasted by extension/build.js into the same function scope as the unchanged watcher code it drives (overlay/panel-resize-watcher.js: the relay engine,
// the digest, clan hiscores, the raid summary, the clan board, the secrets and the Discord sender, cut out of the watcher by extension/build.js and the modules under
// overlay/ bundled as they are). What was a loop on a CDP connection there is a loop on a page connection here:
//
//   watcher (Node, long-lived)                          extension (service worker + game tab)
//   CDP Runtime.evaluate of an expression               xPage(op, args): a message to the game tab (isolated script -> page host, a FIXED list of ops, no eval)
//   files in State/ and overlay/*-config.json           the same paths in an in-memory file system kept in chrome.storage.local (sw-node.js)
//   webhook addresses in the config files               the same: written by the same code (writeSecretValue), never shown again, never logged
//   page = the game connected over CDP                  page = a game tab holding an open port to this worker (isolated.js), which also keeps the worker awake
//
// Nothing here presses, selects or sends anything IN the game. The only things sent out are Discord webhook posts, only when the person set a webhook up.

const xState = { tabId: null, connected: false, timers: {}, role: 'never', startedAt: Date.now(), lastSeedAt: 0 };

// ---- the game tab ---------------------------------------------------------------------------------------------------------------------
const xPage = (op, args) => (xState.tabId == null ? Promise.reject(new Error('The game is not open in a tab.')) : env.page(xState.tabId, op, args || []));

// The watcher code asks the page with expression strings (CDP). Only the forms it really uses are understood; each one becomes a fixed op. Anything else is refused.
const X_EXPR = [
  [/^window\.__ccBridge && window\.__ccBridge\.clanRoster \? window\.__ccBridge\.clanRoster\(\) : null$/, () => ['clanRoster', []]],
  [/^window\.__ccGameSocket \? window\.__ccGameSocket\.isReady\(\) : false$/, () => ['socketReady', []]],
  [/^window\.__ccPluginSettings \? window\.__ccPluginSettings\.getAll\(\) : null$/, () => ['getAll', []]],
  [/^window\.__ccClanBoard && window\.__ccClanBoard\.snapshot \? window\.__ccClanBoard\.snapshot\(\) : null$/, () => ['clanBoardSnapshot', []]],
  [/^window\.__ccGameSocket\.request\((\{.*\}), '([a-z_]+)', (\d+)\)$/s, (m) => {
    const msg = JSON.parse(m[1].replace(/([{,])\s*([A-Za-z_]\w*)\s*:/g, '$1"$2":').replace(/'([^']*)'/g, '"$1"'));
    return ['socketRequest', [msg, m[2], Number(m[3])]];
  }],
];
function xEval(expr) {
  const s = String(expr).trim();
  for (let i = 0; i < X_EXPR.length; i++) { const m = X_EXPR[i][0].exec(s); if (m) { const r = X_EXPR[i][1](m); return xPage(r[0], r[1]); } }
  return Promise.reject(new Error('This page expression is not available in the extension.'));
}

// ---- settings of the extension (not the page's Plugins tab) ------------------------------------------------------------------------------
// The role is the extension's own setting (options page), default 'never': a browser that is only a viewer must not start posting what a ScapeLite PC already posts.
// 'auto' needs the shared lease webhook (the same one the PCs use); 'own' posts only this player's own events; 'always' posts everything this tab sees.
const X_ROLES = ['never', 'auto', 'own', 'always'];
function xSetRole(v) { xState.role = X_ROLES.indexOf(v) >= 0 ? v : 'never'; setRelayRole(xState.role); relayPreferHost = false; }

// ---- secrets from the in-game Plugins tab (the same hand-over the watcher does) ------------------------------------------------------------
const X_HOOK = /^https:\/\/(discord(app)?\.com|canary\.discord\.com|ptb\.discord\.com)\/api\/webhooks\//;
async function xCollectSecrets() {
  let got = null;
  try { got = await xPage('takeSecrets'); } catch (e) { return; }
  if (!got || typeof got !== 'object') return;
  for (const [k, v] of Object.entries(got)) {
    const def = SECRET_FIELDS[k];
    if (!def || typeof v !== 'string') continue;
    if (v && !X_HOOK.test(v)) { log('Ignored ' + def.label + ': not a Discord webhook URL.'); continue; }
    try { writeSecretValue(def, v); discordUrlCache.at = 0; log('Saved ' + def.label + (v ? '' : ' (cleared)') + ' from the Plugins tab.'); } catch (e) { log('ERROR: could not save ' + def.label + ' --', e.message); }
  }
}

// ---- the page's Plugins tab starts from what is configured (subset of the watcher's seedPluginSettings: the Discord values) -------------------------------
async function xSeedPlugins() {
  const chatCfg = loadChatRelayConfig(), hiscoresCfg = loadClanHiscoresConfig(), raidSummaryCfg = loadRaidSummaryConfig(), digestCfg = loadDigestConfig();
  const seed = {
    clanRelayEnabled: !!(chatCfg && chatCfg.channels && chatCfg.channels.clan && chatCfg.channels.clan.enabled),
    globalRelayEnabled: !!(chatCfg && chatCfg.channels && chatCfg.channels.global && chatCfg.channels.global.enabled),
    relayPlainChat: !!(chatCfg && chatCfg.channels && chatCfg.channels.clan && chatCfg.channels.clan.relayPlainChat),
    pingRoles: derivePingRoles(chatCfg),
    pingRareDrops: !chatCfg || chatCfg.pingRareDrops !== false,
    pingUnlocks: !chatCfg || chatCfg.pingUnlocks !== false,
    pingLevelUps: !!(chatCfg && chatCfg.pingLevelUps),
    pingPets: !chatCfg || chatCfg.pingPets !== false,
    pingQuests: !!(chatCfg && chatCfg.pingQuests),
    hiscoresEnabled: !!(hiscoresCfg && hiscoresCfg.enabled),
    hiscoresPollMinutes: (hiscoresCfg && hiscoresCfg.pollMinutes) || 20,
    hiscoresPostIntervalHours: ((hiscoresCfg && hiscoresCfg.postIntervalMinutes) || 360) / 60,
    hiscoresMajorRankChange: (hiscoresCfg && hiscoresCfg.majorRankChange) || 3,
    raidSummaryEnabled: !!(raidSummaryCfg && raidSummaryCfg.enabled),
    raidSummaryMinMembers: (raidSummaryCfg && raidSummaryCfg.minMembers) || 2,
    digestEnabled: !!(digestCfg && digestCfg.enabled),
    digestIntervalHours: (digestCfg && digestCfg.intervalHours) || 6,
    digestPostTimes: ((digestCfg && digestCfg.postTimes) || []).join(', '),
    relayRole: xState.role,
  };
  try {
    await xPage('pluginsSeed', [seed]);
    await xPage('seedSecrets', [currentSecrets()]);
    xState.lastSeedAt = Date.now();
  } catch (e) { /* the Plugins tab has not loaded yet: the next connect or reload seeds it */ }
}

// ---- Discord setup wizard (window.__ccDiscordSetup): test requests and the state of every channel. Team settings sync is not part of the extension. -------------
async function xServeSetup() {
  let got = null;
  try { got = await xPage('setupTake'); } catch (e) { return; }
  if (!got || typeof got !== 'object') return;
  if (Array.isArray(got.tests) && got.tests.length) { await xCollectSecrets(); discordUrlCache.at = 0; }
  for (const t of Array.isArray(got.tests) ? got.tests.slice(0, 5) : []) {
    const id = t && typeof t.id === 'string' ? t.id : '';
    if (!DISCORD_FEATURES.some((f) => f.id === id)) continue;
    const r = await discordTest(id).catch((e) => ({ ok: false, error: String(e && e.message || e) }));
    try { await xPage('setupResult', [id, { ok: !!r.ok, error: String(r.error || '').slice(0, 160) }]); } catch (e) { /* page gone */ }
  }
  for (const t of Array.isArray(got.team) ? got.team.slice(0, 3) : []) {
    const id = t && typeof t.id === 'string' ? t.id.slice(0, 40) : '';
    if (!id) continue;
    try { await xPage('setupTeamResult', [id, { ok: false, error: 'Team settings sync is not available in the browser extension yet (it needs the Electron app).' }]); } catch (e) { /* page gone */ }
  }
  if (got.want || (got.tests && got.tests.length)) {
    discordUrlCache.at = 0;
    const features = discordHealth().features.map((f) => ({ id: f.id, configured: !!f.configured, lastOkAt: f.lastOkAt || null, lastErrorAt: f.lastErrorAt || null, sent: f.sent || 0, failed: f.failed || 0,
      lastError: f.lastError ? String(f.lastError).replace(/https?:\/\/\S+/gi, '[link hidden]').slice(0, 160) : null }));
    try { await xPage('setupState', [{ features }]); } catch (e) { /* page gone */ }
  }
}

// ---- the digest times typed into the Plugins tab ---------------------------------------------------------------------------------------------
async function xSyncDigestTimes() {
  let v = null;
  try { v = await xPage('pluginsGet', ['digestPostTimes']); } catch (e) { return; }
  if (typeof v !== 'string') return;
  const cfg = loadDigestConfig();
  if (!cfg) return;
  const times = parsePostTimes(v);
  if ((cfg.postTimes || []).join(',') === times.join(',')) return;
  cfg.postTimes = times;
  try {
    writeJsonAtomic(DIGEST_CONFIG_PATH, JSON.stringify(cfg, null, 2), { backup: false });
    log('Activity digest: fixed post times now ' + (times.length ? times.join(', ') : 'none') + '.');
    const intervalMs = Math.max(1, cfg.intervalHours || 6) * 3600000;
    xScheduleDigest(nextDigestDelay(cfg, Math.max(30000, intervalMs - (Date.now() - digestBuffer.sinceAt))));
  } catch (e) { log('ERROR: could not save digest post times --', e.message); }
}

// ---- chat relay ---------------------------------------------------------------------------------------------------------------------------
async function xCatchUp() {
  const cfg = loadChatRelayConfig();
  if (!cfg || !cfg.channels || relay.relayedCount() === 0) return;
  let events = [];
  try { events = JSON.parse(await xPage('relayRescan').catch(() => '[]') || '[]'); } catch (e) { events = []; }
  if (!Array.isArray(events) || !events.length) return;
  let last = -1;
  const seenKeys = relay.relayedKeys();
  events.forEach((e, i) => { if (seenKeys.has(RelayEvents.rawKey(e))) last = i; });
  const queued = new Set(); relay.outbox().forEach((x) => (x.rawKeys || []).forEach((k) => queued.add(k)));
  const missed = events.slice(last + 1).filter((e) => !seenKeys.has(RelayEvents.rawKey(e)) && !queued.has(RelayEvents.rawKey(e)));
  if (!missed.length) return;
  log('Relay catch-up: ' + missed.length + " event(s) from the game's chat history were never relayed -- sending now");
  const plugin = await xPage('getAll').catch(() => null);
  const eff = applyPluginOverridesToChatCfg(cfg, plugin);
  await ingestDrained(missed.map((e, i) => Object.assign({ id: 'catchup-' + Date.now() + '-' + i, queuedAt: Date.now() }, e)), eff);
}
let xChatBusy = false;
async function xChatTick() {
  if (xChatBusy) return;
  xChatBusy = true;
  try {
    const cfg = loadChatRelayConfig();
    if (!cfg || !cfg.channels) return;
    const plugin = await xPage('getAll').catch(() => null);
    const effectiveCfg = applyPluginOverridesToChatCfg(cfg, plugin);
    xState.lastEff = effectiveCfg;   // what the Plugins tab said last: used for one last post when the game tab closes
    setRelayRole(xState.role); relayPreferHost = false;   // the extension's own setting wins over the page's Plugins tab
    if (!ownPlayerName || Date.now() - ownNameAt > 30000) {
      ownNameAt = Date.now();
      try { const nm = String(await xPage('hudName') || '').trim().slice(0, 24); if (nm && nm !== ownPlayerName) { if (ownPlayerName) log('Relay lease: the in-game name changed from ' + ownPlayerName + ' to ' + nm + ', the lease message follows at the next heartbeat.'); ownPlayerName = nm; } } catch (e) { /* page not ready */ }
    }
    ensureLeases();
    { const dgc = loadDigestConfig(); if (dgc && dgc.enabled && dgc.webhookUrl && relayRole === 'auto' && relayGate(dgc.webhookUrl) === 'standby') syncDigestWithLease(dgc.webhookUrl); }
    processOutbox(effectiveCfg).catch(() => {});
    let events = [];
    try { events = JSON.parse(await xPage('relayDrain') || '[]'); } catch (e) { events = []; }
    if (Array.isArray(events) && events.length) ingestDrained(events, effectiveCfg);
  } finally { xChatBusy = false; }
}

// ---- clan hiscores ------------------------------------------------------------------------------------------------------------------------
function xStopHiscores() { if (xState.timers.hiscores) { clearTimeout(xState.timers.hiscores); xState.timers.hiscores = null; } STATUS.clanHiscores.nextPollAt = null; }
function xScheduleHiscores(delayMs) {
  xStopHiscores();
  STATUS.clanHiscores.nextPollAt = Date.now() + delayMs;
  xState.timers.hiscores = setTimeout(async () => {
    let polled = false;
    const rawCfg = loadClanHiscoresConfig();
    const plugin = await xPage('getAll').catch(() => null);
    const cfg = applyPluginOverridesToHiscoresCfg(rawCfg, plugin);
    const on = cfg && cfg.enabled && cfg.webhookUrl && Array.isArray(cfg.members) && cfg.members.length;
    if (on && relayGate(cfg.webhookUrl) !== 'send') {
      log('Clan hiscores: another ScapeLite instance posts the clan rank for this channel (or this browser is set to never post, or the shared lease cannot be read yet) -- not polling from here.');
    } else if (on) {
      try { await pollClanHiscores(xEval, cfg); } catch (e) { log('Clan hiscores: poll error --', e.message || String(e)); }
      polled = true;
    }
    const intervalMs = Math.max(5, (cfg && cfg.pollMinutes) || 20) * 60 * 1000;
    if (xState.connected) xScheduleHiscores(polled && hiscoresMisses > 0 && hiscoresMisses <= HISCORES_EARLY_RETRIES ? Math.min(HISCORES_EARLY_RETRY_MS, intervalMs) : intervalMs);
  }, delayMs);
}

// ---- raid summary ---------------------------------------------------------------------------------------------------------------------------
async function xRaidTick() {
  const rawCfg = loadRaidSummaryConfig();
  if (!rawCfg || !rawCfg.webhookUrl) return;   // the on/off switch is the Plugins tab's (a fresh browser has the file's default "off")
  const plugin = await xPage('getAll').catch(() => null);
  const cfg = applyPluginOverridesToRaidSummaryCfg(rawCfg, plugin);
  if (!cfg || !cfg.enabled || !cfg.webhookUrl) return;
  let entries;
  try { entries = await xPage('raidDrain'); } catch (e) { await flushRaidPending(cfg); return; }
  if (!Array.isArray(entries)) entries = [];
  let ended = [];
  try { ended = await xPage('endedRuns'); } catch (e) { ended = []; }
  if (Array.isArray(ended)) ended.forEach((en) => { if (!entries.some((x) => x.kind === 'dungeon' && Math.abs((x.ts || 0) - (en.ts || 0)) < 120000)) entries.push(en); });
  if (!entries.length) { await flushRaidPending(cfg); return; }
  const lobby = await xPage('lastLobby').catch(() => null);
  for (const entry of entries) {
    const fresh = lobby && entry.ts && Math.abs(entry.ts - lobby.at) < 20 * 60 * 1000 ? lobby : null;
    entry.guildCount = fresh ? fresh.guild : 0;
    const size = Math.max(entry.memberCount || 0, fresh ? fresh.size : 0);
    entry.memberCount = size;
    const verdict = evaluateRaidSummaryRules(plugin, { kind: entry.kind || 'raid', size, guild: entry.guildCount, wave: entry.wave });
    STATUS.raidSummary.lastDecision = `${entry.raidName}${entry.wave ? ' wave ' + entry.wave : ''}: ${verdict.post ? 'posted' : 'not posted'} (${verdict.why}; ${size} in party, ${entry.guildCount} guild)`;
    if (!verdict.post) { log(`Raid summary: not posting ${entry.raidName} (${verdict.why}) --`, `${size} in party, ${entry.guildCount} guild`); STATUS.raidSummary.totalSkippedSolo += 1; continue; }
    raidPending.push({ entry, firstAt: Date.now(), tries: 0, nextAt: 0 });
    saveRaidPending();
  }
  await flushRaidPending(cfg);
}

// ---- activity digest ------------------------------------------------------------------------------------------------------------------------
function xStopDigest() { if (xState.timers.digest) { clearTimeout(xState.timers.digest); xState.timers.digest = null; } STATUS.digest.nextPostAt = null; }
function xScheduleDigest(delayMs) {
  xStopDigest();
  STATUS.digest.nextPostAt = Date.now() + delayMs;
  xState.timers.digest = setTimeout(async () => {
    const rawCfg = loadDigestConfig();
    const plugin = await xPage('getAll').catch(() => null);
    const cfg = applyPluginOverridesToDigestCfg(rawCfg, plugin);
    let digestFailed = false, digestWait = false;
    const digestGate = cfg && cfg.enabled && cfg.webhookUrl ? relayGate(cfg.webhookUrl) : 'send';
    if (digestGate === 'standby') { syncDigestWithLease(cfg.webhookUrl); log('Activity digest: this browser does not post the digest for this channel (role "' + relayRole + '" or another ScapeLite instance posts it).'); }
    else if (digestGate === 'unsure') { digestWait = true; log('Activity digest: the shared relay lease cannot be read yet -- waiting before posting.'); }
    else if (cfg && cfg.enabled && cfg.webhookUrl) {
      const blocks = buildDigestBlocks(digestBuffer);
      if (blocks.length) {
        const chunks = chunkBlocks(blocks, { max: 1900, head: digestHead(digestBuffer) });
        const dr = await deliverChunks(sender, 'digest', cfg.webhookUrl, chunks,
          (c, i) => ({ username: 'Activity Digest', content: (i ? '📋 **Activity Digest** -- continued\n\n' : '') + c.text }),
          (c) => { c.blocks.forEach((b) => subtractDigestSnapshot(digestBuffer, b.name, b.snap)); saveDigestBuffer(digestBuffer); });
        if (!dr.ok) {
          digestFailed = true;
          log('Activity digest: NOT delivered (' + dr.sent + ' of ' + dr.total + ' message(s) accepted: ' + (dr.last && dr.last.error || 'unknown error') + ') -- the activity stays in the buffer, trying again soon.');
        } else {
          STATUS.digest.lastPostAt = Date.now();
          STATUS.digest.totalPosted += 1;
          log('  -> activity digest posted,', blocks.length, 'player(s) with activity,', chunks.length, 'message(s)');
          const dgAt = Date.now();
          if (relayRole === 'auto') { const l = leaseMgr.forWebhook(cfg.webhookUrl); if (l) l.setShared({ dg: dgAt }); }
          digestBuffer = { sinceAt: dgAt, players: {}, seenKeys: digestBuffer.seenKeys, lastDg: dgAt };
          saveDigestBuffer(digestBuffer);
        }
      } else log('Activity digest: nothing notable since last digest -- skipped.');
    }
    const intervalMs = Math.max(1, (cfg && cfg.intervalHours) || 6) * 3600000;
    if (xState.connected) xScheduleDigest(digestWait ? 120000 : digestFailed ? Math.min(10 * 60000, nextDigestDelay(cfg, intervalMs)) : nextDigestDelay(cfg, intervalMs));
  }, delayMs);
}

// ---- start / stop of everything that needs the game --------------------------------------------------------------------------------------------
function xStopLoops() {
  ['lease', 'chat', 'raid', 'board', 'boardKick', 'catchUp', 'secrets'].forEach((k) => { if (xState.timers[k]) { clearInterval(xState.timers[k]); clearTimeout(xState.timers[k]); xState.timers[k] = null; } });
  xStopHiscores(); xStopDigest();
  leaseMgr.releaseAll().catch(() => {});   // the game is gone: this browser cannot see the chat any more, so it must not stay the relay
}
function xStartLoops() {
  xStopLoops();
  leaseMgr.resumeAll();
  let leasePaused = false;
  xState.timers.lease = setInterval(() => {
    if (relayRole !== 'auto') { if (!leasePaused) { leasePaused = true; leaseMgr.releaseAll().catch(() => {}); } return; }
    if (leasePaused) { leasePaused = false; leaseMgr.resumeAll(); }
    leaseMgr.tickAll().then(noteNewerVersion).catch(() => {});
  }, 3000);
  xState.timers.chat = setInterval(() => { xChatTick().catch((e) => log('Relay: tick error --', e && e.message || String(e))); }, CHAT_RELAY_POLL_MS);
  xState.timers.catchUp = setTimeout(() => { xCatchUp().catch((e) => log('Relay catch-up error --', e.message || String(e))); }, 10000);
  xScheduleHiscores(CLAN_HISCORES_INITIAL_DELAY_MS);
  let raidBusy = false;
  xState.timers.raid = setInterval(() => { if (raidBusy) return; raidBusy = true; xRaidTick().catch((e) => log('Raid summary: error --', e.message || String(e))).finally(() => { raidBusy = false; }); }, RAID_SUMMARY_POLL_MS);
  {
    const digestCfg = loadDigestConfig();
    const digestIntervalMs = Math.max(1, (digestCfg && digestCfg.intervalHours) || 6) * 3600000;
    const digestElapsed = Date.now() - digestBuffer.sinceAt;
    xScheduleDigest(Math.min(Math.max(CLAN_HISCORES_INITIAL_DELAY_MS, digestIntervalMs - digestElapsed), nextDigestDelay(applyPluginOverridesToDigestCfg(digestCfg, null) || digestCfg, Infinity)));
  }
  xState.timers.boardKick = setTimeout(() => { boardTick(); xState.timers.board = setInterval(boardTick, 15000); }, 20000);
  xState.timers.secrets = setInterval(() => { xCollectSecrets(); xServeSetup(); xSyncDigestTimes(); }, 3000);
  xSeedPlugins();
}

// ---- the API the service worker uses ----------------------------------------------------------------------------------------------------------
function xConnect(tabId) {
  if (xState.connected && xState.tabId === tabId) return;
  if (xState.connected) xStopLoops();
  xState.tabId = tabId; xState.connected = true;
  STATUS.cdp.connected = true; STATUS.cdp.since = Date.now();
  activeConn = { evalAwait: xEval, call: () => Promise.resolve(null), loaded: new Set(), registered: {} };
  log('Game tab connected.');
  xStartLoops();
}
function xDisconnect(tabId) {
  if (!xState.connected || (tabId != null && xState.tabId !== tabId)) return;
  if (xState.lastEff) processOutbox(xState.lastEff).catch(() => {});   // post what is still waiting (the page cannot be asked any more, so this is only the outbox)
  xStopLoops();
  xState.tabId = null; xState.connected = false; activeConn = null;
  STATUS.cdp.connected = false; STATUS.cdp.since = Date.now(); STATUS.clanHiscores.wsHookReady = false;
  log('Game tab closed.');
  fs.flush();
}
function xStatus() {
  const h = discordHealth(), lease = STATUS.relayLease;
  return {
    connected: xState.connected, role: xState.role, version: SL_VERSION, startedAt: xState.startedAt,
    features: h.features.map((f) => ({ id: f.id, label: f.label, configured: !!f.configured, lastOkAt: f.lastOkAt || null, lastErrorAt: f.lastErrorAt || null, lastStatus: f.lastStatus || null, sent: f.sent || 0, failed: f.failed || 0, queueLength: f.queueLength || 0, broken: !!f.broken,
      lastError: f.lastError ? String(f.lastError).replace(/https?:\/\/\S+/gi, '[link hidden]').slice(0, 160) : null })),
    problems: h.problems,
    relay: { configured: STATUS.chatRelay.configured, outbox: relay.outbox().length, relayed: relay.relayedCount(), totalRelayed: STATUS.chatRelay.totalRelayed, lease: { mode: lease.mode, instance: lease.instance, configured: lease.configured, webhooks: lease.webhooks } },
    digest: { configured: STATUS.digest.configured, players: Object.keys(digestBuffer.players).length, sinceAt: digestBuffer.sinceAt, nextPostAt: STATUS.digest.nextPostAt, lastPostAt: STATUS.digest.lastPostAt },
    hiscores: STATUS.clanHiscores, raid: Object.assign({ pending: raidPending.length }, STATUS.raidSummary), board: STATUS.clanBoard,
    log: STATUS.recentLog.slice(-40).map((e) => ({ t: e.t, text: e.text })),
  };
}
async function xSetSecret(key, value) {
  const def = SECRET_FIELDS[key];
  if (!def) return { ok: false, error: 'unknown field' };
  const v = typeof value === 'string' ? value.trim() : '';
  if (v && !X_HOOK.test(v)) return { ok: false, error: 'That is not a Discord webhook address (it starts with https://discord.com/api/webhooks/).' };
  writeSecretValue(def, v); discordUrlCache.at = 0;
  log('Saved ' + def.label + (v ? '' : ' (cleared)') + ' from the options page.');
  await fs.flush();
  if (xState.connected) xPage('seedSecrets', [currentSecrets()]).catch(() => {});
  return { ok: true };
}
async function xInit(settings) {
  xSetRole(settings && settings.discordRole);
  relay.load();
  loadRaidPending();
  loadPlayerIconCache();
  // the Electron app creates the (empty) relay config on first start; the chat loop (and so the digest, which feeds on it) needs it to exist
  try { if (!fs.existsSync(CHAT_RELAY_CONFIG_PATH)) fs.writeFileSync(CHAT_RELAY_CONFIG_PATH, fs.readFileSync('/overlay/chat-relay-config.example.json', 'utf8')); } catch (e) { log('Could not create the relay config --', e.message); }
  loadChatRelayConfig(); loadClanHiscoresConfig(); loadRaidSummaryConfig();
  digestBuffer = loadDigestBuffer(); syncDigestSeenKeys(); loadDigestConfig();
  log('Discord (extension): ' + relay.relayedCount() + ' relayed key(s), ' + relay.outbox().length + ' pending event(s), ' + Object.keys(digestBuffer.players).length + ' digest player(s), role ' + xState.role + '. Instance ' + leaseMgr.instanceId + '.');
}
const xHost = {
  init: xInit, connect: xConnect, disconnect: xDisconnect, isConnected: () => xState.connected, tabId: () => xState.tabId,
  status: xStatus, setSecret: xSetSecret, setRole: (r) => { xSetRole(r); if (xState.connected) xSeedPlugins(); return xState.role; },
  test: async (id) => { const r = await discordTest(String(id || '')); await fs.flush(); return r; },
  secretsSet: () => { const o = {}; Object.keys(SECRET_FIELDS).forEach((k) => { o[k] = !!readSecretValue(SECRET_FIELDS[k]); }); return o; },
  secretFields: () => Object.keys(SECRET_FIELDS).map((k) => ({ key: k, label: SECRET_FIELDS[k].label })),
  flush: () => fs.flush(),
  // for the tests: the pieces the watcher code is made of, and the file system
  _: { fs, relay, leaseMgr, sender, STATUS, ingestDrained, xChatTick, xRaidTick, xEval, X_EXPR, xState, xScheduleDigest, xServeSetup, xCollectSecrets, xSyncDigestTimes, xStartLoops, xStopLoops, get digestBuffer() { return digestBuffer; }, buildDigestBlocks, clanBoard, flushRaidPending, processOutbox },
};
