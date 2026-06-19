const assert = require('assert');
const fs = require('fs');
const path = require('path');
const patch = require('../core/patchEngine');
const memory = require('../core/memory');

(async () => {
  console.log('Running patchEngine tests');
  await memory.init();
  const tmp = path.join(process.cwd(), '.memory', 'patch-test');
  if (!fs.existsSync(tmp)) fs.mkdirSync(tmp, { recursive: true });
  const f = path.join(tmp, 'file1.js');
  fs.writeFileSync(f, ['function a() {', '  return 1;', '}', ''].join('\n'), 'utf8');

  // insert block after function (apply for real)
  const p1 = { operations: [ { type: 'insert', target: path.relative(process.cwd(), f), oldText: '}', newText: '\nfunction b() {\n  return 2;\n}\n' } ] };
  const r1 = patch.applyPatch(p1, { dryRun: false });
  assert(r1 && r1.changesApplied && r1.changesApplied.length > 0, 'insert applied');

  // replace function
  const p2 = { operations: [ { type: 'replace', target: path.relative(process.cwd(), f), oldText: 'function a() {\n  return 1;\n}', newText: 'function a() {\n  return 42;\n}' } ] };
  const r2 = patch.applyPatch(p2, { dryRun: true });
  assert(r2 && r2.changesApplied.length > 0, 'replace dry-run ok');

  // apply actual replace
  const r3 = patch.applyPatch(p2, { dryRun: false });
  const after = fs.readFileSync(f, 'utf8');
  assert(after.includes('return 42'), 'replace applied');

  // delete code
  const p4 = { operations: [ { type: 'delete', target: path.relative(process.cwd(), f), oldText: 'function b() {\n  return 2;\n}\n' } ] };
  const r4 = patch.applyPatch(p4, { dryRun: false });
  const after2 = fs.readFileSync(f, 'utf8');
  assert(!after2.includes('function b'), 'delete applied');

  // conflict: try to replace nonexistent context
  const p5 = { operations: [ { type: 'replace', target: path.relative(process.cwd(), f), oldText: 'NON_EXISTENT', newText: 'x' } ] };
  let failed = false;
  try { patch.applyPatch(p5, { dryRun: false }); } catch (e) { failed = true; }
  assert(failed, 'conflict detected');

  console.log('patchEngine tests passed');
})();
