// Reroll advice: checks the roll model against the Task Option Log (what the game really offered). READ ONLY.
//   node scripts/reroll-validate.js --live [option-log.json]     reads the activity table from the running game over the debugging port (nothing is changed)
//   node scripts/reroll-validate.js table.json [option-log.json]  uses a table saved earlier (--dump-table writes one)
//   add --recent N (before the file names) to use only the newest N logged rows: levels and odds drift, so the newest rows fit today's model best
// For every option the log holds (skill, activity, quantity, lucky) it works out the surplus the Route Advisor's way, and compares:
//   1. single options: the logged ones against what the model draws (quantity 0.5 to 1.5 x base, the game's odds, the lucky chance),
//   2. whole rows: the best skilling option of each logged row against the model's best-of-three,
//   3. the share of lucky options and the mix of slay options per row.
// The log is a record of the past (levels and levers change), so the comparison is a sanity check of SHAPE, not a significance test. Rows that name an activity the player
// cannot roll today are left out and counted.
'use strict';
const fs = require('fs'), path = require('path');
const RA = require('../overlay/reroll-advice.js');

const EXPR = `(()=>{const b=window.__ccBridge,A=window.__ccRouteAdvisor,inp=A.lastInput,vz=A.core.makeValuer(inp),res=A.result;const m=b.rollModel();const T={};
m.skills.forEach(s=>s.acts.forEach(a=>{const h=b.hypo('skill',s.id,a.id,100);if(h){const xl={};Object.keys(h.sk).forEach(k=>xl[k]=h.sk[k]*2);xl.luck=(xl.luck||0)+2*h.luck;T['skill:'+s.id+':'+a.id]={t100:h.t,v100:vz.lvVal(h.sk)*vz.actW({act:a.id}),vL100:vz.lvVal(xl)*vz.actW({act:a.id,lucky:true}),base:a.base}}}));
m.slay.mobs.forEach(mo=>{const h=b.hypo('slay','slay',mo.id,100);if(h){const xl={};Object.keys(h.sk).forEach(k=>xl[k]=h.sk[k]*2);xl.luck=(xl.luck||0)+2*h.luck;T['slay:'+mo.id]={t100:h.t,v100:vz.lvVal(h.sk)*vz.actW({act:mo.id}),vL100:vz.lvVal(xl)*vz.actW({act:mo.id,lucky:true}),base:100}}});
return {T,model:m,inputRows:inp.rows.map(r=>({opts:r.opts.map(o=>({m:{k:o.m.k,t:o.m.t,v:vz.lvVal(o.m.sk||{})*vz.actW(o.m)},selected:o.selected}))})),hm:{t:inp.hm.t,v:vz.lvVal(inp.hm.sk||{})*vz.actW(inp.hm)},refSpan:res.paths.refSpan,objective:res.paths.objective,walk:res.current.withTp.time}})()`;

async function live() {
  const tabs = await (await fetch('http://127.0.0.1:9222/json')).json();
  const p = tabs.find((x) => x.type === 'page' && /scapewatch|game/i.test(x.url + x.title)) || tabs.find((x) => x.type === 'page');
  const ws = new WebSocket(p.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  const out = await new Promise((resolve) => { ws.onmessage = (e) => { const j = JSON.parse(e.data); if (j.id === 1) resolve(j.result.result.value); }; ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: EXPR, returnByValue: true } })); });
  ws.close(); return out;
}
const q = (xs, p) => xs[Math.min(xs.length - 1, Math.max(0, Math.round(p * (xs.length - 1))))];
const f3 = (x) => (x == null ? '-' : x.toFixed(0).padStart(6));

(async () => {
  const args = process.argv.slice(2);
  let dump, recent = 0;
  { const i = args.indexOf('--recent'); if (i >= 0) { recent = Number(args[i + 1]) || 0; args.splice(i, 2); } }
  if (args[0] === '--live') { dump = await live(); args.shift(); if (args[0] === '--dump-table') { args.shift(); fs.writeFileSync(args.shift(), JSON.stringify(dump)); } }
  else { dump = JSON.parse(fs.readFileSync(args.shift(), 'utf8')); }
  const logPath = args[0] || path.join(__dirname, '..', 'overlay', 'State', 'option-log.json');
  let rows = JSON.parse(fs.readFileSync(logPath, 'utf8')).rows || [];
  if (recent > 0) rows = rows.slice(-recent);
  const T = dump.T;
  // the plan rate: Dinkelbach on the live queue, like the page does
  const qrows = dump.inputRows.map((r, i) => ({ idx: i, opts: r.opts.map((o) => ({ k: o.m.k === 'slay' ? 'slay' : 'skill', t: o.m.t, v: o.m.v || 0, selected: o.selected, quest: false })) }));
  const over = RA.OVERHEAD_S + dump.walk / Math.max(1, qrows.length);
  const cands = [];
  const skTot = dump.model.skills.reduce((s, x) => s + x.pct, 0);
  dump.model.skills.forEach((s) => s.acts.forEach((a) => { const t = T['skill:' + s.id + ':' + a.id]; if (t) cands.push({ k: 'skill', w: (s.pct / skTot) * (a.pct / 100), t100: t.t100, v100: t.v100, vL100: t.vL100, base: t.base, lk: s.lucky > 1 ? s.lucky / 100 : s.lucky }); }));
  const R = (() => { const a = RA.analyze({ rows: qrows, cands, kind: 'skill', walk: dump.walk / qrows.length, head: dump.hm ? { t: dump.hm.t, v: dump.hm.v || 0 } : null }); return a.available ? a.R : 0; })();
  if (!(R > 0)) { console.error('No plan rate: the queue in the dump has no values.'); process.exit(1); }
  const ex = RA.expand(cands, { R, over }), model = RA.mkDist(ex.skill);
  // the logged options
  const emp = [], empSlot = []; let skipped = 0, lucky = 0, opts = 0; const comp = [0, 0, 0, 0];
  rows.forEach((r) => {
    const sk = []; let sl = 0;
    (r.o || []).forEach((o) => {
      if (o.k === 'slay') { sl++; return; }
      const t = T['skill:' + o.s + ':' + o.a]; if (!t) { skipped++; return; }
      const sc = o.q / 100, tt = t.t100 * sc + over, s = (o.l ? t.vL100 : t.v100) * sc - R * tt;
      emp.push(s); sk.push(s); opts++; if (o.l) lucky++;
    });
    comp[Math.min(3, sl)]++;
    if (sk.length) empSlot.push(Math.max.apply(null, sk));
  });
  emp.sort((a, b) => a - b); empSlot.sort((a, b) => a - b);
  console.log('Option log: ' + rows.length + ' rows, ' + emp.length + ' skilling options valued (' + skipped + ' left out: activity not rollable today). R = ' + (R * 3600).toFixed(3) + ' value/h, overhead + walk ' + over.toFixed(0) + ' s.');
  console.log('\nSingle skilling options, surplus in seconds of plan time (s / R):');
  console.log('  quantile    logged    model');
  [0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 0.95, 0.99].forEach((p) => {
    const mv = model.quantile(p);
    console.log('  ' + String(Math.round(p * 100)).padStart(5) + '%  ' + f3(q(emp, p) / R) + '   ' + f3(mv / R));
  });
  const lkModel = cands.reduce((s, c) => s + c.w * (c.lk || 0), 0) / cands.reduce((s, c) => s + c.w, 0);
  console.log('\nLucky share of skilling options: logged ' + (100 * lucky / Math.max(1, opts)).toFixed(2) + '%, model ' + (100 * lkModel).toFixed(2) + '%.');
  const n = comp.reduce((a, b) => a + b, 0);
  console.log('Slay options per row (0/1/2/3): logged ' + comp.map((c) => (100 * c / n).toFixed(1) + '%').join(' / ') + ', prior used by the model ' + RA.COMP_PRIOR.map((c) => (100 * c).toFixed(1) + '%').join(' / ') + '.');
  // whole rows: the best SKILLING option, per number of skilling options
  const D = { skill: model, slay: RA.mkDist([]) };
  const S = RA.slotDist(D, 'skill', [0, 1, 0, 0]);
  console.log('\nBest skilling option of a row (rows with exactly 2 skilling options in the log, model: 2 draws):');
  console.log('  quantile    logged    model');
  const two = []; rows.forEach((r) => { const sk = []; (r.o || []).forEach((o) => { if (o.k === 'slay') return; const t = T['skill:' + o.s + ':' + o.a]; if (!t) return; const sc = o.q / 100; sk.push((o.l ? t.vL100 : t.v100) * sc - R * (t.t100 * sc + over)); }); if (sk.length === 2 && (r.o || []).length === 3) two.push(Math.max.apply(null, sk)); }); two.sort((a, b) => a - b);
  [0.1, 0.25, 0.5, 0.75, 0.9].forEach((p) => console.log('  ' + String(Math.round(p * 100)).padStart(5) + '%  ' + f3(q(two, p) / R) + '   ' + f3(S.quantile(p) / R)));
  console.log('  (' + two.length + ' logged rows)');
})().catch((e) => { console.error(e); process.exit(1); });
