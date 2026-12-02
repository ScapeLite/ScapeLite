// ScapeLite extension, service worker: the small slice of Node the Discord modules (overlay/discord-sender.js, relay-*.js, clan-board-*.js, safe-json.js) use,
// so that those files run in the browser UNCHANGED.
//
//   fs      an in-memory file system whose files are kept in chrome.storage.local (one storage key per file, write-behind). The watcher keeps its state in files
//           (State/chat-relay-outbox.json, digest-state.json, the webhook config files ...): here they are the same files, in the browser profile.
//   path    join / dirname / basename / resolve, POSIX style.
//   crypto  createHash('sha1' | 'sha256') (synchronous, the modules hash short strings and need the answer at once) and randomBytes.
//   process the few members the watcher code touches (on, exit, env, platform).
//
// Plain ES5-ish script: it is pasted into dist/sw-discord.js by extension/build.js and also required by the node tests (scripts/test-extension-discord.js).
'use strict';

// ---- hashes -----------------------------------------------------------------------------------------------------------------------------
function utf8(s) { return typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(s) : Uint8Array.from(Buffer.from(s, 'utf8')); }
function hex(words) { var o = ''; for (var i = 0; i < words.length; i++) o += ('00000000' + (words[i] >>> 0).toString(16)).slice(-8); return o; }
function padBlocks(bytes) {
  var l = bytes.length, total = ((l + 9 + 63) >> 6) << 6, b = new Uint8Array(total);
  b.set(bytes); b[l] = 0x80;
  var bits = l * 8, dv = new DataView(b.buffer);
  dv.setUint32(total - 8, Math.floor(bits / 4294967296), false); dv.setUint32(total - 4, bits >>> 0, false);
  return dv;
}
function sha1(bytes) {
  var dv = padBlocks(bytes), h0 = 0x67452301, h1 = 0xEFCDAB89, h2 = 0x98BADCFE, h3 = 0x10325476, h4 = 0xC3D2E1F0, w = new Array(80);
  function rol(x, n) { return (x << n) | (x >>> (32 - n)); }
  for (var o = 0; o < dv.byteLength; o += 64) {
    var i, a = h0, b = h1, c = h2, d = h3, e = h4, f, k, t;
    for (i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4, false);
    for (i = 16; i < 80; i++) w[i] = rol(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    for (i = 0; i < 80; i++) {
      if (i < 20) { f = (b & c) | (~b & d); k = 0x5A827999; } else if (i < 40) { f = b ^ c ^ d; k = 0x6ED9EBA1; } else if (i < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8F1BBCDC; } else { f = b ^ c ^ d; k = 0xCA62C1D6; }
      t = (rol(a, 5) + f + e + k + w[i]) | 0; e = d; d = c; c = rol(b, 30); b = a; a = t;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0; h4 = (h4 + e) | 0;
  }
  return hex([h0, h1, h2, h3, h4]);
}
var K256 = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
function sha256(bytes) {
  var dv = padBlocks(bytes), H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19], w = new Array(64);
  function ror(x, n) { return (x >>> n) | (x << (32 - n)); }
  for (var o = 0; o < dv.byteLength; o += 64) {
    var i, v = H.slice();
    for (i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4, false);
    for (i = 16; i < 64; i++) { var s0 = ror(w[i - 15], 7) ^ ror(w[i - 15], 18) ^ (w[i - 15] >>> 3), s1 = ror(w[i - 2], 17) ^ ror(w[i - 2], 19) ^ (w[i - 2] >>> 10); w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0; }
    for (i = 0; i < 64; i++) {
      var S1 = ror(v[4], 6) ^ ror(v[4], 11) ^ ror(v[4], 25), ch = (v[4] & v[5]) ^ (~v[4] & v[6]), t1 = (v[7] + S1 + ch + K256[i] + w[i]) | 0;
      var S0 = ror(v[0], 2) ^ ror(v[0], 13) ^ ror(v[0], 22), mj = (v[0] & v[1]) ^ (v[0] & v[2]) ^ (v[1] & v[2]), t2 = (S0 + mj) | 0;
      v[7] = v[6]; v[6] = v[5]; v[5] = v[4]; v[4] = (v[3] + t1) | 0; v[3] = v[2]; v[2] = v[1]; v[1] = v[0]; v[0] = (t1 + t2) | 0;
    }
    for (i = 0; i < 8; i++) H[i] = (H[i] + v[i]) | 0;
  }
  return hex(H);
}
function createHash(alg) {
  var parts = [];
  var fn = alg === 'sha1' ? sha1 : alg === 'sha256' ? sha256 : null;
  if (!fn) throw new Error('crypto.createHash(' + alg + ') is not available in the extension');
  var api = {
    update: function (d) { parts.push(typeof d === 'string' ? d : (d && d.length != null ? Array.prototype.map.call(d, function (x) { return String.fromCharCode(x); }).join('') : String(d))); return api; },
    digest: function (enc) {
      if (enc !== 'hex') throw new Error('only digest("hex") is available in the extension');
      return fn(utf8(parts.join('')));
    },
  };
  return api;
}
function randomBytes(n) {
  var a = new Uint8Array(n);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(a); else for (var i = 0; i < n; i++) a[i] = Math.floor(Math.random() * 256);
  return { length: n, toString: function (enc) { if (enc !== 'hex') throw new Error('only toString("hex")'); return Array.prototype.map.call(a, function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); } };
}

// ---- path (POSIX) -----------------------------------------------------------------------------------------------------------------------
function normalize(p) {
  var abs = p.charAt(0) === '/', out = [];
  p.split('/').forEach(function (s) { if (!s || s === '.') return; if (s === '..') { if (out.length && out[out.length - 1] !== '..') out.pop(); else if (!abs) out.push('..'); } else out.push(s); });
  return (abs ? '/' : '') + out.join('/') || (abs ? '/' : '.');
}
var path = {
  sep: '/',
  join: function () { return normalize(Array.prototype.filter.call(arguments, function (x) { return x !== ''; }).join('/')); },
  resolve: function () { var r = ''; for (var i = arguments.length - 1; i >= 0; i--) { r = arguments[i] + (r ? '/' + r : ''); if (arguments[i].charAt(0) === '/') break; } return normalize(r.charAt(0) === '/' ? r : '/' + r); },
  dirname: function (p) { var n = normalize(p), i = n.lastIndexOf('/'); return i < 0 ? '.' : i === 0 ? '/' : n.slice(0, i); },
  basename: function (p, ext) { var b = p.slice(p.lastIndexOf('/') + 1); return ext && b.slice(-ext.length) === ext ? b.slice(0, -ext.length) : b; },
  extname: function (p) { var b = path.basename(p), i = b.lastIndexOf('.'); return i > 0 ? b.slice(i) : ''; },
};

// ---- fs: files in memory, persisted to storage ------------------------------------------------------------------------------------------
var FS_PREFIX = 'fsx:';
function enoent(op, p) { var e = new Error("ENOENT: no such file or directory, " + op + " '" + p + "'"); e.code = 'ENOENT'; return e; }
// storage = { get(keys) -> Promise<object>, set(obj) -> Promise, remove(keys) -> Promise } (chrome.storage.local, or a fake in the tests)
function createFs(storage) {
  var files = new Map(), dirty = new Set(), timer = null, flushing = Promise.resolve();
  function key(p) { return FS_PREFIX + normalize(String(p)); }
  function mark(p) { dirty.add(normalize(String(p))); if (!timer) timer = setTimeout(function () { timer = null; flush(); }, 400); }
  function flush() {
    if (timer) { clearTimeout(timer); timer = null; }
    var set = {}, rem = [];
    dirty.forEach(function (p) { if (files.has(p)) set[FS_PREFIX + p] = files.get(p); else rem.push(FS_PREFIX + p); });
    dirty.clear();
    flushing = flushing.then(function () {
      var jobs = [];
      if (Object.keys(set).length) jobs.push(storage.set(set));
      if (rem.length) jobs.push(storage.remove(rem));
      return Promise.all(jobs);
    }).catch(function () { /* storage full or gone: the next write tries again */ });
    return flushing;
  }
  var api = {
    load: function () {
      return storage.get(null).then(function (all) {
        Object.keys(all || {}).forEach(function (k) { if (k.indexOf(FS_PREFIX) === 0 && typeof all[k] === 'string') files.set(k.slice(FS_PREFIX.length), all[k]); });
      });
    },
    flush: flush,
    constants: { COPYFILE_EXCL: 1 },
    readFileSync: function (p) { var n = normalize(String(p)); if (!files.has(n)) throw enoent('open', p); return files.get(n); },
    writeFileSync: function (p, data) { files.set(normalize(String(p)), typeof data === 'string' ? data : (data && data.length != null ? new TextDecoder().decode(data) : String(data))); mark(p); },
    appendFileSync: function (p, data) { var n = normalize(String(p)); files.set(n, (files.get(n) || '') + String(data)); mark(p); },
    existsSync: function (p) { return files.has(normalize(String(p))); },
    statSync: function (p) { var n = normalize(String(p)); if (!files.has(n)) throw enoent('stat', p); var size = files.get(n).length; return { size: size, isFile: function () { return true; }, isDirectory: function () { return false; }, mtimeMs: 0 }; },
    copyFileSync: function (from, to, flags) {
      var a = normalize(String(from)), b = normalize(String(to));
      if (!files.has(a)) throw enoent('copyfile', from);
      if ((flags & 1) && files.has(b)) { var e = new Error("EEXIST: file already exists, copyfile '" + from + "' -> '" + to + "'"); e.code = 'EEXIST'; throw e; }
      files.set(b, files.get(a)); mark(b);
    },
    renameSync: function (from, to) { var a = normalize(String(from)), b = normalize(String(to)); if (!files.has(a)) throw enoent('rename', from); files.set(b, files.get(a)); files.delete(a); mark(a); mark(b); },
    unlinkSync: function (p) { var n = normalize(String(p)); if (!files.has(n)) throw enoent('unlink', p); files.delete(n); mark(n); },
    mkdirSync: function () { /* folders are only names */ },
    readdirSync: function (d) {
      var base = normalize(String(d)).replace(/\/$/, '') + '/', out = new Set();
      files.forEach(function (_v, p) { if (p.indexOf(base) === 0) out.add(p.slice(base.length).split('/')[0]); });
      return Array.from(out);
    },
    // test / options helpers (not part of node's fs)
    _has: function (p) { return files.has(normalize(String(p))); },
    _keys: function () { return Array.from(files.keys()); },
    _forget: function (prefix) { var n = normalize(prefix); Array.from(files.keys()).forEach(function (p) { if (p.indexOf(n) === 0) { files.delete(p); mark(p); } }); },
  };
  return api;
}

var processShim = { env: {}, platform: 'browser-extension', version: 'v0', pid: 0, on: function () { return processShim; }, once: function () { return processShim; }, exit: function () { /* a service worker does not exit */ }, send: undefined, hrtime: undefined, cwd: function () { return '/'; } };

var __ccNodeShims = { createFs: createFs, path: path, crypto: { createHash: createHash, randomBytes: randomBytes }, process: processShim, sha1: function (s) { return sha1(utf8(String(s))); }, sha256: function (s) { return sha256(utf8(String(s))); } };
if (typeof module !== 'undefined' && module.exports) module.exports = __ccNodeShims;
