"use strict";

const fs = require('fs');
const path = require('path');
const coreToolRouter = require('../core/toolRouter');
const patchEngine = require('../core/patchEngine');
const observability = require('../../observability');

class ToolRouter {
  constructor(options = {}) {
    this.root = options.root || process.cwd();
    this._simState = {}; // used for test simulations (simulate:flaky)
  }

  _now() { return new Date().toISOString(); }

  async readFile(filePath) {
    try {
      const abs = path.resolve(this.root, filePath);
      const content = fs.readFileSync(abs, 'utf8');
      const obs = { type: 'tool', tool: 'readFile', input: { filePath: String(filePath) }, output: content, status: 'success', contextId: this._contextId || 'unknown', timestamp: Date.now() };
      try { (this._observationHook || observability.default).addObservation(obs); } catch (e) {}
      return { tool: 'readFile', input: { filePath: String(filePath) }, output: content, status: 'ok', timestamp: this._now() };
    } catch (e) {
      const obs = { type: 'tool', tool: 'readFile', input: { filePath: String(filePath) }, output: null, status: 'failed', contextId: this._contextId || 'unknown', error: String(e), timestamp: Date.now() };
      try { (this._observationHook || observability.default).addObservation(obs); } catch (e) {}
      return { tool: 'readFile', input: { filePath: String(filePath) }, output: null, status: 'error', error: String(e), timestamp: this._now() };
    }
  }

  async writeFile(filePath, content) {
    try {
      const abs = path.resolve(this.root, filePath);
      const dir = path.dirname(abs);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(abs, String(content || ''), 'utf8');
      const obs = { type: 'tool', tool: 'writeFile', input: { filePath: String(filePath), content: String(content || '') }, output: true, status: 'success', contextId: this._contextId || 'unknown', timestamp: Date.now() };
      try { (this._observationHook || observability.default).addObservation(obs); } catch (e) {}
      return { tool: 'writeFile', input: { filePath: String(filePath), content: String(content || '') }, output: true, status: 'ok', timestamp: this._now() };
    } catch (e) {
      const obs = { type: 'tool', tool: 'writeFile', input: { filePath: String(filePath) }, output: null, status: 'failed', contextId: this._contextId || 'unknown', error: String(e), timestamp: Date.now() };
      try { (this._observationHook || observability.default).addObservation(obs); } catch (e) {}
      return { tool: 'writeFile', input: { filePath: String(filePath) }, output: null, status: 'error', error: String(e), timestamp: this._now() };
    }
  }

  async applyPatch(patchObj, opts = {}) {
    try {
      const res = patchEngine.applyPatch(patchObj, Object.assign({ root: this.root }, opts));
      const obs = { type: 'tool', tool: 'apply_patch', input: patchObj, output: res, status: 'success', contextId: this._contextId || 'unknown', timestamp: Date.now() };
      try { (this._observationHook || observability.default).addObservation(obs); } catch (e) {}
      return { tool: 'apply_patch', input: patchObj, output: res, status: 'ok', timestamp: this._now() };
    } catch (e) {
      const obs = { type: 'tool', tool: 'apply_patch', input: patchObj, output: null, status: 'failed', contextId: this._contextId || 'unknown', error: String(e), timestamp: Date.now() };
      try { (this._observationHook || observability.default).addObservation(obs); } catch (e) {}
      return { tool: 'apply_patch', input: patchObj, output: null, status: 'error', error: String(e), timestamp: this._now() };
    }
  }

  // run_command supports a small test simulation protocol:
  // - simulate:ok -> succeeds
  // - simulate:fail -> fails
  // - simulate:flaky -> fails first call then succeeds
  async runCommand(command, opts = {}) {
    try {
      const input = { command: String(command), opts: opts };
      // simulation hooks
      if (input.command && input.command.startsWith('simulate:')) {
        const key = input.command;
          if (key === 'simulate:ok') {
            const obs = { type: 'tool', tool: 'run_command', input, output: 'ok', status: 'success', contextId: this._contextId || 'unknown', timestamp: Date.now() };
            try { (this._observationHook || observability.default).addObservation(obs); } catch (e) {}
            return { tool: 'run_command', input, output: 'ok', status: 'ok', timestamp: this._now() };
        }
        if (key === 'simulate:fail') {
          const obs = { type: 'tool', tool: 'run_command', input, output: null, status: 'failed', contextId: this._contextId || 'unknown', error: 'simulated failure', timestamp: Date.now() };
          try { (this._observationHook || observability.default).addObservation(obs); } catch (e) {}
          return { tool: 'run_command', input, output: null, status: 'error', error: 'simulated failure', timestamp: this._now() };
        }
        if (key === 'simulate:flaky') {
          this._simState[key] = this._simState[key] || 0;
          this._simState[key]++;
          if (this._simState[key] >= 2) {
            const obs = { type: 'tool', tool: 'run_command', input, output: 'ok-after-flaky', status: 'success', contextId: this._contextId || 'unknown', timestamp: Date.now() };
            try { (this._observationHook || observability.default).addObservation(obs); } catch (e) {}
            return { tool: 'run_command', input, output: 'ok-after-flaky', status: 'ok', timestamp: this._now() };
          }
          const obs = { type: 'tool', tool: 'run_command', input, output: null, status: 'failed', contextId: this._contextId || 'unknown', error: 'simulated flaky failure', timestamp: Date.now() };
          try { (this._observationHook || observability.default).addObservation(obs); } catch (e) {}
          return { tool: 'run_command', input, output: null, status: 'error', error: 'simulated flaky failure', timestamp: this._now() };
        }
      }

      // delegate to core tool router for real commands
      try {
        const coreRes = await coreToolRouter.runCommand(input.command, { cwd: this.root, timeout: opts.timeout || 30 * 1000 });
        const obs = { type: 'tool', tool: 'run_command', input, output: coreRes && coreRes.output ? String(coreRes.output) : null, status: 'success', contextId: this._contextId || 'unknown', timestamp: Date.now() };
        try { (this._observationHook || observability.default).addObservation(obs); } catch (e) {}
        return { tool: 'run_command', input, output: coreRes && coreRes.output ? String(coreRes.output) : null, status: 'ok', timestamp: this._now() };
      } catch (e) {
        const obs = { type: 'tool', tool: 'run_command', input, output: null, status: 'failed', contextId: this._contextId || 'unknown', error: String(e), timestamp: Date.now() };
        try { (this._observationHook || observability.default).addObservation(obs); } catch (e) {}
        return { tool: 'run_command', input, output: null, status: 'error', error: String(e), timestamp: this._now() };
      }
    } catch (e) {
      const obs = { type: 'tool', tool: 'run_command', input: { command: String(command) }, output: null, status: 'failed', contextId: this._contextId || 'unknown', error: String(e), timestamp: Date.now() };
      try { (this._observationHook || observability.default).addObservation(obs); } catch (e) {}
      return { tool: 'run_command', input: { command: String(command) }, output: null, status: 'error', error: String(e), timestamp: this._now() };
    }
  }

  // search_code: simple substring search across repository files (excludes node_modules and .git)
  async searchCode(query) {
    try {
      const results = [];
      const walk = (dir) => {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const e of entries) {
          try {
            if (e.name === 'node_modules' || e.name === '.git' || e.name === '.memory') continue;
            const p = path.join(dir, e.name);
            if (e.isDirectory()) walk(p);
            else {
              try {
                const txt = fs.readFileSync(p, 'utf8');
                if (String(txt).includes(query)) results.push({ file: path.relative(this.root, p), match: query });
              } catch (e) {}
            }
          } catch (e) {}
        }
      };
      walk(this.root);
      const obs = { type: 'tool', tool: 'search_code', input: { query }, output: results, status: 'success', contextId: this._contextId || 'unknown', timestamp: Date.now() };
      try { (this._observationHook || observability.default).addObservation(obs); } catch (e) {}
      return { tool: 'search_code', input: { query }, output: results, status: 'ok', timestamp: this._now() };
    } catch (e) {
      const obs = { type: 'tool', tool: 'search_code', input: { query }, output: null, status: 'failed', contextId: this._contextId || 'unknown', error: String(e), timestamp: Date.now() };
      try { (this._observationHook || observability.default).addObservation(obs); } catch (e) {}
      return { tool: 'search_code', input: { query }, output: null, status: 'error', error: String(e), timestamp: this._now() };
    }
  }

  async executeStep(step, context) {
    const t = (step && step.tool) || 'noop';
    const ts = this._now();
    try {
      if (t === 'read') return await this.readFile(step.path);
      if (t === 'write') return await this.writeFile(step.path, step.content || '');
      if (t === 'apply_patch') return await this.applyPatch(step.patch || {}, { root: this.root });
      if (t === 'run') return await this.runCommand(step.command || '', step.opts || {});
      if (t === 'search') return await this.searchCode(step.pattern || '');
      if (t === 'noop') return { tool: 'noop', input: null, output: null, status: 'ok', timestamp: ts };
      return { tool: t, input: step, output: 'unknown tool', status: 'error', timestamp: ts };
    } catch (e) {
      return { tool: t, input: step, output: String(e), status: 'error', timestamp: ts };
    }
  }

  setContextId(id) { this._contextId = id; }
}

module.exports = ToolRouter;
