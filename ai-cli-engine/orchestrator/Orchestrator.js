"use strict";

const EventEmitter = require('events');
const StateMachine = require('../src/core/state-machine');
const ToolRouter = require('./ToolRouter');
const path = require('path');
let _defaultMemory = null;
try {
  const mm = require('../memory');
  _defaultMemory = (mm && mm.enabled && mm.defaultMemory) ? mm.defaultMemory : null;
} catch (e) { _defaultMemory = null; }

class Orchestrator extends EventEmitter {
  constructor(opts = {}) {
    super();
    this.root = opts.root || process.cwd();
    this.stateMachine = opts.stateMachine || new StateMachine();
    this.toolRouter = opts.toolRouter || new ToolRouter({ root: this.root });
    this._lock = false; // simple mutex to ensure single active task
    this.maxRetries = typeof opts.maxRetries === 'number' ? opts.maxRetries : 2;
    this._memoryEngine = opts.memoryEngine || _defaultMemory;

    // re-emit interesting state machine events
    this.stateMachine.on && this.stateMachine.on('transition', (info) => this.emit('state:transition', info));
    this.stateMachine.on && this.stateMachine.on('entered', (info) => this.emit('state:entered', info));
    this.stateMachine.on && this.stateMachine.on('failed', (info) => this.emit('state:failed', info));
    this.stateMachine.on && this.stateMachine.on('invalidTransition', (info) => this.emit('state:invalid', info));

    // optionally attach an observation hook if provided in opts
    if (opts.observationHook) {
      this._observationHook = opts.observationHook;
      this._attachObservability();
    }
  }

  _attachObservability() {
    try {
      const hook = this._observationHook;
      if (!hook || !hook.addObservation) return;
      // helper to extract context id safely
      const _ctxId = (info) => {
        if (!info) return 'global';
        if (info.context && info.context.task && info.context.task.name) return info.context.task.name;
        if (info.task && info.task.name) return info.task.name;
        if (info.context && info.context.id) return info.context.id;
        if (info.task && typeof info.task === 'string') return info.task;
        return 'global';
      };

      // state machine events
      this.stateMachine.on('transition', (info) => {
        hook.addObservation({ type: 'state', state: info.from + '->' + info.to, status: 'running', contextId: _ctxId(info) });
      });
      this.stateMachine.on('enter', (info) => {
        hook.addObservation({ type: 'state', state: info.state, status: 'running', contextId: _ctxId(info) });
      });
      this.stateMachine.on('exit', (info) => {
        hook.addObservation({ type: 'state', state: info.state, status: 'success', contextId: _ctxId(info) });
      });
      this.stateMachine.on('invalidTransition', (info) => {
        hook.addObservation({ type: 'error', state: info.from + '->' + info.to, status: 'failed', contextId: _ctxId(info), output: info.error });
      });
      this.stateMachine.on('failed', (info) => {
        hook.addObservation({ type: 'error', state: info.from, status: 'failed', contextId: _ctxId(info), output: info.error });
      });

        // state-level retry and stateError
        this.stateMachine.on('retry', (info) => {
          hook.addObservation({ type: 'retry', state: info.state, status: 'running', contextId: _ctxId(info), output: info.error });
        });
        this.stateMachine.on('stateError', (info) => {
          hook.addObservation({ type: 'error', state: info.state, status: 'failed', contextId: _ctxId(info), output: info.error });
        });

        // orchestrator lifecycle events
        const mem = this._memoryEngine;
        this.on('task:start', (info) => {
          try { hook.addObservation({ type: 'state', state: 'task:start', status: 'running', contextId: (info && info.task && info.task.name) || 'global' }); } catch (e) {}
          if (mem && typeof mem.recordTask === 'function') {
            try {
              setImmediate(() => {
                try { mem.recordTask({ task: (info && info.task) || { name: 'global' }, timestamp: new Date().toISOString(), result: 'started' }); } catch (err) { try { console.error && console.error('MemoryEngine.recordTask failed', err); } catch (e) {} }
              });
            } catch (e) {}
          }
        });
        this.on('task:complete', (info) => {
          try { hook.addObservation({ type: 'state', state: 'task:complete', status: 'success', contextId: (info && info.task && info.task.name) || 'global' }); } catch (e) {}
          if (mem && typeof mem.recordTask === 'function') {
            try {
              setImmediate(() => {
                try { mem.recordTask({ task: (info && info.task) || { name: 'global' }, timestamp: new Date().toISOString(), result: 'completed', ctx: info && info.ctx }); } catch (err) { try { console.error && console.error('MemoryEngine.recordTask failed', err); } catch (e) {} }
              });
            } catch (e) {}
          }
        });
        this.on('task:failed', (info) => {
          try { hook.addObservation({ type: 'error', state: 'task:failed', status: 'failed', contextId: (info && info.task && info.task.name) || 'global', output: info && info.error }); } catch (e) {}
          if (mem && typeof mem.recordIssue === 'function') {
            try {
              setImmediate(() => {
                try { mem.recordIssue({ issue: info && info.error ? String(info.error) : 'task failed', severity: 'high', status: 'open', task: info && info.task }); } catch (err) { try { console.error && console.error('MemoryEngine.recordIssue failed', err); } catch (e) {} }
              });
            } catch (e) {}
          }
        });
        this.on('retry:attempt', (info) => {
          try { hook.addObservation({ type: 'retry', state: 'retry:attempt', status: 'running', contextId: (info && info.step && info.step.contextId) || (info && info.step && info.step.command) || 'global', output: info }); } catch (e) {}
          if (mem && typeof mem.recordFix === 'function') {
            try {
              setImmediate(() => {
                try { mem.recordFix({ issueId: null, fixSummary: `retry attempt: ${JSON.stringify(info)}` }); } catch (err) { try { console.error && console.error('MemoryEngine.recordFix failed', err); } catch (e) {} }
              });
            } catch (e) {}
          }
        });

      // Note: ToolRouter is instrumented directly; do not wrap executeStep here to avoid duplication.
      // Attach hook to the toolRouter instance so tool observations use the same hook
      if (this.toolRouter) {
        try { this.toolRouter._observationHook = hook; } catch (e) {}
      }
    } catch (e) { /* do not crash orchestrator if observability fails */ }
  }

  async _acquireLock() {
    while (this._lock) {
      await new Promise((r) => setTimeout(r, 50));
    }
    this._lock = true;
  }

  _releaseLock() { this._lock = false; }

  _makeContext(task) {
    return {
      task: task || { name: 'unnamed' },
      plan: null,
      currentStep: null,
      results: [],
      errors: [],
      attempts: 0,
      timestamps: { startedAt: Date.now() }
    };
  }

  async run(task) {
    await this._acquireLock();
    try {
      const ctx = this._makeContext(task);
      // set tool router context id for downstream tool observations
      if (this.toolRouter && typeof this.toolRouter.setContextId === 'function') {
        try { this.toolRouter.setContextId(ctx.task && ctx.task.name ? ctx.task.name : 'global'); } catch (e) {}
      }
      this.emit('task:start', { task: ctx.task });

      // map state handlers
      // ensure state machine is reset to IDLE before starting a new run
      try { this.stateMachine.reset(); } catch (e) {}

      const handlers = {
        ANALYZE: async (stateCtx) => {
          // analysis step: gather discovery and code search
          const res = await this.toolRouter.searchCode(stateCtx.task.query || stateCtx.task.name || '');
          ctx.results.push(res);
          return { ok: true, out: res };
        },
        PLAN: async (stateCtx) => {
          // planning is a noop for now; record step
          const plan = { planId: `plan-${Date.now()}`, steps: [] };
          ctx.plan = plan;
          ctx.results.push({ tool: 'plan', output: plan, status: 'ok' });
          return { ok: true, out: plan };
        },
        EXECUTE: async (stateCtx) => {
          // execute a single step from plan or run a default command
          const step = (ctx.plan && ctx.plan.steps && ctx.plan.steps[ctx.currentStep]) || stateCtx.task.step || { tool: 'run', command: 'simulate:ok' };
          ctx.currentStep = ctx.currentStep == null ? 0 : ctx.currentStep;
          const out = await this.toolRouter.executeStep(step, ctx);
          ctx.results.push(out);
          if (out && out.status === 'ok') return { ok: true, out };
          // retry logic
          ctx.attempts = (ctx.attempts || 0) + 1;
          if (ctx.attempts <= this.maxRetries) {
            this.emit('retry:attempt', { attempt: ctx.attempts, step });
            return { ok: false, retry: true, reason: out && out.error || 'execute_failed' };
          }
          return { ok: false, retry: false, reason: out && out.error || 'execute_failed' };
        },
        VALIDATE: async (stateCtx) => {
          // validation pass-through
          const ok = true;
          ctx.results.push({ tool: 'validate', output: ok, status: 'ok' });
          return { ok };
        },
        FIX: async (stateCtx) => {
          // attempt a fix using applyPatch if provided
          if (stateCtx.task && stateCtx.task.patch) {
            const out = await this.toolRouter.applyPatch(stateCtx.task.patch || {});
            ctx.results.push(out);
            return { ok: out && out.status === 'ok', out };
          }
          // nothing to do
          return { ok: false, reason: 'no_fix_available' };
        },
        OBSERVE: async (stateCtx) => {
          // no-op observer
          ctx.results.push({ tool: 'observe', status: 'ok' });
          return { ok: true };
        },
        COMPLETE: async (stateCtx) => {
          ctx.timestamps.completedAt = Date.now();
          this.emit('task:complete', { task: ctx.task, ctx });
          return { ok: true };
        }
      };

      // run sequence using StateMachine.runSequence
      const seq = [
        StateMachine.STATES.ANALYZE,
        StateMachine.STATES.PLAN,
        StateMachine.STATES.EXECUTE,
        StateMachine.STATES.OBSERVE,
        StateMachine.STATES.VALIDATE,
        StateMachine.STATES.COMPLETE
      ];

      // handlers need to be in the format expected by runSequence: name -> fn
      const h = {};
      for (const s of seq) {
        const key = s;
        h[key] = async (info) => {
          // merge orchestrator ctx into handler info so handlers can access `task`, `plan`, etc. directly
          const merged = Object.assign({}, info, ctx || {});
          const res = await (handlers[key] ? handlers[key](merged) : { ok: true });
          // if handler indicates retry request, throw to trigger StateMachine retry semantics
          if (res && res.retry) {
            const err = new Error('orchestrator.retry_requested:' + (res.reason || 'retry')); err._retry = true; err._reason = res.reason || null; throw err;
          }
          return res;
        };
      }

      // run with state machine API
      try {
        await this.stateMachine.runSequence(seq, h, { task: ctx.task });
        this.emit('task:finished', { task: ctx.task, ctx });
        return ctx;
      } catch (e) {
        ctx.errors.push(String(e));
        this.emit('task:failed', { task: ctx.task, error: String(e), ctx });
        return ctx;
      }
    } finally {
      // reset tool router context id
      if (this.toolRouter && typeof this.toolRouter.setContextId === 'function') {
        try { this.toolRouter.setContextId('global'); } catch (e) {}
      }
      this._releaseLock();
    }
  }
}

module.exports = Orchestrator;
