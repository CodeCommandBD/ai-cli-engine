# AI CLI Project Audit

Date: 2026-06-18

Short summary (সংক্ষিপ্ত):
- পুরো ওয়ার্কস্পেস স্ক্যান করে `ai-cli-engine` নামের একটি minimal, 안전 scaffold তৈরি করা হয়েছে। আমি কিছু low-risk hardening প্রয়োগ করেছি (atomic memory writes, path-safety, commander CLI) এবং কয়েকটি core মডিউল যোগ করেছি।

What I changed / added (ফাইলসমূহ):
- `ai-cli-engine/package.json`  (added)
- `ai-cli-engine/bin/cli.js`  (executable CLI, uses `commander`)
- `ai-cli-engine/core/orchestrator.js` (bootstrap + memory helpers)
- `ai-cli-engine/core/memory.js` (atomic writes, `.memory/memory.json`)
- `ai-cli-engine/core/safety.js` (path/command sanity checks)
- `ai-cli-engine/core/patchEngine.js` (minimal safe full-file replace)
- `ai-cli-engine/core/toolRouter.js` (safe fs + exec wrappers)
- `ai-cli-engine/core/llmRouter.js` (LLM stub)
- `ai-cli-engine/core/agentLoop.js` (loop stub)
- `ai-cli-engine/README.md` (usage)
- `.gitignore` (added `.memory`, node_modules, .env etc.)
- `package.json` (workspace/root convenience)

High-level architecture (কীভাবে কাজ করে):

- CLI (`ai-cli-engine/bin/cli.js`) receives commands (test|memory|start).
- `orchestrator` initializes and coordinates components.
- `memory` persists a small JSON snapshot at `.memory/memory.json` (atomic write).
- `agentLoop` is the runtime loop that would call `llmRouter` for LLM responses.
- `llmRouter` is currently a stub (replace with real backend: Ollama/OpenRouter/etc.).
- Agent actions that modify files should go through `patchEngine` which applies minimal, safe patches.
- All filesystem and external commands are routed through `toolRouter` and validated by `safety`.

Data flow (simple):

User -> `cli.js` -> `orchestrator` -> `agentLoop` -> `llmRouter` -> decisions -> `patchEngine` -> `toolRouter` -> filesystem/commands

How to run (চেক/রান করার নির্দেশ):

From project root (Windows PowerShell or CMD):

```bash
# run self-test
node ai-cli-engine/bin/cli.js test

# initialize memory
node ai-cli-engine/bin/cli.js memory init

# show memory
node ai-cli-engine/bin/cli.js memory show

# start orchestrator (currently minimal)
node ai-cli-engine/bin/cli.js start
```

Or using root npm script (from project root):

```bash
npm run test
npm start
```

Findings & risks (মুখ্য পয়েন্ট):
- `llmRouter` is a placeholder — no LLM integration yet.
- `patchEngine` currently supports only full-file `replace` operations. Hunk-based edits/dry-run are not implemented.
- `toolRouter.runCommand` uses sanitized `execSync`. For safety and argument-escaping, prefer `spawn` with explicit args for complex commands.
- Memory is stored in plaintext under `.memory/memory.json` — do not store secrets there.
- No unit tests or CI configured yet.

Fixes I applied (সমাধানগুলি):
- Added minimal scaffold for core modules so the CLI is runnable and testable.
- Replaced ad-hoc arg parsing with `commander` in `bin/cli.js`.
- Added atomic writes for memory to reduce corruption risk.
- Added simple `safety` checks to avoid writing/reading outside project root and to block obviously dangerous shell constructs.
- Updated `.gitignore` to ignore `.memory` and common artifacts.

Recommended next steps (পরবর্তী কাজ):
1. Integrate a real LLM backend in `ai-cli-engine/core/llmRouter.js` (Ollama/OpenRouter). Add configuration handling for API keys (do NOT store in memory file).
2. Implement hunk-based patching and a dry-run mode in `patchEngine` before applying changes.
3. Replace `execSync` usage with `spawn`+args in `toolRouter` for any user-supplied commands.
4. Add unit tests for `memory`, `toolRouter`, `patchEngine`, and `safety` and set up CI.
5. Add logging and structured error handling across the orchestrator and agent loop.

Notes for you (বন্ধু):
- Audit file created here: `AI_CLI_AUDIT.md` (এই ফাইলই আপনার অনুরোধ করা অডিট)।
- If আপনি চান, আমি পরবর্তী ধাপে `llmRouter`-এ একটি নির্দিষ্ট ব্যাকএন্ড যুক্ত করে দিতে পারি — বলুন কোনটি চান (ollama/openrouter/other)।

End of audit.
