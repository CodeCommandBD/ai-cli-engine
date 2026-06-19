const assert = require('assert');
const path = require('path');
const analysis = require('../core/codeIntelligenceEngine');
const memory = require('../core/memory');

(async () => {
  const root = path.resolve(__dirname, '..', '..');
  console.log('Running analyze test on', root);
  await memory.init();
  const res = await analysis.analyze(root);
  assert(res && res.symbols && res.imports, 'analysis should contain symbols and imports');
  const anaPath = path.join(process.cwd(), '.memory', 'project-analysis.json');
  // persist
  const fs = require('fs');
  fs.writeFileSync(anaPath, JSON.stringify(res, null, 2), 'utf8');
  const loaded = JSON.parse(fs.readFileSync(anaPath, 'utf8'));
  assert(loaded && loaded.symbols, 'analysis persisted');
  console.log('analyze.test.js passed');
})();
