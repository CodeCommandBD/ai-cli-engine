const fs = require('fs');
const path = require('path');

const memoryDir = path.join(process.cwd(), '.memory');

function ensureDir() {
  if (!fs.existsSync(memoryDir)) fs.mkdirSync(memoryDir, { recursive: true });
}

function memoryPath(name) {
  return path.join(memoryDir, name);
}

function atomicWrite(file, obj) {
  ensureDir();
  const tmp = file + '.tmp';
  const content = typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2);
  fs.writeFileSync(tmp, content, 'utf8');
  try {
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.writeFileSync(file, content, 'utf8'); } catch (e2) {}
  }
}

function readJSONSafe(file) {
  try {
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return { error: String(e) };
  }
}

function writeJSONSafe(file, obj) {
  ensureDir();
  atomicWrite(file, obj);
  return true;
}

function appendLine(file, line) {
  ensureDir();
  try { fs.appendFileSync(file, line + '\n', 'utf8'); } catch (e) {}
}

module.exports = { ensureDir, memoryDir, memoryPath, atomicWrite, readJSONSafe, writeJSONSafe, appendLine };
