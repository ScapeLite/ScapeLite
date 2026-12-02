#!/usr/bin/env node
// Builds the browser extension and packs it as a release download.
//
//   node scripts/pack-extension.js [--out <dir>]     (default out: dist/ -- the folder electron-builder also writes its installer to)
//
// 1. node extension/build.js   -> extension/dist/ (generated, never committed)
// 2. leak scan of extension/dist with the shared package guard (scripts/lib/package-guard.js): webhook URLs, tokens, real user paths, state files, the deny-list
// 3. extension/dist -> ScapeLite-Extension-<version>.zip, files at the TOP of the archive (the person unzips it into a folder and points "Load unpacked" at that folder),
//    plus a .sha256 next to it. No dependency: the zip is written here (deflate from node's zlib, fixed timestamps, so the same build gives the same bytes).
//
// Used by the Release workflow (.github/workflows/release.yml) and by scripts/publish-release.js (a dry run proves the published tree can build and pass the guard).
'use strict';
const fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const EXT = path.join(ROOT, 'extension');
const DIST = path.join(EXT, 'dist');

// ---- zip writer (store / deflate, UTF-8 names, fixed DOS time) ------------------------------------------------------------------------
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xFFFFFFFF; for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
const DOS_TIME = 0, DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;   // 2026-01-01 00:00:00: a build must not change the zip because the clock moved

// entries: [{ name: 'dir/file.js', data: Buffer }] -> Buffer
function zip(entries) {
  const parts = [], central = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name.replace(/\\/g, '/'), 'utf8');
    const raw = e.data, crc = crc32(raw);
    let body = zlib.deflateRawSync(raw, { level: 9 }), method = 8;
    if (body.length >= raw.length) { body = raw; method = 0; }
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(DOS_TIME, 10); lh.writeUInt16LE(DOS_DATE, 12); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(name.length, 26); lh.writeUInt16LE(0, 28);
    parts.push(lh, name, body);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(DOS_TIME, 12); ch.writeUInt16LE(DOS_DATE, 14); ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(0, 38); ch.writeUInt32LE(offset, 42);
    central.push(ch, name);
    offset += lh.length + name.length + body.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat(parts.concat([cd, end]));
}

// Reads a zip back (only what zip() writes): [{ name, data }]. Used by the self-test and by --verify.
function unzip(buf) {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error('not a zip: no end record');
  const n = buf.readUInt16LE(eocd + 10), cdOff = buf.readUInt32LE(eocd + 16), out = [];
  let p = cdOff;
  for (let i = 0; i < n; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central directory');
    const method = buf.readUInt16LE(p + 10), crc = buf.readUInt32LE(p + 16), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nl = buf.readUInt16LE(p + 28), el = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), lho = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nl).toString('utf8');
    const lnl = buf.readUInt16LE(lho + 26), lel = buf.readUInt16LE(lho + 28), start = lho + 30 + lnl + lel;
    const body = buf.slice(start, start + csize);
    const data = method === 8 ? zlib.inflateRawSync(body) : body;
    if (data.length !== usize || crc32(data) !== crc) throw new Error('corrupt entry ' + name);
    out.push({ name, data });
    p += 46 + nl + el + cl;
  }
  return out;
}

function listFiles(dir, base) {
  const out = [];
  (function walk(d) {
    for (const n of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = path.join(d, n.name);
      if (n.isDirectory()) walk(p); else out.push({ name: path.relative(base, p).replace(/\\/g, '/'), data: fs.readFileSync(p) });
    }
  })(dir);
  return out;
}

function main() {
  const args = process.argv.slice(2), oi = args.indexOf('--out');
  const outDir = path.resolve(oi >= 0 ? args[oi + 1] : path.join(ROOT, 'dist'));
  const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

  execFileSync(process.execPath, [path.join(EXT, 'build.js')], { stdio: 'inherit', cwd: ROOT });

  // the guard: everything that goes into the zip is scanned like the files of a release (content rules only: webhook URLs, tokens, user paths, deny-list)
  const guard = require('./lib/package-guard');
  const r = guard.scanTree(DIST, { mode: 'source', root: ROOT });
  if (!guard.report(r, (l) => console.error(l))) { console.error('Extension leak scan FAILED: not packing.'); process.exit(2); }

  const files = listFiles(DIST, DIST);
  if (!files.some((f) => f.name === 'manifest.json')) { console.error('extension/dist has no manifest.json'); process.exit(1); }
  const buf = zip(files);
  unzip(buf);   // prove it reads back
  fs.mkdirSync(outDir, { recursive: true });
  const name = 'ScapeLite-Extension-' + version + '.zip', out = path.join(outDir, name);
  fs.writeFileSync(out, buf);
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  fs.writeFileSync(out + '.sha256', sha + '  ' + name + '\n');
  console.log('Packed ' + files.length + ' files -> ' + out + ' (' + Math.round(buf.length / 1024) + ' KB, sha256 ' + sha.slice(0, 16) + '...)');
}

if (require.main === module) main();
module.exports = { zip, unzip, crc32 };
