"use strict";

const EventEmitter = require('events');

function _sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

class StateMachine extends EventEmitter {
  constructor(options = {}) {
    super();
    const S = StateMachine.STATES;
    this.states = Object.values(S);
    this.transitions = options.transitions || StateMachine.DEFAULT_TRANSITIONS;
    this.defaultMaxRetries = typeof options.defaultMaxRetries === 'number' ? options.defaultMaxRetries : 3;
    this.defaultRetryDelayMs = typeof options.defaultRetryDelayMs === 'number' ? options.defaultRetryDelayMs : 500;
    this.current = options.initialState || S.IDLE;
    if (!this.states.includes(this.current)) throw new Error('invalid initial state: ' + this.current);

    this.history = [];
    this.stateRecords = {}; // last entered/exited info per state

    // promise chain to serialize transitions and prevent races
    this._pending = Promise.resolve();
  }

  // State constants
  static get STATES() {
    return {
      IDLE: 'IDLE',
      ANALYZE: 'ANALYZE',
      PLAN: 'PLAN',
      EXECUTE: 'EXECUTE',
      OBSERVE: 'OBSERVE',
      VALIDATE: 'VALIDATE',
      FIX: 'FIX',
      COMPLETE: 'COMPLETE',
      FAILED: 'FAILED',
    };
  }

  // Default allowed transitions graph
  static get DEFAULT_TRANSITIONS() {
    const S = StateMachine.STATES;
    return {
      [S.IDLE]: [S.ANALYZE],
      [S.ANALYZE]: [S.PLAN, S.FAILED],
      [S.PLAN]: [S.EXECUTE, S.FAILED],
      [S.EXECUTE]: [S.OBSERVE, S.FAILED],
      [S.OBSERVE]: [S.VALIDATE, S.EXECUTE, S.FAILED],
      [S.VALIDATE]: [S.COMPLETE, S.FIX, S.FAILED],
      [S.FIX]: [S.EXECUTE, S.FAILED],
      [S.COMPLETE]: [],
      [S.FAILED]: [],
    };
  }

  getState() {
    return this.current;
  }

  getHistory() {
    return this.history.slice();
  }

  allowedTransitions(fromState) {
    const s = typeof fromState === 'string' ? fromState : this.current;
    return Array.isArray(this.transitions[s]) ? this.transitions[s].slice() : [];
  }

  canTransitionTo(nextState, fromState) {
    const from = fromState || this.current;
    const allowed = this.allowedTransitions(from);
    return allowed.includes(nextState);
  }

  // internal enqueue helper to serialize transitions
  _enqueue(fn) {
    this._pending = this._pending.then(() => fn());
    return this._pending;
  }

  // Primary transition method
  // options: { handler: async function(context) {}, maxAttempts, retryDelayMs, context }
  async transitionTo(nextState, options = {}) {
    return this._enqueue(async () => {
      const S = StateMachine.STATES;
      if (!this.states.includes(nextState)) throw new Error('unknown state: ' + nextState);

      if (!this.canTransitionTo(nextState)) {
        const err = new Error(`invalid transition: ${this.current} -> ${nextState}`);
        this.emit('invalidTransition', { from: this.current, to: nextState, error: String(err) });
        throw err;
      }

      const handler = typeof options.handler === 'function' ? options.handler : null;
      const maxAttempts = typeof options.maxAttempts === 'number' ? options.maxAttempts : this.defaultMaxRetries;
      const retryDelayMs = typeof options.retryDelayMs === 'number' ? options.retryDelayMs : this.defaultRetryDelayMs;
      const context = options.context || {};

      const from = this.current;
      const transitionStartedAtMs = Date.now();
      const transitionEntry = {
        from,
        to: nextState,
        startedAt: new Date(transitionStartedAtMs).toISOString(),
        startedAtMs: transitionStartedAtMs,
        attempts: 0,
        success: false,
        endedAt: null,
        endedAtMs: null,
        error: null,
        result: null,
      };

      this.history.push(transitionEntry);
      this.emit('transition', Object.assign({}, transitionEntry));

      // mark exit of previous state
      try {
        const exitRec = this.stateRecords[from] || {};
        exitRec.exitedAt = new Date().toISOString();
        exitRec.exitedAtMs = Date.now();
        this.stateRecords[from] = exitRec;
        this.emit('exit', { state: from, to: nextState });
      } catch (e) { /* swallow */ }

      // set current to nextState (entering)
      this.current = nextState;
      const enterTsMs = Date.now();
      this.stateRecords[nextState] = Object.assign(this.stateRecords[nextState] || {}, { enteredAt: new Date(enterTsMs).toISOString(), enteredAtMs: enterTsMs, attempts: 0 });
      this.emit('enter', { state: nextState, context });

      // if no handler provided, mark success immediately
      if (!handler) {
        transitionEntry.success = true;
        transitionEntry.endedAt = new Date().toISOString();
        transitionEntry.endedAtMs = Date.now();
        transitionEntry.result = null;
        this.emit('entered', { state: nextState, result: null });
        if (nextState === S.COMPLETE) this.emit('complete');
        return null;
      }

      // execute handler with retry semantics
      let lastErr = null;
      for (let attempt = 1; attempt <= Math.max(1, maxAttempts); attempt++) {
        transitionEntry.attempts = attempt;
        this.stateRecords[nextState].attempts = attempt;
        try {
          const result = await handler({ state: nextState, attempt, context, machine: this });
          transitionEntry.success = true;
          transitionEntry.endedAt = new Date().toISOString();
          transitionEntry.endedAtMs = Date.now();
          transitionEntry.result = result === undefined ? null : result;
          this.emit('entered', { state: nextState, result });
          if (nextState === S.COMPLETE) this.emit('complete');
          return result;
        } catch (e) {
          lastErr = e;
          this.emit('stateError', { state: nextState, attempt, error: String(e) });
          if (attempt < maxAttempts) {
            this.emit('retry', { state: nextState, attempt, error: String(e), nextAttemptInMs: retryDelayMs });
            await _sleep(retryDelayMs);
            continue;
          }
          // exhausted attempts -> transition to FAILED (if allowed)
          transitionEntry.success = false;
          transitionEntry.error = String(e);
          transitionEntry.endedAt = new Date().toISOString();
          transitionEntry.endedAtMs = Date.now();

          // record failure history for FAILED transition
          const failedState = S.FAILED;
          // only move to FAILED if allowed from the failed state
          if (this.canTransitionTo(failedState, nextState)) {
            const failEntry = {
              from: nextState,
              to: failedState,
              startedAt: new Date().toISOString(),
              startedAtMs: Date.now(),
              attempts: attempt,
              success: false,
              endedAt: new Date().toISOString(),
              endedAtMs: Date.now(),
              error: String(e),
              result: null,
            };
            this.history.push(failEntry);
            this.current = failedState;
            this.stateRecords[failedState] = Object.assign(this.stateRecords[failedState] || {}, { enteredAt: new Date().toISOString(), enteredAtMs: Date.now(), attempts: 0 });
            this.emit('failed', { from: nextState, error: String(e) });
            this.emit('transition', Object.assign({}, failEntry));
          } else {
            // Can't move to FAILED directly; emit error and leave machine in current state
            this.emit('failed', { from: nextState, error: String(e), reason: 'cannot transition to FAILED from ' + nextState });
          }
          throw e;
        }
      }
      // unreachable
      if (lastErr) throw lastErr;
      return null;
    });
  }

  // helper to run a planned sequence of states (array) with handlers map
  // handlers: { STATE: async handler }
  async runSequence(sequence = [], handlers = {}, options = {}) {
    for (const st of sequence) {
      await this.transitionTo(st, { handler: handlers[st], maxAttempts: (options.maxAttempts && options.maxAttempts[st]) || this.defaultMaxRetries, retryDelayMs: (options.retryDelayMs && options.retryDelayMs[st]) || this.defaultRetryDelayMs, context: options.context || {} });
      if (this.current === StateMachine.STATES.FAILED) break;
    }
    return this.current;
  }

  // reset machine to an initial state (clears history optionally)
  reset(initialState, opts = {}) {
    const s = initialState || StateMachine.STATES.IDLE;
    if (!this.states.includes(s)) throw new Error('invalid reset state: ' + s);
    this.current = s;
    if (opts.clearHistory) this.history = [];
    this.emit('reset', { state: s });
  }
}

module.exports = StateMachine;
