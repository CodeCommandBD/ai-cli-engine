# Continue integration — recommended settings

1. Codebase indexing
   - Open the Continue extension → Settings → Context / Indexing
   - Enable **Codebase indexing** and set **Workspace context**
   - Indexing runs automatically when you open the project folder

2. Rules file
   - Put repository rules at `.continue/rules.md`
   - Continue will read this file automatically

3. Diff / Patch mode
   - In Continue settings enable **Apply edits as diff** or **Smart apply / patch mode**
   - This prevents whole-file overwrites and prefers patch-style edits

4. Semantic search
   - Enable semantic search/contextual search if available
   - Continue or VS Code's AI search will use the workspace index

5. Terminal integration
   - Allow Continue to use the integrated terminal (if supported)
   - This enables running fix or lint commands automatically when allowed

6. Multi-file editing
   - Enable workspace edits / "Apply changes across files" in Continue settings

Core (recommended): Codebase indexing, Diff/Patch mode, Rules file, Multi-file context
