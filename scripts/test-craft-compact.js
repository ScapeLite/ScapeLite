// Compact crafting windows: the pure logic (tiers, upgrade rows, search, size and width classes, potion families, the highest-tier pick, pins) and the safety rules of
// overlay/craft-compact.js (it never presses, clones or moves a game button).   node scripts/test-craft-compact.js
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } else console.log('ok  ', m); };
const FILE = path.join(__dirname, '..', 'overlay', 'craft-compact.js');
const src = fs.readFileSync(FILE, 'utf8');

// logic-only load (no document): the module exposes its pure helpers
const win = { __ccPluginSettings: { get: () => true } };
const ctx = { window: win, console: { log() {} }, Math, Object, JSON, Array, String, Number, RegExp, setInterval: () => 0, clearInterval() {}, setTimeout: () => 0, clearTimeout() {} };
win.window = win;
vm.createContext(ctx);
const ret = vm.runInContext(src, ctx);
const C = win.__ccCraftCompact;
ok(!!C && typeof C.pickBest === 'function' && /logic only/.test(String(ret)), 'loads without a page and exposes its helpers');

// tiers and upgrade rows
ok(C.tierOf('[T4] Battle Potion') === 4 && C.tierOf('[T10] War Potion') === 10 && C.tierOf('Swift Potion') === -1, 'tier is read from the [Tn] in the name');
ok(C.isUpgradeId('feeble_copper_dagger') && C.isUpgradeId('ancient_gem_x') && !C.isUpgradeId('copper_dagger') && !C.isUpgradeId('finely_made') && !C.isUpgradeId(null), 'upgrade steps are recognised by the item id');

// search
ok(C.matchQ('[T0] Skirmish Potion Melee', 'skir') && C.matchQ('[T0] Skirmish Potion Melee', 'melee potion') && !C.matchQ('[T0] Skirmish Potion Melee', 'hawk') && C.matchQ('anything', ''), 'search matches every word, in any order, case-insensitively');
ok(C.matchQ('Helmet Head', '  HEAD  '), 'search ignores case and extra spaces');

// size follows the window (design units), within sane limits
ok(C.sizeFactor(1650) === 1 && C.sizeFactor(5000) === 1.15 && C.sizeFactor(300) === 0.92 && C.sizeFactor(0) === 1 && C.sizeFactor(undefined) === 1, 'size factor: 1 at the design width, capped at both ends, 1 when unknown');
ok(C.widthClass(2000, 1.15) === 'l' && C.widthClass(900, 0.92) === 'm' && C.widthClass(500, 0.92) === 's' && C.widthClass(300, 0.92) === 'xs', 'width classes from the width in design units');
ok(C.widthClass(640, 1.15) === 's' && C.widthClass(640, 0.92) === 'm', 'the class follows the width in design units (a bigger size factor folds the sidebar sooner)');

// potion families
ok(C.familyKey('Melee', 0) === 'melee' && C.familyKey('Movement') === 'movement' && C.familyKey(' Discovery ') === 'discovery', 'one family per potion type');
ok(C.familyKey('Life', 0) === 'life#0' && C.familyKey('Life', 3) === 'life#3' && C.familyKey('Life', 1) !== C.familyKey('Life', 2), 'the four Life soups of a tier are told apart by their order');

// the highest tier you can brew
const T = (tier, brewable, locked) => ({ tier, brewable, locked });
let p = C.pickBest([T(0, true), T(1, true), T(4, true), T(5, true), T(6, true), T(7, false), T(8, false, true)]);
ok(p && p.index === 4 && !p.short, 'highest tier you can brew now (T6), not the short T7 and not the locked T8');
p = C.pickBest([T(0, true), T(1, true), T(2, true)]);
ok(p && p.index === 2 && !p.short, 'all brewable: the last, highest one');
p = C.pickBest([T(0, false), T(1, false), T(2, false, true)]);
ok(p && p.index === 1 && p.short === true, 'nothing brewable: the highest unlocked tier, marked short of materials');
ok(C.pickBest([T(3, false, true), T(6, false, true)]) === null, 'everything level-locked: nothing to show');
ok(C.pickBest([]) === null, 'no cards: nothing');
p = C.pickBest([T(9, true, false), T(6, true, false), T(4, true, false)]);
ok(p && p.index === 0, 'DOM order does not matter: the highest tier wins');

// slot groups inside a tier: upgrade steps last, anything unknown still shown under Other
ok(C.GROUPS.join() === 'Armor,Offhand,Weapons,Ammo,Other,Upgrades', 'groups: Armor, Offhand, Weapons, Ammo, Other, Upgrades');
ok(C.groupOf('Head') === 0 && C.groupOf('Body') === 0 && C.groupOf('Legs') === 0 && C.groupOf('Hands') === 0 && C.groupOf('Belt') === 0, 'head, body, legs, hands and belt are Armor');
ok(C.groupOf('Offhand') === 1 && C.groupOf('Mainhand') === 2 && C.groupOf('Ammo [x15]') === 3, 'offhand, mainhand (weapons) and ammo');
ok(C.groupOf('Something new') === 4 && C.groupOf('') === 4 && C.groupOf(undefined) === 4, 'a slot the module does not know is shown under Other, never dropped');
ok(C.groupOf('Mainhand', true) === 5 && C.groupOf('Head', true) === 5 && C.groupOf('Mainhand', true) > C.groupOf('Other'), 'upgrade steps are the last group, whatever their slot');
// pins: order, toggle, auto <-> fixed
const pins = {};
ok(C.togglePin(pins, 'smith', { k: 'item', id: 'smith:copper_axe' }) === true && pins.smith.length === 1, 'pin a recipe');
ok(C.togglePin(pins, 'brew', { k: 'fam', fam: 'melee' }) === true && C.togglePin(pins, 'brew', { k: 'fam', fam: 'movement' }) === true && pins.brew.map((x) => x.fam).join() === 'melee,movement', 'pins keep the order you pinned them in');
ok(C.togglePin(pins, 'brew', { k: 'fam', fam: 'melee' }) === false && pins.brew.length === 1 && pins.brew[0].fam === 'movement', 'pinning the same thing again unpins it');
ok(pins.smith.length === 1 && !pins.craft, 'pins are kept per skill window');
C.togglePin(pins, 'brew', { k: 'fam', fam: 'discovery' });
ok(C.setMode(pins, 'brew', { k: 'fam', fam: 'movement' }, { k: 'item', id: 'brew:fleet_potion|unf_fleet_potion.png' }) === true && pins.brew[0].k === 'item' && pins.brew[1].fam === 'discovery', 'Auto to Fixed keeps the place in the order');
ok(C.setMode(pins, 'brew', { k: 'item', id: 'brew:fleet_potion|unf_fleet_potion.png' }, { k: 'fam', fam: 'movement' }) === true && pins.brew[0].k === 'fam', 'Fixed to Auto');
ok(C.setMode(pins, 'brew', { k: 'fam', fam: 'nope' }, { k: 'fam', fam: 'x' }) === false, 'changing a pin that does not exist does nothing');

// quantities
ok(C.parseHeld('Qty: 1,454') === 1454 && C.parseHeld('nothing') === null && C.parseNeed('×8') === 8 && C.parseNeed('×1,200') === 1200 && C.parseNeed('') === 1, 'held amount from the tooltip, needed amount from the row');

// default pins of Brew: every potion family, auto highest tier; an explicit unpin stays; restore brings them back
ok(C.DEFAULT_BREW.join() === 'melee,ranged,magic,defensive,movement,discovery,life#0,life#1,life#2,life#3', 'default Brew pins: every potion type, the four Life soups included');
ok(C.defaultPins('smith').length === 0 && C.defaultPins('craft').length === 0, 'the other windows start with nothing pinned');
const sp = {};
ok(C.seedPins(sp, 'brew') === true && sp.brew.length === 10 && sp.brew.every((p) => p.k === 'fam') && sp.__init.brew === 1, 'a fresh Brew window is seeded with all ten families');
ok(C.seedPins(sp, 'brew') === false && sp.brew.length === 10, 'seeding happens once');
C.togglePin(sp, 'brew', { k: 'fam', fam: 'discovery' });
ok(sp.brew.length === 9 && !sp.brew.some((p) => p.fam === 'discovery'), 'the user unpins Discovery');
ok(C.seedPins(sp, 'brew') === false && !sp.brew.some((p) => p.fam === 'discovery'), 'an explicit unpin does not come back');
const mine = { brew: [{ k: 'fam', fam: 'defensive' }, { k: 'fam', fam: 'melee' }, { k: 'item', id: 'brew:fleet_potion|unf_fleet_potion.png' }] };
ok(C.seedPins(mine, 'brew') === true && mine.brew[0].fam === 'defensive' && mine.brew[1].fam === 'melee' && mine.brew[2].k === 'item' && mine.brew.length === 3 + 8 && mine.brew.filter((p) => p.fam === 'melee').length === 1, 'pins the user already has keep their place and the missing defaults follow, with no duplicate');
C.restorePins(sp, 'brew');
ok(sp.brew.length === 10 && sp.brew.some((p) => p.fam === 'discovery') && C.seedPins(sp, 'brew') === false, 'Restore default pins brings every family back');

// the toolbar switches and the search decide what a row shows; the state is shared through storage, so two copies of the module (or two windows) agree
const row = (o) => Object.assign({ text: 'Helmet Head', isUp: false, craftable: true }, o);
ok(C.shouldHide(row({ isUp: true }), { upgrades: false }, '') === true && C.shouldHide(row({ isUp: true }), { upgrades: true }, '') === false && C.shouldHide(row(), { upgrades: false }, '') === false, 'Upgrades off hides only the upgrade steps');
ok(C.shouldHide(row({ craftable: false }), { craftableOnly: true, upgrades: true }, '') === true && C.shouldHide(row({ craftable: true }), { craftableOnly: true }, '') === false && C.shouldHide(row({ craftable: false }), { craftableOnly: false }, '') === false, 'Craftable only hides what cannot be made now');
ok(C.shouldHide(row(), {}, 'helm') === false && C.shouldHide(row(), {}, 'sword') === true, 'search hides non-matching rows');
function instance() {
  const store = instance.store;
  const w = { __ccPluginSettings: { get: () => true } }, c = { window: w, localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } }, console: { log() {} }, Math, Object, JSON, Array, String, Number, RegExp, setInterval: () => 0, clearInterval() {}, setTimeout: () => 0, clearTimeout() {} };
  w.window = w; vm.createContext(c); vm.runInContext(src, c); return { api: w.__ccCraftCompact, ctx: c };
}
instance.store = {};
const A = instance(), B = instance();
ok(typeof A.api.loadUi === 'function' && typeof A.api.toggleUi === 'function', 'the module exposes its shared switch state');
A.api.toggleUi('upgrades');
ok(B.api.loadUi().upgrades === false && A.api.loadUi().upgrades === false, 'a click in one copy is seen by the other copy (the state lives in storage, not in the copy)');
B.api.toggleUi('craftableOnly');
ok(A.api.loadUi().craftableOnly === true, 'and the other way round');
A.api.toggleUi('upgrades'); ok(B.api.loadUi().upgrades === true, 'toggling twice is back to on');

// safety: display only. No presses, no clones, no moving of the game's own nodes.
const code = src.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map((l) => l.replace(/^\s*\/\/.*$/, '')).join('\n');
ok(!/\.click\(|dispatchEvent\(|cloneNode\(|\.requestSubmit\(|\.submit\(/.test(code), 'the module never presses, submits or clones anything');
const creates = (code.match(/document\.createElement\('(\w+)'\)/g) || []).length;
ok(creates >= 6, 'it builds its own toolbar, stars, chips and label (' + creates + ' createElement calls)');
ok(!/\.(parentNode|parentElement)\.(appendChild|removeChild)/.test(code) && !/\.insertBefore\((c|o\.c|card)[,)]/.test(code), 'it never re-parents a game node (it only inserts its own placeholder and label next to a row)');
// the CSS is balanced and every rule is scoped to our class or our own elements
const cssText = (/const css = `([\s\S]*?)`;/.exec(src) || [])[1] || '';
ok(cssText.length > 2000 && (cssText.match(/{/g) || []).length === (cssText.match(/}/g) || []).length, 'the stylesheet is balanced (' + (cssText.match(/{/g) || []).length + ' rules)');
const unscoped = cssText.split('\n').map((l) => l.trim()).filter((l) => /^[.#a-z@]/i.test(l) && !l.startsWith('@media') && !/^(\.cc-|\.modal-container\{)/.test(l));
ok(unscoped.length === 0, 'every rule starts with .cc-... (nothing leaks onto the game): ' + unscoped.slice(0, 2).join(' | '));
ok(/\[data-cc-w=s\]/.test(cssText) && /\[data-cc-w=xs\]/.test(cssText), 'narrow-window rules exist');
// the game's own look comes back: unmarking removes every mark
ok(/function unmarkTab/.test(src) && /classList\.remove\('cc-cc'\)/.test(src) && /\.cc-pinbtn,\.cc-pinmode,\.cc-pinhead,\.cc-tool,\.cc-grphead,\.cc-pinph/.test(src), 'unmarking removes the class, the marks and every node of ours (stars, chips, headings, placeholders)');
ok(/function onGhost/.test(src) && /scrollIntoView/.test(code) && !/\.focus\(/.test(code), 'the placeholder of a pinned row only scrolls to the real row and outlines it');
ok(/isShown\(o\.c\)/.test(src) && /style\.display !== 'none'/.test(src), 'the game hides rows of other tiers itself; the module reads that and never overrides it');
ok(!/\.cc-cc \.proc-recipe-card\{[^}]*display:grid!important/.test(cssText) && cssText.includes(':not([style*="display: none"]){display:grid!important}'), 'the row layout is applied only to rows the game shows');
ok(/mo\.takeRecords\(\)/.test(src) && /function sync\(\)/.test(src), 'rows are marked in the same task as the game change (no unmarked first frame)');
ok(/unmarkTab\(tab\); return false/.test(src), 'if the game recipe markup is not found the window is left alone');

console.log(fails ? '\n' + fails + ' FAILED' : '\nAll compact-crafting checks passed.');
process.exit(fails ? 1 : 0);
