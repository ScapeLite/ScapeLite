// npm run test:vigor
// Vigor actions take about 0.82 s longer than the game's dashboard says (docs/DATA-ANALYSIS-2026-12.md, section 3.2: 95 tasks, eight activities, 0.71 to 0.85 s each, a constant per
// action). The bridge adds it to the time of every Vigor task (queue, running task, hypothetical rows), keeps the XP, and the setting vigorActionOverheadS (0 = off) changes it.
'use strict';
const assert = require('assert');
const fs = require('fs'), path = require('path'), vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', 'overlay', 'game-bridge.js'), 'utf8');
let pass = 0, failed = 0;
const test = (name, fn) => { try { fn(); pass++; console.log('  ok   ' + name); } catch (e) { failed++; console.log('  FAIL ' + name + '\n       ' + (e && e.message || e)); } };

function attach(setting) {
  const win = { __ccBridgeSubs: undefined, EffectiveLevel: null, setInterval: null, __ccPluginSettings: { get: (k) => (k === 'vigorActionOverheadS' ? setting : undefined) } };
  const ctx = {
    window: win, document: { querySelectorAll: () => [], getElementById: () => null }, localStorage: { getItem: () => null, setItem() {} },
    Date, Math, JSON, Object, Array, Number, String, isFinite, console, setTimeout, clearTimeout, setInterval: () => 1, clearInterval() {}, requestAnimationFrame: () => 0, cancelAnimationFrame() {},
  };
  ctx.window = Object.assign(ctx.window, ctx);
  // 100 Vigor actions of 5 s: the dashboard says 500 s and 1000 XP; 40 Mine actions of 10 s: 400 s
  const vig = { kind: 'skill', task: { skill: 'vigor', activityId: 'pushups', quantity: 100, progress: 0 } };
  const vigHalf = { kind: 'skill', task: { skill: 'vigor', activityId: 'pushups', quantity: 100, progress: 60 } };
  const mine = { kind: 'skill', task: { skill: 'mine', activityId: 'copper', quantity: 40, progress: 0 } };
  const slay = { kind: 'slay', task: { taskId: 'goblin', killTarget: 50, killCount: 0 } };
  const G = { state: 'idle', skills: { vigor: { level: 5, xp: 10 } }, bank: [], activePotions: {}, currentTask: null, slayTask: null, unlocks: {}, pets: {}, capes: {}, itemsData: {}, getSkillXpBonus: () => 0,
    taskQueue: [{ selectedIndex: 0, options: [vig, mine, slay] }], getDisplayedMovementYards: () => 0 };
  const D = {
    _projectOpt: (o, isHead) => {
      const t = o.task, n = o.kind === 'slay' ? t.killTarget : isHead ? t.quantity - t.progress : t.quantity, per = t.skill === 'vigor' ? 5 : 10;
      return { success: 1, timeSec: n * per, totalXp: n * 10, xpHr: n * 10 / (n * per) * 3600, name: t.activityId || t.taskId };
    },
    _queueHead: () => vigHalf, _optNode: () => null, _activityInfo: () => null, GATHER_SKILLS: ['mine'],
  };
  const Y = { totalMovementSpeed: () => 12, movementSpeed: () => 12, GAUNTLET_RARE_TIER_KEYS: [], COLLECTOR_MAX_MOVE_SPEED: 0 };
  const bridge = vm.runInNewContext(src, ctx)(G, D, Y, {}, { _active: false }, {}, {}, {}, {}, {});
  return bridge.project();
}

test('a queued Vigor task takes 0.82 s more per action and keeps its XP', () => {
  const o = attach().slots[0].options[0];
  assert(Math.abs(o.timeSec - (500 + 100 * 0.82)) < 1e-9, 'time ' + o.timeSec);
  assert.strictEqual(o.totalXp, 1000);
  assert(Math.abs(o.xpHr - 1000 / 582 * 3600) < 1e-6, 'XP an hour follows the longer time: ' + o.xpHr);
  assert.strictEqual(o.dashTimeSec, 500, 'the dashboard number stays available');
});
test('the running Vigor task counts only the actions that are left', () => {
  const h = attach().head;
  assert(Math.abs(h.timeSec - (40 * 5 + 40 * 0.82)) < 1e-9, 'time ' + h.timeSec);
});
test('other skills and slay tasks are untouched', () => {
  const p = attach();
  assert.strictEqual(p.slots[0].options[1].timeSec, 400);
});
test('the setting changes it, 0 turns it off, nonsense is clamped', () => {
  assert(Math.abs(attach(1.5).slots[0].options[0].timeSec - 650) < 1e-9);
  assert.strictEqual(attach(0).slots[0].options[0].timeSec, 500);
  assert(Math.abs(attach(99).slots[0].options[0].timeSec - 1000) < 1e-9, 'clamped to 5 s per action');
  assert(Math.abs(attach('x').slots[0].options[0].timeSec - 582) < 1e-9, 'not a number: the default');
});
test('the setting is declared in Settings > Plugins > Queue and Tasks with the measured default', () => {
  const ui = fs.readFileSync(path.join(__dirname, '..', 'overlay', 'plugins-settings-ui.js'), 'utf8');
  assert(/key: 'vigorActionOverheadS', type: 'number'[^\n]*default: 0\.82/.test(ui) && /'Queue and Tasks': \['slaySpecials', 'vigorActionOverheadS'/.test(ui));
});

console.log('\n' + (failed ? 'FAILED' : 'PASSED') + ': ' + pass + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
