
// use local ensureNode helper to avoid ESM import collisions
const fs = require('fs');
const path = require('path');
const parser = require('@babel/parser');
const traverse = require('@babel/traverse').default;
const memory = require('./memory');

const JS_EXTS = new Set(['.js', '.jsx', '.ts', '.tsx']);

function readFileSafe(p) {
  try { return fs.readFileSync(p, 'utf8'); } catch (e) { return null; }
}

function parseCode(code) {
  try {
    return parser.parse(code, {
      sourceType: 'module',
      plugins: ['jsx', 'typescript', 'classProperties', 'dynamicImport', 'decorators-legacy']
    });
  } catch (e) {
    try { return parser.parse(code, { sourceType: 'script', plugins: ['jsx', 'classProperties'] }); } catch (e2) { return null; }
  }
}

function isCodeFile(name) {
  return JS_EXTS.has(path.extname(name));
}

function walkFiles(root, maxDepth = 6, ignore = new Set(['node_modules', '.git', '.memory', 'dist', 'build'])) {
  const results = [];
  const stack = [{ dir: path.resolve(root), depth: 0 }];
  while (stack.length) {
    const { dir, depth } = stack.pop();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { continue; }
    for (const ent of entries) {
      if (ignore.has(ent.name)) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (depth + 1 <= maxDepth) stack.push({ dir: full, depth: depth + 1 });
      } else if (ent.isFile() && isCodeFile(ent.name)) {
        results.push(full);
      }
    }
  }
  return results;
}

function resolveImportPath(fromFile, spec) {
  if (!spec) return null;
  if (!spec.startsWith('.')) return null; // skip node modules
  const base = path.dirname(fromFile);
  const cand = path.resolve(base, spec);
  const exts = ['', '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs'];
  for (const e of exts) {
    const p = cand + e;
    if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
  }
  // index
  for (const e of exts) {
    const p = path.join(cand, 'index' + e);
    if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
  }
  return null;
}


const { makeId } = require('../src/core/services/codeIntelligenceEngine-service');


function analyzeFiles(root) {
  const files = walkFiles(root, 8);
  const fileData = {}; // file -> { ast, imports, exports, locals, classes, varTypes, symbols }

  // First pass: parse and collect definitions and imports
  for (const f of files) {
    const code = readFileSafe(f);
    if (!code) continue;
    const ast = parseCode(code);
    if (!ast) continue;
    const imports = {}; // localName -> { source, imported, resolvedPath, isNamespace }
    const exports = {}; // exportName -> localName
    const locals = {}; // localName -> nodeId
    const classes = {}; // className -> { methods: { name -> nodeId } }
    const varTypes = {}; // varName -> { className, classFile }
    const symbols = []; // list of { id, type, name, loc, file }

    traverse(ast, {
      ImportDeclaration(p) {
        const src = p.node.source && p.node.source.value;
        const resolved = resolveImportPath(f, src);
        for (const s of p.node.specifiers) {
          if (s.type === 'ImportSpecifier') {
            const imported = s.imported.name;
            imports[s.local.name] = { source: src, imported, resolvedPath: resolved, isNamespace: false };
          } else if (s.type === 'ImportDefaultSpecifier') {
            imports[s.local.name] = { source: src, imported: 'default', resolvedPath: resolved, isNamespace: false };
          } else if (s.type === 'ImportNamespaceSpecifier') {
            imports[s.local.name] = { source: src, imported: '*', resolvedPath: resolved, isNamespace: true };
          }
        }
      },
      FunctionDeclaration(p) {
        const name = p.node.id && p.node.id.name;
        if (name) {
          const id = makeId(root, f, name);
          locals[name] = id;
          symbols.push({ id, type: 'function', name, loc: p.node.loc, file: f });
        }
      },
      VariableDeclarator(p) {
        if (p.node.id && p.node.id.type === 'Identifier') {
          const name = p.node.id.name;
          if (p.node.init && (p.node.init.type === 'ArrowFunctionExpression' || p.node.init.type === 'FunctionExpression')) {
            const id = makeId(root, f, name);
            locals[name] = id;
            symbols.push({ id, type: 'function', name, loc: p.node.loc, file: f });
          }
          // detect new ClassName() assignments for variable typing
          if (p.node.init && p.node.init.type === 'NewExpression' && p.node.init.callee && p.node.init.callee.type === 'Identifier') {
            const className = p.node.init.callee.name;
            // try resolve class file via imports if available
            if (imports[className] && imports[className].resolvedPath) {
              varTypes[name] = { className, classFile: imports[className].resolvedPath };
            } else {
              varTypes[name] = { className };
            }
          }
        }
      },
      ClassDeclaration(p) {
        const cname = p.node.id && p.node.id.name;
        if (cname) {
          classes[cname] = { methods: {} };
          for (const m of p.node.body.body) {
            if ((m.type === 'ClassMethod' || m.type === 'ClassPrivateMethod') && m.key && m.key.type === 'Identifier') {
              const mname = m.key.name;
              const id = makeId(root, f, `${cname}.${mname}`);
              classes[cname].methods[mname] = id;
              symbols.push({ id, type: 'method', name: `${cname}.${mname}`, loc: m.loc, file: f });
            }
            // also support class property arrow functions: myMethod = () => {}
            if (m.type === 'ClassProperty' && m.key && m.key.type === 'Identifier' && m.value && (m.value.type === 'ArrowFunctionExpression' || m.value.type === 'FunctionExpression')) {
              const mname = m.key.name;
              const id = makeId(root, f, `${cname}.${mname}`);
              classes[cname].methods[mname] = id;
              symbols.push({ id, type: 'method', name: `${cname}.${mname}`, loc: m.loc, file: f });
            }
          }
        }
      },
      ExportNamedDeclaration(p) {
        if (p.node.declaration) {
          const decl = p.node.declaration;
          if (decl.type === 'FunctionDeclaration' && decl.id && decl.id.name) {
            const name = decl.id.name;
            const id = makeId(root, f, name);
            locals[name] = id;
            symbols.push({ id, type: 'function', name, loc: decl.loc, file: f });
            exports[name] = name;
          } else if (decl.type === 'ClassDeclaration' && decl.id && decl.id.name) {
            const cname = decl.id.name;
            exports[cname] = cname;
          } else if (decl.type === 'VariableDeclaration') {
            for (const d of decl.declarations) {
              if (d.id && d.id.type === 'Identifier') {
                const name = d.id.name;
                if (d.init && (d.init.type === 'ArrowFunctionExpression' || d.init.type === 'FunctionExpression')) {
                  const id = makeId(root, f, name);
                  locals[name] = id;
                  symbols.push({ id, type: 'function', name, loc: d.loc, file: f });
                  exports[name] = name;
                }
              }
            }
          }
        }
        if (p.node.specifiers && p.node.specifiers.length) {
          for (const s of p.node.specifiers) {
            exports[s.exported.name] = s.local.name;
          }
        }
      },
      ExportDefaultDeclaration(p) {
        const decl = p.node.declaration;
        if (decl.type === 'FunctionDeclaration' && decl.id && decl.id.name) {
          const name = decl.id.name;
          const id = makeId(root, f, name);
          locals[name] = id;
          symbols.push({ id, type: 'function', name, loc: decl.loc, file: f });
          exports['default'] = name;
        } else if (decl.type === 'Identifier') {
          exports['default'] = decl.name;
        } else {
          exports['default'] = 'default';
        }
      },
      AssignmentExpression(p) {
        // support CommonJS: module.exports = { foo: bar } or exports.foo = bar
        const left = p.node.left;
        if (left && left.type === 'MemberExpression' && left.object && left.object.type === 'Identifier') {
          const objName = left.object.name;
          if ((objName === 'module' && left.property && left.property.name === 'exports') || objName === 'exports') {
            const r = p.node.right;
            if (r && r.type === 'ObjectExpression') {
              for (const prop of r.properties) {
                if (prop.key && prop.key.type === 'Identifier') {
                  const expName = prop.key.name;
                  if (prop.value && prop.value.type === 'Identifier') exports[expName] = prop.value.name;
                }
              }
            }
          }
        }
      }
    });

    fileData[f] = { ast, imports, exports, locals, classes, varTypes, symbols };
  }

  // build export index: resolvedFile -> exportedName -> nodeId
  const exportIndex = {};
  for (const f of Object.keys(fileData)) {
    exportIndex[f] = {};
    const fd = fileData[f];
    for (const e in fd.exports) {
      const local = fd.exports[e];
      if (fd.locals[local]) exportIndex[f][e] = fd.locals[local];
      else if (local === 'default') exportIndex[f][e] = makeId(root, f, 'default');
      else if (fd.classes && fd.classes[local]) exportIndex[f][e] = makeId(root, f, local);
    }
  }

  // build call graph nodes from symbols
  const callGraph = { nodes: {}, edges: [], entryPoints: [] };

  // local helper: ensure node exists in callGraph

  const { ensureNode } = require("../src/core/services/codeIntelligenceEngine-service");

  for (const f of Object.keys(fileData)) {
    const fd = fileData[f];
    for (const s of fd.symbols) ensureNode(callGraph, s.id, { type: s.type, file: f, name: s.name });
    for (const c in fd.classes) for (const m in fd.classes[c].methods) ensureNode(callGraph, fd.classes[c].methods[m], { type: 'method', file: f, name: `${c}.${m}` });
  }

  // helper: find enclosing symbol in a file for given loc
  function findEnclosingSymbol(fd, loc) {
    if (!fd || !loc) return null;
    const candidates = [];
    for (const s of fd.symbols) if (s.loc) candidates.push(s);
    // add class methods as symbols
    for (const c in fd.classes) {
      for (const m in fd.classes[c].methods) {
        const id = fd.classes[c].methods[m];
        const sym = fd.symbols.find(x => x.id === id);
        if (sym) candidates.push(sym);
      }
    }
    let best = null;
    for (const s of candidates) {
      if (!s.loc) continue;
      const start = s.loc.start.line * 1000 + (s.loc.start.column || 0);
      const end = s.loc.end.line * 1000 + (s.loc.end.column || 0);
      const p = (loc.start.line || 0) * 1000 + (loc.start.column || 0);
      if (p >= start && p <= end) {
        if (!best) best = s;
        else {
          const bRange = (best.loc.end.line * 1000 + (best.loc.end.column || 0)) - (best.loc.start.line * 1000 + (best.loc.start.column || 0));
          const sRange = end - start;
          if (sRange <= bRange) best = s;
        }
      }
    }
    return best;
  }

  // helper: resolve member expression chain to array of names
  function memberChain(node) {
    const parts = [];
    let cur = node;
    while (cur && cur.type === 'MemberExpression') {
      const prop = cur.property;
      if (prop.type === 'Identifier') parts.unshift(prop.name);
      else if (prop.type === 'StringLiteral') parts.unshift(prop.value);
      else return null;
      cur = cur.object;
    }
    if (cur.type === 'Identifier') parts.unshift(cur.name);
    else if (cur.type === 'ThisExpression') parts.unshift('this');
    else return null;
    return parts;
  }

  const edgeSet = new Set();

  // Second pass: detect CallExpressions and create function->function edges
  for (const f of Object.keys(fileData)) {
    const fd = fileData[f];
    traverse(fd.ast, {
      CallExpression(p) {
        const node = p.node;
        const loc = node.loc;
        const callerSym = findEnclosingSymbol(fd, loc);
        const callerId = callerSym ? callerSym.id : makeId(root, f, '<top>');
        ensureNode(callGraph, callerId, { type: callerSym ? callerSym.type : 'file', file: f });

        let calleeId = null;
        const callee = node.callee;
        if (callee.type === 'Identifier') {
          const name = callee.name;
          // local function
          if (fd.locals[name]) calleeId = fd.locals[name];
          // imported symbol
          else if (fd.imports[name] && fd.imports[name].resolvedPath) {
            const imp = fd.imports[name];
            const exportedName = imp.imported === 'default' ? 'default' : imp.imported;
            const idx = exportIndex[imp.resolvedPath] || {};
            calleeId = idx[exportedName] || null;
          }
        } else if (callee.type === 'MemberExpression') {
          const parts = memberChain(callee);
          if (!parts || parts.length === 0) return;
          // parts[0] is root object, last is method
          const method = parts[parts.length - 1];
          const rootObj = parts[0];
          // this.method()
          if (rootObj === 'this') {
            if (callerSym && callerSym.type === 'method') {
              const callerParts = callerSym.name.split('.');
              const className = callerParts[0];
              const calleeCandidate = makeId(root, f, `${className}.${method}`);
              calleeId = callGraph.nodes[calleeCandidate] ? calleeCandidate : null;
            }
          } else if (parts.length === 2) {
            // obj.method
            const obj = parts[0];
            const prop = parts[1];
            // variable typed as class instance in same file
            if (fd.varTypes[obj]) {
              const vt = fd.varTypes[obj];
              if (vt.classFile) {
                const candidate = makeId(root, vt.classFile, `${vt.className}.${prop}`);
                calleeId = callGraph.nodes[candidate] ? candidate : null;
              } else {
                // class defined in same file?
                if (fd.classes && fd.classes[vt.className] && fd.classes[vt.className].methods[prop]) calleeId = fd.classes[vt.className].methods[prop];
              }
            }
            // obj is an import namespace or imported object
            else if (fd.imports[obj] && fd.imports[obj].resolvedPath) {
              const imp = fd.imports[obj];
              if (imp.isNamespace) {
                const rp = imp.resolvedPath;
                // try exported class.method
                const candidate = makeId(root, rp, `${parts[1]}`);
                calleeId = callGraph.nodes[candidate] ? candidate : (exportIndex[rp] && exportIndex[rp][parts[1]] ? exportIndex[rp][parts[1]] : null);
              } else {
                // obj is imported value; prop might be method on default/class
                const rp = imp.resolvedPath;
                const candidate = makeId(root, rp, `${imp.imported}.${prop}`);
                calleeId = callGraph.nodes[candidate] ? candidate : (exportIndex[rp] && exportIndex[rp][prop] ? exportIndex[rp][prop] : null);
              }
            }
            // fallback: check local class methods
            else if (fd.classes[obj] && fd.classes[obj].methods[prop]) calleeId = fd.classes[obj].methods[prop];
          } else if (parts.length >= 3) {
            // namespace.UserService.validate
            const ns = parts[0];
            const cls = parts[1];
            const methodName = parts[2];
            if (fd.imports[ns] && fd.imports[ns].resolvedPath) {
              const rp = fd.imports[ns].resolvedPath;
              const candidate = makeId(root, rp, `${cls}.${methodName}`);
              calleeId = callGraph.nodes[candidate] ? candidate : null;
            }
          }
        }

        if (calleeId) {
          ensureNode(callGraph, calleeId, { type: 'function' });
          const edgeKey = `${callerId}-->${calleeId}@${f}:${loc && loc.start ? loc.start.line : 0}`;
          if (!edgeSet.has(edgeKey)) {
            edgeSet.add(edgeKey);
            callGraph.edges.push({ caller: callerId, callee: calleeId, file: f, line: loc && loc.start ? loc.start.line : null });
          }
        }
      }
    });
  }

  // entryPoints from discovery
  let entryPoints = [];
  try {
    const disc = memory.readDiscovery && memory.readDiscovery();
    if (disc && disc.entryPoints && Array.isArray(disc.entryPoints)) {
      entryPoints = disc.entryPoints.filter(e => e.path).map(e => makeId(root, path.resolve(e.path), '<entry>'));
    }
  } catch (e) {}

  return {
    symbols: Object.fromEntries(Object.entries(fileData).map(([k, v]) => [path.relative(root, k).replace(/\\/g, '/'), v.symbols])),
    references: {},
    imports: Object.fromEntries(Object.entries(fileData).map(([k, v]) => [path.relative(root, k).replace(/\\/g, '/'), v.imports])),
    dependencies: Object.fromEntries(Object.entries(fileData).map(([k, v]) => [path.relative(root, k).replace(/\\/g, '/'), Object.keys(v.imports)])),
    callGraph: { nodes: callGraph.nodes, edges: callGraph.edges, entryPoints }
  };
}

async function analyze(root = process.cwd()) {
  const abs = path.resolve(root);
  const res = analyzeFiles(abs);
  try { memory.saveAnalysis(res, root); } catch (e) { /* ignore */ }
  return res;
}

module.exports = { analyze };
