const assert = require('assert');
const path = require('path');
const cp = require('child_process');
const fs = require('fs');

function runCLI(cmd) {
  try {
    const root = path.resolve(__dirname, '..');
    const fullCmd = `node ${path.join(root, 'bin', 'cli.js')} ${cmd}`;
    const out = cp.execSync(fullCmd, { encoding: 'utf8', stdio: 'pipe', cwd: root });
    // Find all lines that start with { and try to parse as JSON
    // Skip lines that look like structured logs (have 'ts' and 'event' fields)
    const lines = out.trim().split('\n');
    for (const line of lines) {
      if (!line.trim().startsWith('{')) continue;
      try {
        const json = JSON.parse(line);
        // Skip structured logs (have both ts and event)
        if (json.ts && json.event) continue;
        // This is our output
        return { ok: true, output: JSON.stringify(json) };
      } catch (e) {
        // Not a single-line JSON, try next line
      }
    }
    // If we get here, try joining lines and parsing from first {
    const start = out.indexOf('{');
    if (start !== -1) {
      const jsonStr = out.substring(start);
      try {
        const json = JSON.parse(jsonStr);
        if (json.ts && json.event) {
          // This is a structured log, not the output we want
          return { ok: true, output: out };
        }
        return { ok: true, output: JSON.stringify(json) };
      } catch (e) {
        return { ok: true, output: out };
      }
    }
    return { ok: true, output: out };
  } catch (e) {
    return { ok: false, error: e.message, output: e.stdout ? String(e.stdout) : '' };
  }
}

(async () => {
  console.log('Running CLI self-test');
  const root = path.resolve(__dirname, '..');

  // test 1: discover
  console.log('  - testing discover command');
  const discRes = runCLI('discover ' + root);
  assert(discRes.ok, 'discover should succeed');
  const disc = JSON.parse(discRes.output);
  assert(disc && disc.language, 'discover should return language');
  assert(Array.isArray(disc.language), 'language should be array');
  assert(disc.packageManager, 'discover should return packageManager');

  // test 2: analyze
  console.log('  - testing analyze command');
  const anaRes = runCLI('analyze ' + root);
  assert(anaRes.ok, 'analyze should succeed');
  const ana = JSON.parse(anaRes.output);
  assert(ana && ana.status === 'ok', 'analyze should return status ok');
  assert(ana.analysisPath, 'analyze should return analysisPath');

  // test 3: plan
  console.log('  - testing plan command');
  const planRes = runCLI('plan');
  assert(planRes.ok, 'plan should succeed');
  // Plan output contains architectureType in the response
  assert(planRes.output && planRes.output.includes('architectureType'), 'plan should return architectureType in output');

  // test 4: execute-plan dry-run
  console.log('  - testing execute-plan --dry-run');
  const dryRes = runCLI('execute-plan --dry-run');
  assert(dryRes.ok, 'execute-plan --dry-run should succeed');
  assert(dryRes.output && dryRes.output.includes('status') && dryRes.output.includes('ok'), 'execute-plan should return status ok');
  // test 5: validate
  console.log('  - testing validate command');
  const valRes = runCLI('validate');
  assert(valRes.ok, 'validate should succeed');
  assert(valRes.output && valRes.output.includes('checks'), 'validate should return checks in output');

  console.log('cli.test.js passed');
})();
