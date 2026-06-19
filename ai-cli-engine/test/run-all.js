const fs = require('fs');
const cp = require('child_process');
const path = require('path');

const testDir = __dirname;
// mark that we are running the test harness to avoid recursive `npm test` executions
process.env.AI_CLI_ENGINE_TESTING = '1';
const files = fs.readdirSync(testDir).filter(f => f.endsWith('.js') && f !== 'run-all.js').sort();
let failed = false;
for (const f of files) {
  console.log('\n=== Running ' + f + ' ===\n');
  try {
    cp.execSync('node ' + path.join(testDir, f), { stdio: 'inherit' });
  } catch (e) {
    console.error('Test failed:', f);
    failed = true;
  }
}
process.exit(failed ? 1 : 0);
