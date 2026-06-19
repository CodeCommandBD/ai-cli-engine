"use strict";

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function _nowIso() { return new Date().toISOString(); }
function _nowMs() { return Date.now(); }
function _makeId() { return crypto.randomBytes(8).toString('hex'); }

const DEFAULT_SCHEMA = () => ({
  version: 1,
  createdAt: _nowIso(),
  updatedAt: _nowIso(),
  projectSummary: {},
  architectureDecisions: [],
  knownIssues: [],
  recentTasks: [],
  fixHistory: [],
  observationStats: {},
  archivedTasks: [],
  archivedFixes: []
});

class MemoryEngine {
  constructor(opts = {}) {
    this.root = opts.root || process.cwd();
    this.memoryDir = path.join(this.root, '.memory');
    this.memoryPath = path.join(this.memoryDir, 'memory.json');
    this.tmpPath = this.memoryPath + '.tmp';
    this.backupsDir = path.join(this.memoryDir, 'backups');
    this._memory = null;
    this.maxRecentTasks = typeof opts.maxRecentTasks === 'number' ? opts.maxRecentTasks : 100;
    this.maxFixHistory = typeof opts.maxFixHistory === 'number' ? opts.maxFixHistory : 200;
    this._observationHook = opts.observationHook || null;

    try { fs.mkdirSync(this.memoryDir, { recursive: true }); } catch (e) {}
    try { fs.mkdirSync(this.backupsDir, { recursive: true }); } catch (e) {}

    if (this._observationHook && this._observationHook.addObservation) {
      this._patchObservationHook(this._observationHook);
    }
  }

  _patchObservationHook(hook) {
    if (!hook || !hook.addObservation) return;
    if (hook.__memoryEnginePatched) return; // idempotent
    const orig = hook.addObservation.bind(hook);
    const self = this;
    hook.addObservation = function (raw) {
      const rec = orig(raw);
      try { self.ingestObservation(rec); } catch (e) { /* swallow */ }
      return rec;
    };
    hook.__memoryEnginePatched = true;
    hook.__memoryEngineOrig = orig;
  }

  _unpatchObservationHook(hook) {
    if (!hook || !hook.addObservation) return;
    if (!hook.__memoryEnginePatched) return;
    if (hook.__memoryEngineOrig) hook.addObservation = hook.__memoryEngineOrig;
    delete hook.__memoryEnginePatched;
    delete hook.__memoryEngineOrig;
  }

  _validateMemory(m) {
    if (!m || typeof m !== 'object') return false;
    if (typeof m.version !== 'number') return false;
    if (!Array.isArray(m.architectureDecisions)) return false;
    if (!Array.isArray(m.knownIssues)) return false;
    if (!Array.isArray(m.recentTasks)) return false;
    if (!Array.isArray(m.fixHistory)) return false;
    if (!m.observationStats || typeof m.observationStats !== 'object') return false;
    return true;
  }

  load() {
    try {
      if (!fs.existsSync(this.memoryPath)) {
        this._memory = DEFAULT_SCHEMA();
        this._memory.createdAt = _nowIso();
        this._memory.updatedAt = _nowIso();
        this.save();
        return this._memory;
      }
      const txt = fs.readFileSync(this.memoryPath, 'utf8');
      try {
        const parsed = JSON.parse(txt);
        if (!this._validateMemory(parsed)) throw new Error('invalid-schema');
        this._memory = parsed;
        return this._memory;
      } catch (e) {
        return this._recoverFromCorruption(txt);
      }
    } catch (e) {
      this._memory = DEFAULT_SCHEMA();
      this._memory.createdAt = _nowIso();
      this._memory.updatedAt = _nowIso();
      try { this.save(); } catch (e2) {}
      return this._memory;
    }
  }

  _recoverFromCorruption(badText) {
    try {
      const ts = Date.now();
      const corruptName = `memory-corrupt-${ts}.json`;
      const corruptPath = path.join(this.backupsDir, corruptName);
      try { fs.writeFileSync(corruptPath, badText, 'utf8'); } catch (e) {}

      const candidates = (fs.readdirSync(this.backupsDir) || []).filter((f) => f.match(/^memory-.*\.json$/)).sort().reverse();
      for (const c of candidates) {
        try {
          const p = path.join(this.backupsDir, c);
          const txt = fs.readFileSync(p, 'utf8');
          const parsed = JSON.parse(txt);
          if (this._validateMemory(parsed)) {
            this._memory = parsed;
            this.save();
            return this._memory;
          }
        } catch (e) { continue; }
      }
      this._memory = DEFAULT_SCHEMA();
      this._memory.createdAt = _nowIso();
      this._memory.updatedAt = _nowIso();
      this.save();
      return this._memory;
    } catch (e) {
      this._memory = DEFAULT_SCHEMA();
      this._memory.createdAt = _nowIso();
      this._memory.updatedAt = _nowIso();
      try { this.save(); } catch (e2) {}
      return this._memory;
    }
  }

  save() {
    if (!this._memory) this._memory = DEFAULT_SCHEMA();
    this._memory.updatedAt = _nowIso();
    const data = JSON.stringify(this._memory, null, 2);
    try { fs.mkdirSync(this.memoryDir, { recursive: true }); } catch (e) {}
    try { fs.mkdirSync(this.backupsDir, { recursive: true }); } catch (e) {}

    try {
      if (fs.existsSync(this.memoryPath)) {
        const bname = `memory-${Date.now()}.json`;
        const bpath = path.join(this.backupsDir, bname);
        try { fs.copyFileSync(this.memoryPath, bpath); } catch (e) {}
      }
    } catch (e) {}

    try {
      fs.writeFileSync(this.tmpPath, data, { encoding: 'utf8' });
      try { JSON.parse(fs.readFileSync(this.tmpPath, 'utf8')); } catch (e) { throw e; }
      try {
        if (fs.existsSync(this.memoryPath)) {
          try { fs.unlinkSync(this.memoryPath); } catch (e) {}
        }
        fs.renameSync(this.tmpPath, this.memoryPath);
      } catch (e) {
        try { fs.copyFileSync(this.tmpPath, this.memoryPath); fs.unlinkSync(this.tmpPath); } catch (e2) { throw e2; }
      }
    } catch (e) {
      try { if (fs.existsSync(this.tmpPath)) fs.unlinkSync(this.tmpPath); } catch (e2) {}
      throw e;
    }
  }

  getMemory() { if (!this._memory) this.load(); return this._memory; }

  update(mutator) {
    if (!this._memory) this.load();
    try {
      mutator(this._memory);
      this._compressIfNeeded();
      this.save();
    } catch (e) { throw e; }
    return this._memory;
  }

  reset() {
    this._memory = DEFAULT_SCHEMA();
    this._memory.createdAt = _nowIso();
    this._memory.updatedAt = _nowIso();
    this.save();
    return this._memory;
  }

  recordDecision(dec) {
    if (!dec) return null;
    if (!this._memory) this.load();
    const entry = Object.assign({}, dec);
    entry.id = entry.id || _makeId();
    entry.timestamp = entry.timestamp || _nowIso();
    this._memory.architectureDecisions.push(entry);
    this._memory.updatedAt = _nowIso();
    this.save();
    return entry;
  }

  recordIssue(issue) {
    if (!issue) return null;
    if (!this._memory) this.load();
    const text = (issue.issue || issue.message || String(issue || '')).trim();
    const severity = issue.severity || 'low';
    const now = _nowIso();
    const lower = String(text).toLowerCase();
    const existing = this._memory.knownIssues.find((i) => String(i.issue || '').toLowerCase() === lower);
    if (existing) {
      existing.lastSeen = now;
      existing.severity = severity || existing.severity;
      existing.status = issue.status || existing.status || 'open';
      this._memory.updatedAt = _nowIso();
      this.save();
      return existing;
    }
    const entry = {
      id: issue.id || _makeId(),
      issue: text,
      severity: severity,
      status: issue.status || 'open',
      firstSeen: now,
      lastSeen: now
    };
    this._memory.knownIssues.push(entry);
    this._memory.updatedAt = _nowIso();
    this.save();
    return entry;
  }

  recordFix(fix) {
    if (!fix) return null;
    if (!this._memory) this.load();
    const entry = {
      id: fix.id || _makeId(),
      issueId: fix.issueId || null,
      fixSummary: fix.fixSummary || fix.summary || String(fix),
      timestamp: fix.timestamp || _nowIso()
    };
    this._memory.fixHistory.push(entry);
    this._memory.updatedAt = _nowIso();
    this._compressIfNeeded();
    this.save();
    return entry;
  }

  recordTask(task) {
    if (!task) return null;
    if (!this._memory) this.load();
    const entry = {
      id: task.id || _makeId(),
      task: task.task || task.name || String(task),
      summary: task.summary || null,
      timestamp: task.timestamp || _nowIso(),
      result: task.result || null
    };
    this._memory.recentTasks.push(entry);
    this._memory.updatedAt = _nowIso();
    this._compressIfNeeded();
    this.save();
    return entry;
  }

  ingestObservation(obs) {
    if (!obs) return null;
    if (!this._memory) this.load();
    try {
      const t = obs.type || 'state';
      const status = obs.status || 'success';

      if (obs.tool || t === 'tool') {
        const name = obs.tool || (obs.state || 'tool');
        if (!this._memory.observationStats[name]) this._memory.observationStats[name] = { success: 0, failed: 0, running: 0, total: 0 };
        const stat = this._memory.observationStats[name];
        stat.total = (stat.total || 0) + 1;
        if (status === 'success') stat.success = (stat.success || 0) + 1;
        else if (status === 'failed') stat.failed = (stat.failed || 0) + 1;
        else if (status === 'running') stat.running = (stat.running || 0) + 1;
      }

      if (t === 'error' || status === 'failed') {
        const issueText = obs.output || obs.state || obs.tool || 'error';
        this.recordIssue({ issue: issueText, severity: 'medium' });
      }

      if (t === 'retry' || (obs.state && String(obs.state).toLowerCase().includes('retry'))) {
        this.recordFix({ issueId: null, fixSummary: `retry observed: ${obs.output || obs.state || ''}` });
      }

      if (t === 'state' && String(obs.state || '').toLowerCase() === 'task:complete') {
        const taskName = obs.contextId || (obs.context && obs.context.task && obs.context.task.name) || 'unnamed';
        this.recordTask({ task: taskName, summary: obs.output || null, timestamp: new Date(obs.timestamp || _nowMs()).toISOString(), result: obs.status });
      }

      this._memory.updatedAt = _nowIso();
      this.save();
      return true;
    } catch (e) {
      return false;
    }
  }

  _compressIfNeeded() {
    if (!this._memory) return;
    if (Array.isArray(this._memory.recentTasks) && this._memory.recentTasks.length > this.maxRecentTasks) {
      const overflow = this._memory.recentTasks.length - this.maxRecentTasks;
      const toArchive = this._memory.recentTasks.splice(0, overflow);
      if (!Array.isArray(this._memory.archivedTasks)) this._memory.archivedTasks = [];
      this._memory.archivedTasks = this._memory.archivedTasks.concat(toArchive);
    }
    if (Array.isArray(this._memory.fixHistory) && this._memory.fixHistory.length > this.maxFixHistory) {
      const overflow = this._memory.fixHistory.length - this.maxFixHistory;
      const toArchive = this._memory.fixHistory.splice(0, overflow);
      if (!Array.isArray(this._memory.archivedFixes)) this._memory.archivedFixes = [];
      this._memory.archivedFixes = this._memory.archivedFixes.concat(toArchive);
    }
  }

  search(q) {
    if (!q) return [];
    if (!this._memory) this.load();
    const query = String(q).toLowerCase();
    const results = [];
    const pushMatch = (type, item, score) => results.push({ type, item, score });

    for (const t of (this._memory.recentTasks || [])) {
      let s = 0;
      if (String(t.task || '').toLowerCase().includes(query)) s += 10;
      if (t.summary && String(t.summary).toLowerCase().includes(query)) s += 8;
      if (s > 0) pushMatch('recentTask', t, s + (Date.parse(t.timestamp || 0) ? 1 : 0));
    }

    for (const d of (this._memory.architectureDecisions || [])) {
      let s = 0;
      if (d.title && String(d.title).toLowerCase().includes(query)) s += 15;
      if (d.reason && String(d.reason).toLowerCase().includes(query)) s += 10;
      if (s > 0) pushMatch('decision', d, s + (Date.parse(d.timestamp || 0) ? 1 : 0));
    }

    for (const it of (this._memory.knownIssues || [])) {
      let s = 0;
      if (it.issue && String(it.issue).toLowerCase().includes(query)) s += 12;
      if (s > 0) pushMatch('issue', it, s + (Date.parse(it.lastSeen || 0) ? 1 : 0));
    }

    for (const f of (this._memory.fixHistory || [])) {
      let s = 0;
      if (f.fixSummary && String(f.fixSummary).toLowerCase().includes(query)) s += 9;
      if (s > 0) pushMatch('fix', f, s + (Date.parse(f.timestamp || 0) ? 1 : 0));
    }

    results.sort((a, b) => (b.score || 0) - (a.score || 0));
    return results.slice(0, 50);
  }
}

module.exports = MemoryEngine;
