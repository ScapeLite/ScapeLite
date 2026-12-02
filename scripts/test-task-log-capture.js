// npm run test:tasklog
// The Task Log recorder (overlay/task-log.js, schema 3): the prediction is the NEW task's (not the previous task's, which the game's head projection still describes for a
// second or two after a change: 45% of back-to-back rows in the 2026-12 analysis), done = qty after a finished task, manual rows are flagged, the walk prediction, the
// per-skill XP prediction and the Extender / Reducer multiplier are stored, and summary() ignores what it cannot trust. No game needed: a fake bridge and a fake clock.
'use strict';
const assert = require('assert');
const fs = require('fs'), path = require('path'), vm = require('vm');

let pass = 0, failed = 0;
const test = (name, fn) => { try { fn(); pass++; console.log('  ok   ' + name); } catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + (e && e.message)); } };
const src = fs.readFileSync(path.join(__dirname, '..', 'overlay', 'task-log.js'), 'utf8');

// A recorder wired to a fake bridge. `script(i)` says what the game shows on tick i: { live, head }. Every tick is one second of fake time.
function run(script, ticks) {
  const store = {}; let now = 1700000000000, timerFn = null, cur = null;
  const bridge = {
    live: () => cur.live, project: () => ({ head: cur.head }), ledger: () => null,
    remain: () => 420, speed: () => ({ sps: 6, time: (s) => s / 6 }),
  };
  const win = { addEventListener() {}, removeEventListener() {}, __ccBridge: bridge, __ccPluginSettings: { get: () => undefined } };
  const ctx = { window: win, document: { hidden: false, createElement: () => ({}), body: {} }, localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
    setInterval: (fn) => { timerFn = fn; return 1; }, clearInterval() {}, setTimeout, Date: { now: () => now }, Math, JSON, Number, Set, Map, Object, Array, Blob: function () {}, URL: {}, console };
  vm.runInNewContext(src, ctx);
  for (let i = 0; i < ticks; i++) { cur = script(i); now += 1000; timerFn(); }
  win.__ccTaskLog.teardown();   // closes the running task as 'closed'
  return JSON.parse(store['cc-task-log'] || '[]');
}
const skillLive = (act, qty, prog, xp) => ({ state: 'acting', task: { activityId: act, quantity: qty, progress: prog, skill: 'mine', nodeId: 'n_' + act }, slay: null, xp: Object.assign({ mine: 0 }, xp || {}) });
const skillHead = (act, qty, done, timeSec, totalXp) => ({ kind: 'skill', act, qty, done, skill: 'mine', timeSec, totalXp, rawXp: totalXp, xpBonus: 0.3 });

test('back to back: while the head still describes the old task the prediction waits; the new task gets its own numbers', () => {
  // ticks 0..39 task A (qty 100, predicted 40 s, 4000 XP); ticks 40..79 task B (qty 50, predicted 36 s, 900 XP); the head shows A for 3 ticks after B starts
  const rows = run((i) => {
    if (i < 40) return { live: skillLive('copper', 100, Math.min(100, Math.floor(i * 2.5)), { mine: i * 100 }), head: skillHead('copper', 100, Math.min(100, Math.floor(i * 2.5)), 40, 4000) };
    const j = i - 40, headNow = j < 3 ? skillHead('copper', 100, 100, 8, 100) : skillHead('tin', 50, 0, 36, 900);
    return { live: skillLive('tin', 50, Math.min(50, j + 1), { mine: 4000 + j * 20 }), head: headNow };
  }, 80);
  assert.strictEqual(rows.length, 2);
  assert.strictEqual(rows[0].act, 'copper'); assert.strictEqual(rows[0].pred.dash, 40);
  assert.strictEqual(rows[1].act, 'tin'); assert.strictEqual(rows[1].pred.dash, 36, 'B stores B, not the 8 s of the old head'); assert.strictEqual(rows[1].pred.xp, 900);
});
test('a head that never matches stores pred: null, never the wrong task', () => {
  const rows = run((i) => ({ live: skillLive('tin', 50, Math.min(50, i), {}), head: skillHead('copper', 100, 100, 8, 100) }), 40);
  assert.strictEqual(rows.length, 1); assert.strictEqual(rows[0].pred, null);
});
test('a head with the same activity and quantity that is already finished is the previous task', () => {
  const rows = run((i) => ({ live: skillLive('tin', 50, 0, {}), head: i < 3 ? skillHead('tin', 50, 50, 0, 0) : skillHead('tin', 50, 0, 36, 900) }), 40);
  assert.strictEqual(rows[0].pred.dash, 36);
});
test('done is qty when the game moved on after the last item (it read qty - 1 before)', () => {
  const rows = run((i) => {
    if (i < 40) return { live: skillLive('copper', 100, Math.min(99, i * 3), { mine: i * 100 }), head: skillHead('copper', 100, 0, 40, 4000) };
    return { live: skillLive('tin', 50, 1, {}), head: skillHead('tin', 50, 0, 36, 900) };
  }, 45);
  assert.strictEqual(rows[0].end, 'next'); assert.strictEqual(rows[0].done, 100); assert.strictEqual(rows[0].completed, true);
});
test('a task closed with the app is not counted as done', () => {
  const rows = run((i) => ({ live: skillLive('copper', 100, Math.min(60, i * 2), { mine: i * 100 }), head: skillHead('copper', 100, 0, 40, 4000) }), 40);
  assert.strictEqual(rows[0].end, 'closed'); assert.strictEqual(rows[0].done, 60); assert.strictEqual(rows[0].completed, false);
});
test('schema 3, the walk prediction and the per-skill XP prediction are stored', () => {
  const rows = run((i) => ({ live: skillLive('copper', 100, Math.min(100, i * 3), { mine: i * 100 }), head: skillHead('copper', 100, 0, 40, 4000) }), 40);
  const r = rows[0]; assert.strictEqual(r.v, 3);
  assert.strictEqual(r.pred.steps, 420); assert.strictEqual(r.pred.walk, 70, '420 steps at 6 per second');
  assert.deepStrictEqual(r.pred.sk, { mine: 4000 });
  assert.strictEqual(r.pred.ext, undefined, 'a skilling task has no Extender multiplier');
});
test('a slay row stores the multiplier of the special its prediction counts, and the skills the fight pays', () => {
  const sl = (prog) => ({ state: 'combat', task: null, slay: { taskId: 'goblin', killTarget: 100, killCount: prog, nodeId: 'cave' }, xp: { slay: prog * 10, strike: prog * 20, life: prog * 5 } });
  const hd = (special) => ({ kind: 'slay', act: 'goblin', qty: 100, done: 0, timeSec: 600, totalXp: 5000, rawXp: 3000, combat: { timeSec: 600, special, slay: 2000, spirit: 0, chosenSkill: 'strike', chosen: 2000, life: 500, secSkill: 'defend', sec: 500 } });
  const ext = run((i) => ({ live: sl(Math.min(100, i * 4)), head: hd({ mult: 1.5385 }) }), 40)[0];
  assert.strictEqual(ext.pred.ext, 1.5385); assert.deepStrictEqual(ext.pred.sk, { slay: 2000, strike: 2000, life: 500, defend: 500 });
  const none = run((i) => ({ live: sl(Math.min(100, i * 4)), head: hd(null) }), 40)[0];
  assert.strictEqual(none.pred.ext, 1, 'no special worn: multiplier 1, but the row is still tagged');
});
test('XP in a skill the task cannot pay flags the row manual; Alms XP too; clean rows are not flagged', () => {
  const mk = (xpFn) => run((i) => ({ live: skillLive('copper', 100, Math.min(100, i * 3), xpFn(i)), head: skillHead('copper', 100, 0, 40, 4000) }), 40)[0];
  assert.strictEqual(mk((i) => ({ mine: i * 100 })).manual, undefined);
  assert.strictEqual(mk((i) => ({ mine: i * 100, luck: i * 5 })).manual, undefined, 'Luck XP is part of a lucky task');
  assert.strictEqual(mk((i) => ({ mine: i * 100, cook: i * 40 })).manual, true);
  assert.strictEqual(mk((i) => ({ mine: i * 100, alms: i * 10 })).manual, true);
});
test('summary() leaves out manual rows, rows without a prediction and old rows whose prediction is more than 6x off', () => {
  const store = {};
  const win = { addEventListener() {}, removeEventListener() {}, __ccPluginSettings: { get: () => undefined } };
  const ctx = { window: win, document: { hidden: true, createElement: () => ({}), body: {} }, localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
    setInterval: () => 1, clearInterval() {}, setTimeout, Date, Math, JSON, Number, Set, Map, Object, Array, Blob: function () {}, URL: {}, console };
  vm.runInNewContext(src, ctx);
  const row = (o) => Object.assign({ v: 3, kind: 'skill', skill: 'mine', act: 'copper', completed: true, partial: false, secs: { total: 120, acting: 100 }, xpSum: 1000, pred: { dash: 100 } }, o);
  store['cc-task-log'] = JSON.stringify([row({}), row({}), row({ manual: true, secs: { total: 120, acting: 300 } }), row({ pred: null }), row({ v: 2, pred: { dash: 8 } }), row({ v: 3, pred: { dash: 8 } })]);
  const s = win.__ccTaskLog.summary().mine;
  assert.strictEqual(s.n, 3, 'two clean rows plus the schema 3 row (trusted whatever its ratio); the manual, the null and the old stale row are out');
});

console.log('\n' + (failed ? 'FAILED' : 'PASSED') + ': ' + pass + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
