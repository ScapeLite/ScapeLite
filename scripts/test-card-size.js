// Card size model, resize, hover gap and "no move after it appears", plain node, no game: node scripts/test-card-size.js   (npm run test:cardsize)
// The hover card and the pinned panel of one module are the same box (width, height when the user sized it, scale), a corner drag resizes both, the pointer can cross the gap
// between the bar and the card without closing it, and a hover card is placed ONCE, hidden, before its first frame (it only fades in; nothing slides or re-centres afterwards).
// The pure maths lives in the //#core block of overlay/ui-kit.js (cardGeometry, resizeBox, hullHas, graceKeeps); the rest is checked in the source of overlay/ui-bar.js.
// Live: node scripts/measure-card-frames.js samples the real cards on every frame (needs the game on CDP 9222).
'use strict';
const fs = require('fs');
const path = require('path');

let pass = 0, fail = 0;
const ok = (cond, name, detail) => { if (cond) pass++; else { fail++; console.log('  FAIL ' + name + (detail ? ' -- ' + detail : '')); } };
const section = (t) => console.log('\n' + t);

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
const KIT = read('overlay/ui-kit.js'), BAR = read('overlay/ui-bar.js'), SCALE = read('overlay/ui-scale.js'), QUEUE = read('overlay/ui-queue.js');
const a = KIT.indexOf('//#core-begin'), b = KIT.indexOf('//#core-end');
if (a < 0 || b < 0) { console.log('FAIL: markers not found in overlay/ui-kit.js'); process.exit(1); }
const core = new Function(KIT.slice(a, b) + '\nreturn { cardGeometry, resizeBox, hullHas, graceKeeps, fitCardScale, cardWideWidth, FIT_MIN_S };')();
const { cardGeometry, resizeBox, hullHas, graceKeeps, fitCardScale, cardWideWidth, FIT_MIN_S } = core;

section('size model (cardGeometry)');
{
  const g0 = cardGeometry({ saved: null, defW: 400, scale: 0.75, vw: 1513, vh: 1353, roomH: 1200 });
  ok(g0.w === 400 && g0.h === null && g0.s === 0.75, 'no saved size: the default width, as tall as the content', JSON.stringify(g0));
  const g1 = cardGeometry({ saved: { w: 436, h: 626 }, defW: 400, scale: 0.63, vw: 1513, vh: 1353, roomH: 1200 });
  ok(g1.w === 436 && g1.h === 626, 'a saved size is the size of the card (the pinned panel keeps the same numbers)', JSON.stringify(g1));
  // the same inputs give the same box for the hover card and the pinned panel: one function, one result
  ok(JSON.stringify(cardGeometry({ saved: { w: 436, h: 626 }, defW: 400, scale: 0.63, vw: 1513, vh: 1353, roomH: 1200 })) === JSON.stringify(g1), 'hover card and pinned panel ask the same function: identical result');
  const big = cardGeometry({ saved: { w: 2000, h: 3000 }, defW: 400, scale: 1, vw: 1000, vh: 800, roomH: 700, m: 8 });
  ok(big.w <= 1000 - 16 && big.h <= 700, 'a saved size bigger than the screen is cut to the room (nothing leaves the screen)', JSON.stringify(big));
  const scaled = cardGeometry({ saved: { w: 1500, h: 400 }, defW: 400, scale: 0.5, vw: 1000, vh: 800, roomH: 700, m: 8 });
  ok(scaled.w * 0.5 <= 1000 - 16 + 1e-6, 'the limit counts the scale: width x scale fits the screen', JSON.stringify(scaled));
  const junk = cardGeometry({ saved: { w: 20, h: 10 }, defW: 400, scale: 1, vw: 1500, vh: 900, roomH: 800 });
  ok(junk.w === 400 && junk.h === null, 'a junk saved size (a collapsed panel) is ignored', JSON.stringify(junk));
  const tiny = cardGeometry({ saved: null, defW: 400, scale: 1, vw: 320, vh: 240, roomH: 200 });
  ok(tiny.w <= 320 - 12 && tiny.w >= 60, 'a tiny screen: the default width shrinks to fit', JSON.stringify(tiny));
  let bad = 0; for (const s of [0.5, 0.63, 0.75, 1, 1.5, 2]) for (const vw of [800, 1280, 1513, 2560]) for (const w of [100, 300, 700, 4000]) { const g = cardGeometry({ saved: { w, h: 300 }, defW: 400, scale: s, vw, vh: 900, roomH: 800, m: 8 }); if (g.w * s > vw - 16 + 1e-6 || g.w < 60) bad++; }
  ok(bad === 0, 'every scale x viewport x saved width keeps the card inside the screen width');
}

section('resize clamping (resizeBox)');
{
  const o = { scale: 0.75, up: false, vw: 1513, roomH: 1200, m: 8 };
  const r1 = resizeBox({ w: 400, h: 500 }, { dx: 75, dy: 75 }, o);
  ok(r1.w === 500 && r1.h === 600, 'the size follows the pointer 1:1 on screen (75 screen px = 100 layout px at scale 0.75)', JSON.stringify(r1));
  const up = resizeBox({ w: 400, h: 500 }, { dx: 0, dy: -75 }, Object.assign({}, o, { up: true }));
  ok(up.h === 600, 'a card that hangs above its bar grows upwards: dragging its top corner up makes it taller', JSON.stringify(up));
  const min = resizeBox({ w: 400, h: 500 }, { dx: -5000, dy: -5000 }, o);
  ok(min.w === 260 && min.h === 120, 'never smaller than the minimum', JSON.stringify(min));
  const max = resizeBox({ w: 400, h: 500 }, { dx: 9000, dy: 9000 }, o);
  ok(max.w * 0.75 <= 1513 - 16 + 1e-6 && max.h * 0.75 <= 1200 + 1e-6, 'never bigger than the room on screen', JSON.stringify(max));
  let bad = 0; for (const s of [0.5, 0.75, 1, 1.5]) for (const dx of [-3000, -100, 0, 100, 3000]) for (const dy of [-3000, -100, 0, 100, 3000]) for (const upv of [false, true]) { const r = resizeBox({ w: 400, h: 500 }, { dx, dy }, { scale: s, up: upv, vw: 1280, roomH: 700, m: 8 }); if (r.w * s > 1280 - 16 + 1e-6 || r.h * s > 700 + 1e-6 || r.w < 100 || r.h < 100) bad++; }
  ok(bad === 0, 'a hundred random-ish drags all stay between the minimum and the room');
}

section('the gap between the bar and the card (hullHas, graceKeeps)');
{
  // a bottom bar: the button is 62 x 28 at y 1319..1347, the card hangs above it with a 24 px gap (card bottom 1295)
  const btn = { left: 724, top: 1319, right: 786, bottom: 1347 }, card = { left: 574, top: 854, right: 934, bottom: 1295 };
  ok(hullHas(btn, card, { x: 755, y: 1307 }, 2), 'the pointer in the gap above the button is inside the hull (the card stays)');
  ok(hullHas(btn, card, { x: 760, y: 1300 }, 2), 'the pointer just under the card is inside the hull');
  ok(hullHas(btn, card, { x: 600, y: 1000 }, 2), 'the pointer on the card itself is inside the hull');
  ok(hullHas(btn, card, { x: 745, y: 1330 }, 2), 'the pointer on the button is inside the hull');
  ok(!hullHas(btn, card, { x: 1200, y: 1000 }, 2), 'the pointer far to the right of both is outside');
  ok(!hullHas(btn, card, { x: 300, y: 1330 }, 2), 'the pointer far left on the bar is outside');
  ok(!hullHas(btn, card, { x: 760, y: 600 }, 2), 'the pointer above the card is outside');
  // a path from the button to the far corner of the card never leaves the hull (the "safe triangle")
  let out = 0; for (let t = 0; t <= 1; t += 0.05) { const p = { x: 755 + (934 - 755) * t, y: 1330 + (900 - 1330) * t }; if (!hullHas(btn, card, p, 2)) out++; }
  ok(out === 0, 'a straight path from the button to the far corner of the card stays inside the hull');
  // a top bar: the card hangs below it
  const tb = { left: 996, top: 8, right: 1121, bottom: 34 }, tc = { left: 764, top: 49, right: 1120, bottom: 114 };
  ok(hullHas(tb, tc, { x: 1050, y: 41 }, 2), 'a card below a top bar: the gap is inside the hull too');
  // the close rule, as the 320 ms loop of ui-bar.js runs it: the card closes at the first check after the pointer left the hull, and never later than 1.5 s after it left the module
  const closeAt = (hullFor) => { let t = 0; for (;;) { t += 320; if (!graceKeeps(t <= hullFor, t, false)) return t; if (t > 10000) return Infinity; } };
  ok(closeAt(0) === 320, 'the pointer leaves for the empty screen: the card closes after 320 ms');
  ok(closeAt(900) <= 1280 + 320 && closeAt(900) >= 960, 'the pointer crosses the gap for 0.9 s: the card is still there (closes right after it left the hull)', String(closeAt(900)));
  ok(closeAt(60000) <= 1500 + 320, 'a pointer that rests in the hull does not keep the card open for ever (at most 1.5 s)', String(closeAt(60000)));
  ok(graceKeeps(false, 10, true) && !graceKeeps(false, 10, false), 'while the card is being resized it stays open, with the pointer anywhere');
}

section('fit to content: no scroll bar (fitCardScale, cardWideWidth)');
{
  ok(FIT_MIN_S === 0.6, 'the smallest card scale is 0.6');
  const f1 = fitCardScale(500, 800, 0.75, FIT_MIN_S);
  ok(f1.s === 0.75 && f1.fits, 'content that fits at the panel scale keeps the panel scale', JSON.stringify(f1));
  const f2 = fitCardScale(1000, 700, 0.75, FIT_MIN_S);
  ok(Math.abs(f2.s - 0.7) < 1e-9 && f2.fits, 'taller content: the scale goes down just enough (700 / 1000 = 0.7)', JSON.stringify(f2));
  const f3 = fitCardScale(2000, 700, 0.75, FIT_MIN_S);
  ok(f3.s === 0.6 && !f3.fits, 'content that does not fit even at the floor stops at 0.6 and says so (two columns, "N more" or an inner scroll follow)', JSON.stringify(f3));
  const f4 = fitCardScale(900, 700, 0.5, FIT_MIN_S);
  ok(f4.s <= 0.5 && f4.s >= 0.5 - 1e-9, 'a panel scale already below the floor is never raised above itself to "fit"', JSON.stringify(f4));
  let bad = 0, runs = 0, lowest = 9;
  for (const H of [100, 300, 500, 800, 1200, 2000, 5000]) for (const A of [150, 300, 600, 900, 1300]) for (const s0 of [0.5, 0.63, 0.75, 1, 1.5]) {
    const r = fitCardScale(H, A, s0, FIT_MIN_S); runs++;
    if (r.s > s0 + 1e-9 || r.s < Math.min(FIT_MIN_S, s0) - 1e-9) bad++;                      // between the floor and the panel scale
    if (r.fits && r.s * H > A + 0.5) bad++;                                                  // 'fits' is true only when the scaled card fits the room
    if (!r.fits && r.s > Math.min(FIT_MIN_S, s0) + 1e-9) bad++;                              // 'does not fit' only at the floor
    if (r.s * H <= A && H * s0 > A) lowest = Math.min(lowest, r.s);
  }
  ok(bad === 0, 'every content height x room x panel scale (' + runs + ' cases): the scale stays between the floor and the panel scale, and "fits" is exact');
  ok(cardWideWidth(400, 0.6, 2560, 8) === 800 && cardWideWidth(400, 1, 700, 8) === 684 && cardWideWidth(400, 1, 300, 8) === 400, 'two columns: twice the width, within the screen, never narrower than the card');
  // a many-viewport sweep of the whole order (scale first, then columns): the card ends inside the room whenever the content fits at the floor in one or two columns
  let miss = 0, cases = 0;
  for (const vw of [1280, 1513, 2560]) for (const A of [250, 400, 700, 1000]) for (const H1 of [300, 600, 900, 1300, 2000]) for (const s0 of [0.63, 0.75, 1]) {
    cases++; let p = fitCardScale(H1, A, s0, FIT_MIN_S);
    if (!p.fits) { const w2 = cardWideWidth(400, p.s, vw, 8); if (w2 > 440) p = fitCardScale(H1 / 2, A, s0, FIT_MIN_S); }
    const scrollNeeded = !p.fits; if (scrollNeeded && H1 / 2 * 0.6 <= A) miss++;
  }
  ok(miss === 0, 'whenever one or two columns fit at the floor scale, no inner scroll is needed (' + cases + ' cases)');
}

section('fit to content in the source (overlay/ui-bar.js, ui-queue.js)');
{
  ok(/function fitHoverCard\(o\)/.test(BAR) && /model\.s = fitHoverCard\(/.test(BAR), 'showTip fits every module card (fitHoverCard) before it places it');
  ok(/UI\.fitCardScale\(/.test(BAR) && /UI\.cardWideWidth\(/.test(BAR) && /classList\.add\('cols2'\)/.test(BAR), 'scale first, then two columns');
  ok(/#cc-bar-tip\.hasbd>\.hbd\{[^}]*overflow:hidden/.test(BAR), 'the card body has no scroll bar by default (overflow hidden)');
  ok(/fitList\(hbd, model\.h \? 0\.4 : 0\.6\)/.test(BAR) && /else fitList\(hbd, 0\.4\)/.test(BAR), 'a size you dragged keeps its box: the content shrinks inside it (down to 40%)');
  ok(/hbd\.dataset\.gh/.test(BAR), 'a grid is only fitted into a box with a fixed height (on an auto height it shrinks on every pass)');
  ok(/function limitHoverRows\(root\)/.test(QUEUE) && /\.cc-qroot\[data-mode=hover\] \.cc-q-list\{overflow:hidden\}/.test(QUEUE) && /' more'/.test(QUEUE), 'the queue hover card hides the rows that do not fit and says "N more" (its list never scrolls)');
  ok(/if \(root\.dataset\.mode === 'hover'\) limitHoverRows\(root\)/.test(QUEUE) && /refitHover: \(\) => limitHoverRows\(hoverRoot\)/.test(QUEUE), 'the rows are limited after every draw and once the card is attached');
}

section('placed once, before the first frame (overlay/ui-bar.js)');
{
  const st = BAR.indexOf('function showTip('), en = BAR.indexOf('\n  // ----', st);
  const body = BAR.slice(st, en > 0 ? en : st + 9000);
  ok(!/ccTipUp|ccTipDown|translateY/.test(BAR.slice(BAR.indexOf('#cc-bar-tip{position:fixed') - 900, BAR.indexOf('#cc-bar-tip{position:fixed') + 300)), 'the hover card has no sliding entrance (opacity only)');
  ok(/@keyframes ccTipFade\{from\{opacity:0\}to\{opacity:1\}\}/.test(BAR), 'the entrance is a fade: opacity 0 to 1');
  const iHidden = body.indexOf("style.visibility = 'hidden'"), iAppend = body.indexOf('document.body.appendChild(tipEl)'), iClamp = body.indexOf('clampToViewport(tipEl, 8)'), iReveal = body.indexOf("tipEl.style.visibility = ''");
  ok(iHidden > 0 && iHidden < iAppend, 'the card is built hidden');
  ok(iClamp > iAppend && iReveal > iClamp, 'it is measured, clamped and only then revealed, all in one task (one paint)');
  const iBridge = body.indexOf('placeBridge('), iGrip = body.indexOf('tipGrip(');
  ok(iBridge > iClamp && iBridge < iReveal && iGrip > iClamp && iGrip < iReveal, 'the hover bridge and the resize grip are added before the card is revealed');
  const fw = KIT.slice(KIT.indexOf('function floatRun()'), KIT.indexOf('function floatAsk'));
  const kitMargin = (fw.match(/clampToViewport\(el, (\d+)\)/) || [])[1], barMargin = (body.match(/clampToViewport\(tipEl, (\d+)\)/) || [])[1];
  ok(kitMargin && kitMargin === barMargin, 'the final clamp of the card uses the kit watcher\'s margin (' + kitMargin + '), so the watcher has nothing left to move', kitMargin + ' vs ' + barMargin);
  ok(/keepLeft/.test(body) && /isFinite\(keepLeft\)/.test(body), 'a refresh of an open card keeps its left edge (no re-centring on the pointer when its width changes)');
  ok(/const sc = model \? model\.s : 1/.test(body) && /\/ sc \+ 'px'/.test(body), 'the max height is in layout pixels: the room on screen divided by the scale');
}

section('hover gap kept, close delay and bridge (overlay/ui-bar.js)');
{
  ok(/window\.innerHeight - r\.top \+ 8/.test(BAR), 'the gap between the bar and a card above it is still there (8 px above the module)');
  const m = BAR.match(/const softHide = \(\) => \{[^\n]*\}, (\d+)\); \};/);
  ok(m && Number(m[1]) >= 250 && Number(m[1]) <= 350, 'the close delay is between 250 and 350 ms (' + (m && m[1]) + ')');
  ok(/#cc-bar-bridge\{position:fixed/.test(BAR) && /function placeBridge\(/.test(BAR), 'an invisible strip fills the gap (pointer-events on, no paint)');
  ok(/b\.addEventListener\('mouseenter', keepTip\); b\.addEventListener\('mouseleave', softHide\)/.test(BAR), 'entering the strip keeps the card, leaving it starts the close timer');
  ok(/function pointerSafe\(\)/.test(BAR) && /alertHover\(\) \|\| pointerSafe\(\)/.test(BAR), 'the close timer asks pointerSafe() (hull of module and card) before it closes');
  ok(/tipBridge\.remove\(\)/.test(BAR.slice(BAR.indexOf('function hideTip('), BAR.indexOf('function hideTip(') + 400)), 'the strip is removed with the card');
}

section('shared size and scale with the pinned panel');
{
  ok(/scaleOf: \(id\)/.test(SCALE) && /sizeOf: \(id\)/.test(SCALE), 'ui-scale offers the scale and the saved size of a panel to the hover card');
  ok(/last \* g \* mOf\(id\)/.test(SCALE) && /let s = s0 \* g \* m/.test(SCALE) && /Math\.max\(s, 0\.75\)/.test(SCALE), 'the scale is the one apply() gives the panel (game scale x ScapeLite scale x the panel\'s own multiplier, 75% floor for panels you have not sized)');
  ok(/const id = key === 'tasks' \? 'cc-queue' : 'cc-card-' \+ key/.test(BAR), 'the hover card of a module names the pinned panel it mirrors (cc-card-<tab>, cc-queue)');
  ok(/tipEl\.style\.scale = String\(model\.s\)/.test(BAR) && /transformOrigin = bottomBar \? 'left bottom' : 'left top'/.test(BAR), 'the hover card gets the pinned panel\'s CSS scale, anchored on the edge that touches the bar');
  ok(/UI\.resizeBox\(start/.test(BAR) && /__ccUIInfo\.setSize\(model\.id, cur\.w, cur\.h\)/.test(BAR), 'a corner drag saves the size under the panel\'s id: the pinned panel and the hover card share it');
  ok(/__ccUIInfo\.clearSize\(model\.id\)/.test(BAR), 'a double click on the grip resets the size');
  ok(/mountHover\(tipEl, model \? \{ w: model\.w, h: model\.h, s: model\.s \} : null\)/.test(BAR) && /function mountHover\(host, geom\)/.test(QUEUE) && /data-fixh/.test(QUEUE), 'the queue hover card takes the same model (width, height, scale)');
  ok(/ck: q\.key/.test(BAR), 'the bar button passes the module key (the queue has no card tab of its own)');
}

console.log('\n' + (fail ? fail + ' FAILED, ' : '') + pass + ' checks passed');
process.exit(fail ? 1 : 0);
