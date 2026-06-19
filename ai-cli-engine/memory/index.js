"use strict";

const MemoryEngine = require('../core/MemoryEngine');

// memory.enabled: default true, but disabled when NODE_ENV === 'test'
const envFlag = (typeof process.env.MEMORY_ENABLED !== 'undefined') ? (String(process.env.MEMORY_ENABLED).toLowerCase() === 'true') : null;
const enabled = envFlag !== null ? envFlag : (process.env.NODE_ENV !== 'test');

const defaultMemory = enabled ? new MemoryEngine({ root: process.cwd() }) : null;

module.exports = { MemoryEngine, defaultMemory, enabled };
