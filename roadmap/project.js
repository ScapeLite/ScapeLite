// ScapeLite project dashboard: HTTP handler for the live project page. Mounted by roadmap/server.js (node roadmap/server.js [port]  ->  http://localhost:7791/project).
// Local project management only: it reads files, git and the local ScapeLite status page, and never touches the game. Not shipped in the installer.
//   GET  /project                       the page (roadmap/project.html)
//   GET  /api/project/roadmap           counts per area/status, doing, newest ideas, recently done, milestones
//   GET  /api/project/work              work feed (roadmap/status.json), git log + working tree, release state, CHANGELOG 'Unreleased' bullets
//   GET  /api/project/health            last offline test run (roadmap/test-results.json) + the live ScapeLite status (whitelisted fields)
//   GET  /api/project/docs              list of docs/*.md and notes/*.md      GET /api/project/doc?path=docs/X.md   raw markdown (redacted)
//   GET  /api/project/search?q=         full text search over those documents
//   GET  /api/project/charts            numbers computed from Logs/Tasks, Logs/Alerts and data/factors.json (+ the xlsx sheet names)
//   GET  /api/project/events            server-sent events: {"topics":[...]} whenever files, git or the roadmap change
//   POST /api/project/run-tests         starts scripts/run-tests.js in the background (needs header x-cc-control: 1)
// No secrets: webhook URLs and token-like strings are redacted from every text it serves, state files and data/profile.json are never read.
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { execFile, spawn } = require('child_process');
const store = require('./store');

const ROOT = path.join(__dirname, '..');
const FEED = path.join(__dirname, 'status.json');
const TESTS = path.join(__dirname, 'test-results.json');
const LIVE_URL = 'http://127.0.0.1:7777/status';
const DOC_DIRS = ['docs', 'notes'];
const DOC_DENY = /pc-performance|secret|webhook|credential|profile/i;   // private notes are never listed or served
const STATES = ['running', 'waiting', 'blocked', 'done', 'failed'];

// ---- small helpers -------------------------------------------------------------------------------------------------------------------------
function json(res, code, obj) { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); }
function sameSite(req, hosts) {
  const o = req.headers.origin;
  if (req.headers['x-cc-control'] !== '1') return false;
  if (!o) return true;
  try { const u = new URL(o); return u.protocol === 'http:' && (!hosts || hosts.has(u.host.toLowerCase())); } catch (e) { return false; }
}
// remove anything that looks like a secret before it leaves the process
function redact(s) {
  return String(s == null ? '' : s)
    .replace(/https?:\/\/(?:[a-z]+\.)?discord(?:app)?\.com\/api\/webhooks\/[^\s"'<>)]+/gi, '[webhook removed]')
    .replace(/\b[A-Za-z0-9_-]{24}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,}\b/g, '[token removed]')
    .replace(/\b(?:token|secret|password|apikey|api_key)\s*[:=]\s*["']?[A-Za-z0-9_\-./+]{16,}/gi, (m) => m.split(/[:=]/)[0] + ': [removed]');
}
const clip = (s, n) => { s = redact(s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
const mtime = (f) => { try { return fs.statSync(f).mtimeMs; } catch (e) { return 0; } };
const dirStamp = (d, re) => { let m = 0, n = 0; try { for (const f of fs.readdirSync(d)) { if (re && !re.test(f)) continue; n++; const t = mtime(path.join(d, f)); if (t > m) m = t; } } catch (e) { /* none */ } return m + ':' + n; };

const gitCache = new Map();
function git(args, ttl) {
  const key = args.join('\u0001'), hit = gitCache.get(key), now = Date.now();
  if (hit && now - hit.t < (ttl == null ? 3000 : ttl)) return hit.p;
  const p = new Promise((resolve) => {
    execFile('git', args, { cwd: ROOT, windowsHide: true, timeout: 8000, maxBuffer: 8 * 1024 * 1024, env: Object.assign({}, process.env, { GIT_OPTIONAL_LOCKS: '0' }) }, (err, out) => resolve(err ? '' : String(out)));
  });
  gitCache.set(key, { t: now, p });
  return p;
}

// ---- roadmap -------------------------------------------------------------------------------------------------------------------------------
function roadmapSummary(doc) {
  doc = doc || store.load();
  const areas = doc.areas.map((a) => ({ id: a.id, name: a.short || a.name, idea: 0, planned: 0, doing: 0, done: 0, wontdo: 0 }));
  const by = {}; areas.forEach((a) => { by[a.id] = a; });
  const total = { idea: 0, planned: 0, doing: 0, done: 0, wontdo: 0 };
  doc.items.forEach((it) => { if (by[it.area]) by[it.area][it.status]++; total[it.status]++; });
  const slim = (it) => ({ id: it.id, title: clip(it.title, 140), area: it.area, status: it.status, priority: it.priority || '', effort: it.effort || '', source: clip(it.source || '', 60), updated: it.updated || '', done: it.done || '' });
  const rank = (it) => (it.priority === 'P1' ? 1 : it.priority === 'P2' ? 2 : it.priority === 'P3' ? 3 : 4);
  const stamp = (it) => String(it.done || it.updated || it.created || '');
  const doing = doc.items.filter((i) => i.status === 'doing').sort((a, b) => rank(a) - rank(b)).map(slim);
  const planned = doc.items.filter((i) => i.status === 'planned').sort((a, b) => rank(a) - rank(b)).slice(0, 12).map(slim);
  const ideas = doc.items.filter((i) => i.status === 'idea').sort((a, b) => stamp(b).localeCompare(stamp(a))).slice(0, 10).map(slim);
  const recent = doc.items.filter((i) => i.status === 'done').sort((a, b) => stamp(b).localeCompare(stamp(a))).slice(0, 14).map(slim);
  const ms = (doc.milestones || []).map((m) => {
    const its = doc.items.filter((i) => i.milestone === m.id && i.status !== 'idea' && i.status !== 'wontdo');
    return { id: m.id, title: m.title || '', status: m.status || '', total: its.length, done: its.filter((i) => i.status === 'done').length };
  });
  return { rev: doc.rev, updated: doc.updated || '', areas, total, doing, planned, ideas, recent, milestones: ms };
}

// ---- work feed (roadmap/status.json), written by scripts/status.js ---------------------------------------------------------------------------
function parseFeed(text) {
  let doc = null; try { doc = JSON.parse(text); } catch (e) { return { items: [], updated: '' }; }
  const arr = doc && Array.isArray(doc.items) ? doc.items : [];
  const ts = (v) => { const n = typeof v === 'number' ? v : Date.parse(v); return Number.isFinite(n) ? n : 0; };
  const items = arr.filter((x) => x && typeof x === 'object' && x.name).slice(0, 60).map((x) => ({
    id: clip(x.id || x.name, 40), name: clip(x.name, 60), task: clip(x.task || '', 220), state: STATES.includes(x.state) ? x.state : 'running',
    started: ts(x.started), updated: ts(x.updated), note: clip(x.note || '', 320),
  }));
  return { items, updated: doc && doc.updated ? String(doc.updated).slice(0, 40) : '' };
}
const readFeed = () => { try { return parseFeed(fs.readFileSync(FEED, 'utf8')); } catch (e) { return { items: [], updated: '' }; } };

// ---- CHANGELOG 'Unreleased' ----------------------------------------------------------------------------------------------------------------
function parseUnreleased(md) {
  const lines = String(md || '').split(/\r?\n/), out = [];
  let on = false, cur = null;
  for (const l of lines) {
    if (/^## /.test(l)) { if (on) break; on = /^## Unreleased/i.test(l); continue; }
    if (!on) continue;
    if (/^- /.test(l)) { cur = l.slice(2); out.push(cur); } else if (cur != null && /^\s+\S/.test(l)) out[out.length - 1] += ' ' + l.trim();
  }
  return out.map((t) => {
    const m = /^\*\*(.+?)\*\*\s*(.*)$/.exec(t);
    return m ? { title: clip(m[1].replace(/[.:]\s*$/, ''), 160), text: clip(m[2], 600) } : { title: clip(t.split(/(?<=[.!?])\s/)[0], 160), text: clip(t, 600) };
  });
}

async function workSummary() {
  const [log, status, tag, rel, branch] = await Promise.all([
    git(['log', '-n', '30', '--pretty=format:%h%x1f%cI%x1f%s'], 4000),
    git(['status', '--porcelain=v1', '--untracked-files=normal'], 4000),
    git(['describe', '--tags', '--abbrev=0'], 20000),
    git(['log', '-1', '--pretty=format:%h%x1f%s', '--extended-regexp', '--grep=^Release [0-9]+\.[0-9]+\.[0-9]+'], 8000),
    git(['rev-parse', '--abbrev-ref', 'HEAD'], 10000),
  ]);
  const commits = log.split('\n').filter(Boolean).map((l) => { const p = l.split('\u001f'); return { hash: p[0], time: Date.parse(p[1]) || 0, subject: clip(p[2] || '', 200) }; });
  const tree = status.split('\n').filter((l) => l.length > 3).map((l) => ({ code: l.slice(0, 2).trim() || '?', file: l.slice(3).replace(/^"|"$/g, '') })).filter((f) => !DOC_DENY.test(f.file) && !/(^|\/)data\/profile\.json$/.test(f.file));
  // The private repo has no tags (the public release repo does): the last release is the newest 'Release X.Y.Z' commit, a tag is the fallback.
  const rp = rel.split('\u001f'), relMatch = /^Release (\d+\.\d+\.\d+)/.exec(rp[1] || '');
  const base = relMatch ? rp[0] : tag.trim(), lastTag = relMatch ? 'v' + relMatch[1] : tag.trim();
  let since = [], sinceCount = 0;
  if (base) {
    const [cnt, list] = await Promise.all([git(['rev-list', '--count', base + '..HEAD'], 8000), git(['log', base + '..HEAD', '--pretty=format:%h%x1f%s', '-n', '80'], 8000)]);
    sinceCount = parseInt(cnt, 10) || 0;
    since = list.split('\n').filter(Boolean).map((l) => { const p = l.split('\u001f'); return { hash: p[0], subject: clip(p[1] || '', 200) }; });
  }
  let version = ''; try { version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version; } catch (e) { /* none */ }
  let unreleased = []; try { unreleased = parseUnreleased(fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8')); } catch (e) { /* none */ }
  return { feed: readFeed(), branch: branch.trim(), commits, tree: { count: tree.length, files: tree.slice(0, 60) }, release: { version, lastTag, sinceCount, since: since.slice(0, 40), unreleased }, now: Date.now() };
}

// ---- health: tests + live status -------------------------------------------------------------------------------------------------------------
function readTests() {
  const t = readJson(TESTS);
  if (!t || !Array.isArray(t.suites)) return { suites: [], running: false, started: 0, finished: 0 };
  const stale = t.running && Date.now() - (t.started || 0) > 20 * 60 * 1000;
  return { started: t.started || 0, finished: t.finished || 0, running: !!t.running && !stale, total: t.suites.length, suites: t.suites.slice(0, 120).map((s) => ({ name: clip(s.name, 60), ok: s.ok === true ? true : s.ok === false ? false : null, ms: s.ms || 0, tail: clip(s.tail || '', 900), state: s.state || '' })) };
}
function liveStatus() {
  return new Promise((resolve) => {
    const http = require('http');
    const req = http.get(LIVE_URL, { timeout: 1500 }, (r) => {
      let b = ''; r.on('data', (c) => { if (b.length < 2e6) b += c; }); r.on('end', () => {
        try {
          const s = JSON.parse(b), pl = Array.isArray(s.plugins) ? s.plugins : [];
          const conf = (k) => !!(s[k] && s[k].configured);
          resolve({ reachable: true, startedAt: s.startedAt || 0, cdp: { connected: !!(s.cdp && s.cdp.connected), since: (s.cdp && s.cdp.since) || 0 }, plugins: { total: pl.length, enabled: pl.filter((p) => p && p.enabled !== false && p.enabled !== 0).length },
            relay: { chat: conf('chatRelay'), hiscores: conf('clanHiscores'), raid: conf('raidSummary'), digest: conf('digest') } });
        } catch (e) { resolve({ reachable: false }); }
      });
    });
    req.on('timeout', () => { req.destroy(); resolve({ reachable: false }); }); req.on('error', () => resolve({ reachable: false }));
  });
}
async function healthSummary() { return { tests: readTests(), live: await liveStatus(), now: Date.now() }; }

let runner = null;
function runTests() {
  const t = readTests();
  if ((runner && runner.exitCode == null) || t.running) return { ok: false, error: 'already running' };
  runner = spawn(process.execPath, [path.join(ROOT, 'scripts', 'run-tests.js')], { cwd: ROOT, stdio: 'ignore', windowsHide: true, detached: false });
  runner.on('error', () => { runner = null; });
  return { ok: true };
}

// ---- documents -----------------------------------------------------------------------------------------------------------------------------
function category(rel) {
  const n = path.basename(rel).toLowerCase();
  if (/data-analysis|factor|model|advisor|calibration|option-log|feature-gaps|universal/.test(n)) return 'Data and analyses';
  if (/^research|research-/.test(n)) return 'Research';
  if (/release|packag|install|checklist|distribution/.test(n)) return 'Release and install';
  if (/discord|relay|clan|watchdog|logging/.test(n)) return 'Operations';
  return 'Reference';
}
const docCache = new Map();   // rel -> {m, text}
function docList() {
  const out = [];
  for (const d of DOC_DIRS) {
    let names = []; try { names = fs.readdirSync(path.join(ROOT, d)); } catch (e) { /* none */ }
    for (const n of names) {
      if (!/\.md$/i.test(n) || DOC_DENY.test(n)) continue;
      const rel = d + '/' + n, full = path.join(ROOT, rel);
      let st; try { st = fs.statSync(full); } catch (e) { continue; }
      if (!st.isFile()) continue;
      let c = docCache.get(rel);
      if (!c || c.m !== st.mtimeMs) { let text = ''; try { text = redact(fs.readFileSync(full, 'utf8')); } catch (e) { /* none */ } c = { m: st.mtimeMs, text }; docCache.set(rel, c); }
      const h = /^#\s+(.+)$/m.exec(c.text);
      out.push({ path: rel, name: n.replace(/\.md$/i, ''), title: clip(h ? h[1] : n, 120), size: st.size, mtime: st.mtimeMs, category: category(rel) });
    }
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}
function docText(rel) {
  if (!/^(docs|notes)\/[\w.-]+\.md$/i.test(rel || '') || DOC_DENY.test(rel)) return null;
  docList();
  const c = docCache.get(rel); return c ? c.text.slice(0, 600000) : null;
}
function search(q) {
  const terms = String(q || '').toLowerCase().split(/\s+/).filter((t) => t.length > 1).slice(0, 6);
  if (!terms.length) return [];
  const out = [];
  for (const d of docList()) {
    const text = docCache.get(d.path).text, low = text.toLowerCase();
    if (!terms.every((t) => low.includes(t))) continue;
    let score = 0; terms.forEach((t) => { let i = -1, n = 0; while ((i = low.indexOf(t, i + 1)) >= 0 && n < 50) n++; score += n; });
    if (d.title.toLowerCase().includes(terms[0])) score += 20;
    const at = low.indexOf(terms[0]), a = Math.max(0, at - 60);
    out.push({ path: d.path, title: d.title, score, snippet: text.slice(a, a + 200).replace(/\s+/g, ' ').trim() });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 25);
}

// ---- charts from the logs ------------------------------------------------------------------------------------------------------------------
function readJsonl(dir, re, each) {
  let names = []; try { names = fs.readdirSync(dir).filter((f) => re.test(f)); } catch (e) { return; }
  for (const f of names) {
    let t = ''; try { t = fs.readFileSync(path.join(dir, f), 'utf8'); } catch (e) { continue; }
    for (const l of t.split('\n')) { if (!l) continue; try { each(JSON.parse(l), f); } catch (e) { /* skip a damaged line */ } }
  }
}
const median = (a) => { a = a.filter((x) => Number.isFinite(x)).sort((x, y) => x - y); if (!a.length) return null; const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
// Every finished task is in the .jsonl twice (a text line and a summary line carry the same record): count each record once.
function taskCharts(recs) {
  const seen = new Set(), by = {};
  let first = Infinity, last = 0, n = 0;
  for (const r of recs) {
    if (!r || !r.skill || !r.secs) continue;
    const k = [r.ts, r.te, r.skill, r.act].join('|'); if (seen.has(k)) continue; seen.add(k);
    if (!r.completed || r.partial || r.manual || !(r.secs.total > 0)) continue;
    n++; if (r.ts < first) first = r.ts; if (r.ts > last) last = r.ts;
    const b = by[r.kind + ':' + r.skill] = by[r.kind + ':' + r.skill] || { skill: r.skill, kind: r.kind, n: 0, xp: 0, secs: 0, moving: 0, acting: 0, xpRatio: [], timeRatio: [] };
    b.n++; b.xp += r.xpSum || 0; b.secs += r.secs.total; b.moving += r.secs.moving || 0; b.acting += r.secs.acting || 0;
    const sane = r.v >= 3 || (r.pred && r.pred.dash > 0 && r.secs.acting / r.pred.dash <= 6 && r.secs.acting / r.pred.dash >= 1 / 6);
    if (r.pred && sane && r.pred.xp > 0 && r.xpSum > 0) b.xpRatio.push(r.xpSum / r.pred.xp);
    if (r.pred && sane && r.pred.dash > 0 && r.secs.acting > 0) b.timeRatio.push(r.secs.acting / r.pred.dash);
  }
  const rows = Object.values(by).filter((b) => b.n >= 3).map((b) => ({ skill: b.skill, kind: b.kind, n: b.n, xph: Math.round(b.xp / b.secs * 3600), walk: +(b.moving / b.secs).toFixed(3), xpRatio: median(b.xpRatio), timeRatio: median(b.timeRatio), accN: b.xpRatio.length }));
  const walkAll = rows.length ? rows.reduce((s, b) => s + b.walk * by[b.kind + ':' + b.skill].secs, 0) / rows.reduce((s, b) => s + by[b.kind + ':' + b.skill].secs, 0) : null;
  return { rows, tasks: n, from: first === Infinity ? 0 : first * 1000, to: last * 1000, walkAll };
}
function alertCharts(rows) {
  const by = {}; let total = 0; const seen = new Set();
  for (const r of rows) {
    const d = r && r.d; if (!d || !d.key) continue;
    total++; const b = by[d.kind || 'Other'] = by[d.kind || 'Other'] || { kind: d.kind || 'Other', rows: 0, repeats: 0 };
    b.rows++; const k = (d.kind || '') + '|' + d.key; if (seen.has(k)) b.repeats++; else seen.add(k);
  }
  const reps = Object.values(by).reduce((s, b) => s + b.repeats, 0);
  return { total, repeats: reps, byKind: Object.values(by).sort((a, b) => b.rows - a.rows).slice(0, 8) };
}
function zipEntry(buf, name) {   // minimal zip reader (xlsx is a zip): one entry by name, no dependency
  let eocd = -1; for (let i = buf.length - 22; i >= Math.max(0, buf.length - 70000); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) return null;
  let p = buf.readUInt32LE(eocd + 16); const n = buf.readUInt16LE(eocd + 10);
  for (let i = 0; i < n && p + 46 <= buf.length; i++) {
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), el = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    if (buf.toString('utf8', p + 46, p + 46 + nl) === name) {
      const ln = buf.readUInt16LE(off + 26), le = buf.readUInt16LE(off + 28), data = buf.subarray(off + 30 + ln + le, off + 30 + ln + le + csize);
      return method === 0 ? data : zlib.inflateRawSync(data);
    }
    p += 46 + nl + el + cl;
  }
  return null;
}
function xlsxSheets(file) {
  try { const x = zipEntry(fs.readFileSync(file), 'xl/workbook.xml'); if (!x) return []; const out = []; String(x).replace(/<sheet\b[^>]*\bname="([^"]+)"/g, (m, n) => { out.push(n.replace(/&amp;/g, '&')); return m; }); return out; } catch (e) { return []; }
}
function factorCharts() {
  const f = readJson(path.join(ROOT, 'data', 'factors.json')); if (!f || !Array.isArray(f.factors)) return null;
  const count = { extracted: 0, partial: 0, missing: 0 }; f.factors.forEach((x) => { const s = String(x.status || '').toLowerCase(); if (count[s] != null) count[s]++; });
  const groups = {}; f.factors.forEach((x) => { groups[x.group || 'Other'] = (groups[x.group || 'Other'] || 0) + 1; });
  return { total: f.factors.length, count, groups, gaps: (f.gaps || []).slice(0, 6).map((g) => ({ rank: g.rank, gap: clip(g.gap, 140) })), generated: f.meta && f.meta.generated, sheets: xlsxSheets(path.join(ROOT, 'docs', 'ScapeLite-Factors.xlsx')) };
}
let chartCache = null;
function chartData() {
  const sig = dirStamp(path.join(ROOT, 'Logs', 'Tasks'), /\.jsonl$/) + '|' + dirStamp(path.join(ROOT, 'Logs', 'Alerts'), /\.jsonl$/) + '|' + mtime(path.join(ROOT, 'data', 'factors.json'));
  if (chartCache && chartCache.sig === sig && Date.now() - chartCache.t < 60000) return chartCache.data;
  const recs = []; readJsonl(path.join(ROOT, 'Logs', 'Tasks'), /\.jsonl$/, (o) => { if (o && o.d && o.d.rec) recs.push(o.d.rec); });
  const alerts = []; readJsonl(path.join(ROOT, 'Logs', 'Alerts'), /\.jsonl$/, (o) => alerts.push(o));
  const data = { tasks: taskCharts(recs), alerts: alertCharts(alerts), factors: factorCharts(), computed: Date.now() };
  chartCache = { sig, t: Date.now(), data }; return data;
}

// ---- live events ---------------------------------------------------------------------------------------------------------------------------
const clients = new Set();
let lastSig = null, timer = null;
async function signature() {
  const gitState = await git(['status', '--porcelain=v1'], 3500);
  return {
    roadmap: String(mtime(path.join(__dirname, 'roadmap.json'))),
    work: mtime(FEED) + '|' + mtime(path.join(ROOT, '.git', 'HEAD')) + '|' + mtime(path.join(ROOT, '.git', 'logs', 'HEAD')) + '|' + mtime(path.join(ROOT, 'CHANGELOG.md')) + '|' + mtime(path.join(ROOT, 'package.json')) + '|' + gitState.length + ':' + gitState.split('\n').length,
    health: String(mtime(TESTS)),
    docs: dirStamp(path.join(ROOT, 'docs'), /\.md$/) + '|' + dirStamp(path.join(ROOT, 'notes'), /\.md$/),
    charts: dirStamp(path.join(ROOT, 'Logs', 'Tasks'), /\.jsonl$/) + '|' + dirStamp(path.join(ROOT, 'Logs', 'Alerts'), /\.jsonl$/),
  };
}
async function tick() {
  if (!clients.size) return;
  let s; try { s = await signature(); } catch (e) { return; }
  if (lastSig) { const topics = Object.keys(s).filter((k) => s[k] !== lastSig[k]); if (topics.length) broadcast({ topics, t: Date.now() }); }
  lastSig = s;
}
function broadcast(obj) { const msg = 'event: change\ndata: ' + JSON.stringify(obj) + '\n\n'; for (const r of clients) { try { r.write(msg); } catch (e) { clients.delete(r); } } }
function events(req, res) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
  res.write('retry: 3000\n\nevent: hello\ndata: {"t":' + Date.now() + '}\n\n');
  clients.add(res);
  if (!timer) { timer = setInterval(() => { tick(); }, 1500); if (timer.unref) timer.unref(); }
  const hb = setInterval(() => { try { res.write(': hb\n\n'); } catch (e) { /* closed */ } }, 15000);
  req.on('close', () => { clearInterval(hb); clients.delete(res); if (!clients.size && timer) { clearInterval(timer); timer = null; lastSig = null; } });
}

// ---- routes --------------------------------------------------------------------------------------------------------------------------------
async function handle(req, res, url, hosts) {
  url = (url || req.url || '/').split('?')[0];
  const m = req.method;
  if (url === '/project' || url === '/project/') {
    if (m !== 'GET' && m !== 'HEAD') return false;
    let html; try { html = fs.readFileSync(path.join(__dirname, 'project.html')); } catch (e) { res.writeHead(404); res.end('roadmap/project.html missing'); return true; }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' }); res.end(m === 'HEAD' ? undefined : html); return true;
  }
  if (!url.startsWith('/api/project/')) return false;
  try {
    const q = new URL(req.url, 'http://localhost').searchParams;
    if (m === 'GET') {
      if (url === '/api/project/roadmap') return json(res, 200, roadmapSummary()), true;
      if (url === '/api/project/work') return json(res, 200, await workSummary()), true;
      if (url === '/api/project/health') return json(res, 200, await healthSummary()), true;
      if (url === '/api/project/docs') return json(res, 200, { docs: docList() }), true;
      if (url === '/api/project/doc') { const t = docText(q.get('path')); if (t == null) return json(res, 404, { ok: false, error: 'not found' }), true; return json(res, 200, { path: q.get('path'), text: t }), true; }
      if (url === '/api/project/search') return json(res, 200, { results: search(q.get('q')) }), true;
      if (url === '/api/project/charts') return json(res, 200, chartData()), true;
      if (url === '/api/project/events') { events(req, res); return true; }
    }
    if (m === 'POST' && url === '/api/project/run-tests') {
      if (!sameSite(req, hosts)) return json(res, 403, { ok: false, error: 'forbidden' }), true;
      return json(res, 200, runTests()), true;
    }
  } catch (e) { json(res, 500, { ok: false, error: String(e.message || e) }); return true; }
  json(res, 404, { ok: false, error: 'not found' }); return true;
}

module.exports = { handle, parseFeed, parseUnreleased, roadmapSummary, taskCharts, alertCharts, redact, zipEntry, xlsxSheets, search, docList, docText, readTests, STATES };
