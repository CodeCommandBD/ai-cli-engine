// use local now() and structuredLog helpers; removed stray ESM imports
const path = require("path");
const fs = require("fs");
const memory = require("./memory");
const toolRouter = require("./toolRouter");
const patchEngine = require("./patchEngine");
const safety = require("./safety");
const { structuredLog, now } = require('../src/core/services/executor-service');


// use structuredLog from executor service


function isUnderRoot(root, p) {
  const absRoot = path.resolve(root);
  const abs = path.resolve(p);
  return abs.startsWith(absRoot);
}

async function execute({ plan, context = {}, dryRun = false } = {}) {
  if (!plan || !plan.steps) throw new Error("invalid plan");
  const root = plan.root || process.cwd();

  const state = { planId: plan.planId, startedAt: now(), steps: [] };

  // map steps by id
  const stepMap = Object.fromEntries((plan.steps || []).map((s) => [s.id, s]));
  const completed = new Set();

  // backups for rollback
  const backups = {};

  function canRunStep(step) {
    // ensure prerequisites declared in patch metadata
    const prereqs = (step.patch && step.patch.prerequisites) || [];
    for (const p of prereqs) if (!completed.has(p)) return false;
    // explicit stepDependencies in plan
    const deps = plan.stepDependencies || [];
    for (const d of deps) {
      if (d.to === step.id && !completed.has(d.from)) return false;
    }
    return true;
  }

  // helper to record state
  function record(sid, status, err = null) {
    const entry = {
      stepId: sid,
      status,
      ts: now(),
      error: err ? String(err) : null,
    };
    state.steps.push(entry);
    structuredLog({
      event: "executor.step." + status,
      step: sid,
      error: err ? String(err) : null,
    });
  }

  // iterate executionOrder but respect dependencies and availability
  const order = Array.from(plan.executionOrder || plan.steps.map((s) => s.id));
  const queue = Array.from(order);
  const attempts = {};
  const maxAttempts = Math.max(50, queue.length * 5);
  while (queue.length) {
    const sid = queue.shift();
    attempts[sid] = (attempts[sid] || 0) + 1;
    if (attempts[sid] > maxAttempts) {
      record(
        sid,
        "failed",
        new Error("unresolved prerequisites or circular dependency"),
      );
      state.failedAt = sid;
      state.completedAt = now();
      try {
        memory.savePlan &&
          memory.savePlan(
            Object.assign(
              { type: "executionState", planId: plan.planId },
              state,
            ),
          );
      } catch (ex) {}
      return state;
    }
    const step = stepMap[sid];
    if (!step) continue;
    // wait until prerequisites are satisfied
    if (!canRunStep(step)) {
      queue.push(sid);
      continue;
    }

    // dry-run: print and mark as pending (simulate completion)
    if (dryRun) {
      record(sid, "dry-run");
      completed.add(sid);
      continue;
    }

    // execute
    record(sid, "started");
    try {
      // Safety: validate affected files are under root
      const targets =
        (step.patch && step.patch.targetFiles) || step.affectedFiles || [];
      for (const t of targets) {
        if (!isUnderRoot(root, t) && !isUnderRoot(root, path.resolve(root, t)))
          throw new Error("target outside project root: " + t);
      }

      // backup existing files for modify/delete
      if (step.action === "modify" || step.action === "delete") {
        for (const f of targets) {
          const abs = path.resolve(root, f);
          try {
            backups[f] = fs.readFileSync(abs, "utf8");
          } catch (e) {
            backups[f] = null;
          }
        }
      }

      // route through toolRouter/patchEngine
      if (step.action === "create" || step.action === "create_dir") {
        if (step.action === "create_dir") {
          toolRouter.makeDir(targets[0]);
        } else {
          const file = targets[0];
          // create empty file if not exists
          toolRouter.writeFile(
            file,
            step.patch && step.patch.content
              ? step.patch.content
              : "// created by ai-cli",
          );
        }
        record(sid, "completed");
        completed.add(sid);
        continue;
      }

      if (step.action === "modify") {
        // apply patch object if present
        if (step.patch && step.patch.changeFile) {
          const patchData = JSON.parse(JSON.stringify(step.patch.changeFile));

          if (patchData.file) {
            patchData.file = patchData.file.replace(/\\/g, "/");
          }

          if (patchData.target) {
            patchData.target = patchData.target.replace(/\\/g, "/");
          }

          if (patchData.operations) {
            patchData.operations = patchData.operations.map((op) => ({
              ...op,
              target: op.target ? op.target.replace(/\\/g, "/") : op.target,
            }));
          }

          patchEngine.applyPatch(patchData, {
            dryRun: false,
            root,
            cwd: root,
          });
        } else if (step.patch && step.patch.operations) {
          const operations = step.patch.operations.map((op) => ({
            ...op,
            target: op.target ? op.target.replace(/\\/g, "/") : op.target,
          }));

          patchEngine.applyPatch(
            { operations },
            {
              dryRun: false,
              root,
            },
          );
        } else if (
          step.tool === "patch" &&
          step.patch &&
          step.patch.targetFiles
        ) {
          const tgt = step.patch.targetFiles[0];
          if (step.patch.content) toolRouter.writeFile(tgt, step.patch.content);
          else throw new Error("no content provided for modify step");
        } else {
          throw new Error("unsupported modify step");
        }
        record(sid, "completed");
        completed.add(sid);
        continue;
      }

      if (step.action === "delete") {
        const file = targets[0];
        toolRouter.deleteFile(file);
        record(sid, "completed");
        completed.add(sid);
        continue;
      }

      if (step.action === "install" || step.action === "run") {
        // validate command
        const cmd = step.command;
        if (!cmd || typeof cmd !== "string") throw new Error("missing command");
        // dry-run should not execute commands
        if (dryRun) {
          structuredLog({
            event: "executor.command.skipped",
            step: sid,
            command: cmd,
          });
          // record planned command but mark as dry-run
          record(sid, "dry-run");
          completed.add(sid);
          continue;
        }

        // execute command with timeout and capture status
        record(sid, "running");
        try {
          const timeout =
            step.timeout && typeof step.timeout === "number"
              ? step.timeout
              : 60 * 1000;
          const cmdRes = await toolRouter.runCommand(cmd, {
            cwd: root,
            timeout,
          });
          structuredLog({
            event: "executor.command.output",
            step: sid,
            output:
              cmdRes && cmdRes.output
                ? String(cmdRes.output).slice(0, 1000)
                : String(cmdRes),
          });
          record(sid, "completed");
          completed.add(sid);
          continue;
        } catch (e) {
          const isTimeout = String(e.message).toLowerCase().includes("timeout");
          const status = isTimeout ? "timeout" : "failed";
          record(sid, status, e);
          state.failedAt = sid;
          state.completedAt = now();
          try {
            memory.savePlan &&
              memory.savePlan(
                Object.assign(
                  { type: "executionState", planId: plan.planId },
                  state,
                ),
              );
          } catch (ex) {}
          return state;
        }
      }

      // unknown action
      throw new Error("unsupported action: " + step.action);
    } catch (e) {
      record(sid, "failed", e);
      // do not proceed further; return state
      state.failedAt = sid;
      state.completedAt = now();
      // persist state to memory for diagnostics
      try {
        memory.savePlan &&
          memory.savePlan(
            Object.assign(
              { type: "executionState", planId: plan.planId },
              state,
            ),
          );
      } catch (ex) {}
      return state;
    }
  }

  state.completedAt = now();
  try {
    memory.savePlan &&
      memory.savePlan(
        Object.assign({ type: "executionState", planId: plan.planId }, state),
      );
  } catch (ex) {}
  return state;
}

module.exports = { execute };
