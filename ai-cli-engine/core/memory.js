
const fs = require('fs');
const path = require('path');

const memoryDir = path.join(process.cwd(), '.memory');
const memoryFile = path.join(memoryDir, 'memory.json');
const discoveryFile = path.join(memoryDir, 'project-discovery.json');

let _state = { loaded: false, scanned_on: null, found: {} };

function ensureDir() {
  if (!fs.existsSync(memoryDir)) {
    fs.mkdirSync(memoryDir, { recursive: true });
  }
}

function atomicWrite(file, obj) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  try {
    fs.renameSync(tmp, file);
  } catch (e) {
    // fallback
    fs.writeFileSync(file, JSON.stringify(obj, null, 2), 'utf8');
  }
}

async function load() {
  ensureDir();
  if (fs.existsSync(memoryFile)) {
    try {
      const raw = fs.readFileSync(memoryFile, 'utf8');
      _state = JSON.parse(raw);
      _state.loaded = true;
      return _state;
    } catch (e) {
      _state = { loaded: false, error: String(e) };
      return _state;
    }
  }
  // initialize default
  _state = {
    loaded: true,
    scanned_on: new Date().toISOString(),
    found: {},
    notes: 'initialized'
  };
  atomicWrite(memoryFile, _state);
  return _state;
}

async function init() {
  ensureDir();
  _state = {
    loaded: true,
    scanned_on: new Date().toISOString(),
    found: {},
    notes: 'initialized'
  };
  atomicWrite(memoryFile, _state);
}

function snapshot() {
  return _state;
}

function saveDiscovery(discoveryObj) {
  ensureDir();
  const now = new Date().toISOString();
  const doc = Object.assign({ capturedAt: now }, discoveryObj);
  atomicWrite(discoveryFile, doc);
  // also update in-memory snapshot
  _state.projectDiscovery = {
    status: discoveryObj && discoveryObj.framework ? 'success' : (discoveryObj && discoveryObj.error ? 'failed' : 'unknown'),
    scannedAt: discoveryObj && discoveryObj.scannedAt ? discoveryObj.scannedAt : now,
    framework: discoveryObj && discoveryObj.framework ? discoveryObj.framework : null,
    language: discoveryObj && discoveryObj.language ? discoveryObj.language : null,
    packageManager: discoveryObj && discoveryObj.packageManager ? discoveryObj.packageManager : null
  };
  atomicWrite(memoryFile, _state);
}

function readDiscovery() {
  try {
    if (!fs.existsSync(discoveryFile)) return null;
    return JSON.parse(fs.readFileSync(discoveryFile, 'utf8'));
  } catch (e) {
    return { error: String(e) };
  }
}

function saveAnalysis(analysisObj, targetRoot) {
  const root = targetRoot ? path.resolve(targetRoot) : process.cwd();
  const dir = path.join(root, '.memory');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const analysisPath = path.join(dir, 'project-analysis.json');
  atomicWrite(analysisPath, analysisObj);
  // also save reference in main memory file
  _state.analysis = { savedAt: new Date().toISOString(), path: analysisPath };
  atomicWrite(memoryFile, _state);
  return analysisPath;
}

function readAnalysis(targetRoot) {
  const root = targetRoot ? path.resolve(targetRoot) : process.cwd();
  const analysisPath = path.join(root, '.memory', 'project-analysis.json');
  try {
    if (!fs.existsSync(analysisPath)) return null;
    return JSON.parse(fs.readFileSync(analysisPath, 'utf8'));
  } catch (e) {
    return { error: String(e) };
  }
}

// optional: record llm usage events
function saveLLM(event) {
  ensureDir();
  const llmFile = path.join(memoryDir, 'llm-usage.jsonl');
  try {
    const line = JSON.stringify(Object.assign({ ts: new Date().toISOString() }, event));
    fs.appendFileSync(llmFile, line + '\n', 'utf8');
  } catch (e) {
    // ignore
  }
}

// persist architecture plans
function savePlan(planObj) {
  ensureDir();
  const plansFile = path.join(memoryDir, 'plans.json');
  let arr = [];
  try {
    if (fs.existsSync(plansFile)) arr = JSON.parse(fs.readFileSync(plansFile, 'utf8')) || [];
  } catch (e) { arr = []; }
  arr.push(planObj);
  try { atomicWrite(plansFile, arr); } catch (e) { fs.writeFileSync(plansFile, JSON.stringify(arr, null, 2), 'utf8'); }
}

module.exports = {
  load,
  init,
  snapshot,
  saveDiscovery,
  readDiscovery,
  savePlan,
  saveLLM,
  saveAnalysis,
  readAnalysis,
  memoryPath: memoryFile,
  discoveryPath: discoveryFile
};
