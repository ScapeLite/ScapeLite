// On-screen rule tests, plain node, no game: node scripts/test-onscreen.js   (npm run test:onscreen)
// THE RULE: nothing ScapeLite floats (tooltip, menu, hover card, pop-out, toast) is ever allowed to leave the viewport. Tooltips, menus and hover cards are placed by ONE
// helper in overlay/ui-kit.js (place / clampToViewport / placeNear / fitRect) and a watcher clamps any floating ScapeLite element that is shown or resized.
// This test runs that code with a fake viewport and proves:
//   - placeNear / fitRect keep a box inside the viewport for anchors at every edge and corner, every mode, many viewport sizes (1280x720, 800x600, 2560x1369, 320x240 ...),
//     boxes from tiny to bigger than the screen (those get maxW / maxH and scroll inside);
//   - place() and clampToViewport() do the same on a fake element whose rectangle follows its left / top / max-width / max-height, also when the page is scaled
//     (the element's left/top units are not viewport pixels), also when it grows afterwards;
//   - a lint-style rule: hand-placed left / top assignments (.style.left = / .style.top =) may not increase in any overlay file (scripts/onscreen-baseline.json lists the
//     files that place things by hand today; most are panels the user drags, which have keepOnScreen, bars, drawers and meters). New floating things use the helper.
// Add --update-baseline to lower the numbers after you removed a hand placement (it never raises them).
'use strict';
const fs = require('fs');
const path = require('path');

let pass = 0, fail = 0;
function ok(cond, name, detail) { if (cond) pass++; else { fail++; console.log('  FAIL ' + name + (detail ? ' -- ' + detail : '')); } }
function section(t) { console.log('\n' + t); }

const ROOT = path.join(__dirname, '..');
const KIT = fs.readFileSync(path.join(ROOT, 'overlay', 'ui-kit.js'), 'utf8').replace(/\r\n/g, '\n');
const a = KIT.indexOf('//#core-begin'), b = KIT.indexOf('//#core-end'), c = KIT.indexOf('  // The watcher:');
if (a < 0 || b < 0 || c < 0) { console.log('FAIL: markers not found in overlay/ui-kit.js'); process.exit(1); }
const core = new Function(KIT.slice(a, b) + '\nreturn { beside, along, placeNear, fitRect };')();
const { placeNear, fitRect } = core;
const DOMHELP = KIT.slice(b, c);   // vp, place, clampToViewport

const VIEWS = [[1280, 720], [800, 600], [2560, 1369], [1920, 1080], [320, 240], [3840, 2160], [1024, 400]];
const MARGINS = [0, 4, 8];
const inside = (l, t, w, h, vw, vh, m) => l >= m - 1e-6 && t >= m - 1e-6 && l + w <= vw - m + 1e-6 && t + h <= vh - m + 1e-6;

section('pure placement (placeNear)');
{
  let bad = 0, runs = 0, shrunkOk = 0, shrunk = 0, first = '';
  const sizes = [[40, 20], [200, 120], [380, 300], [700, 500], [1500, 900], [4000, 3000], [60, 2000], [2000, 60]];
  VIEWS.forEach(([vw, vh]) => MARGINS.forEach((m) => {
    const xs = [0, 1, vw / 4, vw / 2, (3 * vw) / 4, vw - 1, vw], ys = [0, 1, vh / 4, vh / 2, (3 * vh) / 4, vh - 1, vh];
    xs.forEach((x) => ys.forEach((y) => [0, 12, 60].forEach((aw) => [0, 12, 40].forEach((ah) => ['stack', 'side', 'corner'].forEach((mode) => ['', 'above', 'left'].forEach((prefer) => sizes.forEach(([w, h]) => {
      const anchor = { left: x, top: y, right: Math.min(vw, x + aw), bottom: Math.min(vh, y + ah) };
      const p = placeNear(w, h, anchor, vw, vh, { m, gap: 8, mode, prefer });
      runs++;
      if (p.maxW || p.maxH) shrunk++;
      if (!inside(p.left, p.top, p.w, p.h, vw, vh, m)) { bad++; if (!first) first = JSON.stringify({ vw, vh, m, anchor, mode, prefer, w, h, p }); }
      else if (p.maxW || p.maxH) shrunkOk++;
      if (!(p.w > 0 && p.h > 0) && vw > 2 * m + 1 && vh > 2 * m + 1) { bad++; if (!first) first = 'empty ' + JSON.stringify({ vw, vh, m, anchor, mode, w, h, p }); }
    })))))));
  }));
  ok(bad === 0, 'every placement lies inside the viewport (' + runs + ' cases)', bad + ' bad, first: ' + first);
  ok(shrunk > 0 && shrunk === shrunkOk, 'a box bigger than the room is given max sizes (so it scrolls inside) and still fits (' + shrunk + ' cases)');
  // the usual case keeps its natural place
  const p1 = placeNear(200, 100, { left: 100, top: 100, right: 160, bottom: 130 }, 1280, 720, { mode: 'stack', gap: 8 });
  ok(p1.left === 100 && p1.top === 138 && !p1.maxW && !p1.maxH, 'room below: it goes below the anchor, aligned to its left edge', JSON.stringify(p1));
  const p2 = placeNear(200, 100, { left: 100, top: 650, right: 160, bottom: 680 }, 1280, 720, { mode: 'stack', gap: 8 });
  ok(p2.top === 650 - 8 - 100, 'no room below: it flips above', JSON.stringify(p2));
  const p3 = placeNear(300, 100, { left: 1200, top: 100, right: 1200, bottom: 100 }, 1280, 720, { mode: 'corner', gap: 16 });
  ok(p3.left === 1200 - 16 - 300 && p3.top === 116, 'at the right edge a pointer tooltip flips to the left of the pointer', JSON.stringify(p3));
  const p4 = placeNear(150, 100, { left: 1000, top: 100, right: 1060, bottom: 130 }, 1280, 720, { mode: 'side', gap: 8 });
  ok(p4.left === 1068 && p4.top === 100, 'side mode: right of the anchor, top aligned', JSON.stringify(p4));
}

section('fitRect');
{
  let bad = 0, first = '';
  VIEWS.forEach(([vw, vh]) => MARGINS.forEach((m) => {
    [-500, -1, 0, 3, vw / 2, vw - 50, vw - 1, vw + 400].forEach((l) => [-300, 0, 5, vh / 2, vh - 20, vh + 300].forEach((t) => [[30, 20], [300, 200], [vw - 2 * m, vh - 2 * m], [vw + 100, 80], [80, vh + 100]].forEach(([w, h]) => {
      const d = fitRect({ left: l, top: t, width: w, height: h }, vw, vh, m);
      const nl = l + d.dx, nt = t + d.dy;
      const fx = w >= vw - 0.5 && Math.abs(l) < 0.5, fy = h >= vh - 0.5 && Math.abs(t) < 0.5;
      const bigx = w > vw - 2 * m, bigy = h > vh - 2 * m;
      const okx = fx || (bigx ? Math.abs(nl - m) < 1e-6 : nl >= m - 1e-6 && nl + w <= vw - m + 1e-6);
      const oky = fy || (bigy ? Math.abs(nt - m) < 1e-6 : nt >= m - 1e-6 && nt + h <= vh - m + 1e-6);
      if (!okx || !oky) { bad++; if (!first) first = JSON.stringify({ vw, vh, m, l, t, w, h, d }); }
    })));
  }));
  ok(bad === 0, 'a rect is moved inside (a too-big one to the margin, a full-screen one is left alone)', bad + ' bad, first: ' + first);
}

let mkEl, mkCtx;   // the fake element and the kit context are used by the next sections too
section('place() and clampToViewport() on a fake element, scaled pages included');
{
  // a fake fixed element: its rectangle follows left / top (in its own units: unit = viewport pixels per css pixel), max-width, max-height and its content size
  mkEl = function (content, unit) {
    const e = { style: {}, dataset: {}, content, unit: unit || 1, hidden: false, isConnected: true, contains: () => false, classList: { contains: () => false } };
    const num = (v, d) => { const n = parseFloat(v); return isFinite(n) ? n : d; };
    e.getBoundingClientRect = () => {
      const mw = num(e.style.maxWidth, Infinity) * e.unit, mh = num(e.style.maxHeight, Infinity) * e.unit;
      const w = Math.min(e.content.w * e.unit, mw), h = Math.min(e.content.h * e.unit, mh), l = num(e.style.left, 0) * e.unit, t = num(e.style.top, 0) * e.unit;
      return { left: l, top: t, width: w, height: h, right: l + w, bottom: t + h };
    };
    Object.defineProperty(e, 'offsetWidth', { get: () => Math.min(e.content.w, num(e.style.maxWidth, Infinity)) });
    Object.defineProperty(e, 'offsetHeight', { get: () => Math.min(e.content.h, num(e.style.maxHeight, Infinity)) });
    return e;
  };
  mkCtx = (vw, vh, vhFn, tips) => new Function('window', 'getComputedStyle', 'document', 'setTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', KIT.slice(a, b) + DOMHELP + '\nreturn { vp, place, clampToViewport, openTips, reflowAll };')(
    { innerWidth: vw, innerHeight: vh, __ccVH: vhFn }, (el) => ({ left: String(parseFloat(el.style.left) || 0) + 'px', top: String(parseFloat(el.style.top) || 0) + 'px' }),
    { querySelectorAll: () => (tips || []) }, () => 0, () => 0, () => {});
  let bad = 0, runs = 0, first = '';
  VIEWS.forEach(([vw, vh]) => {
    [1, 0.75, 1.5].forEach((unit) => {
      const K = mkCtx(vw, vh);
      [[60, 30], [300, 200], [vw + 300, 100], [100, vh + 300], [vw * 2, vh * 2]].forEach(([cw, ch]) => {
        [[0, 0], [vw - 1, vh - 1], [vw / 2, vh], [vw, vh / 2], [5, vh - 5], [vw - 5, 5]].forEach(([x, y]) => ['stack', 'side', 'corner'].forEach((mode) => {
          const el = mkEl({ w: cw, h: ch }, unit); runs++;
          K.place(el, { left: x, top: y, right: x + 20, bottom: y + 20 }, { mode, gap: 8, margin: 8 });
          const r = el.getBoundingClientRect(), f = fitRect(r, vw, vh, 8);
          const big = r.width > vw - 16 + 1e-6 || r.height > vh - 16 + 1e-6;
          if (big || Math.abs(f.dx) > 0.6 || Math.abs(f.dy) > 0.6) { bad++; if (!first) first = JSON.stringify({ vw, vh, unit, cw, ch, x, y, mode, r }); }
        }));
      });
      // an element that grows after it was placed (a live countdown, more rows) and one placed by hand off the screen
      const el = mkEl({ w: 200, h: 100 }, unit); el.style.left = String(vw - 150); el.style.top = String(vh - 60);
      K.clampToViewport(el, 8); let r = el.getBoundingClientRect(); runs++;
      if (!inside(r.left, r.top, r.width, r.height, vw, vh, 8 - 0.6)) { bad++; if (!first) first = 'hand ' + JSON.stringify({ vw, vh, unit, r }); }
      el.content = { w: 200, h: 400 }; K.clampToViewport(el, 8); r = el.getBoundingClientRect(); runs++;
      if (!inside(r.left, r.top, r.width, r.height, vw, vh, 8 - 0.6)) { bad++; if (!first) first = 'grown ' + JSON.stringify({ vw, vh, unit, r }); }
    });
  });
  ok(bad === 0, 'a placed or hand-placed element ends up inside the viewport at every size and page scale (' + runs + ' cases)', bad + ' bad, first: ' + first);
  // __ccVH (the game's visible height) is honoured
  const K2 = mkCtx(1280, 720, () => 500), el2 = mkEl({ w: 200, h: 300 }, 1);
  K2.place(el2, { left: 100, top: 480, right: 140, bottom: 500 }, { mode: 'stack', gap: 8 });
  ok(el2.getBoundingClientRect().bottom <= 500 - 8 + 0.6, 'the visible height of the game (__ccVH) is the bottom edge', JSON.stringify(el2.getBoundingClientRect()));
}

section('tips do not overlap (pure placement with an avoid list)');
{
  const free = (w, h, vw, vh, m, A, ag, step) => { for (let t = m; t + h <= vh - m + 1e-6; t += step) for (let l = m; l + w <= vw - m + 1e-6; l += step) { if (!A.some((b) => l < b.right + ag && l + w > b.left - ag && t < b.bottom + ag && t + h > b.top - ag)) return true; } return false; };
  const inter = (p, b, ag) => p.left < b.right + ag && p.left + p.w > b.left - ag && p.top < b.bottom + ag && p.top + p.h > b.top - ag;
  let runs = 0, outside = 0, overlap = 0, firstBad = '', stacked = 0, adj = 0;
  const VW = [[1280, 720], [800, 600], [2560, 1369], [1513, 1319]];
  VW.forEach(([vw, vh]) => {
    const anchors = [[vw - 80, 60], [vw - 80, 140], [vw - 80, vh / 2], [vw - 80, vh - 60], [60, 60], [60, vh - 60], [vw / 2, 60], [vw / 2, vh / 2], [vw / 2, vh - 40], [vw - 2, 1]];
    [[298, 261], [420, 320], [180, 90]].forEach(([w, h]) => anchors.forEach(([ax, ay]) => {
      // the task card open next to the same row: beside the anchor, above it, below it, covering the pointer
      const cards = [[ax - 330, ay - 20, 300, 200], [ax + 40, ay - 20, 300, 200], [ax - 150, ay - 230, 300, 200], [ax - 150, ay + 30, 300, 200], [ax - 150, ay - 100, 300, 200], [ax - 600, ay - 150, 560, 300]];
      cards.forEach(([cl, ct, cw, ch]) => ['corner', 'stack', 'side'].forEach((mode) => ['', 'above', 'left'].forEach((prefer) => {
        const card = { left: cl, top: ct, right: cl + cw, bottom: ct + ch }, an = { left: ax, top: ay, right: ax + 34, bottom: ay + 34 };
        const p = placeNear(w, h, an, vw, vh, { m: 8, gap: 8, mode, prefer, avoid: [card] }); runs++;
        if (!inside(p.left, p.top, p.w, p.h, vw, vh, 8)) { outside++; if (!firstBad) firstBad = 'outside ' + JSON.stringify({ vw, vh, w, h, an, card, mode, prefer, p }); return; }
        const fr = free(p.w, p.h, vw, vh, 8, [card], 4, 8);
        if (inter(p, card, 4 - 0.01) && fr) { overlap++; if (!firstBad) firstBad = 'overlap ' + JSON.stringify({ vw, vh, w, h, an, card, mode, prefer, p }); }
        if (p.avoided === 2) stacked++; else if (p.avoided === 1) adj++;
      })));
    }));
  });
  ok(outside === 0, 'with another card open the tip is still always fully inside the viewport (' + runs + ' cases)', outside + ' outside, first: ' + firstBad);
  ok(overlap === 0, 'and it does not touch the other card whenever a free spot exists anywhere on screen', overlap + ' overlapping, first: ' + firstBad);
  ok(adj > 0 && stacked >= 0, 'cases that needed a new spot were moved (' + adj + '), cases with no free spot were stacked beside the card (' + stacked + ')');
  // the exact case: the stamp tip at the top right of the queue panel, the task card open to its left
  const an = { left: 1250, top: 130, right: 1284, bottom: 164 }, card = { left: 940, top: 120, right: 1240, bottom: 330 };
  const p = placeNear(298, 261, an, 1513, 1319, { m: 8, gap: 16, mode: 'corner', avoid: [card] });
  ok(!inter(p, card, 3) && inside(p.left, p.top, p.w, p.h, 1513, 1319, 8), 'the stamp tip next to the task card: separate, on screen', JSON.stringify(p));
  // no avoid list: nothing changes
  const q1 = placeNear(298, 261, an, 1513, 1319, { m: 8, gap: 16, mode: 'corner' }), q2 = placeNear(298, 261, an, 1513, 1319, { m: 8, gap: 16, mode: 'corner', avoid: [] });
  ok(JSON.stringify(q1) === JSON.stringify(q2), 'an empty avoid list does not change the placement');
}

section('tips do not overlap (place() with open tips, reflow when an older tip appears)');
{
  const rectsOf = (e) => e.getBoundingClientRect();
  const hit2 = (r1, r2) => r1.left < r2.right + 3 && r1.right > r2.left - 3 && r1.top < r2.bottom + 3 && r1.bottom > r2.top - 3;
  let bad = 0, runs = 0, first = '';
  [[1280, 720], [800, 600], [2560, 1369]].forEach(([vw, vh]) => {
    [[vw - 60, 90], [60, 90], [vw / 2, 40], [vw - 60, vh - 60], [60, vh - 60]].forEach(([ax, ay]) => {
      const card = mkEl({ w: 300, h: 200 }, 1); card.style.left = String(Math.max(8, Math.min(vw - 308, ax - 320))); card.style.top = String(Math.max(8, Math.min(vh - 208, ay - 20)));
      const K = mkCtx(vw, vh, null, [card]);
      const tip = mkEl({ w: 298, h: 261 }, 1); runs++;
      K.place(tip, { left: ax, top: ay, right: ax, bottom: ay }, { mode: 'corner', gap: 16 });
      const r = rectsOf(tip), c = rectsOf(card);
      const insideV = r.left >= 7.9 && r.top >= 7.9 && r.right <= vw - 7.9 && r.bottom <= vh - 7.9;
      if (!insideV || hit2(r, c)) { bad++; if (!first) first = JSON.stringify({ vw, vh, ax, ay, r, c }); }
    });
  });
  ok(bad === 0, 'a tip placed while a card is open lies on screen and apart from it (' + runs + ' cases)', bad + ' bad, first: ' + first);
  // reflow: the older card appears AFTER the tip was placed over its spot: the tip is put again
  const tips = [], K = mkCtx(1280, 720, null, tips);
  const tip = mkEl({ w: 298, h: 261 }, 1);
  K.place(tip, { left: 900, top: 120, right: 934, bottom: 154 }, { mode: 'corner', gap: 16 });
  const before = rectsOf(tip);
  const card = mkEl({ w: 300, h: 200 }, 1); card.style.left = String(before.left - 20); card.style.top = String(before.top - 10); tips.push(card);
  ok(hit2(rectsOf(tip), rectsOf(card)), 'the card that opens later covers the tip (setup)');
  // the card was opened before the tip: give it the older sequence by placing it first in a fresh context
  const tips2 = [], K2 = mkCtx(1280, 720, null, tips2);
  const cardB = mkEl({ w: 300, h: 200 }, 1); cardB.style.left = '760'; cardB.style.top = '110';
  const tipB = mkEl({ w: 298, h: 261 }, 1);
  K2.place(tipB, { left: 900, top: 120, right: 934, bottom: 154 }, { mode: 'corner', gap: 16 });
  tips2.push(cardB);   // the (older, unplaced) card shows up now: the tip is put again
  { const t0 = Date.now(); while (Date.now() - t0 < 95); }   // (a tip placed in the last 80 ms is left alone)
  K2.reflowAll();
  ok(!hit2(rectsOf(tipB), rectsOf(cardB)) && rectsOf(tipB).right <= 1280 - 7.9 && rectsOf(tipB).bottom <= 720 - 7.9, 'when the other card appears after the tip, reflow moves the tip off it and keeps it on screen', JSON.stringify(rectsOf(tipB)));
  tips2.length = 0; K2.reflowAll();
  ok(rectsOf(tipB).right <= 1280 - 7.9, 'when the card closes the tip is placed again (still on screen)');
}

section('hand placement does not grow (lint)');
{
  const BASE = path.join(__dirname, 'onscreen-baseline.json');
  const files = [];
  for (const dir of [path.join(ROOT, 'overlay'), path.join(ROOT, 'overlay', 'cards')]) { if (fs.existsSync(dir)) fs.readdirSync(dir).forEach((f) => { if (f.endsWith('.js')) files.push(path.join(dir, f)); }); }
  const count = {};
  files.forEach((f) => {
    const rel = path.relative(ROOT, f).replace(/\\/g, '/'), lines = fs.readFileSync(f, 'utf8').split(/\r?\n/);
    let n = 0;
    lines.forEach((ln) => { const t = ln.trim(); if (t.startsWith('//') || t.startsWith('*')) return; const code = ln.replace(/\/\/ .*$/, ''); n += (code.match(/\.style\.(left|top)\s*=[^=]/g) || []).length; });
    if (n) count[rel] = n;
  });
  if (process.argv.includes('--update-baseline')) {
    let old = {}; try { old = JSON.parse(fs.readFileSync(BASE, 'utf8')); } catch (e) { old = null; }
    const next = {}; Object.keys(count).forEach((k) => { next[k] = old && old[k] != null ? Math.min(old[k], count[k]) : count[k]; });
    fs.writeFileSync(BASE, JSON.stringify(next, null, 2) + '\n'); console.log('baseline written for ' + Object.keys(next).length + ' files');
  }
  let base = null; try { base = JSON.parse(fs.readFileSync(BASE, 'utf8')); } catch (e) { base = null; }
  ok(!!base, 'scripts/onscreen-baseline.json exists (node scripts/test-onscreen.js --update-baseline writes it)');
  if (base) {
    const grew = Object.keys(count).filter((k) => count[k] > (base[k] || 0));
    ok(grew.length === 0, 'no file places things by hand more than before: new floating things use ui-kit place() / clampToViewport()', grew.map((k) => k + ' ' + count[k] + ' > ' + (base[k] || 0)).join('; '));
  }
  // the helper is what the shared tooltip, menu and hover cards use
  ok(/function ccTip[^]*?place\(tip,/.test(KIT), 'ccTip (the shared pointer tooltip) places through place()');
  ok(/function ccPlace[^]*?clampToViewport\(menu, 8\)/.test(KIT), 'ccPlace (every menu) clamps the real rectangle');
  ok(/floatWatch\(\);\n  return 'cc ui-kit loaded'/.test(KIT), 'the float watcher is started with the kit');
  ok(/const TIP_SEL = [^\n]*#cc-q-tip3[^\n]*#cc-bar-tip|const TIP_SEL = [^\n]*#cc-bar-tip[^\n]*#cc-q-tip3/.test(KIT), 'the open-tip list includes the task hover card and the Info Bar card');
  ok(/K\.place\(el, r, \{ mode: 'stack', align: 'center'/.test(fs.readFileSync(path.join(ROOT, 'overlay', 'craft-potential.js'), 'utf8')), 'the craft potential tip goes through place()');
  ok(/data-cc-nofloatclamp/.test(fs.readFileSync(path.join(ROOT, 'overlay', 'ui-queue.js'), 'utf8')), 'the card being dragged is marked so the watcher leaves it alone');
}

console.log('\n' + (fail ? fail + ' FAILED, ' : '') + pass + ' passed');
process.exit(fail ? 1 : 0);
