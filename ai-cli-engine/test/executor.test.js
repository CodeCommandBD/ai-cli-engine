const assert = require('assert');
const path = require('path');
const planner = require('../core/architecturePlanner');
const planning = require('../core/planningEngine');
const executor = require('../core/executor');
const memory = require('../core/memory');

(async () => {
  console.log('Running executor tests');
  await memory.init();
  const arch = await planner.plan({ root: path.resolve(__dirname, '..') });
  const plan = await planning.generate({ architecturePlan: arch, projectDiscovery: memory.readDiscovery && memory.readDiscovery(), codeAnalysis: memory.readAnalysis && memory.readAnalysis(path.resolve(__dirname, '..')), task: { name: 'test:executor' }, memory: memory.snapshot() });
  // dry-run should not fail
  const dry = await executor.execute({ plan, dryRun: true });
  // all dry-run steps should be marked as dry-run
  assert(dry && dry.steps && dry.steps.length > 0, 'dry-run produced step entries');
  const hasDry = dry.steps.some(s => s.status === 'dry-run');
  assert(hasDry, 'dry-run should record dry-run statuses for steps');
  // simulate failure: create a step that tries to delete outside root
  const badStep = { id: 'bad:delete', action: 'delete', affectedFiles: ['..\\outside.txt'], patch: { targetFiles: ['..\\outside.txt'] } };
  plan.steps.push(badStep);
  plan.executionOrder.push(badStep.id);
  const res = await executor.execute({ plan, dryRun: false });
  // should fail and return state with failed step
  assert(res && res.failedAt, 'executor should report failed step');
  // test command execution timeout
  const timeoutStep = { id: 'run:hang', action: 'run', command: 'node -e "setTimeout(()=>{}, 10000)"', timeout: 10 };
  plan.steps.push(timeoutStep);
  plan.executionOrder.push(timeoutStep.id);
  const res2 = await executor.execute({ plan, dryRun: false });
  // should fail due to timeout
  assert(res2 && res2.failedAt, 'executor should report failed step for timeout');
  console.log('executor.test passed');
})();
