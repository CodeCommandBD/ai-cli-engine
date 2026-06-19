const assert = require('assert');
const path = require('path');
const planner = require('../core/architecturePlanner');
const memory = require('../core/memory');

(async () => {
  console.log('Running architecturePlanner test on project root');
  await memory.init();
  const res = await planner.plan({ root: path.resolve(__dirname, '..') });
  console.log('plan summary:', { architectureType: res.architectureType, modules: res.modules.length, components: res.components.length });
  assert(res && res.architectureType, 'plan must include architectureType');
  const plansFile = path.join(process.cwd(), '.memory', 'plans.json');
  const fs = require('fs');
  const plans = JSON.parse(fs.readFileSync(plansFile, 'utf8'));
  assert(plans && plans.length > 0, 'plans persisted');
  console.log('architecturePlanner.test passed');
})();
