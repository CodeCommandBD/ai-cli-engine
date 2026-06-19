# Context tuning notes

- **Include:** `src/`, `server/`, `models/`, `controllers/`.
- **Exclude:** `node_modules/`, `dist/`, `.next/`.
- **Important files:** `server/controllers/*`, `src/lib/*`, `src/services/*`.
- **Indexing hints:** Prefer include patterns like `src/**`, `server/**`.
- **Team conventions:** TypeScript strict, no inline SQL, centralized error handling.

Use this to guide indexing and to prioritize files when asking Continue for changes.
