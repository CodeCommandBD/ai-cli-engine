#!/usr/bin/env node
const { Command } = require('commander');
const path = require('path');
const orchestrator = require('../core/orchestrator');
const pkg = require(path.join(__dirname, '..', 'package.json'));

const program = new Command();

program
  .name('ai-cli')
  .description('Minimal AI CLI scaffold')
  .version(pkg.version);

program
  .command('test')
  .description('Run self-test')
  .action(async () => {
    console.log('running basic CLI self-test...');
    try {
      await orchestrator.runSelfTest();
    } catch (e) {
      console.error('self-test failed:', e && e.message);
      process.exit(1);
    }
  });

program
  .command('memory <action>')
  .description('Manage memory (show|init)')
  .action(async (action) => {
    try {
      if (action === 'show') await orchestrator.memoryShow();
      else if (action === 'init') await orchestrator.memoryInit();
      else {
        console.error('unknown memory action:', action);
        process.exit(2);
      }
    } catch (e) {
      console.error('memory action failed:', e && e.message);
      process.exit(1);
    }
  });

program
  .command('start')
  .description('Start orchestrator')
  .action(async () => {
    try {
      await orchestrator.start();
    } catch (e) {
      console.error('start failed:', e && e.message);
      process.exit(1);
    }
  });

program
  .command('ask <task>')
  .description('Ask the orchestrator to run a single task')
  .action(async (task) => {
    try {
      // require new orchestrator entry if available
      let Orch = null;
      try { Orch = require('../orchestrator'); } catch (e) { Orch = null; }
      if (!Orch || !Orch.getInstance) {
        console.error('orchestrator module not available');
        process.exit(2);
      }
      const inst = Orch.getInstance({ root: process.cwd() });
      const ctx = await inst.run({ name: task, query: task, step: { tool: 'run', command: 'simulate:ok' } });
      console.log(JSON.stringify({ status: 'ok', result: ctx }, null, 2));
    } catch (e) {
      console.error('ask failed:', e && e.stack || e);
      process.exit(1);
    }
  });

program
  .command('discover [dir]')
  .description('Run repository discovery and print JSON')
  .action(async (dir) => {
    try {
      const root = dir ? path.resolve(dir) : process.cwd();
      const discovery = require('../core/discoveryEngine');
      const res = await discovery.discover(root);
      console.log(JSON.stringify(res, null, 2));
    } catch (e) {
      console.error('discover failed:', e && e.stack || e);
      process.exit(1);
    }
  });

program
  .command('analyze [dir]')
  .description('Run code intelligence analysis (AST-based) and persist to memory')
  .action(async (dir) => {
    try {
      const root = dir ? path.resolve(dir) : process.cwd();
      const analysis = require('../core/codeIntelligenceEngine');
      const memory = require('../core/memory');
      const discovery = require('../core/discoveryEngine');
      await memory.load();
      // run discovery first to enrich context
      let discoveryRes = null;
      try {
        discoveryRes = await discovery.discover(root);
        // persist discovery
        memory.saveDiscovery(discoveryRes);
      } catch (e) {
        console.error('discovery during analyze failed:', e && e.message);
      }
      const res = await analysis.analyze(root);
      // persist analysis into memory
      memory.ensureDir = memory.ensureDir || function(){}; // noop if not exposed
      // write analysis file
      const anaPath = require('path').join(process.cwd(), '.memory', 'project-analysis.json');
      fs = require('fs');
      fs.writeFileSync(anaPath, JSON.stringify(res, null, 2), 'utf8');
      console.log(JSON.stringify({ status: 'ok', analysisPath: anaPath }, null, 2));
    } catch (e) {
      console.error('analyze failed:', e && e.stack || e);
      process.exit(1);
    }
  });

program
  .command('plan [dir]')
  .description('Generate an architecture plan from discovery and analysis')
  .action(async (dir) => {
    try {
      const root = dir ? path.resolve(dir) : process.cwd();
      const planner = require('../core/architecturePlanner');
      const memory = require('../core/memory');
      await memory.load();
      const plan = await planner.plan({ root });
      const out = path.join(process.cwd(), '.memory', 'plans.json');
      console.log(JSON.stringify({ status: 'ok', planPath: out, architectureType: plan.architectureType }, null, 2));
    } catch (e) {
      console.error('plan failed:', e && e.stack || e);
      process.exit(1);
    }
  });

program
  .command('execute-plan [dir]')
  .option('--dry-run', 'Only print the plan without executing any changes')
  .description('Generate an execution plan from the latest architecture plan and persist to memory')
  .action(async (dir, cmd) => {
    try {
      const dryRun = !!cmd.dryRun;
      const root = dir ? path.resolve(dir) : process.cwd();
      const planner = require('../core/architecturePlanner');
      const planning = require('../core/planningEngine');
      const memory = require('../core/memory');
      await memory.load();
      const arch = await planner.plan({ root });
      const plan = await planning.generate({ architecturePlan: arch, projectDiscovery: memory.readDiscovery && memory.readDiscovery(), codeAnalysis: memory.readAnalysis && memory.readAnalysis(root), task: { name: 'cli:execute-plan' }, memory: memory.snapshot() });
      const out = path.join(process.cwd(), '.memory', 'plans.json');
      if (dryRun) {
        console.log(JSON.stringify({ status: 'ok', dryRun: true, plan }, null, 2));
      } else {
        // execute plan
        const executor = require('../core/executor');
        const execRes = await executor.execute({ plan, dryRun: false });
        console.log(JSON.stringify({ status: 'ok', planId: plan.planId, planPath: out, execution: execRes }, null, 2));
      }
    } catch (e) {
      console.error('execute-plan failed:', e && e.stack || e);
      process.exit(1);
    }
  });

program
  .command('validate [dir]')
  .description('Run validation after executing a plan')
  .action(async (dir) => {
    try {
      const root = dir ? path.resolve(dir) : process.cwd();
      const memory = require('../core/memory');
      await memory.load();
      const validation = require('../core/validationEngine');
      // read last plan and last execution state
      const plans = require('fs').existsSync('.memory/plans.json') ? JSON.parse(require('fs').readFileSync('.memory/plans.json','utf8')) : [];
      const lastPlan = plans.length ? plans[plans.length - 1] : null;
      const execState = null;
      const codeAnalysis = memory.readAnalysis && memory.readAnalysis(root);
      const res = await validation.validate({ executionResult: execState, plan: lastPlan, projectStateBefore: null, projectStateAfter: null, codeAnalysis });
      console.log(JSON.stringify(res, null, 2));
    } catch (e) {
      console.error('validate failed:', e && e.stack || e);
      process.exit(1);
    }
  });

program.parse(process.argv);

