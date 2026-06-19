// use local checkFileExists helper; removed stray ESM imports
const fs = require('fs');
const path = require('path');
const child_process = require('child_process');
const memory = require('./memory');
const toolRouter = require('./toolRouter');
const analysis = require('./codeIntelligenceEngine');

function now() { return new Date().toISOString(); }

async function runCommandCapture(cmd, cwd = process.cwd(), opts = {}) {
  // use toolRouter.runCommand where possible to handle timeouts and test-harness skipping
  try {
    if (typeof toolRouter.runCommand === 'function') {
      const res = await toolRouter.runCommand(cmd, Object.assign({ cwd, timeout: 30 * 1000 }, opts));
      // toolRouter returns { ok, output } on success or throws on failure
      if (res && res.ok) return { ok: true, output: res.output };
      // if res is string, return ok
      if (typeof res === 'string') return { ok: true, output: res };
      return { ok: true, output: (res && res.output) ? res.output : '' };
    }
  } catch (e) {
    return { ok: false, error: String(e), output: e.stdout ? String(e.stdout) : '' };
  }
  // fallback to sync exec
  try {
    const out = child_process.execSync(cmd, { cwd, encoding: 'utf8', stdio: 'pipe' });
    return { ok: true, output: out };
  } catch (e) {
    return { ok: false, error: e.message, output: e.stdout ? String(e.stdout) : '' };
  }
}

function syntacticCheck(filePath) {
  // use babel parser via analysis engine to attempt parse
  try {
    const root = process.cwd();
    const abs = path.resolve(root, filePath);
    const code = toolRouter.readFile(filePath);
    const res = analysis.analyze(path.dirname(abs));
    // analysis.analyze returns analysis for whole root and persists; we only indicate parse succeeded
    return { success: true };
  } catch (e) {
    return { success: false, error: String(e) };
  }
}

function checkFileExists(filePath) {
  try {
    toolRouter.readFile(filePath);
    return { exists: true };
  } catch (e) {
    return { exists: false, error: String(e) };
  }
}

function validateImports(codeAnalysis, changedFiles) {
  const checks = [];
  const imports = codeAnalysis && codeAnalysis.imports ? codeAnalysis.imports : {};
  for (const f of changedFiles) {
    const rel = f.replace(/\\/g, '/');
    const imps = imports[rel] || {};
    for (const k of Object.keys(imps)) {
      const spec = imps[k] && imps[k].source;
      if (!spec) continue;
      if (spec.startsWith('.') || spec.startsWith('/')) {
        // resolve locally
        const resolved = analysis && analysis.resolveImportPath ? analysis.resolveImportPath(path.resolve(process.cwd(), rel), spec) : null;
        if (!resolved) checks.push({ type: 'import', level: 'error', status: 'failed', message: `Local import ${spec} in ${rel} does not resolve` });
        else checks.push({ type: 'import', level: 'info', status: 'ok', message: `Import ${spec} in ${rel} resolves to ${resolved}` });
      } else {
        // package import - check node_modules or package.json
        try {
          const pkg = spec.split('/')[0];
          const pjson = JSON.parse(toolRouter.readFile('package.json'));
          if (!pjson || !(pjson.dependencies && pjson.dependencies[pkg]) && !(pjson.devDependencies && pjson.devDependencies[pkg])) {
            checks.push({ type: 'dependency', level: 'warning', status: 'failed', message: `Package ${pkg} used in ${rel} not declared in package.json` });
          } else {
            checks.push({ type: 'dependency', level: 'info', status: 'ok', message: `Package ${pkg} declared` });
          }
        } catch (e) {
          checks.push({ type: 'dependency', level: 'warning', status: 'failed', message: `Unable to validate package import ${spec} in ${rel}: ${String(e)}` });
        }
      }
    }
  }
  return checks;
}

async function reanalyzeChanged(root, changedFiles) {
  try {
    const analysisRes = await analysis.analyze(root);
    const symbols = analysisRes.symbols || {};
    const imports = analysisRes.imports || {};
    const callGraph = analysisRes.callGraph || {};
    return { ok: true, analysis: analysisRes, symbols, imports, callGraph };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

async function validate({ executionResult, plan, projectStateBefore, projectStateAfter, codeAnalysis } = {}) {
  await memory.load && memory.load();
  const root = plan && plan.root ? plan.root : process.cwd();
  const changed = (plan && plan.steps) ? plan.steps.filter(s => s.action === 'modify' || s.action === 'create' || s.action === 'delete').map(s => (s.patch && s.patch.file) || (s.affectedFiles && s.affectedFiles[0]) ).filter(Boolean) : [];
  const checks = [];

  // 1. file existence
  for (const f of changed) {
    const ce = checkFileExists(f);
    if (!ce.exists) checks.push({ type: 'file_existence', level: 'error', status: 'failed', message: `Expected file ${f} to exist after execution` });
    else checks.push({ type: 'file_existence', level: 'info', status: 'ok', message: `File ${f} exists` });
  }

  // 2. syntax correctness (re-analyze changed files)
  const re = await reanalyzeChanged(root, changed);
  if (!re.ok) {
    checks.push({ type: 'syntax', level: 'error', status: 'failed', message: `Reanalysis failed: ${re.error}` });
  } else {
    // for each changed file, attempt parse by reading file and parsing via analyze call - success above
    for (const f of changed) {
      const rel = f.replace(/\\/g, '/');
      const exists = (re.analysis && re.analysis.symbols && Object.prototype.hasOwnProperty.call(re.analysis.symbols, rel));
      if (!exists) checks.push({ type: 'syntax', level: 'warning', status: 'failed', message: `No symbols found in ${rel} after change - may indicate syntax/parse issue` });
      else checks.push({ type: 'syntax', level: 'info', status: 'ok', message: `Parsed ${rel} successfully` });
    }
  }

  // 3. imports & dependencies
  const importChecks = validateImports((re.analysis || codeAnalysis || {}), changed);
  checks.push(...importChecks);

  // 4. expected file changes: ensure that files that were supposed to be deleted are deleted
  for (const s of (plan.steps || [])) {
    if (s.action === 'delete') {
      const f = (s.patch && s.patch.file) || (s.affectedFiles && s.affectedFiles[0]);
      const ce = checkFileExists(f);
      if (ce.exists) checks.push({ type: 'delete', level: 'error', status: 'failed', message: `File ${f} expected to be deleted but still exists` });
      else checks.push({ type: 'delete', level: 'info', status: 'ok', message: `File ${f} deleted` });
    }
  }

  // 5. patch result correctness: compare diffs
  for (const s of (plan.steps || [])) {
    if (s.action === 'modify' && s.patch && Array.isArray(s.patch.operations)) {
      // verify oldText presence removed or newText applied
      const f = s.patch.file;
      try {
        const content = toolRouter.readFile(f);
        for (const op of s.patch.operations) {
          if (op.type === 'replace' && op.newText && !content.includes(op.newText)) {
            checks.push({ type: 'patch', level: 'error', status: 'failed', message: `Replace operation newText not found in ${f}` });
          }
        }
      } catch (e) {
        checks.push({ type: 'patch', level: 'error', status: 'failed', message: `Unable to read ${f} for patch verification: ${String(e)}` });
      }
    }
  }

  // 6. run project checks
  const cmdChecks = [];
  try {
    const pjson = JSON.parse(toolRouter.readFile('package.json'));
    if (pjson.scripts && pjson.scripts.test) {
      const r = runCommandCapture('npm test', root);
      if (!r.ok) cmdChecks.push({ type: 'npm test', level: 'error', status: 'failed', message: r.error || r.output }); else cmdChecks.push({ type: 'npm test', level: 'info', status: 'ok', message: r.output.slice(0, 200) });
    }
    if (pjson.scripts && pjson.scripts.build) {
      const r = runCommandCapture('npm run build', root);
      if (!r.ok) cmdChecks.push({ type: 'npm build', level: 'error', status: 'failed', message: r.error || r.output }); else cmdChecks.push({ type: 'npm build', level: 'info', status: 'ok', message: r.output.slice(0, 200) });
    }
    // lint
    if (pjson.scripts && (pjson.scripts.lint || pjson.scripts['lint:fix'])) {
      const cmd = pjson.scripts.lint ? 'npm run lint' : 'npm run lint:fix';
      const r = runCommandCapture(cmd, root);
      if (!r.ok) cmdChecks.push({ type: 'lint', level: 'warning', status: 'failed', message: r.error || r.output }); else cmdChecks.push({ type: 'lint', level: 'info', status: 'ok', message: r.output.slice(0, 200) });
    }
  } catch (e) {}

  checks.push(...cmdChecks);

  const result = { success: checks.every(c => c.status === 'ok'), checks, errors: checks.filter(c => c.status !== 'ok' && c.level === 'error'), warnings: checks.filter(c => c.status !== 'ok' && c.level !== 'error'), recommendations: [] };

  // persist
  try {
    const out = path.join(process.cwd(), '.memory', 'validation.json');
    fs.writeFileSync(out, JSON.stringify(Object.assign({ ts: now(), planId: plan && plan.planId }, result), null, 2), 'utf8');
  } catch (e) {}

  return result;
}

module.exports = { validate };
