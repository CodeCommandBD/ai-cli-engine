"use strict";

const { randomBytes } = require('crypto');
let _defaultMemory = null;
try {
  const mm = require('../ai-cli-engine/memory');
  _defaultMemory = (mm && mm.enabled && mm.defaultMemory) ? mm.defaultMemory : null;
} catch (e) {
  _defaultMemory = null;
}

function _nowMs() { return Date.now(); }
function _makeId() { return randomBytes(8).toString('hex'); }

const ALLOWED_TYPES = new Set(['state', 'tool', 'error', 'retry']);
const ALLOWED_STATUS = new Set(['success', 'failed', 'running']);

class ObservationHook {
  constructor(opts = {}) {
    this._observations = [];
    this._max = typeof opts.max === 'number' ? opts.max : 2000; // soft cap to avoid runaway growth
    this._memoryEngine = opts.memoryEngine || _defaultMemory;
  }

  _normalize(raw) {
    const obs = Object.assign({}, raw || {});
    if (!obs.id) obs.id = _makeId();
    if (!obs.timestamp) obs.timestamp = _nowMs();
    obs.contextId = obs.contextId == null ? (obs.context && obs.context.id) || 'global' : String(obs.contextId);
    obs.type = ALLOWED_TYPES.has(obs.type) ? obs.type : 'state';
    obs.status = ALLOWED_STATUS.has(obs.status) ? obs.status : (obs.error ? 'failed' : (obs.status === 'running' ? 'running' : 'success'));
    return obs;
  }

  addObservation(raw) {
    try {
      const obs = this._normalize(raw);
      // keep only the expected top-level fields to stay lightweight
      const record = {
        id: obs.id,
        type: obs.type,
        state: obs.state,
        tool: obs.tool,
        input: obs.input,
        output: obs.output,
        status: obs.status,
        contextId: String(obs.contextId),
        timestamp: Number(obs.timestamp)
      };
      this._observations.push(record);
      if (this._observations.length > this._max) this._observations.shift();
      // non-blocking ingestion into MemoryEngine (if available)
      try {
        const mem = this._memoryEngine;
        if (mem && typeof mem.ingestObservation === 'function') {
          try {
            setImmediate(() => {
              try { mem.ingestObservation(record); } catch (err) { try { console.error && console.error('MemoryEngine.ingestObservation failed', err); } catch (e) {} }
            });
          } catch (e) { /* swallow */ }
        }
      } catch (e) { /* swallow */ }
      return record;
    } catch (e) {
      return null;
    }
  }

  getAll() { return this._observations.slice(); }
  getByType(type) { return this._observations.filter((o) => o.type === type); }
  getByContext(contextId) { return this._observations.filter((o) => String(o.contextId) === String(contextId)); }
  clear() { this._observations = []; }
}

module.exports = ObservationHook;
