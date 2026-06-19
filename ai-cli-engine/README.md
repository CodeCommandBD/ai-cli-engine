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
