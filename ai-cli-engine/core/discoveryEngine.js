

// use local readJSONSafe implementation; removed stray ESM imports
const fs = require('fs');
const path = require('path');

const DEFAULT_IGNORE = new Set(['node_modules', '.git', '.memory', 'dist', 'build', '.venv', '__pycache__']);

function isHidden(p) {
  return path.basename(p).startsWith('.');
}

function readJSONSafe(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (e) {
    return null;
  }
}

function walkSync(root, { maxDepth = 6, ignore = DEFAULT_IGNORE } = {}) {
  const results = [];
  const stack = [{ dir: path.resolve(root), depth: 0 }];
  while (stack.length) {
    const { dir, depth } = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (e) {
      continue;
    }
    for (const ent of entries) {
      const name = ent.name;
      if (ignore.has(name)) continue;
      const full = path.join(dir, name);
      const rel = path.relative(root, full) || name;
      if (ent.isDirectory()) {
        results.push({ path: full, rel, name, type: 'dir', depth });
        if (depth + 1 <= maxDepth) stack.push({ dir: full, depth: depth + 1 });
      } else if (ent.isFile()) {
        results.push({ path: full, rel, name, type: 'file', depth });
      }
    }
  }
  return results;
}

function findFilesByName(list, names) {
  const out = [];
  const set = new Set(names);
  for (const f of list) if (f.type === 'file' && set.has(f.name)) out.push(f.path);
  return out;
}

function findDirsByName(list, names) {
  const out = [];
  const set = new Set(names);
  for (const f of list) if (f.type === 'dir' && set.has(f.name)) out.push(f.path);
  return out;
}

function detectPackageManager(root, list) {
  const rootFiles = list.filter(f => f.depth === 0 && f.type === 'file').map(f => f.name);
  if (rootFiles.includes('package-lock.json')) return 'npm';
  if (rootFiles.includes('yarn.lock')) return 'yarn';
  if (rootFiles.includes('pnpm-lock.yaml')) return 'pnpm';
  // python
  if (rootFiles.includes('Pipfile')) return 'pipenv';
  if (rootFiles.includes('poetry.lock')) return 'poetry';
  // fallback: detect package.json presence
  if (list.some(f => f.name === 'package.json')) return 'npm';
  if (list.some(f => f.name === 'pyproject.toml' || f.name === 'requirements.txt')) return 'pip';
  return null;
}

function detectLanguages(list) {
  const counts = { js: 0, ts: 0, py: 0 };
  for (const f of list) {
    if (f.type !== 'file') continue;
    const ext = path.extname(f.name).toLowerCase();
    if (ext === '.js' || ext === '.jsx') counts.js++;
    if (ext === '.ts' || ext === '.tsx') counts.ts++;
    if (ext === '.py') counts.py++;
  }
  const res = [];
  if (counts.py > 0) res.push('python');
  if (counts.ts > 0) res.push('typescript');
  if (counts.js > 0) res.push('javascript');
  if (res.length === 0) return ['unknown'];
  return res;
}

function parseRequirements(filePath) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    return raw
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(l => l && !l.startsWith('#'))
      .map(l => {
        const m = l.match(/^([^=<>~!\s]+).*/);
        return m ? m[1] : l;
      });
  } catch (e) {
    return [];
  }
}

function mergeDeps(pkgJsons) {
  const deps = { dependencies: {}, devDependencies: {} };
  for (const pj of pkgJsons) {
    if (!pj.content) continue;
    const c = pj.content;
    if (c.dependencies) Object.assign(deps.dependencies, c.dependencies);
    if (c.devDependencies) Object.assign(deps.devDependencies, c.devDependencies);
  }
  return deps;
}

function detectFrameworks(root, list, pkgJsons) {
  const frameworks = new Set();
  const deps = mergeDeps(pkgJsons).dependencies;

  const depKeys = Object.keys(deps).map(k => k.toLowerCase());

  if (depKeys.includes('next') || list.some(f => f.name === 'next.config.js') || list.some(d => d.type === 'dir' && d.name === 'pages')) frameworks.add('Next.js');
  if (depKeys.includes('react') || depKeys.includes('react-dom')) frameworks.add('React');
  if (depKeys.includes('express')) frameworks.add('Express');
  if (depKeys.some(d => d.startsWith('@nestjs') || d === 'nestjs' || d === '@nestjs/core')) frameworks.add('NestJS');

  // python frameworks
  // check requirements/pyproject
  const reqFiles = list.filter(f => f.name === 'requirements.txt' || f.name === 'pyproject.toml');
  let reqDeps = [];
  for (const rf of reqFiles) reqDeps = reqDeps.concat(parseRequirements(rf.path));
  if (reqDeps.map(s => s.toLowerCase()).includes('django') || list.some(f => f.name === 'manage.py')) frameworks.add('Django');
  if (reqDeps.map(s => s.toLowerCase()).includes('fastapi')) frameworks.add('FastAPI');

  return Array.from(frameworks);
}

function detectBuildSystem(list) {
  const rootFiles = list.map(f => f.name);
  if (rootFiles.includes('webpack.config.js') || rootFiles.some(n => n === 'webpack.config.cjs')) return 'webpack';
  if (rootFiles.includes('vite.config.js') || rootFiles.includes('vite.config.ts')) return 'vite';
  if (rootFiles.includes('rollup.config.js')) return 'rollup';
  if (rootFiles.includes('parcel.config.js')) return 'parcel';
  return null;
}

function detectTestFramework(list, pkgJsons) {
  const rootFiles = list.map(f => f.name.toLowerCase());
  const deps = mergeDeps(pkgJsons).devDependencies;
  const depKeys = Object.keys(deps).map(k => k.toLowerCase());
  if (depKeys.includes('jest') || rootFiles.includes('jest.config.js')) return 'jest';
  if (depKeys.includes('mocha')) return 'mocha';
  if (rootFiles.includes('pytest.ini') || rootFiles.some(n => n === 'conftest.py')) return 'pytest';
  return null;
}

function detectEntryPoints(root, list, pkgJsons) {
  const entries = [];
  // package.json main and scripts
  for (const pj of pkgJsons) {
    if (!pj.content) continue;
    const pkgDir = pj.dir;
    const name = pj.content.name || path.basename(pkgDir);
    if (pj.content.main) {
      entries.push({ path: path.resolve(pkgDir, pj.content.main), type: 'package.json.main', package: name });
    }
    const scripts = pj.content.scripts || {};
    for (const k of ['start', 'dev', 'serve']) {
      if (scripts[k]) entries.push({ path: `${pkgDir}:npm run ${k}`, type: 'package.json.script', script: k, package: name });
    }
    if (pj.content.bin) {
      if (typeof pj.content.bin === 'string') entries.push({ path: path.resolve(pkgDir, pj.content.bin), type: 'package.json.bin', package: name });
      else if (typeof pj.content.bin === 'object') for (const b in pj.content.bin) entries.push({ path: path.resolve(pkgDir, pj.content.bin[b]), type: 'package.json.bin', name: b, package: name });
    }
  }

  // common files
  const commonFiles = ['server.js', 'index.js', 'app.js', 'main.js', 'src/index.js', 'src/main.ts', 'manage.py', 'app.py', 'main.py'];
  for (const cf of commonFiles) {
    const found = list.find(f => f.rel === cf || f.name === path.basename(cf));
    if (found) entries.push({ path: found.path, type: 'file' });
  }

  // next/ react defaults
  const hasNext = list.some(f => f.name === 'next.config.js' || f.name === 'next.config.mjs');
  if (hasNext) entries.push({ path: 'next', type: 'framework' });

  // dedupe
  const seen = new Set();
  const out = [];
  for (const e of entries) {
    const key = e.path + '|' + (e.type || '');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(e);
  }
  return out;
}

function buildProjectTree(root, list, maxDepth = 4) {
  // Build a nested tree by directories up to maxDepth
  const tree = { name: path.basename(root), path: root, type: 'dir', children: [] };
  const map = new Map();
  map.set(root, tree);
  for (const item of list) {
    const dirs = item.rel.split(path.sep);
    let curPath = root;
    let parent = tree;
    for (let i = 0; i < dirs.length; i++) {
      const part = dirs[i];
      curPath = path.join(curPath, part);
      if (!map.has(curPath)) {
        const node = { name: part, path: curPath, type: i === dirs.length - 1 && item.type === 'file' ? 'file' : 'dir', children: [] };
        map.set(curPath, node);
        parent.children.push(node);
      }
      parent = map.get(curPath);
      if (i >= maxDepth) break;
    }
  }
  return tree;
}

function buildDependencyGraph(rootName, deps) {
  const nodes = {};
  const edges = [];
  nodes[rootName] = { id: rootName, type: 'project' };
  for (const dep of Object.keys(deps || {})) {
    nodes[dep] = { id: dep, type: 'package' };
    edges.push({ from: rootName, to: dep });
  }
  return { nodes, edges };
}

async function discover(root = process.cwd(), options = {}) {
  const absRoot = path.resolve(root);
  const files = walkSync(absRoot, { maxDepth: options.maxDepth || 8, ignore: options.ignore || DEFAULT_IGNORE });

  // locate package.json files
  const pkgPaths = files.filter(f => f.type === 'file' && f.name === 'package.json').map(f => f.path);
  const pkgJsons = [];
  for (const p of pkgPaths) {
    const content = readJSONSafe(p);
    pkgJsons.push({ path: p, dir: path.dirname(p), content });
  }

  const packageManager = detectPackageManager(absRoot, files);
  const languages = detectLanguages(files);
  const frameworks = detectFrameworks(absRoot, files, pkgJsons);
  const buildSystem = detectBuildSystem(files);
  const testFramework = detectTestFramework(files, pkgJsons);
  const entryPoints = detectEntryPoints(absRoot, files, pkgJsons);

  // configs: collect known config files and JSON-parse when possible
  const configNames = ['tsconfig.json', 'jsconfig.json', 'next.config.js', 'webpack.config.js', 'vite.config.js', 'pyproject.toml', 'manage.py', 'Pipfile'];
  const configs = {};
  for (const name of configNames) {
    const f = files.find(ff => ff.name === name);
    if (f && f.type === 'file') {
      if (name.endsWith('.json')) configs[name] = readJSONSafe(f.path);
      else configs[name] = { path: f.path };
    }
  }

  // dependencies
  const nodeDeps = mergeDeps(pkgJsons).dependencies || {};

  // python dependencies
  const reqFiles = files.filter(f => f.name === 'requirements.txt').map(f => f.path);
  let pyDeps = [];
  for (const rf of reqFiles) pyDeps = pyDeps.concat(parseRequirements(rf));

  const projectName = (pkgJsons[0] && pkgJsons[0].content && pkgJsons[0].content.name) || path.basename(absRoot);

  const dependencyGraph = buildDependencyGraph(projectName, nodeDeps);

  const projectTree = buildProjectTree(absRoot, files, options.treeDepth || 4);

  return {
    language: languages,
    framework: frameworks,
    packageManager: packageManager,
    buildSystem: buildSystem,
    testFramework: testFramework,
    entryPoints: entryPoints,
    configs: configs,
    dependencies: { node: nodeDeps, python: pyDeps },
    dependencyGraph,
    projectStructure: projectTree,
    scannedAt: new Date().toISOString(),
  };
}

module.exports = { discover };
