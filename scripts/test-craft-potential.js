// Crafting Potential: the XP is the game's real XP (base x (1 + skill XP bonus)), the save-material chance makes a range, and the game's cards get "+N XP (B pre-boost)".
// Runs overlay/craft-potential.js against stubs (no game needed):  node scripts/test-craft-potential.js
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } else console.log('ok  ', m); };
const near = (a, b, e) => Math.abs(a - b) <= (e == null ? 1e-6 : e);

const cards = [];
const mkEl = () => ({ style: {}, textContent: '', title: '', appendChild() {}, remove() {}, addEventListener() {}, querySelector() { return null; }, querySelectorAll() { return []; }, setAttribute() {} });
const win = { __ccPluginSettings: { get: () => true }, innerHeight: 800 };
const doc = {
  createElement: mkEl, head: { appendChild() {} }, body: { appendChild() {} }, hidden: false,
  addEventListener() {}, removeEventListener() {},
  querySelector: () => null,
  querySelectorAll: (sel) => (/proc-detail-xp/.test(sel) ? cards : []),
};
const ctx = { window: win, document: doc, console: { log() {} }, setInterval: () => 0, clearInterval() {}, setTimeout: () => 0, clearTimeout() {}, getComputedStyle: () => ({ display: '' }), fetch: () => Promise.reject(new Error('no net')), Math, Object, JSON, Date, Infinity, isFinite, parseInt, parseFloat };
win.window = win; win.document = doc;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'overlay', 'craft-potential.js'), 'utf8'), ctx);
const CP = win.__ccCraftPot;
ok(!!(CP && CP.potentialXp && CP.potentialRange), 'module exposes potentialXp and potentialRange');

// 100 bars, one recipe: 20 bars -> axe worth 225 XP. 5 axes with no saves.
const base = { held: { titanium_bar: 100 }, equip: { titanium_axe: { skill: 'smith', xpPerCraft: 225, materials: [{ itemId: 'titanium_bar', qty: 20 }] } }, tiers: { titanium_axe: 5 }, levels: { smith: 99 } };
let p = CP.potentialXp('smith', base);
ok(p.crafts === 5 && near(p.xp, 1125), '5 crafts, 1125 XP with no bonus and no saves');

const withBonus = Object.assign({}, base, { bonus: { smith: 0.31785266118563393 } });
p = CP.potentialXp('smith', withBonus);
ok(near(p.xp, 5 * 225 * 1.31785266118563393, 1e-6) && near(p.baseXp, 1125), 'XP is base x (1 + bonus); base is kept');
ok(near(p.lines[0].xpEach, 225 * 1.31785266118563393, 1e-6) && p.lines[0].baseEach === 225, 'a line carries the total and the base XP of one craft');
ok(Math.round(320 * 1.31785266118563393) === 422 || Math.round(320 * 1.3156) === 421, 'sanity: the 320 base example lands near 421');

// Save chance: more crafts out of the same bank, as a range.
const sv = Object.assign({}, withBonus, { save: { smith: 0.2 } });
const r = CP.potentialRange('smith', sv);
ok(r.low.crafts === 5, 'low = no saves at all: the bank allows 5 crafts');
ok(r.exp.crafts === 6, 'expected: 100 bars / (20 x 0.8) = 6.25 crafts, floored to 6');
ok(r.lo.xp >= r.low.xp && r.lo.xp <= r.exp.xp + 1e-9, 'likely-low is between no-saves and expected');
ok(r.hi.xp >= r.exp.xp, 'likely-high is at least expected');
ok(r.low.xp <= r.lo.xp && r.exp.xp <= r.hi.xp, 'range is ordered no saves <= likely-low <= expected <= likely-high');
const big = { held: { titanium_bar: 20000 }, equip: base.equip, tiers: base.tiers, levels: base.levels, bonus: withBonus.bonus, save: { smith: 0.2 } };
const rb = CP.potentialRange('smith', big);
ok(near(rb.exp.crafts, 1250, 1), 'big bank: expected crafts = 1000 / 0.8 = 1250');
ok(rb.hi.crafts > rb.exp.crafts && rb.lo.crafts < rb.exp.crafts && rb.lo.crafts >= rb.low.crafts, 'big bank: high above, low below expected, low never under the no-save count');
const none = CP.potentialRange('smith', Object.assign({}, withBonus, { save: { smith: 0 } }));
ok(none.exp.crafts === none.low.crafts && none.hi.xp === none.low.xp, 'no save chance: no range');

// level gate and ordering still work with k
const gated = Object.assign({}, sv, { levels: { smith: 40 } });
ok(CP.potentialRange('smith', gated).exp.crafts === 0, 'a recipe above your level is not counted');

// the cards of the game show base XP; the module rewrites them to "+total XP (pre-boost XP)"
cards.push({ textContent: '+225 XP', title: '', dataset: {} }, { textContent: '+16 XP', title: '', dataset: {} }, { textContent: '+1,000 XP', title: '', dataset: {} });
CP.decorateCards('smith', withBonus);
ok(cards[0].textContent === '+297 XP', 'a card with +225 XP reads +297 XP (225 base): ' + cards[0].textContent);
ok(cards[1].textContent === '+21 XP', 'small card: ' + cards[1].textContent);
ok(cards[2].textContent === '+1,318 XP', 'thousands are written with a comma: ' + cards[2].textContent);
CP.decorateCards('smith', withBonus);
ok(cards[0].textContent === '+297 XP', 'running it again does not change a card twice');
CP.decorateCards('smith', base);
ok(cards[0].textContent === '+297 XP', 'without a bonus nothing is rewritten');

// The calculation shown in the hover: bonus %, save %, totals, crafts with the likely range
const rowsOf = (pot, rg, b) => { const o = {}; CP.calcRows('smith', pot, rg, b).forEach(([k, v]) => { o[k] = v; }); return o; };
const cr = rowsOf(rb.exp, rb, 0.31785266118563393);
ok(cr['XP bonus'] === '+31.8% (Smith)', 'bonus row: ' + cr['XP bonus']);
ok(cr['Save materials'] === '20%', 'save row: ' + cr['Save materials']);
ok(cr['Base XP'] === Math.round(rb.exp.baseXp).toLocaleString('en-US'), 'base XP total');
ok(cr['Total XP'] === '+' + Math.round(rb.exp.xp).toLocaleString('en-US') && cr['Bonus XP added'] === '+' + Math.round(rb.exp.xp - rb.exp.baseXp).toLocaleString('en-US'), 'total and bonus XP added');
ok(/likely .* to .*with no saves/.test(cr['Crafts expected']), 'crafts row carries the likely range: ' + cr['Crafts expected']);
const cn = rowsOf(none.exp, none, 0);
ok(cn['Save materials'] === 'none' && cn['XP bonus'] === '+0% (Smith)' && !/likely/.test(cn['Crafts expected']), 'no saves: no range text');
console.log(fails ? '\n' + fails + ' FAILED' : '\nAll craft-potential checks passed.');
process.exit(fails ? 1 : 0);
