// ensure local dfs is used; remove stray service imports

const path = require('path');
const fs = require('fs');
const discoveryEngine = require('./discoveryEngine');
const analysisEngine = require('./codeIntelligenceEngine');
const memory = require('./memory');

function structuredLog(obj) {
  console.log(JSON.stringify(Object.assign({ ts: new Date().toISOString() }, obj)));
}

function topLevelModuleFromRel(rel) {
  if (!rel) return 'root';
  const norm = rel.replace(/\\/g, '/');
  const parts = norm.split('/').filter(Boolean);
  return parts.length > 0 ? parts[0] : 'root';
}

function parseNodeId(id) {
  // id format: 'relative/path/to/file.js::symbol'
  const parts = id.split('::');
  if (parts.length >= 2) return { file: parts.slice(0, parts.length - 1).join('::'), symbol: parts[parts.length - 1] };
  return { file: id, symbol: null };
}

async function plan(opts = {}) {
  const root = opts.root ? path.resolve(opts.root) : process.cwd();
  await memory.load();

  let projectDiscovery = opts.projectDiscovery || memory.readDiscovery && memory.readDiscovery();
  if (!projectDiscovery) {
    try {
      projectDiscovery = await discoveryEngine.discover(root);
      memory.saveDiscovery(projectDiscovery);
    } catch (e) {
      structuredLog({ event: 'architecturePlanner.discovery_failed', error: String(e) });
      projectDiscovery = { error: String(e) };
    }
  }

  let codeAnalysis = opts.codeAnalysis || (memory.readAnalysis && memory.readAnalysis(root));
  if (!codeAnalysis) {
    try {
      codeAnalysis = await analysisEngine.analyze(root);
      // analysisEngine.analyze already persists via memory.saveAnalysis
    } catch (e) {
      structuredLog({ event: 'architecturePlanner.analysis_failed', error: String(e) });
      codeAnalysis = { error: String(e) };
    }
  }

  const memSnapshot = opts.memory || memory.snapshot();

  // Build file and module maps
  const symbolsMap = codeAnalysis && codeAnalysis.symbols ? codeAnalysis.symbols : {};
  const callGraph = codeAnalysis && codeAnalysis.callGraph ? codeAnalysis.callGraph : { nodes: {}, edges: [], entryPoints: [] };

  const files = Object.keys(symbolsMap || {});
  const modules = {}; // moduleName -> { files:Set, symbols:[], functionCount }
  for (const f of files) {
    const mod = topLevelModuleFromRel(f);
    if (!modules[mod]) modules[mod] = { files: new Set(), symbols: [], functionCount: 0 };
    modules[mod].files.add(f);
    const syms = symbolsMap[f] || [];
    modules[mod].symbols.push(...syms.map(s => ({ file: f, name: s.name, type: s.type })));
    modules[mod].functionCount += syms.length;
  }

  // dataFlow and module dependencies
  const moduleCalls = {}; // from -> to -> count
  const moduleAdj = {};
  const functionCallCounts = {}; // calleeId -> count
  for (const e of (callGraph.edges || [])) {
    const caller = parseNodeId(e.caller || '');
    const callee = parseNodeId(e.callee || '');
    const callerFile = caller.file || e.file || '';
    const calleeFile = callee.file || e.file || '';
    const fromMod = topLevelModuleFromRel(callerFile);
    const toMod = topLevelModuleFromRel(calleeFile);
    if (!moduleCalls[fromMod]) moduleCalls[fromMod] = {};
    moduleCalls[fromMod][toMod] = (moduleCalls[fromMod][toMod] || 0) + 1;
    if (!moduleAdj[fromMod]) moduleAdj[fromMod] = new Set();
    moduleAdj[fromMod].add(toMod);
    // function counts
    functionCallCounts[e.callee] = (functionCallCounts[e.callee] || 0) + 1;
  }

  // detect cycles (simple DFS on modules)
  const mods = Object.keys(modules);
  const visited = new Set();
  const onStack = new Set();
  const cycles = [];
  function dfs(u, path_) {
    visited.add(u);
    onStack.add(u);
    const neighbors = moduleAdj[u] ? Array.from(moduleAdj[u]) : [];
    for (const v of neighbors) {
      if (!visited.has(v)) {
        dfs(v, path_.concat(v));
      } else if (onStack.has(v)) {
        cycles.push(path_.concat(v));
      }
    }
    onStack.delete(u);
  }
  for (const m of Object.keys(moduleAdj)) if (!visited.has(m)) dfs(m, [m]);

  // assemble module list
  const moduleList = Object.keys(modules).map(name => ({ name, files: Array.from(modules[name].files), symbolCount: modules[name].symbols.length, functionCount: modules[name].functionCount }));

  // pick architecture type heuristics
  let architectureType = 'modular';
  try {
    const topDirs = moduleList.length;
    const totalFiles = files.length;
    const hasServices = moduleList.some(m => m.name.toLowerCase().includes('service') || m.name.toLowerCase().includes('api'));
    if (projectDiscovery && projectDiscovery.framework && projectDiscovery.framework.toString().toLowerCase().includes('next')) architectureType = 'feature-based';
    else if (hasServices && topDirs <= 4) architectureType = 'service-oriented';
    else if (topDirs <= 3 && totalFiles > 30) architectureType = 'layered';
    else architectureType = 'modular';
  } catch (e) {}

  // dataFlow summary
  const dataFlow = [];
  for (const from of Object.keys(moduleCalls)) {
    for (const to of Object.keys(moduleCalls[from])) {
      dataFlow.push({ from, to, calls: moduleCalls[from][to] });
    }
  }

  // file change suggestions: extract commonly-called functions into module services
  const fileChanges = [];
  // top callees
  const calleeEntries = Object.entries(functionCallCounts).sort((a, b) => b[1] - a[1]).slice(0, 50);
  for (const [calleeId, count] of calleeEntries) {
    if (count < 2) continue; // not significant
    const parsed = parseNodeId(calleeId || '');
    const file = parsed.file || '';
    const symbol = parsed.symbol || '';
    const mod = topLevelModuleFromRel(file);
    const suggestion = {
      type: 'extract',
      reason: `Function ${symbol} is called ${count} times across the codebase; consider extracting to a shared service within module ${mod}`,
      files: [file],
      symbol,
      target: path.join('src', mod, 'services', `${path.basename(file).replace(/\.[^.]+$/, '')}-service.js`)
    };
    fileChanges.push(suggestion);
  }

  // dependencies: external dependencies from package.json if present and from discovery
  let packageInfo = {};
  try {
    const pjson = path.join(root, 'package.json');
    if (fs.existsSync(pjson)) packageInfo = JSON.parse(fs.readFileSync(pjson, 'utf8'));
  } catch (e) { packageInfo = {}; }

  const dependencies = {
    packageManager: projectDiscovery && projectDiscovery.packageManager ? projectDiscovery.packageManager : (packageInfo && packageInfo.packageManager ? packageInfo.packageManager : 'npm'),
    external: (packageInfo && packageInfo.dependencies) || {}
  };

  // risks
  const risks = [];
  if (cycles.length) risks.push({ type: 'cyclic-dependency', detail: cycles.slice(0, 5) });
  // detect high coupling between modules
  for (const from of Object.keys(moduleCalls)) {
    for (const to of Object.keys(moduleCalls[from])) {
      const c = moduleCalls[from][to];
      if (from !== to && c > Math.max(5, files.length / 20)) {
        risks.push({ type: 'tight-coupling', from, to, calls: c, detail: `High call volume between ${from} -> ${to}` });
      }
    }
  }
  if (!files.length) risks.push({ type: 'no-code-detected', detail: 'No JS/TS files found to analyze' });

  const confidence = (projectDiscovery && !projectDiscovery.error && codeAnalysis && !codeAnalysis.error) ? 0.85 : 0.35;

  const components = [];
  for (const f of Object.keys(symbolsMap)) {
    for (const s of symbolsMap[f]) components.push({ file: f, name: s.name, type: s.type });
  }

  const planObj = {
    generatedAt: new Date().toISOString(),
    root,
    task: opts.task || null,
    architectureType,
    modules: moduleList,
    components,
    dataFlow,
    fileChanges,
    dependencies,
    risks,
    confidence
  };

  // persist plan to memory
  try {
    memory.savePlan && memory.savePlan(planObj);
  } catch (e) {
    structuredLog({ event: 'architecturePlanner.save_failed', error: String(e) });
  }

  structuredLog({ event: 'architecturePlanner.complete', architectureType, modules: moduleList.length, components: components.length, confidence });
  return planObj;
}

module.exports = { plan };
