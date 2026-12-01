// A copy of the in-game Plugins settings in the user's State folder.
//
// The Plugins tab keeps its values in the game page's localStorage. That is a weak place on its own: the game's profile can be reset, a restart can come
// up with an empty store, and anything that is not in a config file is then back to its default (relay switches, ping choices, "Several ScapeLite Users",
// team sync, alerts ...). This file is the second copy. The watcher
//   * writes every setting the person has set (never a webhook address: those live in their own config files) into State/plugin-settings.json,
//   * puts back, after a restart, the settings the page does not have,
// and it only ever ADDS or UPDATES keys: a copy is never emptied, so an empty page can not wipe it.
'use strict';

const { writeJsonAtomic, readJsonRecover } = require('./safe-json');
const P = require('./paths');

const FILE = () => P.runtime('plugin-settings.json');
const SECRET_KEYS = ['relayClanWebhook', 'relayGlobalWebhook', 'relayLeaseWebhook', 'digestWebhook', 'hiscoresWebhook', 'raidSummaryWebhook', 'boardWebhook'];
const MAX_BYTES = 400 * 1024;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isObj = (o) => !!o && typeof o === 'object' && !Array.isArray(o);

// Only plain JSON values of known-safe keys.
function clean(obj) {
  const out = {};
  if (!isObj(obj)) return out;
  for (const k of Object.keys(obj)) {
    if (SECRET_KEYS.indexOf(k) >= 0 || obj[k] === undefined || typeof obj[k] === 'function') continue;
    out[k] = obj[k];
  }
  return out;
}

function load(file) {
  const d = readJsonRecover(file || FILE(), {});
  return clean(isObj(d) ? d : {});
}

// The copy after the page's explicit values are merged in: { next, changed }. Keys that are only in the copy stay.
function merge(mirror, explicit) {
  const cur = clean(mirror), add = clean(explicit), next = Object.assign({}, cur);
  let changed = false;
  for (const k of Object.keys(add)) if (!same(cur[k], add[k])) { next[k] = add[k]; changed = true; }
  return { next, changed };
}

// What the copy has that the page lacks (the page keeps whatever it has).
function missing(mirror, explicit) {
  const m = clean(mirror), e = isObj(explicit) ? explicit : {}, out = {};
  for (const k of Object.keys(m)) if (e[k] === undefined) out[k] = m[k];
  return out;
}

function save(next, file) {
  const text = JSON.stringify(clean(next), null, 2);
  if (text.length > MAX_BYTES) return false;   // not a settings file any more: leave the last good copy alone
  writeJsonAtomic(file || FILE(), text, { backup: true });
  return true;
}

module.exports = { FILE, load, merge, missing, save, clean };
