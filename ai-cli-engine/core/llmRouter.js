// local dispatcher for providers (avoid mid-file ESM imports)
const fetch = require('node-fetch');
const memory = require('./memory');
const path = require('path');
const { callProviderByName, nowMs } = require('../src/core/services/llmRouter-service');

function env(name, fallback = null) {
  return process.env[name] || fallback;
}


function structuredLog(obj) {
  console.log(JSON.stringify(Object.assign({ ts: new Date().toISOString() }, obj)));
}

async function callOllama({ prompt, model, timeoutMs = 15000 }) {
  const base = env('OLLAMA_BASE_URL', 'http://localhost:11434');
  const mdl = model || env('OLLAMA_MODEL', 'qwen2.5-coder:7b');
  const url = `${base}/api/generate`;
  const body = { model: mdl, prompt };
  const start = nowMs();
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    const res = await fetch(url, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
      signal: ctl.signal
    });
    clearTimeout(t);
    const latency = nowMs() - start;
    if (!res.ok) {
      const txt = await res.text();
      structuredLog({ event: 'ollama.error', status: res.status, body: txt, model: mdl });
      return { success: false, error: `HTTP ${res.status}: ${txt}`, latency, model: mdl };
    }
    const json = await res.json();
    // Ollama usage fields vary; be conservative
    const usage = json.usage || {};
    return { success: true, response: json, usage, latency, model: mdl };
  } catch (e) {
    const latency = nowMs() - start;
    structuredLog({ event: 'ollama.exception', error: String(e), model: mdl });
    return { success: false, error: String(e), latency, model: mdl };
  }
}

async function callOpenRouter({ prompt, model, timeoutMs = 20000, apiKey }) {
  const mdl = model || env('OPENROUTER_MODEL', null);
  const key = apiKey || env('OPENROUTER_API_KEY');
  if (!key) return { success: false, error: 'missing OPENROUTER_API_KEY', latency: 0, model: mdl };
  const url = `https://api.openrouter.ai/v1/chat/completions`;
  const start = nowMs();
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    const body = {
      model: mdl,
      messages: [{ role: 'user', content: prompt }]
    };
    const res = await fetch(url, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` },
      signal: ctl.signal
    });
    clearTimeout(t);
    const latency = nowMs() - start;
    if (!res.ok) {
      const txt = await res.text();
      structuredLog({ event: 'openrouter.error', status: res.status, body: txt, model: mdl });
      return { success: false, error: `HTTP ${res.status}: ${txt}`, latency, model: mdl };
    }
    const json = await res.json();
    const usage = json.usage || {};
    let text = null;
    try {
      if (json.choices && json.choices.length) text = json.choices.map(c => c.message && c.message.content).join('\n');
    } catch (e) { text = null; }
    return { success: true, response: json, text, usage, latency, model: mdl };
  } catch (e) {
    const latency = nowMs() - start;
    structuredLog({ event: 'openrouter.exception', error: String(e), model: mdl });
    return { success: false, error: String(e), latency, model: mdl };
  }
}

// retry helper
async function withRetries(fn, attempts = 2, backoffMs = 500) {
  let lastErr = null;
  for (let i = 0; i < attempts; i++) {
    try {
      const r = await fn();
      return r;
    } catch (e) {
      lastErr = e;
      await new Promise(res => setTimeout(res, backoffMs * (i + 1)));
    }
  }
  throw lastErr;
}

async function send(opts = {}) {
  // input: { task, context, complexity, prompt }
  const { task = {}, context = {}, complexity = 1, prompt = '' } = opts;
  const cfg = { timeoutMs: 20000, retries: 2 };

  function selectProviderModel(complexity) {
    const c = Number(complexity || 1);
    if (c >= 1 && c <= 4) {
      const model = env('OLLAMA_MODEL', 'qwen2.5-coder:7b');
      return { provider: 'ollama', model, reason: `complexity ${c} -> local Ollama ${model}` };
    }
    if (c >= 5 && c <= 7) {
      const model = env('OPENROUTER_MODEL', 'qwen3-coder');
      return { provider: 'openrouter', model, reason: `complexity ${c} -> OpenRouter ${model}` };
    }
    // 8-10
    const model = env('OPENROUTER_MODEL', 'deepseek-r1');
    return { provider: 'openrouter', model, reason: `complexity ${c} -> OpenRouter ${model}` };
  }

  structuredLog({ event: 'llmRouter.request.start', complexity, task: task && task.name });

  const chosen = selectProviderModel(complexity);
  async function healthCheck(providerName, modelName) {
    try {
      const res = await callProviderByName(providerName, modelName, { timeoutMs: 3000 });
      return res && res.success;
    } catch (e) {
      return false;
    }
  }

  // run health check for chosen model
  const healthy = await healthCheck(chosen.provider, chosen.model);
  structuredLog({ event: 'llmRouter.health', provider: chosen.provider, model: chosen.model, healthy: !!healthy });

  // select primary (may fallback immediately if unhealthy)
  let primaryProvider = chosen.provider;
  let primaryModel = chosen.model;
  let reason = chosen.reason;
  if (!healthy) {
    if (chosen.provider === 'ollama') {
      primaryProvider = 'openrouter';
      primaryModel = env('OPENROUTER_MODEL', 'qwen3-coder');
      reason = `primary ${chosen.provider}:${chosen.model} unhealthy; falling back to ${primaryProvider}:${primaryModel}`;
    } else {
      primaryProvider = 'ollama';
      primaryModel = env('OLLAMA_MODEL', 'qwen2.5-coder:7b');
      reason = `primary ${chosen.provider}:${chosen.model} unhealthy; falling back to ${primaryProvider}:${primaryModel}`;
    }
  }

  structuredLog({ event: 'llmRouter.call', provider: primaryProvider, model: primaryModel, complexity });

  // attempt primary via local dispatcher
  const primary = await callProviderByName(primaryProvider, primaryModel, { prompt });
  if (!primary.success) {
    structuredLog({ event: 'llmRouter.primary_failed', provider: primaryProvider, model: primaryModel, error: primary.error });
    // fallback to the other provider
    const fallbackProvider = primaryProvider === 'openrouter' ? 'ollama' : 'openrouter';
    const fallbackModel = fallbackProvider === 'openrouter' ? env('OPENROUTER_MODEL', 'qwen3-coder') : env('OLLAMA_MODEL', 'qwen2.5-coder:7b');
    structuredLog({ event: 'llmRouter.fallback', from: primaryProvider, to: fallbackProvider, fallbackModel });
    const fb = await callProviderByName(fallbackProvider, fallbackModel, { prompt });
    if (!fb.success) {
      structuredLog({ event: 'llmRouter.failure', primary: primary.error, fallback: fb.error });
      return { provider: primaryProvider, model: primaryModel, complexity, reason, response: null, usage: primary.usage || {}, error: { primary: primary.error, fallback: fb.error } };
    }
    // persist usage
    try { memory.load(); } catch (e) {}
    try { memory.saveLLM && memory.saveLLM({ provider: fallbackProvider, model: fb.model, usage: fb.usage, latency: fb.latency, complexity }); } catch (e) {}
    const responseText = fb.text || (fb.response ? JSON.stringify(fb.response) : null);
    return { provider: fallbackProvider, model: fb.model, complexity, reason: `used fallback ${fallbackProvider}:${fb.model}`, response: responseText, usage: fb.usage || {} };
  }

  // primary success
  try { memory.load(); } catch (e) {}
  try { memory.saveLLM && memory.saveLLM({ provider: primaryProvider, model: primary.model, usage: primary.usage, latency: primary.latency, complexity }); } catch (e) {}
  const responseText = primary.text || (primary.response ? JSON.stringify(primary.response) : null);
  structuredLog({ event: 'llmRouter.primary_success', provider: primaryProvider, model: primary.model, latency: primary.latency });
  return { provider: primaryProvider, model: primary.model, complexity, reason, response: responseText, usage: primary.usage || {}, latency: primary.latency };
}


// Local provider dispatcher to avoid ESM service imports


module.exports = { send };
