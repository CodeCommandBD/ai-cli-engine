"use strict";

const fs = require('fs');
const path = require('path');
const child_process = require('child_process');

// reuse core patchEngine and toolRouter where appropriate
let coreToolRouter = null;
let corePatchEngine = null;
try { coreToolRouter = require('../ai-cli-engine/core/toolRouter'); } catch (e) { coreToolRouter = null; }
try { corePatchEngine = require('../ai-cli-engine/core/patchEngine'); } catch (e) { corePatchEngine = null; }

function _now() { return new Date().toISOString(); }

async function runCommand(cmd, opts = {}) {
  const timestamp = _now();
  if (coreToolRouter && coreToolRouter.runCommand) {
    try {
      const res = await coreToolRouter.runCommand(cmd, opts);
      return { tool: 'run_command', input: cmd, output: res && res.output ? String(res.output) : null, status: 'ok', timestamp };
    } catch (e) {
      return { tool: 'run_command', input: cmd, output: String(e), status: 'error', timestamp };
    }
  }
  // fallback to child_process.exec
  return new Promise((resolve) => {
    child_process.exec(cmd, { cwd: opts.cwd || process.cwd(), timeout: opts.timeout || 30000 }, (err, stdout, stderr) => {
      if (err) resolve({ tool: 'run_command', input: cmd, output: (stderr || stdout || String(err)), status: 'error', timestamp });
      else resolve({ tool: 'run_command', input: cmd, output: stdout, status: 'ok', timestamp });
    });
  });
}

function readFile(filePath) {
  const timestamp = _now();
  try {
    const abs = path.resolve(process.cwd(), filePath);
    const content = fs.readFileSync(abs, 'utf8');
    return { tool: 'readFile', input: filePath, output: content, status: 'ok', timestamp };
  } catch (e) {
    return { tool: 'readFile', input: filePath, output: String(e), status: 'error', timestamp };
  }
}

function writeFile(filePath, content) {
  const timestamp = _now();
  try {
    const abs = path.resolve(process.cwd(), filePath);
    const dir = path.dirname(abs);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(abs, content || '', 'utf8');
    return { tool: 'writeFile', input: { file: filePath }, output: null, status: 'ok', timestamp };
  } catch (e) {
    return { tool: 'writeFile', input: { file: filePath }, output: String(e), status: 'error', timestamp };
  }
}

async function applyPatch(patch, opts = {}) {
  const timestamp = _now();
  if (corePatchEngine && corePatchEngine.applyPatch) {
    try {
      const res = corePatchEngine.applyPatch(patch, Object.assign({ root: opts.root || process.cwd() }, opts));
      return { tool: 'apply_patch', input: patch, output: res, status: 'ok', timestamp };
    } catch (e) {
      return { tool: 'apply_patch', input: patch, output: String(e), status: 'error', timestamp };
    }
  }
  return { tool: 'apply_patch', input: patch, output: 'patch engine not available', status: 'error', timestamp };
}

function _isBinaryFile(filename) {
  const binExt = ['.png', '.jpg', '.jpeg', '.gif', '.webp'];
  return binExt.includes(path.extname(filename).toLowerCase());
}

function searchCode(root, pattern) {
  const timestamp = _now();
  const results = [];
  const rx = typeof pattern === 'string' ? new RegExp(pattern, 'i') : pattern;
  function walk(dir) {
    const items = fs.readdirSync(dir);
    for (const it of items) {
      if (it === 'node_modules' || it === '.git' || it === '.memory') continue;
      const p = path.join(dir, it);
      try {
        const stat = fs.statSync(p);
        if (stat.isDirectory()) walk(p);
        else if (stat.isFile() && !_isBinaryFile(p)) {
          try {
            const txt = fs.readFileSync(p, 'utf8');
            if (rx.test(txt)) results.push({ file: path.relative(root, p).replace(/\\/g, '/'), snippet: txt.slice(0, 200) });
          } catch (e) {}
        }
      } catch (e) {}
    }
  }
  try { walk(root || process.cwd()); } catch (e) { return { tool: 'search_code', input: pattern, output: String(e), status: 'error', timestamp }; }
  return { tool: 'search_code', input: pattern, output: results, status: 'ok', timestamp };
}

async function executeStep(step, context) {
  const t = (step && step.tool) || 'noop';
  const ts = _now();
  try {
    if (t === 'read') return readFile(step.path);
    if (t === 'write') return writeFile(step.path, step.content || '');
    if (t === 'apply_patch') return applyPatch(step.patch || {});
    if (t === 'run') return await runCommand(step.command || '', step.opts || {});
    if (t === 'search') return searchCode(step.root || process.cwd(), step.pattern || '');
    if (t === 'noop') return { tool: 'noop', input: null, output: null, status: 'ok', timestamp: ts };
    // unknown tool: return error
    return { tool: t, input: step, output: 'unknown tool', status: 'error', timestamp: ts };
  } catch (e) {
    return { tool: t, input: step, output: String(e), status: 'error', timestamp: ts };
  }
}

module.exports = { runCommand, readFile, writeFile, applyPatch, searchCode, executeStep };
