const assert = require('assert');
const path = require('path');
const { discover } = require('../core/discoveryEngine');

(async () => {
  const root = path.resolve(__dirname, '..', '..');
  console.log('Running discovery test on', root);
  const res = await discover(root, { maxDepth: 6, treeDepth: 3 });
  console.log('Discovery result summary:');
  console.log('Languages:', res.language);
  console.log('Frameworks:', res.framework);
  console.log('Package Manager:', res.packageManager);
  assert(res.language && Array.isArray(res.language), 'language should be array');
  assert(res.entryPoints, 'entryPoints present');
  assert(res.projectStructure, 'projectStructure present');
  console.log('discovery.test.js passed');
})();
