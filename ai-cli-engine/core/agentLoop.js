const llm = require('./llmRouter');
const patchEngine = require('./patchEngine');
const memory = require('./memory');
const { structuredLog } = require('../src/core/services/executor-service');

async function runLoopOnce(task = { name: 'noop' }) {
  // load memory and discovery info
  await memory.load();
  const projectDiscovery = memory.readDiscovery();
  const ctx = { projectDiscovery, memory: memory.snapshot(), task };
  // structured log
  structuredLog('agentLoop.tick', { task: task && task.name || 'unnamed', discoverySummary: projectDiscovery ? { framework: projectDiscovery.framework, language: projectDiscovery.language, packageManager: projectDiscovery.packageManager } : null });
  // call LLM with context
  const prompt = `Agent tick for task=${task.name}`;
  const resp = await llm.send({ prompt, context: ctx });
  return { ctx, prompt, resp };
}

async function runLoop(task = { name: 'agent' }, opts = {}) {
  const maxIterations = typeof opts.maxIterations === 'number' ? opts.maxIterations : 5;
  const intervalMs = typeof opts.intervalMs === 'number' ? opts.intervalMs : 1000;
  for (let i = 0; i < maxIterations; i++) {
    const it = i + 1;
    try {
      const res = await runLoopOnce(task);
      structuredLog('agentLoop.iteration', { iteration: it, task: task.name, resp: res && res.resp ? (res.resp.text || res.resp.response || null) : null });
      // stop if response contains explicit stop token
      const text = res && res.resp ? (res.resp.text || (res.resp.response && typeof res.resp.response === 'string' ? res.resp.response : null)) : null;
      if (text && String(text).toLowerCase().includes('[stop]')) {
        structuredLog('agentLoop.stopping', { reason: 'stop token in response', iteration: it });
        break;
      }
    } catch (e) {
      structuredLog('agentLoop.error', { iteration: it, error: String(e) });
      // continue to next iteration
    }
    if (i < maxIterations - 1) await new Promise((r) => setTimeout(r, intervalMs));
  }
  return true;
}

module.exports = { runLoopOnce, runLoop };
