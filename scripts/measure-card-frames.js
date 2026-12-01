// Live check of the hover cards of the Info Bar (read only, needs the game on CDP 9222): node scripts/measure-card-frames.js [--port=9222] [--modules=tasks,inventory,...]
// For every module it dispatches a programmatic mouseenter on the bar button (no click, nothing is pressed in the game), samples the rectangle of #cc-bar-tip on every animation
// frame for one second and reports whether left / top / width / height are IDENTICAL in every frame from the first visible one (a card placed twice shows two variants), plus the
// size and scale of the card. Exit code 1 when a card moves after it appeared. It also reports, when the module has a pinned panel size saved, that the hover card is the same box
// (layout size and scale) as that pinned panel.
'use strict';
const port = Number((process.argv.find((a) => a.startsWith('--port=')) || '--port=9222').slice(7));
const modArg = (process.argv.find((a) => a.startsWith('--modules=')) || '').slice(10);
const MODULES = modArg ? modArg.split(',') : ['tasks', 'inventory', 'equipment', 'skills', 'diary', 'quests', 'barter', 'friends'];

const PAGE = `(async (MODULES) => {
  const sl = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = [];
  for (const tab of MODULES) {
    const btn = [...document.querySelectorAll('.cc-bar .m .pi[data-key],.cc-bar .m')].find((e) => (e.dataset.key || e.dataset.id) === tab);
    if (!btn) { out.push({ tab, skipped: 'no button on the bars' }); continue; }
    const r = btn.getBoundingClientRect(), frames = []; let alive = true; const t0 = performance.now();
    const loop = () => { if (!alive) return; const t = document.getElementById('cc-bar-tip'); if (t) { const b = t.getBoundingClientRect(), cs = getComputedStyle(t); frames.push([Math.round(performance.now() - t0), Math.round(b.left * 10) / 10, Math.round(b.top * 10) / 10, Math.round(b.width * 10) / 10, Math.round(b.height * 10) / 10, cs.visibility]); } requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
    btn.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false, clientX: r.left + r.width / 2, clientY: r.top + 4 }));
    await sl(1000); alive = false;
    const t = document.getElementById('cc-bar-tip');
    // scroll bars: how much of the content is out of sight in the card, its body and the queue list (0 = the whole content is visible); the hidden-rows line of the queue
    const over = (e) => (e ? Math.max(0, e.scrollHeight - e.clientHeight) : null), hb = t && t.querySelector('.hbd'), ql = t && t.querySelector('.cc-q-list'), more = ql && ql.querySelector('.cc-q-more');
    const info = t ? { scale: t.style.scale || '1', layoutW: t.offsetWidth, layoutH: t.offsetHeight, id: t.dataset.cardId || '', bridge: !!document.getElementById('cc-bar-bridge'), overCard: over(t.querySelector('.cc-q-panel') || t), overBody: over(hb), overList: over(ql), more: more ? more.textContent : '', cols2: !!(t && t.querySelector('.tfit.cols2')), bar: (document.querySelector('.cc-bar[data-pos=bottom]') || {}).offsetHeight ? Math.round(t.getBoundingClientRect().top) : null, vh: innerHeight } : null;
    let pinned = null;
    if (info && info.id) { try { const sz = window.__ccUIInfo.sizeOf(info.id), sc = window.__ccUIInfo.scaleOf(info.id); pinned = { saved: sz, scale: Math.round(sc * 1000) / 1000 }; } catch (e) { pinned = null; } }
    btn.dispatchEvent(new MouseEvent('mouseleave', { bubbles: false })); await sl(2200);
    const vis = frames.filter((f) => f[5] === 'visible'), uniq = [...new Set(vis.map((f) => f.slice(1, 5).join(',')))];
    out.push({ tab, frames: frames.length, firstVisibleMs: vis[0] ? vis[0][0] : null, variants: uniq.length, rects: uniq.slice(0, 4), info, pinned });
  }
  return JSON.stringify(out);
})`;

(async () => {
  const targets = await (await fetch('http://127.0.0.1:' + port + '/json')).json();
  const page = targets.find((x) => x.type === 'page' && /scapewatch|game/i.test(x.url + x.title)) || targets.find((x) => x.type === 'page');
  if (!page) { console.log('no game page on port ' + port); process.exit(2); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: PAGE + '(' + JSON.stringify(MODULES) + ')', awaitPromise: true, returnByValue: true } }));
  ws.onmessage = (m) => {
    const j = JSON.parse(m.data); if (j.id !== 1) return;
    const rows = JSON.parse(j.result.result.value); let bad = 0;
    rows.forEach((r) => {
      if (r.skipped) { console.log(r.tab + ': skipped (' + r.skipped + ')'); return; }
      if (!r.frames) { console.log('-    ' + r.tab + ': no hover card opened (this module shows none, or its own list, or text without a card)'); return; }
      const same = r.variants === 1; if (!same) bad++;
      const pin = r.pinned && r.pinned.saved && r.info ? ' pinned panel ' + r.pinned.saved.w + 'x' + r.pinned.saved.h + ' @' + r.pinned.scale + (r.info.layoutW === r.pinned.saved.w && String(r.pinned.scale) === String(Math.round(parseFloat(r.info.scale) * 1000) / 1000) ? ' = SAME BOX' : ' (differs: clamped to the room or not sized)') : '';
      const scrolls = r.info && [r.info.overCard, r.info.overBody, r.info.overList].some((v) => v > 1); if (scrolls) bad++;
      console.log((same && !scrolls ? 'ok   ' : 'FAIL ') + (scrolls ? '[SCROLLS ' + [r.info.overCard, r.info.overBody, r.info.overList].join('/') + '] ' : '') + r.tab + ': ' + r.frames + ' frames, first visible after ' + r.firstVisibleMs + ' ms, ' + r.variants + ' position/size variant(s) ' + JSON.stringify(r.rects) + (r.info ? ' card ' + r.info.layoutW + 'x' + r.info.layoutH + ' @' + r.info.scale + (r.info.cols2 ? ' 2 columns' : '') + (r.info.more ? ' [' + r.info.more + ']' : '') + pin : ' (no card)'));
    });
    console.log(bad ? '\n' + bad + ' card(s) moved after they appeared' : '\nEvery card is in the same place in every frame from the first visible one.');
    process.exit(bad ? 1 : 0);
  };
})();
