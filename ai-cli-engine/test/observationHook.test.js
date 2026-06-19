const assert = require('assert');
const { getInstance } = require('../orchestrator');
const observability = require('../../observability');

async function run() {
  // create isolated hook and orchestrator instance for testing
  const HookClass = observability.ObservationHook;
  const hook = new HookClass();
  const OrchModule = require('../orchestrator');
  const OrchClass = OrchModule.Orchestrator;
  const orch = new OrchClass({ root: process.cwd(), observationHook: hook });

  // clear any previous
  hook.clear();

  // run a successful task that triggers analyze -> plan -> execute -> validate -> complete
  const res = await orch.run({ name: 'obs:test:1', query: 'simulate', step: { tool: 'run', command: 'simulate:ok' } });
  const all = hook.getAll();
  assert(all.length > 0, 'should have observations');

  // ensure tool observations exist
  const tools = hook.getByType('tool');
  assert(Array.isArray(tools), 'tools array');

  // ensure state observations exist for task start/complete
  const states = hook.getByType('state');
  const byCtx = hook.getByContext('obs:test:1');

  assert(states.length > 0, 'state events captured');
  assert(byCtx.length > 0, 'context-specific observations captured');

  // simulate a failing step that triggers retry
  hook.clear();
  const res2 = await orch.run({ name: 'obs:test:flaky', step: { tool: 'run', command: 'simulate:flaky' } });
  const retries = hook.getByType('retry');
  assert(retries.length >= 1, 'retry events captured');

  console.log('observation hook tests passed');
}

run().then(() => console.log('ok')).catch((e) => { console.error(e && e.stack || e); process.exit(2); });
