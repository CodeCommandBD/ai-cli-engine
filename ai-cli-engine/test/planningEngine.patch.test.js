const assert = require('assert');
const fs = require('fs');
const path = require('path');
const planner = require('../core/architecturePlanner');
const planning = require('../core/planningEngine');
const memory = require('../core/memory');
const executor = require('../core/executor');

(async () => {
  console.log('Running planningEngine patch-output tests');
  await memory.init();
  const arch = await planner.plan({ root: path.resolve(__dirname, '..') });
  // craft a synthetic fileChanges for testing
  const root = path.resolve(__dirname, '..');
  const tmpDir = path.join(process.cwd(), '.memory', 'plan-tests');
  if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });

  // create a sample file to modify/delete
  const aFile = path.join(tmpDir, 'a.js');
  fs.writeFileSync(aFile, ['function alpha() {', '  return 1;', '}', ''].join('\n'), 'utf8');

  // synthesize architecturePlan with fileChanges
  arch.fileChanges = [
    { type: 'extract', files: [path.relative(root, aFile)], symbol: 'alpha', target: path.join('src', 'mod', 'services', 'alpha-service.js') },
    { type: 'modify', files: [path.relative(root, aFile)], target: path.relative(root, aFile) },
    { type: 'delete', files: [path.relative(root, aFile)], target: path.relative(root, aFile) }
  ];

  const plan = await planning.generate({ architecturePlan: arch, projectDiscovery: memory.readDiscovery && memory.readDiscovery(), codeAnalysis: memory.readAnalysis && memory.readAnalysis(root), task: { name: 'test:patch-planning' }, memory: memory.snapshot() });
  // validate plan steps have required schema
  for (const s of plan.steps) {
    assert(s.id, 'step has id');
    assert(s.action, 'step has action');
    assert(s.affectedFiles, 'step has affectedFiles');
    assert(s.patch, 'step has patch');
    assert(s.patch.file || (s.patch.operations && s.patch.operations.length >= 0), 'patch has file or operations');
    assert(s.tool, 'step has tool');
    assert(s.expectedResult, 'step has expectedResult');
    assert(s.validation, 'step has validation');
    assert(s.rollback, 'step has rollback');
  }

  // locate create/modify/delete steps
  const createSteps = plan.steps.filter(s => s.action === 'create' && s.patch && s.patch.operations && s.patch.operations.length);
  const modifySteps = plan.steps.filter(s => s.action === 'modify' && s.patch && s.patch.operations && s.patch.operations.length);
  const deleteSteps = plan.steps.filter(s => s.action === 'delete');
  assert(createSteps.length > 0, 'create step present');
  assert(modifySteps.length > 0, 'modify step present');

  // run executor in dry-run to ensure compatibility
  const state = await executor.execute({ plan, dryRun: true });
  assert(state && state.planId === plan.planId, 'executor produced state');

  console.log('planningEngine.patch.test passed');
})();
