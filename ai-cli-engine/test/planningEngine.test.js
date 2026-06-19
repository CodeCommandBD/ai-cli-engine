const assert = require('assert');
const path = require('path');
const planner = require('../core/architecturePlanner');
const planning = require('../core/planningEngine');
const memory = require('../core/memory');

(async () => {
  console.log('Running planningEngine test on project root');
  await memory.init();
  const arch = await planner.plan({ root: path.resolve(__dirname, '..') });
  const plan = await planning.generate({ architecturePlan: arch, projectDiscovery: memory.readDiscovery && memory.readDiscovery(), codeAnalysis: memory.readAnalysis && memory.readAnalysis(path.resolve(__dirname, '..')), task: { name: 'test:planning' }, memory: memory.snapshot() });
  console.log('plan summary:', { planId: plan.planId, steps: plan.steps.length, deps: plan.dependencies.length, risk: plan.riskLevel });
  assert(plan && plan.planId, 'plan must have planId');
  const plansFile = path.join(process.cwd(), '.memory', 'plans.json');
  const fs = require('fs');
  const plans = JSON.parse(fs.readFileSync(plansFile, 'utf8'));
  assert(plans && plans.length > 0, 'plans persisted');
  console.log('planningEngine.test passed');
})();
