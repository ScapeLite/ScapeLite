// Runs the OFFLINE test suites (every test:* script that does not need the live game) and stores the results for the project dashboard:
//   node scripts/run-tests.js            ->  roadmap/test-results.json (git-ignored)      npm run test:all
// Skips the suites that press things in the live game or need a browser/installer build (test:cards, test:cardsize, test:board, test:package, test:extension).
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'roadmap', 'test-results.json');
const SKIP = new Set(['test:all', 'test:cards', 'test:cardsize', 'test:board', 'test:package', 'test:extension']);   // test:all is this runner itself
const TIMEOUT = 240000, PARALLEL = 3;

function suites() {
  const s = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).scripts || {}, out = [];
  for (const k of Object.keys(s)) {
    if (!(k === 'test' || /^test:/.test(k) || k === 'lint:forwards') || SKIP.has(k)) continue;
    const m = /^node\s+(\S+\.js)(?:\s+(.*))?$/.exec(s[k]); if (!m) continue;
    out.push({ name: k, file: m[1], args: m[2] ? m[2].split(/\s+/) : [] });
  }
  return out;
}
function write(doc) { const tmp = OUT + '.' + process.pid + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(doc)); try { fs.renameSync(tmp, OUT); } catch (e) { fs.writeFileSync(OUT, JSON.stringify(doc)); } }
function runOne(s) {
  return new Promise((resolve) => {
    const t0 = Date.now(); let buf = '', done = false;
    const p = spawn(process.execPath, [s.file].concat(s.args), { cwd: ROOT, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const add = (c) => { buf += c; if (buf.length > 60000) buf = buf.slice(-30000); };
    p.stdout.on('data', add); p.stderr.on('data', add);
    const fin = (ok) => { if (done) return; done = true; clearTimeout(to); const lines = buf.split(/\r?\n/).filter((l) => l.trim()); resolve({ name: s.name, ok, ms: Date.now() - t0, state: 'finished', tail: lines.slice(-6).join('\n') }); };
    const to = setTimeout(() => { try { p.kill(); } catch (e) { /* gone */ } buf += '\n(timed out after ' + TIMEOUT / 1000 + ' s)'; fin(false); }, TIMEOUT);
    p.on('error', (e) => { buf += String(e.message); fin(false); });
    p.on('close', (code) => fin(code === 0));
  });
}
async function main() {
  const list = suites(), doc = { started: Date.now(), finished: 0, running: true, suites: list.map((s) => ({ name: s.name, ok: null, ms: 0, state: 'queued', tail: '' })) };
  write(doc);
  let next = 0;
  async function worker() {
    while (next < list.length) {
      const i = next++; doc.suites[i].state = 'running'; write(doc);
      doc.suites[i] = await runOne(list[i]); write(doc);
    }
  }
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  doc.running = false; doc.finished = Date.now(); write(doc);
  const bad = doc.suites.filter((s) => s.ok !== true);
  console.log(doc.suites.length - bad.length + ' of ' + doc.suites.length + ' suites passed' + (bad.length ? '; failed: ' + bad.map((s) => s.name).join(', ') : ''));
  process.exit(bad.length ? 1 : 0);
}
if (require.main === module) main();
module.exports = { suites };
