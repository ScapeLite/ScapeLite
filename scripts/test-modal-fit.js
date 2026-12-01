// Full-size game windows: the pure sizing model in overlay/modal-resize.js (fitModal, between //#core-begin and //#core-end).
// Run: node scripts/test-modal-fit.js   (npm run test:modalfit)
'use strict';
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'overlay', 'modal-resize.js'), 'utf8');
const m = /\/\/#core-begin\r?\n([\s\S]*?)\/\/#core-end/.exec(src);
if (!m) { console.log('FAIL: core block not found in overlay/modal-resize.js'); process.exit(1); }
const fitModal = new Function(m[1] + '\nreturn fitModal;')();

let pass = 0, fail = 0;
const ok = (c, n, d) => { if (c) pass++; else { fail++; console.log('  FAIL ' + n + (d ? ' -- ' + d : '')); } };

// the game's own rule (measured live): zoom = min(vw / 1920, vh / 1080); the overlay is (vw / zoom) x (vh / zoom) layout px, the box 1920 x 1080
const overlayOf = (vw, vh) => { const z = Math.min(vw / 1920, vh / 1080); return { ovW: Math.round(vw / z), ovH: Math.round(vh / z), z }; };
const SHAPES = [[1280, 720], [1920, 1080], [2560, 1080], [3440, 1440], [3840, 1080], [1024, 768], [1600, 1000], [800, 600], [1513, 1269], [5120, 1440], [720, 1280], [600, 900], [2560, 1600], [3840, 2160]];

console.log('fitModal: 16:9 stays the game\'s own box');
let f = fitModal({ ovW: 1920, ovH: 1080, margin: 0 });
ok(f.w === 1920 && f.h === 1080 && f.fill === false, '1920x1080 overlay gives the natural box, no fill', JSON.stringify(f));
f = fitModal({ ovW: 1920, ovH: 1080, margin: 10 });
ok(f.w === 1920 && f.h === 1080 && f.fill === false, 'a margin never shrinks below the game\'s box when the screen is exactly 16:9', JSON.stringify(f));

console.log('fitModal: tall and square windows grow downwards, ultrawide windows grow sideways');
f = fitModal(Object.assign({ margin: 0 }, overlayOf(1024, 768)));
ok(f.w === 1920 && f.h === 1440 && f.fill, '4:3 fills the 1440 tall overlay', JSON.stringify(f));
f = fitModal(Object.assign({ margin: 0 }, overlayOf(1600, 1000)));
ok(f.w === 1920 && f.h === 1200 && f.fill, '16:10 fills the 1200 tall overlay', JSON.stringify(f));
f = fitModal(Object.assign({ margin: 0, maxW: 0 }, overlayOf(2560, 1080)));
ok(f.w === 2560 && f.h === 1080 && f.fill, '21:9 fills the width', JSON.stringify(f));
f = fitModal(Object.assign({ margin: 0, maxW: 2800 }, overlayOf(3840, 1080)));
ok(f.w === 2800 && f.h === 1080 && f.fill, '32:9 is capped at the maximum width', JSON.stringify(f));
f = fitModal(Object.assign({ margin: 0, maxW: 0 }, overlayOf(3840, 1080)));
ok(f.w === 3840, 'maximum width 0 means no limit', JSON.stringify(f));
f = fitModal(Object.assign({ margin: 0, maxW: 1000 }, overlayOf(3840, 1080)));
ok(f.w === 1920, 'a maximum width below the game\'s own 1920 is raised to it', JSON.stringify(f));

console.log('fitModal: margin applies only where there is room to spare');
f = fitModal(Object.assign({ margin: 10 }, overlayOf(1024, 768)));
ok(f.w === 1920 && f.h === 1420, 'square-ish: 10 px off top and bottom, width stays full', JSON.stringify(f));
f = fitModal(Object.assign({ margin: 40, maxW: 0 }, overlayOf(2560, 1080)));
ok(f.w === 2560 - 80 && f.h === 1080, 'ultrawide: margin left and right, height stays the natural 1080', JSON.stringify(f));
f = fitModal({ ovW: 1920, ovH: 1717, margin: 500 });
ok(f.w === 1920 && f.h === 1717 - 400, 'a huge margin is clamped to 200', JSON.stringify(f));

console.log('fitModal: sanity on every shape and many margins / limits');
let bad = 0, n = 0;
for (const [vw, vh] of SHAPES) {
  const o = overlayOf(vw, vh);
  for (const margin of [0, 5, 10, 25, 60, 300]) for (const maxW of [0, 1000, 1920, 2400, 2800, 4000, 9000]) for (const maxH of [0, 1200]) {
    const r = fitModal({ ovW: o.ovW, ovH: o.ovH, margin, maxW, maxH }); n++;
    const inside = r.w <= o.ovW + 1 && r.h <= o.ovH + 1;                           // never bigger than the overlay
    const notSmaller = r.w >= Math.min(1920, o.ovW) && r.h >= Math.min(1080, o.ovH);   // never below the game's own box
    const capped = !(maxW > 0) || r.w <= Math.max(maxW, 1920);
    const sym = Math.abs((o.ovW - r.w) % 1) < 1e-9 && Number.isInteger(r.w) && Number.isInteger(r.h);
    if (!(inside && notSmaller && capped && sym && r.w > 0 && r.h > 0)) { bad++; if (bad < 4) console.log('    ', vw, vh, margin, maxW, maxH, JSON.stringify(r)); }
  }
}
ok(bad === 0, 'bounded, never smaller than the natural box, respects the cap, whole pixels (' + n + ' cases)', bad + ' bad');

console.log('fitModal: bad input falls back to the natural box');
for (const o of [{}, { ovW: 0, ovH: 0 }, { ovW: NaN, ovH: 500 }, { ovW: -5, ovH: 1000 }]) {
  const r = fitModal(o);
  ok(r.w === 1920 && r.h === 1080 && r.fill === false, 'input ' + JSON.stringify(o) + ' gives the natural box', JSON.stringify(r));
}
const r2 = fitModal({ ovW: 3000, ovH: 2000, natW: 1000, natH: 700, margin: 0 });
ok(r2.w === 3000 && r2.h === 2000, 'a different natural size is honoured as the lower bound', JSON.stringify(r2));
const r3 = fitModal({ ovW: 800, ovH: 400, margin: 0 });
ok(r3.w === 800 && r3.h === 400 && r3.fill === false, 'an overlay smaller than the natural box is never exceeded', JSON.stringify(r3));

console.log('\nthe module wires the model in (static checks)');
ok(/fillOn\(id\)/.test(src) && /cc-mw-fill/.test(src), 'render uses fillOn and the cc-mw-fill class');
ok(/modalFillEnabled/.test(src) && /modalFillMargin/.test(src) && /modalFillMaxW/.test(src), 'the three settings are read');
const ui = fs.readFileSync(path.join(__dirname, '..', 'overlay', 'plugins-settings-ui.js'), 'utf8');
ok(/key: 'modalFillEnabled'/.test(ui) && /key: 'modalFillMargin'/.test(ui) && /key: 'modalFillMaxW'/.test(ui), 'the settings page lists the three settings');

console.log('\n' + (fail ? fail + ' FAILED, ' + pass + ' ok' : 'passed: ' + pass + ' ok, 0 failed'));
process.exit(fail ? 1 : 0);
