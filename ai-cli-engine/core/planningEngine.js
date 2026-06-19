

// use local makeId helper; removed stray ESM imports
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const memory = require('./memory');

function structuredLog(obj) { console.log(JSON.stringify(Object.assign({ ts: new Date().toISOString() }, obj))); }
function makeId() { return `plan-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`; }
function topLevelModuleFromRel(rel) { if (!rel) return 'root'; const norm = rel.replace(/\\/g, '/'); const parts = norm.split('/').filter(Boolean); return parts.length > 0 ? parts[0] : 'root'; }

function normalizeRel(root, p) {
  if (!p) return null;
  const abs = path.isAbsolute(p) ? p : path.resolve(root, p);
  return path.relative(root, abs).replace(/\\/g, '/');
}

async function generate(opts = {}) {
  // opts: { task, architecturePlan, projectDiscovery, codeAnalysis, memory }
  const task = opts.task || { name: 'execute-plan' };
  const architecturePlan = opts.architecturePlan || {};
  const projectDiscovery = opts.projectDiscovery || {};
  const codeAnalysis = opts.codeAnalysis || {};
  await memory.load && memory.load();
  const memSnapshot = opts.memory || (memory.snapshot && memory.snapshot());

  const root = architecturePlan.root || process.cwd();
  const planId = makeId();

  const modules = (architecturePlan.modules || []).map(m => m.name);
  const fileChanges = architecturePlan.fileChanges || [];

  const steps = [];
  const executionOrder = [];
  const stepDeps = [];
  const dependenciesToInstall = new Set();

  // Ensure module directories
  for (const mod of modules) {
    const dir = path.join(root, mod);
    if (!fs.existsSync(dir)) {
      const id = `ensure-dir:${mod}`;
      steps.push({ id, action: 'create_dir', affectedFiles: [normalizeRel(root, dir)], patch: { file: normalizeRel(root, dir), operations: [{ type: 'insert', target: normalizeRel(root, dir), newText: '' }] }, tool: 'fs', expectedResult: { type: 'dir_exists', path: normalizeRel(root, dir) }, validation: { type: 'dir_exists', path: normalizeRel(root, dir) }, rollback: { action: 'rmdir', path: normalizeRel(root, dir) } });
      executionOrder.push(id);
    }
  }

  // Use codeAnalysis symbols/imports/callGraph to pick targets
  const symbols = (codeAnalysis && codeAnalysis.symbols) || {};
  const callGraph = (codeAnalysis && codeAnalysis.callGraph) || { nodes: {}, edges: [] };

  for (const fc of fileChanges) {
    try {
      const type = fc.type;
      if (type === 'extract') {
        const srcRel = normalizeRel(root, fc.files && fc.files[0]);
        const targetRel = normalizeRel(root, fc.target);
        // attempt to find symbol source
        let oldText = null;
        if (srcRel && fc.symbol && symbols[srcRel]) {
          const sym = symbols[srcRel].find(s => s.name === fc.symbol);
          if (sym && sym.loc) {
            try {
              const content = fs.readFileSync(path.join(root, srcRel), 'utf8').replace(/\r\n/g, '\n');
              const lines = content.split('\n');
              oldText = lines.slice(sym.loc.start.line - 1, sym.loc.end.line).join('\n');
            } catch (e) { oldText = null; }
          }
        }
        // create file step
        const createId = `create:${targetRel}`;
        const createOp = { type: 'insert', target: targetRel, lineStart: 1, newText: oldText || `// extracted ${fc.symbol || ''}\n` };
        steps.push({ id: createId, action: 'create', affectedFiles: [targetRel], patch: { file: targetRel, operations: [createOp] }, tool: 'fs', expectedResult: { type: 'file_exists', path: targetRel }, validation: { type: 'file_exists', path: targetRel }, rollback: { action: 'delete_file', path: targetRel } });
        executionOrder.push(createId);

        if (srcRel) {
          const modifyId = `modify:${srcRel}`;
          const importPath = path.relative(path.dirname(srcRel), targetRel).replace(/\\/g, '/');
          const replaceOp = oldText ? { type: 'replace', target: srcRel, oldText, newText: `import { ${fc.symbol} } from '${importPath.replace(/\\.js$|\\.ts$/,'')}';` } : { type: 'insert', target: srcRel, lineStart: 1, newText: `import { ${fc.symbol} } from '${importPath.replace(/\\.js$|\\.ts$/,'')}';\n` };
          steps.push({ id: modifyId, action: 'modify', affectedFiles: [srcRel], patch: { file: srcRel, operations: [replaceOp] }, tool: 'patch', expectedResult: { type: 'file_contains', path: srcRel, contains: fc.symbol || '' }, validation: { type: 'file_contains', path: srcRel, contains: fc.symbol || '' }, rollback: { action: 'restore_file', path: srcRel } });
          stepDeps.push({ from: createId, to: modifyId, reason: 'import after create' });
          executionOrder.push(modifyId);
        }
      } else if (type === 'modify') {
        const targetRel = normalizeRel(root, fc.target || (fc.files && fc.files[0]));
        const op = fc.operation || { type: 'insert', target: targetRel, lineStart: fc.lineStart || 1, newText: fc.content || '' };
        const id = `modify:${targetRel}`;
        steps.push({ id, action: 'modify', affectedFiles: [targetRel], patch: { file: targetRel, operations: [op] }, tool: 'patch', expectedResult: { type: 'file_contains', path: targetRel, contains: fc.content || '' }, validation: { type: 'file_contains', path: targetRel, contains: fc.content || '' }, rollback: { action: 'restore_file', path: targetRel } });
        executionOrder.push(id);
      } else if (type === 'delete') {
        const targetRel = normalizeRel(root, fc.target || (fc.files && fc.files[0]));
        const op = { type: 'delete', target: targetRel, oldText: fc.oldText || null };
        const id = `delete:${targetRel}`;
        steps.push({ id, action: 'delete', affectedFiles: [targetRel], patch: { file: targetRel, operations: [op] }, tool: 'fs', expectedResult: { type: 'file_deleted', path: targetRel }, validation: { type: 'file_not_exists', path: targetRel }, rollback: { action: 'restore_file', path: targetRel } });
        executionOrder.push(id);
      }
    } catch (e) {
      structuredLog({ event: 'planningEngine.fileChangeError', error: String(e), fileChange: fc });
    }
  }

  // analyze imports to add install steps
  try {
    const importsMap = (codeAnalysis && codeAnalysis.imports) || {};
    for (const rel of Object.keys(importsMap)) {
      const imps = importsMap[rel] || {};
      for (const localName of Object.keys(imps)) {
        const spec = imps[localName] && imps[localName].source;
        if (!spec) continue;
        if (spec.startsWith('.') || spec.startsWith('/')) continue;
        const pkg = pkgNameFromImport(spec);
        if (!pkg) continue;
        dependenciesToInstall.add(pkg);
        stepDeps.push({ from: `install:${pkg}`, to: `modify:${rel}`, reason: `install ${pkg} before modifying ${rel}` });
      }
    }
  } catch (e) {}

  // create install steps
  const pkgManager = (projectDiscovery && projectDiscovery.packageManager) ? projectDiscovery.packageManager : 'npm';
  for (const pkg of Array.from(dependenciesToInstall)) {
    const id = `install:${pkg}`;
    const cmd = pkgManager === 'pnpm' ? `pnpm add ${pkg}` : `npm install ${pkg} --save`;
    steps.push({ id, action: 'install', affectedFiles: [normalizeRel(root, path.join(root, 'package.json'))], patch: { file: normalizeRel(root, path.join(root, 'package.json')), operations: [] }, tool: pkgManager, command: cmd, expectedResult: { type: 'package_installed', package: pkg }, validation: { type: 'package_in_packagejson_or_node_modules', package: pkg }, rollback: { action: 'uninstall', command: pkgManager === 'pnpm' ? `pnpm remove ${pkg}` : `npm uninstall ${pkg}` } });
    executionOrder.push(id);
  }

  // finalize
  const finalId = 'run:tests';
  steps.push({ id: finalId, action: 'run', affectedFiles: [], patch: { file: null, operations: [] }, tool: 'shell', command: 'npm test', expectedResult: { type: 'shell_exit', code: 0 }, validation: { type: 'shell_exit', code: 0 }, rollback: { action: 'noop' } });
  executionOrder.push(finalId);

  // normalize steps to required schema
  for (const s of steps) {
    s.id = s.id || makeId();
    s.action = s.action || 'modify';
    s.affectedFiles = s.affectedFiles || (s.patch && s.patch.file ? [s.patch.file] : []);
    s.patch = s.patch || { file: s.affectedFiles[0] || null, operations: [] };
    s.tool = s.tool || 'patch';
    s.expectedResult = s.expectedResult || { type: 'unknown' };
    s.validation = s.validation || s.expectedResult;
    s.rollback = s.rollback || { action: 'restore_file' };
  }

  const plan = { planId, generatedAt: new Date().toISOString(), root, task, sourcePlan: architecturePlan, steps, executionOrder, stepDependencies: stepDeps, dependencies: Array.from(dependenciesToInstall), riskLevel: 'low' };
  try { memory.savePlan && memory.savePlan(Object.assign({ type: 'executionPlan' }, plan)); } catch (e) { structuredLog({ event: 'planningEngine.save_failed', error: String(e) }); }
  structuredLog({ event: 'planningEngine.generated', planId, steps: steps.length, deps: plan.dependencies.length });
  return plan;
}

module.exports = { generate };
