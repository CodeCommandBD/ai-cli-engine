
// use local runDiscoveryAndStore; remove stray ESM imports
const fs = require('fs');
const path = require('path');
const memory = require('./memory');
const discovery = require('./discoveryEngine');
const agentLoop = require('./agentLoop');
const planningEngine = require('./planningEngine');
const executor = require('./executor');

function logStructured(obj) {
  console.log(JSON.stringify(obj));
}

async function runDiscoveryAndStore(root) {
  const start = Date.now();
  logStructured({ event: 'discovery.start', ts: new Date().toISOString(), root });
  try {
    const res = await discovery.discover(root);
    const duration = Date.now() - start;
    logStructured({ event: 'discovery.complete', ts: new Date().toISOString(), duration_ms: duration, framework: res.framework, language: res.language, packageManager: res.packageManager });
    // persist
    memory.saveDiscovery(res);
    return { ok: true, result: res };
  } catch (e) {
    const duration = Date.now() - start;
    logStructured({ event: 'discovery.error', ts: new Date().toISOString(), duration_ms: duration, error: String(e) });
    // store minimal failure info
    memory.saveDiscovery({ error: String(e), scannedAt: new Date().toISOString() });
    return { ok: false, error: e };
  }
}

async function start(root = process.cwd()) {
  console.log('orchestrator starting...');
  await memory.load();
  // run discovery, store into memory, but do not block startup on failure
  try {
    await runDiscoveryAndStore(root);
  } catch (e) {
    // already handled in runDiscoveryAndStore
  }
  console.log('orchestrator ready');
}

async function runSelfTest() {
  console.log('orchestrator self-test:');
  await memory.load();
  console.log(' - memory loaded (path=', memory.memoryPath, ')');
  // run discovery test
  const dres = await runDiscoveryAndStore(process.cwd());
  console.log(' - discovery stored:', dres && dres.ok);
  // run a lightweight LLM ping if available
  try {
    const llm = require('./llmRouter');
    const r = await llm.send({ prompt: 'health check', complexity: 1, task: { name: 'selftest' } });
    console.log(' - llm ping:', JSON.stringify(r).slice(0, 400));
  } catch (e) {
    console.log(' - llm ping skipped:', e && e.message);
  }
  // run a planning + dry-run execution to verify pipeline
  try {
    const planner = require('./architecturePlanner');
    const planning = require('./planningEngine');
    const arch = await planner.plan({ root: process.cwd() });
    const plan = await planning.generate({ architecturePlan: arch, projectDiscovery: memory.readDiscovery && memory.readDiscovery(), codeAnalysis: memory.readAnalysis && memory.readAnalysis(process.cwd()), task: { name: 'selftest:planning' }, memory: memory.snapshot() });
    const execState = await executor.execute({ plan, dryRun: true });
    console.log(' - planning dry-run executed, steps:', execState.steps.length);
  } catch (e) {
    console.log(' - planning/executor dry-run skipped:', e && e.message);
  }
  return true;
}

async function memoryShow() {
  await memory.load();
  console.log(JSON.stringify(memory.snapshot(), null, 2));
}

async function memoryInit() {
  await memory.init();
  console.log('memory initialized at', memory.memoryPath);
}

module.exports = {
  start,
  runSelfTest,
  memoryShow,
  memoryInit,
  runDiscoveryAndStore
};
