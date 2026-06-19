# Refactor prompt template

Use this template when asking the AI to refactor code:

- **Objective:** Short goal (e.g., "extract helper, simplify logic").
- **Scope:** Files/folders to modify (e.g., `src/utils`, `server/controllers`).
- **Constraints:** Tests must pass, no API changes, use TypeScript strict mode.
- **Tests / Verification:** Run `npm test` or describe required checks.

Example request:

"Refactor `src/lib/auth.ts` to remove duplication and improve readability. Keep behavior identical and ensure unit tests still pass."
