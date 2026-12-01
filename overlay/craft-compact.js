// ScapeLite Compact Crafting Windows. DISPLAY-ONLY restyle of the game's Smith / Craft / Imbue / Brew windows: one slim row per recipe instead of a big card, a narrow
// material-tier sidebar, a one-line toolbar (material, amount, search, "Craftable only", "Upgrades"). It is CSS on the game's own elements plus a small marker that
// tags rows (data-cc-*). It never presses a game button, never moves or clones one: the Smith / Craft / Imbue / Brew button on a row is the game's own, just restyled.
//   - Dynamic: the size of everything follows the window (--ccc-k, from the window's real width), the number of columns follows the free width, the sidebar folds to
//     icons and the toolbar wraps when the window is narrow. Long names and costs are cut with an ellipsis (the full text is the hover).
//   - Pins: a star on a row pins it to the top of that window. In Brew a pin can follow a potion TYPE (Melee, Ranged, Magic, Defensive, Life, Movement, Discovery)
//     and then always shows the highest tier you can brew; "Fixed" pins that exact potion instead. Pins are per skill window, remembered on this PC only.
//     A pinned row is the game's real row, moved to the top with CSS (order), so its button is still the game's own.
//   - If the game's class names are not found the window is left exactly as the game draws it. Settings > Plugins > Compact crafting windows turns all of this off.
(function () {
  'use strict';
  const NS = '__ccCraftCompact';
  try { window[NS] && window[NS].teardown && window[NS].teardown(); } catch (e) { /* first load */ }
  const on = () => { try { const s = window.__ccPluginSettings; return !(s && s.get && s.get('craftCompact') === false); } catch (e) { return true; } };
  const TABS = { 'tab-smith': 'smith', 'tab-craft': 'craft', 'tab-imbue': 'imbue', 'tab-brew': 'brew' };
  const SKILL_NAME = { smith: 'Smith', craft: 'Craft', imbue: 'Imbue', brew: 'Brew' };
  const LS_PINS = 'cc-craft-pins', LS_UI = 'cc-craft-ui';

  // ------------------------------------------------------------------ pure logic (also run by scripts/test-craft-compact.js)
  const tierOf = (name) => { const m = /\[T(\d+)\]/.exec(String(name || '')); return m ? +m[1] : -1; };
  const UPGRADE_RE = /^(feeble|dire|savage|fell|ancient)_/;
  const isUpgradeId = (id) => UPGRADE_RE.test(String(id || ''));
  const normQ = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const matchQ = (text, q) => { q = normQ(q); if (!q) return true; const t = normQ(text); return q.split(' ').every((w) => t.includes(w)); };
  // k = the size factor of everything: the real window width against the width the design was drawn for, kept between "still readable" and "not huge".
  const sizeFactor = (w) => { const k = (+w || 0) / 1650; return Math.max(0.92, Math.min(1.15, k || 1)); };
  // Width classes use the width in design units (width / k), so they mean the same at every window size and UI scale.
  const widthClass = (w, k) => { const e = (+w || 0) / (k || 1); return e < 430 ? 'xs' : e < 640 ? 's' : e < 1000 ? 'm' : 'l'; };
  // Brew families. Melee / Ranged / Magic / Defensive / Movement / Discovery are one family each (the name changes with the tier: Skirmish, Battle, War ...);
  // the four Life soups per tier are told apart by their order within the tier (the same order at every tier).
  const familyKey = (sub, ordinal) => { const s = normQ(sub); return s === 'life' ? 'life#' + (ordinal | 0) : s; };
  // Highest tier you can brew now; if nothing in the family can be brewed, the highest tier whose level you have (shown as short of materials).
  // cards: [{ tier, brewable, locked }] -> { index, short } or null
  function pickBest(cards) {
    let best = -1, bt = -1;
    cards.forEach((c, i) => { if (c.brewable && !c.locked && c.tier >= bt) { best = i; bt = c.tier; } });
    if (best >= 0) return { index: best, short: false };
    bt = -1;
    cards.forEach((c, i) => { if (!c.locked && c.tier >= bt) { best = i; bt = c.tier; } });
    return best >= 0 ? { index: best, short: true } : null;
  }
  // pins: { smith: [ { k: 'item', id } | { k: 'fam', fam } ], ... }
  const sameEntry = (a, b) => a.k === b.k && (a.k === 'item' ? a.id === b.id : a.fam === b.fam);
  function togglePin(pins, skill, entry) {
    const list = (pins[skill] = pins[skill] || []), i = list.findIndex((p) => sameEntry(p, entry));
    if (i >= 0) list.splice(i, 1); else list.push(entry);
    return i < 0;
  }
  // "Auto" <-> "Fixed" for a pinned potion: the entry keeps its place in the order
  function setMode(pins, skill, fromEntry, toEntry) {
    const list = pins[skill] || [], i = list.findIndex((p) => sameEntry(p, fromEntry));
    if (i < 0) return false;
    if (list.some((p, j) => j !== i && sameEntry(p, toEntry))) { list.splice(i, 1); return true; }
    list[i] = toEntry; return true;
  }
  // Slot groups inside one tier: what the game calls Head / Body / Legs ... is Armor; Mainhand is Weapons (with their upgrade steps).
  const GROUPS = ['Armor', 'Offhand', 'Weapons', 'Ammo', 'Other', 'Upgrades'];
  function groupOf(slot, isUpgrade) {
    if (isUpgrade) return 5;
    const t = normQ(slot);
    if (/^(head|body|legs|hands|belt|feet|cape|neck|ring)$/.test(t)) return 0;
    if (t === 'offhand') return 1;
    if (t === 'mainhand') return 2;
    if (/^ammo/.test(t)) return 3;
    return 4;
  }
  // Brew starts with EVERY potion family pinned, each as "auto highest tier" (the four Life soups are four families). The user's own unpin is kept: the defaults are seeded once per window.
  const DEFAULT_BREW = ['melee', 'ranged', 'magic', 'defensive', 'movement', 'discovery', 'life#0', 'life#1', 'life#2', 'life#3'];
  const defaultPins = (skill) => (skill === 'brew' ? DEFAULT_BREW.map((fam) => ({ k: 'fam', fam })) : []);
  // Adds the defaults after whatever the user already pinned; true when something changed. Never brings back an unpin (it runs once per window).
  function seedPins(pins, skill) {
    const def = defaultPins(skill); pins.__init = pins.__init || {};
    if (!def.length || pins.__init[skill]) return false;
    const list = (pins[skill] = pins[skill] || []);
    def.forEach((d) => { if (!list.some((p) => sameEntry(p, d))) list.push(d); });
    pins.__init[skill] = 1; return true;
  }
  function restorePins(pins, skill) { pins.__init = pins.__init || {}; pins[skill] = defaultPins(skill); pins.__init[skill] = 1; }
  // Whether the search and the two switches hide a row. { text, isUp, craftable }, ui = { craftableOnly, upgrades }, q = the search words.
  function shouldHide(row, ui, q) {
    if (q && !matchQ(row.text, q)) return true;
    if (ui && ui.craftableOnly && !row.craftable) return true;
    if (ui && ui.upgrades === false && row.isUp) return true;
    return false;
  }
  const parseHeld = (text) => { const m = /Qty:\s*([\d,]+)/.exec(String(text || '')); return m ? parseInt(m[1].replace(/,/g, ''), 10) : null; };
  const parseNeed = (text) => { const m = /[×x]\s*([\d,]+)/.exec(String(text || '')); return m ? parseInt(m[1].replace(/,/g, ''), 10) : 1; };

  const loadJson = (key, dflt) => { try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return v && typeof v === 'object' ? v : dflt; } catch (e) { return dflt; } };
  const saveJson = (key, v) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) { /* storage blocked: the pins last until the page reloads */ } };
  const loadUi = () => Object.assign({ craftableOnly: false, upgrades: true }, loadJson(LS_UI, {}));
  let pins = loadJson(LS_PINS, {}), ui = loadUi();
  // one switch, read and written through storage
  function toggleUi(name) { const u = loadUi(); if (name === 'upgrades' || name === 'craftableOnly') { u[name] = !u[name]; saveJson(LS_UI, u); ui = u; } return u; }
  function refreshState() { pins = loadJson(LS_PINS, pins); ui = loadUi(); }
  if (typeof document === 'undefined') { window[NS] = { version: 1, loadUi, toggleUi, DEFAULT_BREW, defaultPins, seedPins, restorePins, shouldHide, GROUPS, groupOf, tierOf, isUpgradeId, matchQ, sizeFactor, widthClass, familyKey, pickBest, togglePin, setMode, parseHeld, parseNeed, teardown() {} }; return 'cc craft-compact (logic only)'; }

  // ------------------------------------------------------------------ the look
  const css = `
.modal-container{--ccc-k:1.2}
.cc-cc{--k:var(--ccc-k,1.2);--ccc-line:#232333;--ccc-go:#5fe06d}
/* ---- the layout of the window: sidebar + list ---- */
.cc-cc .proc-layout,.cc-cc .brew-layout{min-height:0}
.cc-cc .proc-main-layout{gap:0!important}
.cc-cc .proc-tier-sidebar{flex:0 0 calc(172px*var(--k))!important;width:calc(172px*var(--k))!important;min-width:0!important;padding:calc(6px*var(--k)) calc(6px*var(--k))!important;border-right:1px solid var(--ccc-line)!important;overflow:hidden!important;display:flex!important;flex-direction:column}
.cc-cc .proc-tier-sidebar-title{height:auto!important;padding:calc(2px*var(--k)) calc(6px*var(--k)) calc(4px*var(--k))!important;margin:0!important;font-size:calc(9.5px*var(--k))!important;letter-spacing:.12em;text-transform:uppercase;color:var(--cc-text-faint,#707086)!important;font-weight:700!important;background:none!important;border:0!important}
.cc-cc .proc-tier-sidebar-scroll{flex:1;overflow-y:auto!important;overflow-x:hidden!important;padding:0!important;gap:1px!important;display:flex;flex-direction:column;scrollbar-width:thin}
.cc-cc .proc-tier-row{display:grid!important;grid-template-columns:calc(22px*var(--k)) minmax(0,1fr) auto;align-items:center;gap:calc(5px*var(--k))!important;height:calc(27px*var(--k))!important;min-height:0!important;padding:0 calc(7px*var(--k)) 0 calc(4px*var(--k))!important;margin:0!important;border-radius:calc(6px*var(--k))!important;border:0!important;border-left:calc(2px*var(--k)) solid transparent!important;background:transparent!important;box-shadow:none!important;font-size:calc(11.5px*var(--k))!important;color:var(--cc-text-dim,#8f8fa4)}
.cc-cc .proc-tier-row.active{background:var(--cc-accent-bg,#2a2518)!important;border-left-color:var(--cc-accent,#ffd24a)!important;color:var(--cc-text,#dcdce8)}
.cc-cc .proc-tier-row:hover{background:var(--cc-bg-hover,#262636)!important}
.cc-cc .proc-tier-row.locked{opacity:.38}
.cc-cc .proc-tier-badge{display:none!important;font-size:calc(9.5px*var(--k))!important;font-weight:700!important;padding:0!important;min-width:0!important;width:auto!important;height:auto!important;background:none!important;border:0!important;color:var(--cc-text-faint,#707086)!important;line-height:1}
.cc-cc .proc-tier-mat-icon{width:calc(20px*var(--k))!important;height:calc(20px*var(--k))!important;min-width:0!important;padding:0!important;margin:0!important;background:none!important;border:0!important}
.cc-cc .proc-tier-mat-icon img{width:100%!important;height:100%!important;object-fit:contain;image-rendering:pixelated}
.cc-cc .proc-tier-mat-icon .inv-tier-label{display:none!important}
.cc-cc .proc-tier-info{display:block!important;min-width:0;width:auto!important;height:auto!important;line-height:1.1}
.cc-cc .proc-tier-mat-name{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:calc(11.5px*var(--k))!important}
.cc-cc .proc-tier-level{display:none!important}
.cc-cc .proc-tier-row.locked .proc-tier-level{display:block!important;font-size:calc(9px*var(--k))!important;color:var(--cc-text-faint,#707086)}
.cc-cc .proc-tier-bank-qty{font-size:calc(11px*var(--k))!important;font-variant-numeric:tabular-nums;color:var(--cc-text-dim,#8f8fa4)!important;min-width:0!important;width:auto!important;height:auto!important;padding:0!important}
/* ---- the toolbar (material, amount, our search and switches) ---- */
.cc-cc .proc-recipes-area{min-width:0!important;min-height:0}
.cc-cc .proc-recipes-header,.cc-cc .brew-recipes-header{display:flex!important;flex-wrap:wrap;align-items:center;gap:calc(6px*var(--k)) calc(10px*var(--k))!important;height:auto!important;min-height:0!important;padding:calc(6px*var(--k)) calc(10px*var(--k))!important;margin:0!important;border-bottom:1px solid var(--ccc-line)!important;background:none!important}
.cc-cc .proc-recipes-material-display{display:flex!important;align-items:center;gap:calc(6px*var(--k))!important;height:calc(28px*var(--k))!important;padding:0 calc(9px*var(--k)) 0 calc(5px*var(--k))!important;margin:0!important;border-radius:calc(7px*var(--k));background:var(--cc-bg-2,#161620)!important;border:1px solid var(--cc-border,#2e2e42)!important;min-width:0;width:auto!important;max-width:100%}
.cc-cc .proc-mat-slot{width:calc(20px*var(--k))!important;height:calc(20px*var(--k))!important;min-width:0!important;padding:0!important;margin:0!important;background:none!important;border:0!important}
.cc-cc .proc-mat-slot img{width:100%!important;height:100%!important;object-fit:contain;image-rendering:pixelated}
.cc-cc .proc-mat-slot .inv-tier-label{display:none!important}
.cc-cc .proc-mat-label,.cc-cc .proc-mat-bank{font-size:calc(12px*var(--k))!important;line-height:1.1!important;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;height:auto!important;width:auto!important;min-width:0}
.cc-cc .proc-mat-bank{color:var(--cc-text-dim,#8f8fa4)!important}
.cc-cc .proc-amount-control{display:flex!important;align-items:center;gap:calc(5px*var(--k))!important;height:calc(28px*var(--k))!important;width:auto!important;margin:0!important;padding:0!important;background:none!important;border:0!important}
.cc-cc .proc-amount-label{font-size:calc(12px*var(--k))!important;line-height:1!important;height:auto!important;width:auto!important;color:var(--cc-text-dim,#8f8fa4)!important}
.cc-cc .proc-amount-input{width:calc(48px*var(--k))!important;height:calc(26px*var(--k))!important;padding:0 calc(4px*var(--k))!important;font-size:calc(12px*var(--k))!important;border-radius:calc(6px*var(--k))!important;text-align:center;box-sizing:border-box}
.cc-cc .proc-amount-max-btn,.cc-cc .proc-amount-reset-btn{height:calc(24px*var(--k))!important;min-width:0!important;width:auto!important;padding:0 calc(8px*var(--k))!important;font-size:calc(11px*var(--k))!important;line-height:1!important;border-radius:calc(6px*var(--k))!important;margin:0!important}
.cc-cc .brew-style-filters{display:flex!important;flex-wrap:wrap;gap:calc(4px*var(--k))!important;height:auto!important;margin:0!important;padding:0!important;min-width:0}
.cc-cc .brew-style-tab{height:calc(26px*var(--k))!important;min-width:0!important;width:auto!important;padding:0 calc(10px*var(--k))!important;font-size:calc(12px*var(--k))!important;border-radius:99px!important;display:inline-flex!important;align-items:center;gap:calc(5px*var(--k));margin:0!important}
.cc-cc .brew-style-tab-name{font-size:calc(12px*var(--k))!important;height:auto!important;width:auto!important;line-height:1!important}
.cc-cc .brew-style-tab .style-dot{width:calc(8px*var(--k))!important;height:calc(8px*var(--k))!important}
.cc-tool{display:flex;align-items:center;flex-wrap:wrap;gap:calc(6px*var(--ccc-k,1.2));margin-left:auto;min-width:0}
.cc-tool input{width:calc(140px*var(--ccc-k,1.2));max-width:100%;height:calc(26px*var(--ccc-k,1.2));box-sizing:border-box;border-radius:calc(6px*var(--ccc-k,1.2));border:1px solid var(--cc-border,#2e2e42);background:var(--cc-bg,#10101a);color:var(--cc-text,#dcdce8);padding:0 calc(8px*var(--ccc-k,1.2));font:inherit;font-size:calc(12px*var(--ccc-k,1.2))}
.cc-tool button{display:inline-flex;align-items:center;height:calc(26px*var(--ccc-k,1.2));padding:0 calc(10px*var(--ccc-k,1.2));border-radius:99px;background:var(--cc-bg-2,#161620);border:1px solid var(--cc-border,#2e2e42);color:var(--cc-text-dim,#8f8fa4);font:inherit;font-size:calc(11.5px*var(--ccc-k,1.2));cursor:pointer;white-space:nowrap}
.cc-tool button.on{background:var(--cc-accent-bg,#2a2518);border-color:#6b5a2a;color:var(--cc-accent,#ffd24a)}
.cc-tool button:hover{color:var(--cc-text,#dcdce8)}
/* ---- the list: columns follow the free width ---- */
.cc-cc .proc-recipes-grid-scroll{flex:1;min-height:0;overflow-y:auto!important;overflow-x:hidden!important;padding:calc(7px*var(--k)) calc(9px*var(--k))!important;scrollbar-width:thin}
.cc-cc .proc-recipes-grid,.cc-cc .brew-recipes-scroll{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,calc(330px*var(--k))),1fr))!important;grid-auto-rows:min-content;gap:calc(4px*var(--k)) calc(8px*var(--k))!important;align-content:start;padding:0!important;margin:0!important;width:auto!important;height:auto!important}
.cc-cc .brew-recipes-scroll{flex:1;min-height:0;overflow-y:auto!important;overflow-x:hidden!important;padding:calc(7px*var(--k)) calc(9px*var(--k))!important;scrollbar-width:thin}
.cc-cc .brew-recipes-grid:not([style*="display: none"]){display:contents!important}
.cc-cc .brew-tier-divider{grid-column:1/-1}
.cc-cc .brew-tier-divider:not([style*="display: none"]){display:flex!important;align-items:center;gap:calc(8px*var(--k));height:calc(22px*var(--k))!important;margin:calc(4px*var(--k)) 0 0!important;padding:0!important}
.cc-cc .brew-tier-level{font-size:calc(10.5px*var(--k))!important;font-weight:700!important;letter-spacing:.06em;padding:0 calc(7px*var(--k))!important;height:calc(17px*var(--k))!important;line-height:calc(17px*var(--k))!important;border-radius:99px;width:auto!important;min-width:0!important}
.cc-cc .brew-tier-line{flex:1}
/* ---- one row per recipe ---- */
.cc-cc .proc-recipe-card:not([style*="display: none"]),.cc-cc .brew-recipe-card:not([style*="display: none"]){display:grid!important}
.cc-cc .proc-recipe-card,.cc-cc .brew-recipe-card{grid-template-columns:calc(32px*var(--k)) minmax(0,1fr) auto auto auto;align-items:center;gap:calc(7px*var(--k))!important;height:calc(40px*var(--k))!important;min-height:0!important;width:auto!important;margin:0!important;padding:0 calc(5px*var(--k)) 0 calc(4px*var(--k))!important;border-radius:calc(8px*var(--k))!important;background:var(--cc-bg-2,#161620)!important;border:1px solid var(--ccc-line)!important;box-shadow:none!important;position:relative;font-size:calc(12px*var(--k))!important;line-height:1.2!important;transform:none!important;overflow:visible!important}
.cc-cc .proc-recipe-card:hover,.cc-cc .brew-recipe-card:hover{background:var(--cc-bg-hover,#262636)!important}
.cc-cc .proc-recipe-card.craftable,.cc-cc .brew-recipe-card.brewable{border-color:rgba(95,224,109,.38)!important}
.cc-cc .proc-recipe-card:not(.craftable),.cc-cc .brew-recipe-card:not(.brewable){opacity:.78}
.cc-cc .brew-recipe-card.locked{opacity:.45}
.cc-cc .proc-recipe-card[data-cc-up]{background:transparent!important;border-color:#1c1c2a!important;opacity:.7}
.cc-cc .proc-recipe-card[data-cc-up]:hover{opacity:1;background:var(--cc-bg-hover,#262636)!important}
.cc-cc .proc-recipe-info-btn{position:absolute!important;right:calc(2px*var(--k));top:calc(1px*var(--k));width:calc(12px*var(--k))!important;height:calc(12px*var(--k))!important;min-width:0!important;font-size:calc(8px*var(--k))!important;line-height:calc(12px*var(--k))!important;opacity:.35;z-index:2;padding:0!important}
.cc-cc .proc-recipe-info-btn:hover{opacity:1}
.cc-cc .proc-recipe-card-top,.cc-cc .brew-card-top{display:contents!important}
.cc-cc .proc-recipe-card-top>.inv-slot,.cc-cc .brew-card-top>.inv-slot{width:calc(30px*var(--k))!important;height:calc(30px*var(--k))!important;min-width:0!important;padding:0!important;margin:0!important;border-radius:calc(8px*var(--k))!important;background:var(--cc-bg,#10101a)!important;border:calc(1.5px*var(--k)) solid var(--ccc-go)!important;position:relative;display:grid!important;place-items:center;box-sizing:border-box}
.cc-cc .proc-recipe-card:not(.craftable) .proc-recipe-card-top>.inv-slot,.cc-cc .brew-recipe-card:not(.brewable) .brew-card-top>.inv-slot{border-color:#4a4a62!important}
.cc-cc .proc-recipe-card[data-cc-up] .proc-recipe-card-top>.inv-slot{border-style:dashed!important}
.cc-cc .proc-recipe-card-top>.inv-slot>img,.cc-cc .brew-card-top>.inv-slot>img{width:calc(21px*var(--k))!important;height:calc(21px*var(--k))!important;object-fit:contain;image-rendering:pixelated}
.cc-cc .proc-recipe-card-top>.inv-slot .inv-tier-label,.cc-cc .brew-card-top>.inv-slot .inv-label,.cc-cc .brew-card-top>.inv-slot .inv-tier-label{position:absolute!important;left:calc(-2px*var(--k))!important;bottom:calc(-3px*var(--k))!important;top:auto!important;right:auto!important;padding:0 calc(3px*var(--k))!important;border-radius:calc(4px*var(--k)) 0 calc(6px*var(--k)) calc(6px*var(--k))!important;background:rgba(10,10,18,.95)!important;font-size:calc(8.5px*var(--k))!important;font-weight:700!important;line-height:1.35!important;color:var(--cc-text-dim,#8f8fa4)!important;width:auto!important;height:auto!important}
.cc-cc .proc-recipe-item-info,.cc-cc .brew-card-info{display:flex!important;flex-direction:column;gap:1px;min-width:0;width:auto!important;height:auto!important;padding:0!important;margin:0!important}
.cc-cc .proc-recipe-item-name,.cc-cc .brew-card-name{font-size:calc(12.5px*var(--k))!important;font-weight:600!important;line-height:1.15!important;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;height:auto!important;display:block}
.cc-cc .proc-recipe-slot-label,.cc-cc .brew-card-sub{font-size:calc(10px*var(--k))!important;line-height:1.1!important;color:var(--cc-text-faint,#707086)!important;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;height:auto!important;display:block}
.cc-cc .proc-recipe-card[data-cc-up] .proc-recipe-slot-label::after{content:' \\00b7  upgrade'}
.cc-cc .proc-recipe-details,.cc-cc .brew-card-details,.cc-cc .proc-recipe-detail-row,.cc-cc .brew-detail-row{overflow:visible!important}
.cc-cc .proc-recipe-details,.cc-cc .brew-card-details{display:flex!important;flex-direction:row!important;align-items:center;justify-content:flex-end;gap:calc(8px*var(--k))!important;min-width:0;width:auto!important;height:auto!important;padding:0!important;margin:0!important;white-space:nowrap}
.cc-cc .proc-recipe-detail-row,.cc-cc .brew-detail-row{display:flex!important;align-items:center;gap:calc(3px*var(--k))!important;width:auto!important;height:auto!important;padding:0!important;margin:0!important;min-width:0}
.cc-cc .proc-recipe-detail-row:last-child,.cc-cc .brew-detail-row:last-child{margin-left:auto}
.cc-cc .proc-cost-slot,.cc-cc .brew-cost-slot{flex:none;width:calc(20px*var(--k))!important;height:calc(20px*var(--k))!important;min-width:0!important;padding:0!important;margin:0!important;background:none!important;border:0!important;box-shadow:none!important;position:relative}
.cc-cc .proc-cost-slot img,.cc-cc .brew-cost-slot img{width:100%!important;height:100%!important;object-fit:contain;image-rendering:pixelated}
.cc-cc .proc-cost-slot .inv-tier-label,.cc-cc .proc-cost-slot .inv-label,.cc-cc .brew-cost-slot .inv-tier-label,.cc-cc .brew-cost-slot .inv-label{display:none!important}
.cc-cc .proc-cost-plus{font-size:calc(11px*var(--k))!important;width:auto!important;height:auto!important;padding:0 1px!important;color:var(--cc-text-faint,#707086)!important;display:none!important}
.cc-cc .proc-detail-value{overflow:visible!important;white-space:nowrap;font-size:calc(11.5px*var(--k))!important;line-height:1!important;width:auto!important;height:auto!important;font-variant-numeric:tabular-nums;color:var(--cc-text,#dcdce8)!important}
.cc-cc [data-cc-short] .proc-detail-value{color:var(--cc-bad,#ff8a5c)!important}
.cc-cc .proc-recipe-card[data-cc-up] .proc-cost-slot{width:calc(17px*var(--k))!important;height:calc(17px*var(--k))!important}
.cc-cc .proc-recipe-card[data-cc-up] .proc-cost-slot+.proc-cost-slot{margin-left:calc(-6px*var(--k))!important}
.cc-cc .proc-detail-xp,.cc-cc .brew-detail-xp{font-size:calc(11.5px*var(--k))!important;line-height:1!important;font-weight:700!important;color:var(--cc-info,#4aa8ff)!important;font-variant-numeric:tabular-nums;min-width:calc(46px*var(--k));text-align:right;width:auto!important;height:auto!important;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cc-cc .proc-recipe-card[data-cc-up] .proc-detail-xp{color:var(--cc-text-faint,#707086)!important;font-weight:600!important}
.cc-cc .proc-craft-btn,.cc-cc .brew-btn{height:calc(24px*var(--k))!important;min-width:calc(46px*var(--k))!important;width:auto!important;margin:0!important;padding:0 calc(9px*var(--k))!important;border-radius:calc(6px*var(--k))!important;font-size:calc(11px*var(--k))!important;font-weight:700!important;line-height:1!important;display:inline-flex!important;align-items:center;justify-content:center;gap:calc(3px*var(--k));box-sizing:border-box;position:static!important}
.cc-cc .proc-craft-btn span,.cc-cc .brew-btn span{font-size:calc(11px*var(--k))!important;height:auto!important;width:auto!important;line-height:1!important}
.cc-cc .proc-craft-btn img,.cc-cc .brew-btn img{width:calc(11px*var(--k))!important;height:calc(11px*var(--k))!important}
/* ---- pins ---- */
.cc-pinbtn{width:calc(18px*var(--ccc-k,1.2));height:calc(18px*var(--ccc-k,1.2));padding:0;margin:0;display:inline-grid;place-items:center;border:0;background:none;color:var(--cc-text-faint,#707086);font-size:calc(14px*var(--ccc-k,1.2));line-height:1;cursor:pointer;opacity:.45;border-radius:4px}
.cc-pinbtn:hover{opacity:1;color:var(--cc-accent,#ffd24a)}
.cc-pinbtn.on{opacity:1;color:var(--cc-accent,#ffd24a)}
.cc-pinmode{position:absolute;top:calc(-8px*var(--ccc-k,1.2));right:calc(34px*var(--ccc-k,1.2));z-index:3;height:calc(18px*var(--ccc-k,1.2));padding:0 calc(6px*var(--ccc-k,1.2));margin:0;border:1px solid rgba(255,210,74,.45);border-radius:99px;background:var(--cc-accent-bg,#2a2518);color:var(--cc-accent,#ffd24a);font:inherit;font-size:calc(9.5px*var(--ccc-k,1.2));line-height:1;cursor:pointer;white-space:nowrap}
.cc-cc [data-cc-pinned]{display:grid!important;box-shadow:inset 3px 0 0 var(--cc-accent,#ffd24a)!important;border-color:rgba(255,210,74,.5)!important;opacity:1!important}
.cc-cc [data-cc-flash]{outline:2px solid var(--cc-accent,#ffd24a)!important;outline-offset:1px;transition:outline-color .3s}
.cc-cc .cc-pinph{--k:var(--ccc-k,1.2);display:grid;grid-template-columns:calc(32px*var(--k)) minmax(0,1fr) auto;align-items:center;gap:calc(7px*var(--k));height:calc(40px*var(--k));padding:0 calc(10px*var(--k)) 0 calc(4px*var(--k));border-radius:calc(8px*var(--k));background:transparent;border:1px dashed #2f2f42;color:var(--cc-text-faint,#707086);font-size:calc(11.5px*var(--k));cursor:pointer;opacity:.75}
.cc-cc .cc-pinph:hover{opacity:1;border-color:rgba(255,210,74,.5)}
.cc-cc .cc-pinph .cg-tile{width:calc(30px*var(--k));height:calc(30px*var(--k));display:grid;place-items:center;border-radius:calc(8px*var(--k));border:calc(1.5px*var(--k)) dashed #3a3a4c;box-sizing:border-box}
.cc-cc .cc-pinph .cg-tile img{width:calc(20px*var(--k));height:calc(20px*var(--k));object-fit:contain;image-rendering:pixelated;opacity:.6}
.cc-cc .cc-pinph .cg-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cc-cc .cc-pinph .cg-lbl{font-size:calc(10px*var(--k));letter-spacing:.06em;text-transform:uppercase;color:var(--cc-accent,#ffd24a);opacity:.8;white-space:nowrap}
.cc-pinhead{order:-2000;grid-column:1/-1;font-size:calc(9.5px*var(--ccc-k,1.2));font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:var(--cc-accent,#ffd24a);padding:calc(1px*var(--ccc-k,1.2)) calc(4px*var(--ccc-k,1.2))}
.cc-cc .proc-recipe-card[data-cc-hide],.cc-cc .brew-recipe-card[data-cc-hide]{display:none!important}
.cc-grphead{grid-column:1/-1;display:flex;align-items:center;gap:calc(8px*var(--ccc-k,1.2));margin:calc(7px*var(--ccc-k,1.2)) 0 calc(1px*var(--ccc-k,1.2));font-size:calc(9.5px*var(--ccc-k,1.2));font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:var(--cc-text-faint,#707086)}
.cc-grphead[data-g="5"]{opacity:.75}
.cc-grphead::after{content:'';flex:1;height:1px;background:var(--ccc-line,#232333)}
.cc-grphead i{font-style:normal;font-weight:600;letter-spacing:0;opacity:.8}
/* ---- the header and the XP bar of a crafting window ---- */
.cc-on .modal-header{flex-wrap:wrap!important;gap:calc(4px*var(--ccc-k,1.2)) calc(10px*var(--ccc-k,1.2))!important;padding-top:calc(5px*var(--ccc-k,1.2))!important;padding-bottom:calc(5px*var(--ccc-k,1.2))!important;min-height:0!important;height:auto!important}
.cc-on .modal-header .header-icon{width:calc(30px*var(--ccc-k,1.2))!important;height:calc(30px*var(--ccc-k,1.2))!important}
.cc-on .modal-header .header-name{font-size:calc(15px*var(--ccc-k,1.2))!important;line-height:1.15!important}
.cc-on .modal-header .header-stats{font-size:calc(11.5px*var(--ccc-k,1.2))!important;line-height:1.2!important}
.cc-on .header-xp-bar{height:calc(14px*var(--ccc-k,1.2))!important;min-height:0!important}
.cc-on .header-xp-bar .header-xp-bar-label,.cc-on .cc-pot-lbl{font-size:calc(10.5px*var(--ccc-k,1.2))!important}
.cc-on .cc-pot-row{padding:calc(3px*var(--ccc-k,1.2)) calc(12px*var(--ccc-k,1.2)) calc(3px*var(--ccc-k,1.2))!important;font-size:calc(11px*var(--ccc-k,1.2))!important}
.cc-on .cc-pot-chip{height:calc(16px*var(--ccc-k,1.2))!important;font-size:calc(10px*var(--ccc-k,1.2))!important;min-width:0!important}
/* ---- narrow windows (the class is set from the window width in design units) ---- */
.cc-cc[data-cc-w=s] .proc-tier-sidebar,.cc-cc[data-cc-w=xs] .proc-tier-sidebar{flex-basis:calc(52px*var(--k))!important;width:calc(52px*var(--k))!important}
.cc-cc[data-cc-w=s] .proc-tier-sidebar-title,.cc-cc[data-cc-w=xs] .proc-tier-sidebar-title,.cc-cc[data-cc-w=s] .proc-tier-info,.cc-cc[data-cc-w=xs] .proc-tier-info{display:none!important}
.cc-cc[data-cc-w=s] .proc-tier-row,.cc-cc[data-cc-w=xs] .proc-tier-row{grid-template-columns:1fr!important;justify-items:center;height:calc(38px*var(--k))!important;padding:0!important;gap:0!important}
.cc-cc[data-cc-w=s] .proc-tier-badge,.cc-cc[data-cc-w=xs] .proc-tier-badge{display:none!important}
.cc-cc[data-cc-w=s] .proc-tier-bank-qty,.cc-cc[data-cc-w=xs] .proc-tier-bank-qty{font-size:calc(9px*var(--k))!important}
.cc-cc[data-cc-w=s] .proc-mat-bank,.cc-cc[data-cc-w=xs] .proc-mat-bank,.cc-cc[data-cc-w=xs] .proc-amount-label{display:none!important}
.cc-cc[data-cc-w=xs] .proc-recipe-slot-label,.cc-cc[data-cc-w=xs] .brew-card-sub{display:none!important}
.cc-cc[data-cc-w=xs] .proc-recipe-card,.cc-cc[data-cc-w=xs] .brew-recipe-card{grid-template-columns:calc(30px*var(--k)) minmax(0,1fr) auto auto}
.cc-cc[data-cc-w=xs] .cc-pinph .cg-lbl{display:none}
.cc-cc[data-cc-w=xs] .proc-recipe-detail-row:not(:last-child),.cc-cc[data-cc-w=xs] .brew-detail-row:not(:last-child){display:none!important}
.cc-cc[data-cc-w=s] .cc-tool,.cc-cc[data-cc-w=xs] .cc-tool{margin-left:0;width:100%}
.cc-cc[data-cc-w=s] .cc-tool input,.cc-cc[data-cc-w=xs] .cc-tool input{flex:1;width:auto}
@media (prefers-reduced-motion:reduce){.cc-cc *{transition:none!important;animation:none!important}}
`;
  const style = document.createElement('style');
  style.id = 'cc-craftcompact-style';
  style.textContent = css;
  document.head.appendChild(style);

  // ------------------------------------------------------------------ marking
  const $$ = (root, sel) => Array.from(root.querySelectorAll(sel));
  const q = (root, sel) => root.querySelector(sel);
  const textOf = (e) => (e ? (e.textContent || '').trim() : '');
  let timer = 0, mo = null, ro = null, lastSig = '';
  const watched = new Set();

  function cardParts(skill) { return skill === 'brew' ? { card: '.brew-recipe-card', name: '.brew-card-name', sub: '.brew-card-sub', btn: '.brew-btn', host: '.brew-recipes-scroll', head: '.brew-recipes-header', craftable: 'brewable', cost: '.brew-cost-slot' } : { card: '.proc-recipe-card', name: '.proc-recipe-item-name', sub: '.proc-recipe-slot-label', btn: '.proc-craft-btn', host: '.proc-recipes-grid', head: '.proc-recipes-header', craftable: 'craftable', cost: '.proc-cost-slot' }; }
  const firstCostImg = (c, P) => { const im = q(c, P.cost + ' img'); return im ? String(im.getAttribute('src') || '').split('/').pop() : ''; };
  function itemKey(skill, c, P) { return skill + ':' + (c.getAttribute('data-item-id') || textOf(q(c, P.name))) + (skill === 'brew' ? '|' + firstCostImg(c, P) : ''); }

  // Which cost row is short of materials: held (from the slot's tooltip "Qty: N") against the amount in the row (x8, default 1).
  function markShort(c, P) {
    $$(c, skillRows(P)).forEach((row) => {
      const slots = $$(row, P.cost); if (!slots.length) return;
      const need = parseNeed(textOf(q(row, '.proc-detail-value')));
      let short = false;
      slots.forEach((s) => { const held = parseHeld(textOf(q(s, '.tt-qty-line'))); if (held != null && held < need) short = true; });
      if (short) row.setAttribute('data-cc-short', '1'); else row.removeAttribute('data-cc-short');
    });
  }
  const skillRows = (P) => (P.card === '.brew-recipe-card' ? '.brew-detail-row' : '.proc-recipe-detail-row');

  function ensureTool(tab, skill, P) {
    const head = q(tab, P.head); if (!head) return;
    let tool = q(head, '.cc-tool');
    if (!tool) {
      tool = document.createElement('div'); tool.className = 'cc-tool';
      const inp = document.createElement('input'); inp.type = 'search'; inp.placeholder = 'Search…'; inp.setAttribute('aria-label', 'Search recipes'); inp.maxLength = 40;
      ['keydown', 'keyup', 'keypress'].forEach((t) => inp.addEventListener(t, (e) => e.stopPropagation()));
      inp.addEventListener('input', () => { tab.dataset.ccQ = inp.value; schedule(); });
      const b1 = document.createElement('button'); b1.type = 'button'; b1.className = 'cc-t-craftable'; b1.textContent = 'Craftable only'; b1.title = 'Hide recipes you cannot make right now (pinned ones stay). Display only.';
      b1.addEventListener('click', () => { toggleUi('craftableOnly'); schedule(true); });
      tool.append(inp, b1);
      if (skill === 'brew') {
        const b3 = document.createElement('button'); b3.type = 'button'; b3.className = 'cc-t-restore'; b3.textContent = 'Restore default pins'; b3.title = 'Pin every potion type again (each shows its highest tier). Display only.';
        b3.addEventListener('click', onRestore); tool.appendChild(b3);
      } else {
        const b2 = document.createElement('button'); b2.type = 'button'; b2.className = 'cc-t-upgrades'; b2.textContent = 'Upgrades'; b2.title = 'Show the Feeble to Ancient upgrade steps of weapons and gear. Display only.';
        b2.addEventListener('click', () => { toggleUi('upgrades'); schedule(true); });
        tool.appendChild(b2);
      }
      head.appendChild(tool);
      inp.value = tab.dataset.ccQ || '';
    }
    const c1 = q(tool, '.cc-t-craftable'); if (c1) c1.classList.toggle('on', !!ui.craftableOnly);
    const c2 = q(tool, '.cc-t-upgrades'); if (c2) c2.classList.toggle('on', !!ui.upgrades);
  }

  // ---- what a recipe row is, read from the game's own row (nothing here changes it) ----
  const cardIcon = (c, P) => q(c, (P.card === '.brew-recipe-card' ? '.brew-card-top' : '.proc-recipe-card-top') + ' .inv-slot img');
  const cardTierLabel = (c, P) => textOf(q(c, (P.card === '.brew-recipe-card' ? '.brew-card-top' : '.proc-recipe-card-top') + ' .inv-slot .inv-tier-label, ' + (P.card === '.brew-recipe-card' ? '.brew-card-top' : '.proc-recipe-card-top') + ' .inv-slot .inv-label'));
  const findCard = (tab, P, key, skill) => $$(tab, P.card).find((c) => itemKey(skill, c, P) === key) || null;
  // "shown" = the game shows it (it hides other tiers / other potion styles with an inline display:none) and none of our switches hide it
  const isShown = (c) => c && c.style.display !== 'none' && !c.hasAttribute('data-cc-hide');

  function processTab(tab, skill) {
    const P = cardParts(skill);
    const cards = $$(tab, P.card);
    if (!cards.length || !q(tab, P.host)) { unmarkTab(tab); return false; }       // the game's markup is not what we know: leave the window alone
    refreshState();
    tab.classList.add('cc-cc');
    ensureTool(tab, skill, P);
    if (seedPins(pins, skill)) saveJson(LS_PINS, pins);
    const list = (pins[skill] = pins[skill] || []);
    // brew: family of every card (Life soups by order within the tier), and the chosen card of every pinned family
    const fam = new Map(), ord = {};
    const info = cards.map((c, i) => {
      const sub = textOf(q(c, P.sub)), tier = tierOf(textOf(q(c, P.name)));
      let ordinal = 0;
      if (skill === 'brew' && normQ(sub) === 'life') { const k = tier; ord[k] = (ord[k] || 0); ordinal = ord[k]++; }
      const fk = skill === 'brew' ? familyKey(sub, ordinal) : '';
      if (fk) { if (!fam.has(fk)) fam.set(fk, []); fam.get(fk).push({ c, tier, brewable: c.classList.contains('brewable'), locked: c.classList.contains('locked') }); }
      return { c, sub, tier, fk, ordinal, i };
    });
    const chosen = new Map();
    list.forEach((p) => { if (p.k === 'fam' && fam.has(p.fam)) { const arr = fam.get(p.fam), pick = pickBest(arr); if (pick) chosen.set(p.fam, { card: arr[pick.index].c, short: pick.short }); } });
    const q0 = normQ(tab.dataset.ccQ), host = q(tab, P.host);
    let pinned = 0;
    // every row gets its marks and its CSS order whether it is shown right now or not, so a row the game shows later (another tier) is already in place on its first frame
    info.forEach((o) => {
      const c = o.c, key = itemKey(skill, c, P);
      const isUp = skill !== 'brew' && (isUpgradeId(c.getAttribute('data-item-id')) || $$(c, P.cost + ' img').some((im) => /_gem\.png/.test(im.getAttribute('src') || '')));
      if (isUp) c.setAttribute('data-cc-up', '1'); else c.removeAttribute('data-cc-up');
      markShort(c, P);
      o.key = key; o.isUp = isUp;
      c.removeAttribute('data-cc-pin');   // marks of an older version of this module
      // pin state
      let idx = -1, mode = '';
      list.forEach((p, k) => {
        if (p.k === 'item' && p.id === key) { idx = k; mode = 'fixed'; }
        else if (p.k === 'fam' && o.fk === p.fam && chosen.get(p.fam) && chosen.get(p.fam).card === c) { idx = k; mode = 'auto'; }
      });
      o.idx = idx;
      // the game's own filter (inline display:none) decides whether this row belongs to what is shown now; read it BEFORE the row is pinned (a pinned row is shown by CSS)
      o.natural = c.style.display !== 'none';
      if (idx >= 0) { c.setAttribute('data-cc-pinned', mode); c.style.order = String(-1000 + idx); pinned++; }
      else { c.removeAttribute('data-cc-pinned'); }
      // star (our own button; it only changes our pins)
      let star = q(c, ':scope > .cc-pinbtn');
      if (!star) { star = document.createElement('button'); star.type = 'button'; star.className = 'cc-pinbtn'; star.addEventListener('click', onStar); c.appendChild(star); }
      const famPinned = skill === 'brew' && list.some((p) => p.k === 'fam' && p.fam === o.fk);
      const on = idx >= 0 || famPinned;
      star.classList.toggle('on', on);
      const ch = on ? '★' : '☆'; if (star.textContent !== ch) star.textContent = ch;
      star.title = idx >= 0 ? 'Unpin' : famPinned ? 'This potion type is pinned (its highest tier is in the Pinned section). Click to unpin it.' : skill === 'brew' ? 'Pin this potion type: the Pinned section shows the highest tier you can brew' : 'Pin this recipe: it is also shown in the Pinned section at the top';
      star.dataset.ccKey = key; star.dataset.ccFam = o.fk || '';
      // Auto / Fixed chip on the pinned potion (our button; it only changes our pins)
      let chip = q(c, ':scope > .cc-pinmode');
      if (skill === 'brew' && idx >= 0) {
        if (!chip) { chip = document.createElement('button'); chip.type = 'button'; chip.className = 'cc-pinmode'; chip.addEventListener('click', onMode); c.appendChild(chip); }
        const txt = mode === 'auto' ? 'Auto tier' : 'Fixed'; if (chip.textContent !== txt) chip.textContent = txt;
        chip.title = mode === 'auto' ? 'Follows the highest tier you can brew. Click to keep exactly this potion instead.' : 'Always this exact potion. Click to follow the highest tier you can brew instead.';
        chip.dataset.ccKey = key; chip.dataset.ccFam = o.fk || '';
      } else if (chip) chip.remove();
      // search / switches: a pinned row is always shown, its place in the list follows the switches
      o.hide = shouldHide({ text: textOf(q(c, P.name)) + ' ' + textOf(q(c, P.sub)), isUp, craftable: c.classList.contains(P.craftable) }, ui, q0);
      if (o.hide && idx < 0) c.setAttribute('data-cc-hide', '1'); else c.removeAttribute('data-cc-hide');
      // the natural order inside the window: slot groups, upgrade steps last (the same order whichever tier is shown)
      if (skill !== 'brew') { o.g = groupOf(o.sub, isUp); o.nat = o.g * 10000 + 1 + o.i; if (idx < 0) c.style.order = String(o.nat); }
      else if (idx < 0 && c.style.order) c.style.order = '';
    });
    renderGhosts(tab, skill, P, info);
    if (skill !== 'brew') applyGroups(host, info.filter((o) => o.idx < 0 ? isShown(o.c) : (o.natural && !o.hide)));
    else $$(host, ':scope > .cc-grphead').forEach((e) => e.remove());
    // the "Pinned" label (ours), first in the list
    let head = q(host, ':scope > .cc-pinhead');
    if (pinned) { if (!head) { head = document.createElement('div'); head.className = 'cc-pinhead'; head.textContent = 'Pinned'; host.insertBefore(head, host.firstChild); } }
    else if (head) head.remove();
    return true;
  }

  // Small headings inside the tier that is shown: Armor / Offhand / Weapons / Ammo / Other, and the upgrade steps in a section of their own at the bottom.
  function applyGroups(host, vis) {
    const per = {};
    vis.forEach((o) => { per[o.g] = (per[o.g] || 0) + 1; });
    $$(host, ':scope > .cc-grphead').forEach((e) => { if (!per[+e.dataset.g]) e.remove(); });
    Object.keys(per).forEach((k) => {
      const g = +k;
      let h = q(host, ':scope > .cc-grphead[data-g="' + g + '"]');
      if (!h) { h = document.createElement('div'); h.className = 'cc-grphead'; h.dataset.g = String(g); host.appendChild(h); }
      const ord = String(g * 10000); if (h.style.order !== ord) h.style.order = ord;
      const txt = GROUPS[g] + '  ' + per[g];
      if (h.dataset.t !== txt) { h.dataset.t = txt; h.textContent = GROUPS[g]; const n = document.createElement('i'); n.textContent = String(per[g]); h.appendChild(n); }
    });
  }

  // ---- pinned rows are the game's REAL rows, moved to the Pinned section with CSS only (order). Nothing is cloned and nothing is forwarded: the player presses the game's own button there.
  // At the row's normal place in the list a slim placeholder stays (our own element, icon + name + "pinned above"); clicking it scrolls to the pinned row and outlines it.
  function renderGhosts(tab, skill, P, info) {
    const want = new Map();
    info.forEach((o) => { if (o.idx >= 0 && o.natural && !o.hide) want.set(o.key, o); });
    $$(tab, '.cc-pinph').forEach((g) => {
      const o = want.get(g.dataset.ccFor), n = g.nextElementSibling;
      if (!o || n !== o.c) g.remove();
    });
    const have = new Set($$(tab, '.cc-pinph').map((g) => g.dataset.ccFor));
    want.forEach((o, key) => {
      if (have.has(key)) return;
      const c = o.c, P2 = P, g = document.createElement('div'); g.className = 'cc-pinph'; g.dataset.ccFor = key;
      const tile = document.createElement('div'); tile.className = 'cg-tile';
      const ic = cardIcon(c, P2); if (ic) { const im = document.createElement('img'); im.src = ic.getAttribute('src') || ''; im.alt = ''; tile.appendChild(im); }
      const nm = document.createElement('span'); nm.className = 'cg-name'; nm.textContent = textOf(q(c, P2.name)) || key;
      const lb = document.createElement('span'); lb.className = 'cg-lbl'; lb.textContent = 'pinned above';
      g.title = 'This recipe is pinned: the row you can use is in the Pinned section at the top. Click to go there.';
      g.append(tile, nm, lb);
      g.addEventListener('click', onGhost);
      c.parentNode.insertBefore(g, c);
    });
    // the placeholder keeps the place of the row: the same CSS order the row would have had
    $$(tab, '.cc-pinph').forEach((g) => { const o = want.get(g.dataset.ccFor); if (!o) return; const ord = skill === 'brew' ? '' : String(o.nat); if (g.style.order !== ord) g.style.order = ord; });
  }
  function onGhost(e) {
    e.stopPropagation();
    const g = e.currentTarget, tab = g.closest('[id^="tab-"]'), skill = tab && TABS[tab.id]; if (!skill) return;
    const P = cardParts(skill), c = findCard(tab, P, g.dataset.ccFor, skill); if (!c) return;
    try { c.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (er) { /* old engine */ }
    c.setAttribute('data-cc-flash', '1'); setTimeout(() => { try { c.removeAttribute('data-cc-flash'); } catch (er) { /* gone */ } }, 1600);
  }

  function onStar(e) {
    e.stopPropagation(); e.preventDefault();
    const b = e.currentTarget, tab = b.closest('[id^="tab-"]'), skill = tab && TABS[tab.id]; if (!skill) return;
    refreshState(); seedPins(pins, skill);
    const list = (pins[skill] = pins[skill] || []);
    if (skill === 'brew') {
      const fam = b.dataset.ccFam, key = b.dataset.ccKey;
      const i = list.findIndex((p) => (p.k === 'fam' && p.fam === fam) || (p.k === 'item' && p.id === key));
      if (i >= 0) list.splice(i, 1); else list.push({ k: 'fam', fam });   // an unpin stays unpinned: the defaults are seeded only once
    } else togglePin(pins, skill, { k: 'item', id: b.dataset.ccKey });
    saveJson(LS_PINS, pins); schedule(true);
  }
  function onMode(e) {
    e.stopPropagation(); e.preventDefault();
    const b = e.currentTarget, tab = b.closest('[id^="tab-"]'), skill = tab && TABS[tab.id]; if (!skill) return;
    refreshState();
    const fam = b.dataset.ccFam, key = b.dataset.ccKey, list = pins[skill] || [];
    const isFam = list.some((p) => p.k === 'fam' && p.fam === fam);
    if (isFam) setMode(pins, skill, { k: 'fam', fam }, { k: 'item', id: key });
    else setMode(pins, skill, { k: 'item', id: key }, { k: 'fam', fam });
    saveJson(LS_PINS, pins); schedule(true);
  }
  function onRestore(e) {
    e.stopPropagation(); e.preventDefault();
    refreshState(); restorePins(pins, 'brew'); saveJson(LS_PINS, pins); schedule(true);
  }

  function unmarkTab(tab) {
    tab.classList.remove('cc-cc'); tab.removeAttribute('data-cc-w');
    $$(tab, '[data-cc-up],[data-cc-pinned],[data-cc-pin],[data-cc-hide],[data-cc-short],[data-cc-flash]').forEach((e) => { ['data-cc-up', 'data-cc-pinned', 'data-cc-pin', 'data-cc-hide', 'data-cc-short', 'data-cc-flash'].forEach((a) => e.removeAttribute(a)); });
    $$(tab, '.proc-recipe-card,.brew-recipe-card').forEach((e) => { if (e.style && e.style.order) e.style.order = ''; });
    $$(tab, '.cc-pinbtn,.cc-pinmode,.cc-pinhead,.cc-tool,.cc-grphead,.cc-pinph').forEach((e) => e.remove());
  }

  // ------------------------------------------------------------------ size of everything follows the window
  function sizeTabs() {
    const mc = document.querySelector('.modal-container'); if (!mc) return;
    const w = mc.offsetWidth || mc.clientWidth;   // layout width: when the game scales its whole UI (transform) the CSS pixels stay the same, so the factor must not count that scale twice
    const k = sizeFactor(w);
    mc.style.setProperty('--ccc-k', String(Math.round(k * 1000) / 1000));
    // the width the lists really have decides the narrow classes
    Object.keys(TABS).forEach((id) => {
      const tab = document.getElementById(id); if (!tab || !tab.classList.contains('cc-cc')) return;
      const lw = tab.offsetWidth || w;
      tab.setAttribute('data-cc-w', widthClass(lw, k));
    });
  }

  const diag = { ticks: 0, scheduled: 0, lastTick: 0 };
  function tick() {
    timer = 0; diag.ticks++; diag.lastTick = Date.now();
    if (!on()) { teardownMarks(); return; }
    const ov = document.querySelector('.modal-overlay');
    const shown = ov && getComputedStyle(ov).display !== 'none';
    const main = document.querySelector('.modal-main');
    let anyOn = false;
    if (shown) Object.keys(TABS).forEach((id) => {
      const tab = document.getElementById(id); if (!tab) return;
      const active = tab.classList.contains('active');
      if (!active) return;
      try { if (processTab(tab, TABS[id])) anyOn = true; } catch (e) { window.__ccCcErr = String(e && e.stack || e).slice(0, 400); unmarkTab(tab); }
    });
    if (main) main.classList.toggle('cc-on', anyOn);
    const mc = document.querySelector('.modal-container'); if (mc) mc.classList.toggle('cc-on', anyOn);
    if (anyOn) { sizeTabs(); watchModal(); }
  }
  // The game's change and our marks happen in the same task: the observer callback runs before the next paint, so no frame is drawn with unmarked rows.
  let syncing = false, lastSync = 0, syncQueued = false;
  function sync() {
    if (syncing) return;
    const t = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    if (t - lastSync < 40) { if (!syncQueued) { syncQueued = true; requestAnimationFrame(() => { syncQueued = false; sync(); }); } return; }
    lastSync = t; syncing = true;
    try { tick(); } catch (e) { /* the interval tries again */ }
    try { if (mo) mo.takeRecords(); } catch (e) { /* none */ }   // what we just changed ourselves is not news
    syncing = false;
  }
  function schedule(now) { diag.scheduled++; if (timer) { if (!now) return; clearTimeout(timer); } timer = setTimeout(tick, now ? 0 : 90); }

  // watch the modal for the game rebuilding rows, and the container for resizing
  function watchModal() {
    const body = document.querySelector('.modal-container'); if (!body) return;
    if (watched.has(body)) return;
    watched.clear(); watched.add(body);
    if (mo) mo.disconnect(); if (ro) ro.disconnect();
    try {
      mo = new MutationObserver((list) => {
        // our own marks and nodes must not start another pass
        for (const m of list) {
          const own = (n) => n.nodeType === 1 && (/(^|\s)cc-(pinbtn|pinmode|pinhead|tool|grphead|ghost)/.test(n.className || '') || (n.closest && n.closest('.cc-tool')));
          const added = Array.from(m.addedNodes), removed = Array.from(m.removedNodes);
          if (added.length || removed.length) { if (!added.concat(removed).every(own)) { sync(); return; } continue; }
          if (m.type === 'attributes' && m.target.matches && m.target.matches('.proc-recipe-card,.brew-recipe-card,.brew-recipes-grid,.proc-tier-row,.brew-tier-level,.tab-content,.modal-overlay')) { sync(); return; }
        }
      });
      mo.observe(body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
    } catch (e) { mo = null; }
    try { ro = new ResizeObserver(() => { sizeTabs(); }); ro.observe(body); } catch (e) { ro = null; }
  }

  function teardownMarks() {
    Object.keys(TABS).forEach((id) => { const t = document.getElementById(id); if (t) unmarkTab(t); });
    document.querySelectorAll('.cc-on').forEach((e) => e.classList.remove('cc-on'));
    const mc = document.querySelector('.modal-container'); if (mc) mc.style.removeProperty('--ccc-k');
    if (mo) { mo.disconnect(); mo = null; } if (ro) { ro.disconnect(); ro = null; } watched.clear();
  }

  const iv = setInterval(() => { try { if (!(document.hidden || window.__ccEcoOn)) tick(); } catch (e) { /* keep ticking */ } }, 1200);
  setTimeout(tick, 300);

  function teardown() {
    clearInterval(iv); if (timer) clearTimeout(timer); teardownMarks(); style.remove();
    if (window[NS] && window[NS].teardown === teardown) delete window[NS];
    return 'cc craft-compact torn down';
  }
  window[NS] = { version: 1, loadUi, toggleUi, teardown, tick, DEFAULT_BREW, defaultPins, seedPins, restorePins, shouldHide, GROUPS, groupOf, tierOf, isUpgradeId, matchQ, sizeFactor, widthClass, familyKey, pickBest, togglePin, setMode, parseHeld, parseNeed, pins: () => pins, diag: () => Object.assign({ timer, syncing }, diag) };
  console.log('[cc] craft-compact loaded');
  return 'cc craft-compact loaded';
})();
