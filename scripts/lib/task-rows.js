// Reads the Task Log rows from the jsonl files under Logs/Tasks (skilling and slay), oldest first, one row per task. Plain node, read only.
'use strict';
const fs = require('fs'), path = require('path');
function loadRows(dir) {
  const rows = [], seen = new Set();
  let files = []; try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort(); } catch (e) { return rows; }
  files.forEach((f) => {
    fs.readFileSync(path.join(dir, f), 'utf8').split('\n').forEach((l) => {
      if (!l) return; let j; try { j = JSON.parse(l); } catch (e) { return; }
      const r = j && j.d && j.d.rec; if (!r) return;
      const k = r.ts + '|' + r.act + '|' + r.te; if (seen.has(k)) return; seen.add(k); rows.push(r);
    });
  });
  return rows.sort((a, b) => a.ts - b.ts);
}
module.exports = { loadRows, defaultDir: path.join(__dirname, '..', '..', 'Logs', 'Tasks') };
