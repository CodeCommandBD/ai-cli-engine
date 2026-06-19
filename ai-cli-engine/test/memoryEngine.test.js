const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const MemoryEngine = require('../core/MemoryEngine');

async function run() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'memtest-'));
  const engine = new MemoryEngine({ root: tmp, maxRecentTasks: 2, maxFixHistory: 2 });

  // load
  const mem = engine.load();
  assert(mem && mem.version === 1, 'loaded memory schema');

  // recordDecision
  const d = engine.recordDecision({ title: 'd1', reason: 'test' });
  assert(d && d.id, 'decision recorded');

  // recordIssue
  const i = engine.recordIssue({ issue: 'issue one', severity: 'low' });
  assert(i && i.id, 'issue recorded');

  // recordTask compression: exceed maxRecentTasks
  engine.recordTask({ task: 't1' });
  engine.recordTask({ task: 't2' });
  engine.recordTask({ task: 't3' });
  const mem2 = engine.getMemory();
  assert(Array.isArray(mem2.recentTasks), 'recentTasks present');
  if (mem2.recentTasks.length > 2) throw new Error('recentTasks not compressed');

  // ingestObservation
  engine.ingestObservation({ type: 'tool', tool: 'foo', status: 'success', output: 'ok' });
  const mem3 = engine.getMemory();
  assert(mem3.observationStats && mem3.observationStats.foo, 'observationStats has tool');

  // corruption recovery
  const mpath = path.join(tmp, '.memory', 'memory.json');
  fs.writeFileSync(mpath, '}{ this is bad', 'utf8');
  const mem4 = engine.load();
  assert(mem4 && mem4.version === 1, 'recovered from corruption');

  // cleanup
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { }

  console.log('memory engine tests OK');
}

run().then(() => console.log('ok')).catch((e) => { console.error(e && e.stack || e); process.exit(2); });
