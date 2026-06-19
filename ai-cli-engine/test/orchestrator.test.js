const assert = require('assert');
const path = require('path');
const { getInstance } = require('../orchestrator');

async function run() {
  // single successful task
  const inst = getInstance({ root: process.cwd() });
  const res = await inst.run({ name: 'test:success', query: 'simulate' });
  assert(res && res.results && Array.isArray(res.results), 'results array expected');
  console.log('orchestrator simple run OK');

  // simulate flaky command behavior via step
  const res2 = await inst.run({ name: 'test:flaky', step: { tool: 'run', command: 'simulate:flaky' } });
  // final result should include attempt results and last attempt ok or error handled
  assert(res2 && res2.results && Array.isArray(res2.results), 'flaky results array expected');
  console.log('orchestrator flaky run OK');

  // simulate failure and fix
  const res3 = await inst.run({ name: 'test:fail', step: { tool: 'run', command: 'simulate:fail' }, patch: { /* noop */ } });
  assert(res3 && res3.results, 'failure results expected');
  console.log('orchestrator failure run OK');
}

run().then(() => console.log('ok')).catch((e) => { console.error(e && e.stack || e); process.exit(2); });
