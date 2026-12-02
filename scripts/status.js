// Work feed for the live project dashboard (http://localhost:7791/project, npm run dashboard). Writes roadmap/status.json (git-ignored, local only).
// Claude, background agents and the user call this to say what is being worked on right now:
//   npm run status -- set <id> --name "Short name" --task "What it does" --state running --note "last thing that happened"
//   npm run status -- done <id> [--note "result"]        npm run status -- list        npm run status -- remove <id>        npm run status -- clear [--done]
// States: running, waiting, blocked, done, failed. Display only: nothing here touches the game.
'use strict';
const fs = require('fs');
const path = require('path');
const FILE = process.env.SCAPELITE_STATUS_FILE || path.join(__dirname, '..', 'roadmap', 'status.json');
const STATES = ['running', 'waiting', 'blocked', 'done', 'failed'];

function load() { try { const d = JSON.parse(fs.readFileSync(FILE, 'utf8')); if (d && Array.isArray(d.items)) return d; } catch (e) { /* new file */ } return { items: [] }; }
function save(doc) {
  doc.updated = new Date().toISOString();
  const tmp = FILE + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(doc, null, 1));
  for (let i = 0; i < 8; i++) { try { fs.renameSync(tmp, FILE); return; } catch (e) { const t = Date.now() + 40; while (Date.now() < t) { /* antivirus may hold the file */ } } }
  fs.renameSync(tmp, FILE);
}
function flags(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) { const a = argv[i]; if (a.startsWith('--')) { const k = a.slice(2); const v = argv[i + 1] != null && !argv[i + 1].startsWith('--') ? argv[++i] : true; out[k] = v; } else out._.push(a); }
  return out;
}
function run(argv) {
  const f = flags(argv), cmd = f._[0], id = f._[1], doc = load(), now = Date.now();
  if (cmd === 'set' || cmd === 'done') {
    if (!id) throw new Error('give an id: status ' + cmd + ' <id> ...');
    let it = doc.items.find((x) => x.id === id);
    if (!it) { it = { id, name: id, task: '', state: 'running', started: now, updated: now, note: '' }; doc.items.push(it); }
    if (f.name) it.name = String(f.name); if (f.task) it.task = String(f.task); if (f.note) it.note = String(f.note);
    if (cmd === 'done') it.state = 'done'; else if (f.state) { if (!STATES.includes(f.state)) throw new Error('state must be one of ' + STATES.join(', ')); it.state = f.state; }
    if (it.state === 'running' && f.restart) it.started = now;
    it.updated = now; save(doc); return 'ok ' + id + ' ' + it.state;
  }
  if (cmd === 'remove') { doc.items = doc.items.filter((x) => x.id !== id); save(doc); return 'removed ' + id; }
  if (cmd === 'clear') { doc.items = f.done ? doc.items.filter((x) => x.state !== 'done') : []; save(doc); return 'cleared'; }
  if (cmd === 'list' || !cmd) return doc.items.map((x) => x.id + '  ' + x.state.padEnd(8) + ' ' + x.name + (x.note ? '  - ' + x.note : '')).join('\n') || '(empty)';
  throw new Error('unknown command ' + cmd + ' (set, done, list, remove, clear)');
}
module.exports = { run, load, FILE, STATES };
if (require.main === module) { try { console.log(run(process.argv.slice(2))); } catch (e) { console.error(e.message); process.exit(1); } }
