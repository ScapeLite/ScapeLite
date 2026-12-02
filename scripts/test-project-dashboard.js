// Live project dashboard tests, plain node, no game: node scripts/test-project-dashboard.js   (npm run test:dashboard)
// Covers the feed parser and CLI, the CHANGELOG reader, secret redaction, the log charts (duplicates, manual and partial rows), the zip reader,
// the roadmap summary, and the HTTP routes (page, JSON, document allow-list, write guard, server-sent events).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const assert = require('assert');
let pass = 0, fail = 0;
async function t(name, fn) {
  try { await fn(); pass++; console.log('  ok   ' + name); } catch (e) { fail++; console.log('  FAIL ' + name + ': ' + (e && e.message)); }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-dash-'));
process.env.SCAPELITE_STATUS_FILE = path.join(tmp, 'status.json');
const P = require('../roadmap/project');
const status = require('./status');
const FEED = path.join(__dirname, '..', 'roadmap', 'status.json');

(async () => {
  console.log('feed');
  await t('parseFeed keeps good items, defaults a bad state to running, drops items without a name', () => {
    const f = P.parseFeed(JSON.stringify({ updated: '2026-12-02', items: [{ id: 'a', name: 'Agent A', task: 'x', state: 'done', started: 1, updated: 2 }, { name: 'B', state: 'weird' }, { id: 'c' }, null] }));
    assert.strictEqual(f.items.length, 2); assert.strictEqual(f.items[0].state, 'done'); assert.strictEqual(f.items[1].state, 'running');
  });
  await t('parseFeed survives broken JSON and non-objects', () => { assert.deepStrictEqual(P.parseFeed('{nope').items, []); assert.deepStrictEqual(P.parseFeed('[]').items, []); });
  await t('parseFeed truncates long text and removes a webhook URL', () => {
    const f = P.parseFeed(JSON.stringify({ items: [{ name: 'n', task: 'z'.repeat(1000), note: 'posted to https://discord.com/api/webhooks/123456789/abcDEF_ghi-JKL' }] }));
    assert.ok(f.items[0].task.length <= 220); assert.ok(!/webhooks\/\d/.test(f.items[0].note)); assert.ok(/removed/.test(f.items[0].note));
  });
  await t('status CLI: set, update, done, list, remove, bad state', () => {
    status.run(['set', 'x1', '--name', 'First', '--task', 'doing a thing', '--state', 'running']);
    status.run(['set', 'x1', '--note', 'half way']);
    let d = status.load(); assert.strictEqual(d.items.length, 1); assert.strictEqual(d.items[0].note, 'half way'); assert.ok(d.items[0].started > 0);
    status.run(['done', 'x1', '--note', 'finished']); d = status.load(); assert.strictEqual(d.items[0].state, 'done');
    assert.ok(/x1/.test(status.run(['list'])));
    assert.throws(() => status.run(['set', 'x1', '--state', 'nope']));
    status.run(['remove', 'x1']); assert.strictEqual(status.load().items.length, 0);
    assert.strictEqual(P.parseFeed(fs.readFileSync(process.env.SCAPELITE_STATUS_FILE, 'utf8')).items.length, 0);
  });

  console.log('text');
  await t('parseUnreleased reads bold titles, plain bullets and wrapped lines, stops at the next version', () => {
    const md = '# Changelog\n\n## Unreleased\n\n- **Fix: the thing.** It was broken\n  and now is not.\n- Plain bullet sentence. More text.\n\n## 0.4.3 (2026-12-01)\n\n- **Old one.** no\n';
    const u = P.parseUnreleased(md);
    assert.strictEqual(u.length, 2); assert.strictEqual(u[0].title, 'Fix: the thing'); assert.ok(/and now is not/.test(u[0].text)); assert.strictEqual(u[1].title, 'Plain bullet sentence.');
  });
  await t('redact removes webhook URLs, bot tokens and key=value secrets', () => {
    const s = P.redact('a https://discordapp.com/api/webhooks/1234567890/AbCdEf-gh_IJ b ' + ['MTIzNDU2Nzg5MDEyMzQ1Njc4','ABCdef','abcdefghijklmnopqrstuvwxyz1'].join('.') + ' c token=abcdefghijklmnopqrstuvwx');
    assert.ok(!/webhooks\/\d/.test(s)); assert.ok(!/MTIz/.test(s)); assert.ok(!/abcdefghijklmnop/.test(s));
  });

  console.log('charts');
  const rec = (o) => Object.assign({ v: 3, ts: 1000, te: 1100, kind: 'skill', skill: 'mine', act: 'tin', qty: 10, done: 10, completed: true, partial: false, secs: { total: 100, moving: 30, acting: 60 }, xpSum: 500, pred: { dash: 60, xp: 500 } }, o);
  await t('taskCharts counts a record once, skips manual and partial rows, computes XP/h and walking share', () => {
    const recs = [rec({}), rec({}), rec({ ts: 2000, te: 2100 }), rec({ ts: 3000, te: 3100 }), rec({ ts: 4000, te: 4100, manual: true }), rec({ ts: 5000, te: 5100, partial: true }), rec({ ts: 6000, te: 6100, completed: false })];
    const c = P.taskCharts(recs); assert.strictEqual(c.tasks, 3);
    const m = c.rows.find((r) => r.skill === 'mine');
    assert.strictEqual(m.n, 3); assert.strictEqual(m.xph, 18000); assert.strictEqual(m.walk, 0.3); assert.strictEqual(m.xpRatio, 1); assert.strictEqual(m.timeRatio, 1);
  });
  await t('taskCharts drops skills with fewer than 3 tasks', () => {
    const c = P.taskCharts([rec({ skill: 'fish' }), rec({ skill: 'fish', ts: 2000 })]);
    assert.strictEqual(c.rows.length, 0);
  });
  await t('taskCharts leaves out the prediction of an old row that is far off (the old logger fault)', () => {
    const c = P.taskCharts([1, 2, 3].map((i) => rec({ v: 2, ts: i * 1000, pred: { dash: 5, xp: 500 } })));
    assert.strictEqual(c.rows[0].xpRatio, null);
  });
  await t('alertCharts counts repeats of the same kind and key', () => {
    const a = P.alertCharts([{ d: { kind: 'Pets', key: 'k1' } }, { d: { kind: 'Pets', key: 'k1' } }, { d: { kind: 'Rare', key: 'k1' } }, { d: { kind: 'Rare', key: 'k2' } }, {}, null]);
    assert.strictEqual(a.total, 4); assert.strictEqual(a.repeats, 1);
  });
  await t('zip reader finds the sheet names of the real factors workbook', () => {
    const f = path.join(__dirname, '..', 'docs', 'ScapeLite-Factors.xlsx'); if (!fs.existsSync(f)) return;
    const s = P.xlsxSheets(f); assert.ok(s.length >= 5, 'sheets ' + s.length); assert.ok(s.includes('Calculator'));
  });
  await t('zip reader returns null for garbage', () => { assert.strictEqual(P.zipEntry(Buffer.alloc(100), 'x'), null); });
  await t('roadmapSummary counts per area and status and lists doing items', () => {
    const doc = { rev: 1, areas: [{ id: 'a', name: 'A' }, { id: 'b', short: 'B' }], milestones: [{ id: '1', title: 'm' }], items: [
      { id: 'a-1', title: 'one', area: 'a', status: 'doing', priority: 'P1', milestone: '1' }, { id: 'a-2', title: 'two', area: 'a', status: 'done', done: '2026-12-01', milestone: '1' },
      { id: 'b-1', title: 'three', area: 'b', status: 'idea' }, { id: 'b-2', title: 'four', area: 'b', status: 'planned' }] };
    const s = P.roadmapSummary(doc);
    assert.deepStrictEqual(s.total, { idea: 1, planned: 1, doing: 1, done: 1, wontdo: 0 }); assert.strictEqual(s.doing[0].id, 'a-1'); assert.strictEqual(s.milestones[0].done, 1); assert.strictEqual(s.milestones[0].total, 2);
  });

  console.log('documents');
  await t('the document list never contains private notes and every listed doc is readable', () => {
    const l = P.docList(); assert.ok(l.length > 5);
    assert.ok(l.every((d) => !/pc-performance|secret|webhook|credential|profile/i.test(d.path)));
    assert.ok(P.docText(l[0].path) != null);
  });
  await t('docText only serves docs/ and notes/ markdown', () => {
    assert.strictEqual(P.docText('../package.json'), null); assert.strictEqual(P.docText('docs/../package.json'), null); assert.strictEqual(P.docText('data/profile.json'), null);
    assert.strictEqual(P.docText('notes/pc-performance-audit.md'), null); assert.strictEqual(P.docText('docs/nope-not-there.md'), null);
  });
  await t('served documents contain no webhook URL', () => { for (const d of P.docList()) assert.ok(!/discord(app)?\.com\/api\/webhooks\/\d/.test(P.docText(d.path)), d.path); });
  await t('search finds a word from a known document and ignores one-letter queries', () => { const r = P.search('reroll'); assert.ok(r.length >= 1); assert.ok(r[0].snippet.length > 0); assert.deepStrictEqual(P.search('x'), []); });

  console.log('http');
  const hosts = new Set();
  const srv = http.createServer((req, res) => { P.handle(req, res, req.url, hosts).then((ok) => { if (!ok) { res.writeHead(404); res.end('no'); } }); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port; hosts.add('127.0.0.1:' + port);
  const req = (method, p, headers) => new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: Object.assign({ host: '127.0.0.1:' + port }, headers || {}) }, (res) => { let b = ''; res.on('data', (c) => { b += c; }); res.on('end', () => resolve({ code: res.statusCode, type: res.headers['content-type'], body: b })); });
    r.on('error', reject); r.end();
  });
  await t('GET /project serves the page', async () => { const r = await req('GET', '/project'); assert.strictEqual(r.code, 200); assert.ok(/text\/html/.test(r.type)); assert.ok(/ScapeLite Project/.test(r.body)); });
  await t('roadmap, work, health, docs, charts answer with JSON of the expected shape', async () => {
    const rm = JSON.parse((await req('GET', '/api/project/roadmap')).body); assert.ok(Array.isArray(rm.areas) && rm.total && typeof rm.total.done === 'number');
    const w = JSON.parse((await req('GET', '/api/project/work')).body); assert.ok(Array.isArray(w.commits) && w.release && Array.isArray(w.release.unreleased) && w.feed && Array.isArray(w.feed.items));
    const h = JSON.parse((await req('GET', '/api/project/health')).body); assert.ok(h.tests && Array.isArray(h.tests.suites) && h.live && 'reachable' in h.live);
    const d = JSON.parse((await req('GET', '/api/project/docs')).body); assert.ok(d.docs.length > 5);
    const c = JSON.parse((await req('GET', '/api/project/charts')).body); assert.ok(c.tasks && Array.isArray(c.tasks.rows) && c.alerts);
  });
  await t('the work answer never lists data/profile.json or private notes', async () => { const w = (await req('GET', '/api/project/work')).body; assert.ok(!/data\/profile\.json/.test(w)); assert.ok(!/pc-performance/.test(w)); });
  await t('doc route refuses paths outside the allow-list', async () => {
    assert.strictEqual((await req('GET', '/api/project/doc?path=..%2Fpackage.json')).code, 404);
    assert.strictEqual((await req('GET', '/api/project/doc?path=notes%2Fpc-performance-audit.md')).code, 404);
    const first = P.docList()[0].path; assert.strictEqual((await req('GET', '/api/project/doc?path=' + encodeURIComponent(first))).code, 200);
  });
  await t('run-tests refuses a request without the control header or from another origin', async () => {
    assert.strictEqual((await req('POST', '/api/project/run-tests')).code, 403);
    assert.strictEqual((await req('POST', '/api/project/run-tests', { origin: 'http://evil.example', 'x-cc-control': '1' })).code, 403);
  });
  await t('events: the stream says hello and pushes a change when the work feed file changes', () => new Promise((resolve, reject) => {
    const had = fs.existsSync(FEED), before = had ? fs.readFileSync(FEED) : null;
    let b = '', touched = false;
    const done = (err) => { clearTimeout(to); try { r.destroy(); } catch (e) { /* closed */ } if (had) fs.writeFileSync(FEED, before); else { try { fs.unlinkSync(FEED); } catch (e) { /* none */ } } err ? reject(err) : resolve(); };
    const to = setTimeout(() => done(new Error('no change event in 9 s: ' + b.slice(0, 160))), 9000);
    const r = http.get({ host: '127.0.0.1', port, path: '/api/project/events' }, (res) => {
      res.on('data', (c) => {
        b += c;
        if (/event: hello/.test(b) && !touched) { touched = true; setTimeout(() => fs.writeFileSync(FEED, '{"items":[{"id":"t","name":"test"}]}'), 2200); }
        if (/event: change/.test(b) && /work/.test(b)) done();
      });
    });
    r.on('error', (e) => { if (e.code !== 'ECONNRESET') done(e); });
  }));
  srv.close(); if (srv.closeAllConnections) srv.closeAllConnections();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('\n' + pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})();
