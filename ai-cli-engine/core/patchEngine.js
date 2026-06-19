// local generateUnifiedDiff implementation; removed ESM service imports
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const toolRouter = require("./toolRouter");
const safety = require("./safety");

function nowTs() {
  return new Date().toISOString();
}

function hash(s) {
  return crypto
    .createHash("sha1")
    .update(s || "")
    .digest("hex")
    .slice(0, 8);
}

function splitLines(s) {
  if (s === null || s === undefined) return [];
  return s.replace(/\r\n/g, "\n").split("\n");
}

function joinLines(lines) {
  return lines.join("\n");
}

function generateUnifiedDiff(file, oldLines, newLines) {
  const a = oldLines;
  const b = newLines;
  const n = a.length,
    m = b.length;
  const dp = Array.from({ length: n + 1 }, () => Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      if (a[i] === b[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
      else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  let i = 0,
    j = 0;
  const ops = [];
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) {
      ops.push({ type: "eq", line: a[i] });
      i++;
      j++;
    } else if (j < m && (i === n || dp[i][j + 1] >= dp[i + 1][j])) {
      ops.push({ type: "ins", line: b[j] });
      j++;
    } else {
      ops.push({ type: "del", line: a[i] });
      i++;
    }
  }
  const hunks = [];
  let k = 0;
  while (k < ops.length) {
    while (k < ops.length && ops[k].type === "eq") k++;
    if (k >= ops.length) break;
    let start = Math.max(0, k - 3);
    let end = k;
    while (end < ops.length && ops[end].type !== "eq") end++;
    end = Math.min(ops.length, end + 3);
    hunks.push({ start, end, ops: ops.slice(start, end) });
    k = end;
  }
  if (hunks.length === 0) return "";
  const parts = [];
  parts.push("--- a/" + file);
  parts.push("+++ b/" + file);
  for (const h of hunks) {
    let origStart = 1,
      newStart = 1;
    for (let idx = 0; idx < h.start; idx++) {
      if (ops[idx].type !== "ins") origStart++;
      if (ops[idx].type !== "del") newStart++;
    }
    let origCount = 0,
      newCount = 0;
    for (const o of h.ops) {
      if (o.type === "eq") {
        origCount++;
        newCount++;
      } else if (o.type === "del") origCount++;
      else if (o.type === "ins") newCount++;
    }
    parts.push(`@@ -${origStart},${origCount} +${newStart},${newCount} @@`);
    for (const o of h.ops) {
      if (o.type === "eq") parts.push(" " + o.line);
      else if (o.type === "del") parts.push("-" + o.line);
      else if (o.type === "ins") parts.push("+" + o.line);
    }
  }
  return parts.join("\n");
}

function ensureDirExists(filePath) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function applyPatch(patch, opts = {}) {
  const projectRoot = opts.root || process.cwd();
  const dryRun = !!opts.dryRun;
  if (!patch) throw new Error("missing patch");
  // legacy compatibility
  if (patch.file && Array.isArray(patch.changes)) {
    const file = patch.file;
    const change = patch.changes.find((c) => c.type === "replace");
    if (!change) throw new Error("unsupported legacy patch");

    const abs = path.resolve(projectRoot, file);
    if (!safety.isSafePath(projectRoot, abs)) throw new Error("unsafe path");
    const orig = fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : null;
    const backupPath = path.join(
      ".memory",
      "patch-backups",
      `${Date.now()}-${hash(file)}.bak`,
    );
    try {
      ensureDirExists(backupPath);
      toolRouter.writeFile(backupPath, orig || "");
    } catch (e) {}
    if (!dryRun) {
      fs.writeFileSync(path.resolve(projectRoot, file), change.value, "utf8");
    }
    const newContent = dryRun ? change.value : toolRouter.readFile(file);
    const res = {
      success: true,
      file,
      changesApplied: [{ type: "replace", file }],
      diff: generateUnifiedDiff(
        file,
        splitLines(orig || ""),
        splitLines(newContent || ""),
      ),
      rollbackInfo: { backup: backupPath },
      errors: null,
    };
    return res;
  }
  if (!Array.isArray(patch.operations))
    throw new Error("invalid patch format: operations required");
  const opsByFile = {};
  for (const op of patch.operations) {
    const target = op.target || patch.file || op.file;
    if (!target) throw new Error("operation missing target file");
    if (!opsByFile[target]) opsByFile[target] = [];
    opsByFile[target].push(op);
  }
  const overall = {
    success: true,
    file: null,
    changesApplied: [],
    diff: "",
    rollbackInfo: [],
    errors: [],
  };
  for (const target of Object.keys(opsByFile)) {
    console.log("PROJECT ROOT =", projectRoot);
    console.log("PROCESS CWD =", process.cwd());
    console.log("TARGET =", target);
    const abs = path.resolve(projectRoot, target);
    console.log("PROJECT ROOT =", projectRoot);
    console.log("TARGET =", target);
    console.log("ABS =", abs);
    if (!safety.isSafePath(projectRoot, abs))
      throw new Error("unsafe path: " + target);
    const exists = fs.existsSync(abs);
    if (!exists) {
      overall.errors.push({ file: target, error: "file not found" });
      overall.success = false;
      continue;
    }
    const origContent = fs.readFileSync(abs, "utf8");
    const origLines = splitLines(origContent);
    let newLines = origLines.slice();
    const backupPath = path.join(
      ".memory",
      "patch-backups",
      `${Date.now()}-${hash(target)}.bak`,
    );
    try {
      ensureDirExists(backupPath);
      toolRouter.writeFile(backupPath, origContent || "");
      overall.rollbackInfo.push({ file: target, backup: backupPath });
    } catch (e) {}
    let appliedAny = false;
    for (const op of opsByFile[target]) {
      if (op.type === "insert") {
        if (typeof op.lineStart === "number") {
          const idx = Math.max(0, Math.min(newLines.length, op.lineStart - 1));
          const insLines = splitLines(op.newText || "");
          newLines.splice(idx, 0, ...insLines);
          appliedAny = true;
          overall.changesApplied.push({
            file: target,
            op: "insert",
            at: idx + 1,
          });
        } else if (op.oldText) {
          const oldIdx = newLines.join("\n").indexOf(op.oldText);
          if (oldIdx === -1) {
            overall.errors.push({
              file: target,
              op,
              error: "context not found",
            });
            overall.success = false;
            break;
          }
          const pre = newLines.join("\n").slice(0, oldIdx).split("\n");
          const lineNum = pre.length;
          const insLines = splitLines(op.newText || "");
          newLines.splice(lineNum, 0, ...insLines);
          appliedAny = true;
          overall.changesApplied.push({
            file: target,
            op: "insert",
            at: lineNum + 1,
          });
        } else {
          overall.errors.push({
            file: target,
            op,
            error: "no insert position",
          });
          overall.success = false;
          break;
        }
      } else if (op.type === "replace") {
        if (
          typeof op.lineStart === "number" &&
          typeof op.lineEnd === "number"
        ) {
          const a = Math.max(0, op.lineStart - 1);
          const b = Math.min(newLines.length, op.lineEnd);
          const newSeg = splitLines(op.newText || "");
          if (op.oldText) {
            const existing = newLines.slice(a, b).join("\n");
            if (existing !== op.oldText) {
              overall.errors.push({
                file: target,
                op,
                error: "context mismatch",
              });
              overall.success = false;
              break;
            }
          }
          newLines.splice(a, b - a, ...newSeg);
          appliedAny = true;
          overall.changesApplied.push({
            file: target,
            op: "replace",
            from: op.lineStart,
            to: op.lineEnd,
          });
        } else if (op.oldText) {
          const joined = newLines.join("\n");
          const idx = joined.indexOf(op.oldText);
          if (idx === -1) {
            overall.errors.push({
              file: target,
              op,
              error: "context mismatch",
            });
            overall.success = false;
            break;
          }
          const before = joined.slice(0, idx).split("\n");
          const after = joined.slice(idx + op.oldText.length).split("\n");
          const newSeg = splitLines(op.newText || "");
          newLines = before
            .concat(newSeg)
            .concat(after.length === 1 && after[0] === "" ? [] : after);
          appliedAny = true;
          overall.changesApplied.push({
            file: target,
            op: "replace",
            at: before.length + 1,
          });
        } else {
          overall.errors.push({
            file: target,
            op,
            error: "no replace range or oldText",
          });
          overall.success = false;
          break;
        }
      } else if (op.type === "delete") {
        if (
          typeof op.lineStart === "number" &&
          typeof op.lineEnd === "number"
        ) {
          const a = Math.max(0, op.lineStart - 1);
          const b = Math.min(newLines.length, op.lineEnd);
          const existing = newLines.slice(a, b).join("\n");
          if (op.oldText && existing !== op.oldText) {
            overall.errors.push({
              file: target,
              op,
              error: "context mismatch",
            });
            overall.success = false;
            break;
          }
          newLines.splice(a, b - a);
          appliedAny = true;
          overall.changesApplied.push({
            file: target,
            op: "delete",
            from: op.lineStart,
            to: op.lineEnd,
          });
        } else if (op.oldText) {
          const joined = newLines.join("\n");
          const idx = joined.indexOf(op.oldText);
          if (idx === -1) {
            overall.errors.push({
              file: target,
              op,
              error: "context mismatch",
            });
            overall.success = false;
            break;
          }
          const before = joined.slice(0, idx).split("\n");
          const after = joined.slice(idx + op.oldText.length).split("\n");
          newLines = before.concat(
            after.length === 1 && after[0] === "" ? [] : after,
          );
          appliedAny = true;
          overall.changesApplied.push({
            file: target,
            op: "delete",
            at: before.length + 1,
          });
        } else {
          overall.errors.push({
            file: target,
            op,
            error: "no delete range or oldText",
          });
          overall.success = false;
          break;
        }
      } else {
        overall.errors.push({
          file: target,
          op,
          error: "unsupported op type: " + op.type,
        });
        overall.success = false;
        break;
      }
    }
    if (!overall.success) {
      continue;
    }
    const newContent = joinLines(newLines);
    const diff = generateUnifiedDiff(target, origLines, newLines);
    overall.diff += diff ? `\n\nFILE: ${target}\n` + diff : "";
    if (!dryRun && appliedAny) {
      try {
        fs.writeFileSync(abs, newContent, "utf8");
        const verify = fs.readFileSync(abs, "utf8");
        if (
          verify.replace(/\r\n/g, "\n") !== newContent.replace(/\r\n/g, "\n")
        ) {
          const b = overall.rollbackInfo.find((x) => x.file === target);
          if (b && b.backup)
            try {
              toolRouter.writeFile(target, fs.readFileSync(b.backup, "utf8"));
            } catch (re) {}
          throw new Error("verification failed after write");
        }
      } catch (e) {
        overall.errors.push({ file: target, error: String(e) });
        overall.success = false;
      }
    }
  }
  overall.file = Object.keys(opsByFile)[0] || null;
  if (!overall.success) {
    const err = new Error("patch failed: " + JSON.stringify(overall.errors));
    err.result = overall;
    throw err;
  }
  return overall;
}

module.exports = { applyPatch };
