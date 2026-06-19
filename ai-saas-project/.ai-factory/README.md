# AI Software Factory — Usage

Drop this `.ai-factory` folder into any project root or use the included `init-copy.ps1` to copy the files into a new repo.

Quick start:

1. Copy `.ai-factory` to the target repo.
2. Open the project's Continue/chat session and load `.ai-factory/FACTORY_PROMPT.md` as the system prompt.
3. Use the prompt templates under `.ai-factory/prompt-templates/` or use VS Code snippets (if copied).

Files included:

- `FACTORY_PROMPT.md` — the canonical system prompt and workflow rules.
- `prompt-templates/` — architect/build/debug templates.
- `init-copy.ps1` — helper to copy these assets into another project.

How to integrate with VS Code:

- Add the snippets and keybindings (from `.vscode/`) into your workspace to enable quick prompt insertion.
- Add recommended Continue keys to `.vscode/settings.json`.
