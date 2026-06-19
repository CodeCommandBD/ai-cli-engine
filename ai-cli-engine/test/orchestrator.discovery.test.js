const assert = require('assert');
const path = require('path');
const orchestrator = require('../core/orchestrator');
const memory = require('../core/memory');

(async () => {
  const root = path.resolve(__dirname, '..', '..');
  console.log('Running orchestrator discovery integration test');
  // ensure memory initialized
  await memory.init();
  const res = await orchestrator.runDiscoveryAndStore(root);
  assert(res && (res.ok === true || res.ok === false));
  const disc = memory.readDiscovery();
  assert(disc, 'discovery file should exist');
  console.log('orchestrator.discovery.test.js passed');
})();
