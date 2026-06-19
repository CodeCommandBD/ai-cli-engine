# Continue Automation — Quick Guide

What I added:

- Updated `.continue/rules.md` with an explicit auto-workflow and triggers.
- Prompt templates: `.continue/prompts/architect.md`, `.continue/prompts/build.md`, `.continue/prompts/debug.md`.
- Editor snippets: `.vscode/continue-snippets.code-snippets` for `/architect`, `/build`, `/fix`.
- Tasks: `.vscode/tasks.json` to start client/server, run tests, and lint fix.
- Keybindings: `.vscode/keybindings.json` to quickly insert the three prompt templates.

How to use:

1. Reload VS Code: `Developer: Reload Window` (Ctrl+Shift+P → type `Reload Window`).
2. Open a chat or new editor and press `Ctrl+Shift+A` to insert the architect template, or type `/architect` and expand via snippets.
3. Use Continue chat with the templates. Start with `/architect` to design, then `/build` to implement, then `/fix` to debug.
4. Run tasks: `Terminal → Run Task...` to start client or server, run tests, or lint fixes.

Notes:

- Settings keys are in `.vscode/settings.json` (example file already present). If Continue's settings keys differ by version, prefer the Settings UI.
- These snippets and keybindings only assist composing prompts; Continue extension still requires manual confirmation for edits unless the extension supports full automation.
