const fs = require('fs');
const path = require('path');
const child_process = require('child_process');
const os = require('os');
const safety = require('./safety');

function readFile(filePath) {
  const abs = path.resolve(process.cwd(), filePath);
  if (!safety.isSafePath(process.cwd(), abs)) throw new Error('unsafe path');
  if (!fs.existsSync(abs)) throw new Error('file not found: ' + filePath);
  return fs.readFileSync(abs, 'utf8');
}

function listDir(dirPath) {
  const abs = path.resolve(process.cwd(), dirPath);
  if (!safety.isSafePath(process.cwd(), abs)) throw new Error('unsafe path');
  if (!fs.existsSync(abs)) throw new Error('dir not found: ' + dirPath);
  return fs.readdirSync(abs);
}

function runCommand(cmd, opts = {}) {
  const sanitized = safety.sanitizeCommand(cmd);
  if (!sanitized) throw new Error('unsafe command');
  const cwd = opts.cwd || process.cwd();
  const timeout = typeof opts.timeout === 'number' ? opts.timeout : 30 * 1000; // default 30s
  // If we're running inside the test harness, never actually run `npm test` to avoid recursion
  if (process.env.AI_CLI_ENGINE_TESTING === '1' && /npm test|node test\/run-all/.test(sanitized)) {
    return `skipped (test-harness): ${sanitized}`;
  }

  return new Promise((resolve, reject) => {
    const child = child_process.spawn(sanitized, { shell: true, cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let killed = false;
    const to = setTimeout(() => {
      killed = true;
      try { child.kill('SIGTERM'); } catch (e) {}
      // fallback kill for windows
      if (os.platform() === 'win32') {
        try { child.kill(); } catch (e) {}
      }
      reject(new Error('command timeout'));
    }, timeout);

    child.stdout.on('data', d => { stdout += String(d); });
    child.stderr.on('data', d => { stderr += String(d); });
    child.on('error', err => {
      clearTimeout(to);
      reject(err);
    });
    child.on('close', code => {
      clearTimeout(to);
      if (killed) return; // already rejected on timeout
      if (code === 0) resolve({ ok: true, output: stdout }); else reject(new Error(`exit ${code}: ${stderr || stdout}`));
    });
  });
}

function writeFile(filePath, content) {
  const abs = path.resolve(process.cwd(), filePath);
  if (!safety.isSafePath(process.cwd(), abs)) throw new Error('unsafe path');
  const dir = path.dirname(abs);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(abs, content, 'utf8');
  return true;
}

function deleteFile(filePath) {
  const abs = path.resolve(process.cwd(), filePath);
  if (!safety.isSafePath(process.cwd(), abs)) throw new Error('unsafe path');
  if (!fs.existsSync(abs)) throw new Error('file not found: ' + filePath);
  fs.unlinkSync(abs);
  return true;
}

function makeDir(dirPath) {
  const abs = path.resolve(process.cwd(), dirPath);
  if (!safety.isSafePath(process.cwd(), abs)) throw new Error('unsafe path');
  if (!fs.existsSync(abs)) fs.mkdirSync(abs, { recursive: true });
  return true;
}

module.exports = { readFile, listDir, runCommand, writeFile, deleteFile, makeDir };
