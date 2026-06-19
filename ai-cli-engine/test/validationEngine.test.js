const assert = require("assert");
const fs = require("fs");
const path = require("path");
const memory = require("../core/memory");
const planner = require("../core/architecturePlanner");
const planning = require("../core/planningEngine");
const executor = require("../core/executor");
const validation = require("../core/validationEngine");

(async () => {
  console.log("Running validation engine tests");
  await memory.init();
  const root = path.resolve(__dirname, "..");

  // create temporary fixture files under project root/src/__testfixtures__
  const fixturesDir = path.join(root, "src", "__testfixtures__");
  if (!fs.existsSync(fixturesDir))
    fs.mkdirSync(fixturesDir, { recursive: true });
  const f1 = path.join(fixturesDir, "ok.js");
  fs.writeFileSync(
    f1,
    ["export function ok(){", "  return 1;", "}", ""].join("\n"),
    "utf8",
  );

  const f2 = path.join(fixturesDir, "bad.js");
  fs.writeFileSync(
    f2,
    ["export function bad(){", "  return ;", "}", ""].join("\n"),
    "utf8",
  );

  // create architecture plan that modifies ok.js and bad.js
  const arch = await planner.plan({ root });
  arch.fileChanges = [
    {
      type: "modify",
      files: [path.relative(root, f1).replace(/\\/g, "/")],
      target: path.relative(root, f1).replace(/\\/g, "/"),
      operation: {
        type: "replace",
        target: path.relative(root, f1),
        oldText: "return 1;",
        newText: "return 2;",
      },
    },
    {
      type: "modify",
      files: [path.relative(root, f2).replace(/\\/g, "/")],
      target: path.relative(root, f2).replace(/\\/g, "/"),
      operation: {
        type: "replace",
        target: path.relative(root, f2),
        oldText: "return ;",
        newText: "return 3;",
      },
    },
  ];

  const plan = await planning.generate({
    architecturePlan: arch,
    projectDiscovery: memory.readDiscovery && memory.readDiscovery(),
    codeAnalysis: memory.readAnalysis && memory.readAnalysis(root),
    task: { name: "test:validation" },
    memory: memory.snapshot(),
  });

  // execute plan (dry-run false to actually apply changes)
  const execRes = await executor.execute({ plan, dryRun: false });

  // run validation
  const valRes = await validation.validate({
    executionResult: execRes,
    plan,
    projectStateBefore: null,
    projectStateAfter: null,
    codeAnalysis: memory.readAnalysis && memory.readAnalysis(root),
  });

  // expectations: ok.js modified successfully, bad.js syntax fixed by replacement, validation success likely true
  assert(valRes && valRes.checks, "validation produced checks");
  console.log(
    "validation checks:",
    valRes.checks.map((c) => ({
      type: c.type,
      status: c.status,
      level: c.level,
    })),
  );

  if (!fs.existsSync(fixturesDir)) {
    fs.mkdirSync(fixturesDir, { recursive: true });
  }
  // test syntax failure case: introduce syntax error (rewriting bad.js)
  fs.writeFileSync(
    f2,
    ["export function bad(){", "  return ;", "}", ""].join("\n"),
    "utf8",
  );
  const val2 = await validation.validate({
    plan,
    codeAnalysis: memory.readAnalysis && memory.readAnalysis(root),
  });
  assert(val2 && val2.checks, "validation re-run produced checks");

  // cleanup fixtures LAST
  try {
    if (fs.existsSync(f1)) fs.unlinkSync(f1);
    if (fs.existsSync(f2)) fs.unlinkSync(f2);

    if (fs.existsSync(fixturesDir)) {
      fs.rmdirSync(fixturesDir);
    }
  } catch (e) {
    console.log("cleanup error:", e.message);
  }
  console.log("validationEngine.test passed");
})();
