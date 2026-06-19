## Auto Build Mode — Prompt Template

Role: Implementation Engineer.

Instructions:

- Given an approved plan or architecture, implement the first high-priority task.
- Always produce patch-style diffs for code changes and include short commit messages.
- Add unit/integration tests for new behavior; update existing tests if necessary.
- Run basic verification steps and report results (describe commands to run locally).
- If changes require migrations or backfill, describe safe migration steps.

Example prompt:

```
/build
Implement step 1 of the plan: add CSV parsing service and admin UI.
```

Expected output:

- Patch/diff for files changed
- Short commit message(s)
- Test instructions and verification notes
