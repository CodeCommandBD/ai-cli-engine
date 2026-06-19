const assert = require('assert');
const llm = require('../core/llmRouter');

(async () => {
  console.log('Running llmRouter basic smoke test (requires env vars for providers)');
  // prefer low complexity -> Ollama
  try {
    const res = await llm.send({ prompt: 'Hello world', complexity: 1, task: { name: 'smoke' } });
    console.log('llmRouter resp:', JSON.stringify(res, null, 2));
    assert(res && res.provider, 'should return provider');
    console.log('llmRouter.test passed');
  } catch (e) {
    console.error('llmRouter.test failed:', e && e.message);
    process.exit(1);
  }
})();
