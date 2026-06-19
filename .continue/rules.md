# Continue rules

Repository rules to guide Continue's automated behavior and the project's AI workflow.

Auto Workflow Rules:

1. If the user gives a feature request — first design the architecture and present a file-level plan before writing code.
2. If code exists for the area in question — analyze the existing codebase, tests, and potential side effects before making changes.
3. Never write production code without a short plan or checklist. All code changes must be preceded by a proposed plan.
4. Prefer modular design: extract helpers, keep single responsibility, and avoid monolithic edits.
5. Always suggest the file structure and exact files to modify before producing diffs.
6. For changes, produce minimal, patch-style diffs and avoid full-file overwrites.
7. If there is ambiguity or missing requirements, ask focused clarifying questions before making edits.

Automation Triggers:
- Use `/architect` at the start of a prompt to enter Architect Mode (design-first).
- Use `/build` to enter Build Mode (implement from an approved plan).
- Use `/fix` or `/debug` to enter Debug Mode (find & fix issues).

Index & Context:
- Follow `.continue/context-tuning.md` for include/exclude patterns and indexing hints.
- Use TypeScript strict mode, avoid inline SQL, and always include error handling for server code.

Continue will read this file automatically when present in the workspace.
- Use clean architecture
- Follow modular structure
- Use TypeScript strict mode
- Avoid inline SQL
- Always add error handling