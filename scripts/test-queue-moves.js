// Queue move tests, plain node, no game: node scripts/test-queue-moves.js   (npm run test:queuemoves)
// Runs the serial move queue (the //#core block of overlay/ui-queue.js) against a fake game that takes a while to take a move, and proves:
//   - every move is replayed only when the game's panel is in step with its data, one after the other, and the final order is exactly what the player made (random drags too);
//   - moves of the same card in a row are merged (and a move that cancels itself is never sent);
//   - a move the game does not take, a panel that never catches up, and a failed replay are reported once, the rest is dropped, nothing is left pending;
//   - the NEW TASKS bar goes through the same queue; two identical rows swapped do not hang;
//   - the time to notice a landed move is short (a few ms after the game has it, not a fixed 60 ms tick) and no look at the game is made after the queue is idle.
// It also checks, in the source, that moves are a user-drag-only forward: no timers or alerts call the move functions.
'use strict';
const fs = require('fs');
const path = require('path');

let pass = 0, fail = 0;
function ok(cond, name, detail) { if (cond) pass++; else { fail++; console.log('  FAIL ' + name + (detail ? ' -- ' + detail : '')); } }
function section(t) { console.log('\n' + t); }

const SRC = fs.readFileSync(path.join(__dirname, '..', 'overlay', 'ui-queue.js'), 'utf8').replace(/\r\n/g, '\n');
const a = SRC.indexOf('//#core-begin'), b = SRC.indexOf('//#core-end');
if (a < 0 || b < 0) { console.log('FAIL: core markers not found in overlay/ui-queue.js'); process.exit(1); }
const createMoveQueue = new Function(SRC.slice(a, b) + '\nreturn createMoveQueue;')();

// a virtual clock with timers
function clock() {
  let t = 0, id = 0, timers = [];
  const c = {
    now: () => t,
    later: (fn, ms) => { const h = ++id; timers.push({ h, at: t + Math.max(0, ms), fn, seq: h }); return h; },
    stop: (h) => { timers = timers.filter((x) => x.h !== h); },
    run(ms) { const end = t + ms; for (;;) { timers.sort((p, q) => p.at - q.at || p.seq - q.seq); const n = timers[0]; if (!n || n.at > end) break; timers.shift(); t = Math.max(t, n.at); n.fn(); } t = end; },
    idle: () => timers.length === 0,
    count: () => timers.length,
  };
  return c;
}
// a game that takes a move after `latency` ms, redraws its panel `paint` ms later, and can refuse moves
function makeGame(initial, o) {
  o = o || {};
  const clk = o.clk || clock(), g = { clk, data: initial.slice(), panelOk: true, inflight: 0, replays: [], bad: 0, looks: 0, bar: 0, failReplay: false, refuse: false, latency: o.latency == null ? 120 : o.latency, paint: o.paint == null ? 40 : o.paint, stale: false };
  const events = [], states = [];
  const env = {
    order: () => g.data.slice(),
    fresh: () => !g.stale && g.panelOk && !g.inflight,
    refreshGame: () => { g.looks++; },
    replay: (m) => {
      if (!(!g.stale && g.panelOk && !g.inflight)) g.bad++;   // a replay on a panel that is not in step with its data: the thing the queue must never do
      g.replays.push(m.kind === 'row' ? [m.from, m.to] : ['ins', m.to]);
      if (g.failReplay) return false;
      if (g.refuse) return true;
      g.inflight++; g.panelOk = false;
      clk.later(() => { if (m.kind === 'row') { const x = g.data.splice(m.from, 1)[0]; g.data.splice(m.to, 0, x); } else g.bar = m.to; g.inflight--; }, g.latency);
      clk.later(() => { g.panelOk = true; }, g.latency + g.paint);
      return true;
    },
    insertAt: () => g.bar,
    now: clk.now, later: clk.later, stop: clk.stop,
    onChange: (n) => { states.push(n); },
    onFail: (reason, m, dropped) => { events.push({ reason, kind: m && m.kind, dropped }); },
  };
  g.q = createMoveQueue(env); g.events = events; g.states = states;
  return g;
}
const arrMove = (arr, from, to) => { const r = arr.slice(), x = r.splice(from, 1)[0]; r.splice(to, 0, x); return r; };
const KEYS = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];

section('one move');
{
  const g = makeGame(KEYS);
  ok(g.q.move(2, 0) === true, 'a move is accepted');
  ok(g.q.active() && g.q.pending() === 1, 'it is pending at once', String(g.q.pending()));
  g.clk.run(1000);
  ok(g.data.join('') === 'cabdefg', 'the game ends with the card moved', g.data.join(''));
  ok(!g.q.active() && g.states[g.states.length - 1] === 0, 'nothing is pending afterwards, the view was told');
  ok(g.bad === 0, 'no replay on an out-of-step panel');
  const st = g.q.stats()[0];
  ok(st && st.settleMs <= g.latency + 32, 'a landed move is noticed within ~30 ms of the game having it', st && JSON.stringify(st));
  ok(g.q.move(1, 1) === false && g.q.move(-1, 2) === false, 'a move to the same place or from nowhere is refused');
}

section('many quick moves stay in order');
{
  const g = makeGame(KEYS);
  const moves = [[0, 3], [5, 1], [2, 6], [4, 0], [6, 2]];
  let exp = KEYS.slice(); moves.forEach(([f, t]) => { g.q.move(f, t); exp = arrMove(exp, f, t); });
  ok(g.q.pending() === moves.length, 'all of them are accepted at once, none is refused', String(g.q.pending()));
  g.clk.run(10000);
  ok(g.data.join('') === exp.join(''), 'the game ends in the order the player made', g.data.join('') + ' vs ' + exp.join(''));
  ok(g.bad === 0, 'every replay happened on a panel that was in step', String(g.bad));
  ok(g.replays.length === moves.length, 'one replay per move', String(g.replays.length));
  ok(!g.q.active(), 'idle at the end');
}

section('random drags against a slow game (seeded)');
{
  let seed = 12345; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  let bad = 0, wrong = 0, runs = 0;
  for (let r = 0; r < 60; r++) {
    const g = makeGame(KEYS, { latency: Math.floor(rnd() * 500), paint: Math.floor(rnd() * 120) });
    let exp = KEYS.slice(); const n = 1 + Math.floor(rnd() * 8);
    for (let i = 0; i < n; i++) {
      const f = Math.floor(rnd() * 7), t = Math.floor(rnd() * 7);
      if (g.q.move(f, t)) exp = arrMove(exp, f, t);
      g.clk.run(Math.floor(rnd() * 150));   // the player drags again before the game is done, or after
    }
    g.clk.run(60000); runs++;
    if (g.bad) bad++; if (g.data.join('') !== exp.join('')) wrong++;
  }
  ok(bad === 0, 'never a replay on an out-of-step panel (60 runs)', String(bad));
  ok(wrong === 0, 'always the order the player made (60 runs)', wrong + ' wrong of ' + runs);
}

section('merging');
{
  const g = makeGame(KEYS, { latency: 300 });
  g.q.move(5, 0);                 // goes to the game now
  g.q.move(3, 1); g.q.move(1, 2); g.q.move(2, 4);   // the same card, three drags while the first is on its way: one move
  ok(g.q.pending() === 2, 'the three drags of one card wait as one move', String(g.q.pending()));
  g.clk.run(5000);
  ok(g.replays.length === 2, 'two replays in all', JSON.stringify(g.replays));
  ok(JSON.stringify(g.replays[1]) === '[3,4]', 'the merged move is from the first place to the last', JSON.stringify(g.replays));
  ok(g.data.join('') === arrMove(arrMove(KEYS, 5, 0), 3, 4).join(''), 'and the order is right', g.data.join(''));
}
{
  const g = makeGame(KEYS, { latency: 300 });
  g.q.move(0, 6);
  g.q.move(2, 1); g.q.move(1, 2);   // there and back again
  ok(g.q.pending() === 1, 'a drag that is undone by the next one is never sent', String(g.q.pending()));
  g.clk.run(5000);
  ok(g.replays.length === 1, 'only the first move was replayed', JSON.stringify(g.replays));
}

section('the game does not take the move');
{
  const g = makeGame(KEYS); g.refuse = true;
  g.q.move(1, 3); g.q.move(2, 0); g.q.move(3, 4);
  g.clk.run(10000);
  ok(g.events.length === 1 && g.events[0].reason === 'rejected', 'one report: rejected', JSON.stringify(g.events));
  ok(g.events[0].dropped === 2, 'the two later moves were dropped, not replayed on a wrong order', JSON.stringify(g.events));
  ok(g.replays.length === 1, 'only one replay was made', String(g.replays.length));
  ok(!g.q.active() && g.clk.idle(), 'nothing pending and no timer left');
  g.refuse = false; g.q.move(0, 1); g.clk.run(5000);
  ok(g.data.join('') === arrMove(KEYS, 0, 1).join(''), 'a new move works afterwards');
}
{
  const g = makeGame(KEYS); g.failReplay = true;
  g.q.move(1, 3); g.q.move(2, 0);   // each drag is judged on its own: the first one fails at once, the second one after it
  g.clk.run(5000);
  ok(g.events.length === 2 && g.events.every((e) => e.reason === 'replay'), 'a replay that cannot be measured is reported (once per drag, not repeated)', JSON.stringify(g.events));
  ok(!g.q.active(), 'nothing pending');
}
{
  const g = makeGame(KEYS); g.stale = true;
  g.q.move(1, 3);
  g.clk.run(10000);
  ok(g.events.length === 1 && g.events[0].reason === 'stale' && g.replays.length === 0, 'a panel that never catches up: reported as stale, nothing replayed', JSON.stringify(g.events));
  ok(!g.q.active() && g.clk.idle(), 'nothing pending and no timer left');
}
{
  const g = makeGame(KEYS, { latency: 100 });
  g.q.move(1, 3);
  g.clk.run(10);
  g.data = arrMove(g.data, 6, 0);      // a new task rolled in and the game reordered by itself
  g.clk.run(10000);
  ok(g.events.length === 1 && (g.events[0].reason === 'changed' || g.events[0].reason === 'rejected'), 'the game changed the order by itself: reported, not hidden', JSON.stringify(g.events));
}

section('the NEW TASKS bar');
{
  const g = makeGame(KEYS, { latency: 200 });
  g.q.move(0, 2); g.q.insert(4); g.q.insert(5); g.q.move(6, 1);
  ok(g.q.pending() === 3, 'two bar drags in a row are one move', String(g.q.pending()));
  g.clk.run(10000);
  ok(g.bar === 5, 'the bar ends where it was dropped last', String(g.bar));
  ok(g.data.join('') === arrMove(arrMove(KEYS, 0, 2), 6, 1).join(''), 'rows and bar moves keep their order', g.data.join(''));
  ok(g.bad === 0, 'no replay on an out-of-step panel');
}

section('two identical rows swapped');
{
  const g = makeGame(['a', 'a', 'b']);
  g.q.move(0, 1); g.q.move(2, 0);
  g.clk.run(10000);
  ok(!g.q.active() && g.events.length === 0, 'a swap that cannot be seen in the data does not hang or fail', JSON.stringify(g.events));
  ok(g.data.join('') === 'baa', 'and the later move still works', g.data.join(''));
}

section('speed and quiet');
{
  const g = makeGame(KEYS, { latency: 70, paint: 20 });
  g.q.move(0, 1); g.q.move(2, 3); g.q.move(4, 5);
  g.clk.run(5000);
  const done = g.clk.now();
  const total = g.q.stats().reduce((s, x) => s + x.settleMs, 0);
  ok(total <= 3 * (70 + 20 + 32) + 40, 'three moves on a 70 ms game: settle time stays close to what the game needs', String(total));
  const looks = g.looks; g.clk.run(10000);
  ok(g.looks === looks && g.clk.idle(), 'no looks at the game and no timers once the queue is idle');
  const g2 = makeGame(KEYS); g2.q.move(1, 2); g2.q.clear(); g2.clk.run(5000);
  ok(g2.replays.length <= 1 && g2.clk.idle(), 'clear() stops everything');
}

section('source rules');
{
  const code = SRC.replace(/\/\/.*$/gm, '');
  const calls = (code.match(/\b(moveQ\.move|moveQ\.insert|reorderSlot|moveInsert)\(/g) || []).length;
  ok(/function up\(\)|const up = \(\) =>/.test(code) && /reorderSlot\(from, to\)/.test(code) && /moveInsert\(idx\)/.test(code), 'the drag handlers are the callers of the move functions');
  ok(!/setInterval\([^)]*(reorderSlot|moveInsert)/.test(code) && !/setTimeout\([^)]*(reorderSlot|moveInsert)/.test(code), 'no timer calls a move', String(calls));
  const alerts = fs.readFileSync(path.join(__dirname, '..', 'overlay', 'alert-bell.js'), 'utf8');
  ok(!/reorderSlot|moveInsert|useDailyTool/.test(alerts), 'the alert bell never calls a move or the tools icon');
  ok(/function replayRow/.test(code) && /function replayInsert/.test(code) && !/function reorderSlot[^]*?rowsFresh\(\)/.test(code.slice(code.indexOf('function reorderSlot'), code.indexOf('function reorderSlot') + 400)), 'the freshness wait moved into the queue (reorderSlot itself does not refuse a move)');
}

section('the option dots are gone');
{
  const code = SRC.replace(/\/\/.*$/gm, '');
  ok(!/cc-q-dots/.test(code), 'no option dots in the queue rows (they were an indicator only: the options are in the pop-out when you point at a row)');
  ok(/grid-template-columns:var\(--q-num\) var\(--q-tile\) minmax\(0,1fr\) auto;/.test(code), 'the row grid has four columns: the freed width goes to the title, the time and the XP');
}

console.log('\n' + (fail ? fail + ' FAILED, ' : '') + pass + ' passed');
process.exit(fail ? 1 : 0);
