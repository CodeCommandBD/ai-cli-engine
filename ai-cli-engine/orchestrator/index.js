"use strict";

const Orchestrator = require('./Orchestrator');
const ToolRouter = require('./ToolRouter');
const observability = require('../../observability');

let _instance = null;

function getInstance(opts = {}) {
  if (_instance) {
    // if a hook is provided after creation, attach it
    if (opts.observationHook && !_instance._observationHook) {
      _instance._observationHook = opts.observationHook;
      try { _instance._attachObservability(); } catch (e) { /* ignore */ }
    }
    return _instance;
  }
  _instance = new Orchestrator({ root: opts.root || process.cwd(), toolRouter: new ToolRouter({ root: opts.root || process.cwd() }), observationHook: opts.observationHook || observability.default });
  return _instance;
}

module.exports = { Orchestrator, ToolRouter, getInstance };
