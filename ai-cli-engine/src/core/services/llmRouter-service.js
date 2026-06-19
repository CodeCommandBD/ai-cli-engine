// LLM router service with lightweight Ollama/OpenRouter support.
// Exports: `callProviderByName(provider, modelOrPrompt, options)` and `nowMs()`.
// Designed to never throw — returns structured { success, error } responses.

const fetch = require('node-fetch');

function nowMs() {
	return Date.now();
}

function _withTimeout(promise, ms) {
	let timeout = null;
	const t = new Promise((_, rej) => {
		timeout = setTimeout(() => rej(new Error('timeout')), ms || 15000);
	});
	return Promise.race([promise, t]).finally(() => { if (timeout) clearTimeout(timeout); });
}

async function _callOllama(prompt, model, timeoutMs) {
	const base = process.env.OLLAMA_BASE_URL || 'http://localhost:11434';
	const mdl = model || process.env.OLLAMA_MODEL || 'qwen2.5-coder:7b';
	const url = `${base}/api/generate`;
	const start = nowMs();
	try {
		const body = { model: mdl, prompt };
		const res = await _withTimeout(fetch(url, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }), timeoutMs || 15000);
		if (!res.ok) {
			const txt = await res.text().catch(() => '');
			return { success: false, error: `HTTP ${res.status}: ${txt}`, latency: nowMs() - start };
		}
		const json = await res.json().catch(() => null);
		const text = json && json.output ? (Array.isArray(json.output) ? json.output.map(o => o.content || '').join('\n') : JSON.stringify(json)) : null;
		return { success: true, response: json, text, usage: (json && json.usage) || {}, model: mdl, latency: nowMs() - start };
	} catch (e) {
		return { success: false, error: String(e), latency: nowMs() - start };
	}
}

async function _callOpenRouter(prompt, model, timeoutMs, apiKey) {
	const key = apiKey || process.env.OPENROUTER_API_KEY;
	if (!key) return { success: false, error: 'missing OPENROUTER_API_KEY', latency: 0 };
	const mdl = model || process.env.OPENROUTER_MODEL || null;
	const url = `https://api.openrouter.ai/v1/chat/completions`;
	const start = nowMs();
	try {
		const body = { model: mdl, messages: [{ role: 'user', content: prompt }] };
		const res = await _withTimeout(fetch(url, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` } }), timeoutMs || 20000);
		if (!res.ok) {
			const txt = await res.text().catch(() => '');
			return { success: false, error: `HTTP ${res.status}: ${txt}`, latency: nowMs() - start };
		}
		const json = await res.json().catch(() => null);
		let text = null;
		try {
			if (json && json.choices && json.choices.length) text = json.choices.map(c => (c.message && c.message.content) || c.text || '').join('\n');
		} catch (e) { text = null; }
		return { success: true, response: json, text, usage: (json && json.usage) || {}, model: mdl, latency: nowMs() - start };
	} catch (e) {
		return { success: false, error: String(e), latency: nowMs() - start };
	}
}

async function callProviderByName(provider, modelOrPrompt, options = {}) {
	const prov = String(provider || (options && options.provider) || 'unknown').toLowerCase();
	const start = nowMs();
	try {
		const timeoutMs = typeof options.timeoutMs === 'number' ? options.timeoutMs : 15000;
		const apiKey = options.apiKey || process.env.OPENROUTER_API_KEY || process.env.OPENAI_API_KEY;
		// Determine prompt vs model: prefer explicit options.prompt; otherwise if modelOrPrompt looks long treat as prompt
		const prompt = options.prompt || (typeof modelOrPrompt === 'string' && modelOrPrompt.length > 200 ? modelOrPrompt : options.modelPrompt || null) || options.modelPrompt || null;
		const model = options.model || (typeof modelOrPrompt === 'string' && (modelOrPrompt.length < 200) ? modelOrPrompt : options.model) || null;

		if (prov === 'ollama') {
			const p = prompt || (options.healthCheck ? 'ping' : 'Hello');
			const res = await _callOllama(p, model, timeoutMs);
			return Object.assign({ provider: 'ollama', model: model || undefined }, res);
		}
		if (prov === 'openrouter') {
			const p = prompt || (options.healthCheck ? 'ping' : 'Hello');
			const res = await _callOpenRouter(p, model, timeoutMs, apiKey);
			return Object.assign({ provider: 'openrouter', model: model || undefined }, res);
		}

		// openai stub: return not configured unless API key present
		if (prov === 'openai') {
			if (!apiKey) return { provider: 'openai', success: false, error: 'missing OPENAI_API_KEY', latency: nowMs() - start };
			return { provider: 'openai', success: false, error: 'openai support not implemented in this build', latency: nowMs() - start };
		}

		return { provider: prov, success: false, error: `unknown provider: ${provider}`, latency: nowMs() - start };
	} catch (e) {
		return { provider: provider, success: false, error: String(e), latency: nowMs() - start };
	}
}

module.exports = { callProviderByName, nowMs };