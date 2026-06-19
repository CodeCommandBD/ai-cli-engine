# ai-cli-engine

Minimal scaffold for an AI-driven CLI engine. Includes safe helpers for memory persistence, patch application, and a stubbed LLM router.

Usage:

```sh
# Run help
node bin/cli.js --help

# Initialize memory
node bin/cli.js --memory init

# Show memory
node bin/cli.js --memory show

# Run built-in self-test
node bin/cli.js --cmd test
```

Notes:
- `.memory` is added to `.gitignore` by default.
- The `llmRouter` is a stub and must be replaced with real backend integrations.

## Memory configuration

Default behavior
- Memory persistence is enabled by default. Runtime observations are persisted to `.memory/memory.json` using atomic writes and safe backups.
- The `.memory` folder is ignored by git by default.

How to disable in CI/tests
- Set `NODE_ENV=test` to disable the memory layer by default during test runs.
- Or explicitly disable memory with the environment variable `MEMORY_ENABLED=false`.

Environment variable priority
- If `MEMORY_ENABLED` is explicitly set (`true` or `false`), it overrides the `NODE_ENV` default. Example: to force enable in tests set `MEMORY_ENABLED=true`.

Behavior when disabled (no-op)
- When memory is disabled: `ObservationHook` will not ingest observations into the `MemoryEngine`, and `Orchestrator` will not call `recordTask`, `recordIssue`, or `recordFix`.
- All memory-related calls are non-blocking and safe — disabling memory makes them no-ops and will not throw errors.

Quick examples
```bash
# disable memory in CI
export MEMORY_ENABLED=false

# or set test mode (memory disabled by default)
export NODE_ENV=test

# explicitly enable memory
export MEMORY_ENABLED=true
```

Notes
- This configuration only affects the in-process MemoryEngine layer; it does not change the overall architecture or external storage behavior outside of `.memory`.
