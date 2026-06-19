## Release: AI CLI Engine Core Runtime

### Overview
A minimal, autonomous AI CLI runtime engine providing an execution pipeline for programmatic tasks. Key components:
- `StateMachine` execution engine
- `Orchestrator` agent loop
- `ToolRouter` abstraction layer
- Observation system (ObservationHook)
- Structured `MemoryEngine` for runtime persistence
- Context manager for task scoping
- Memory toggle support for CI/test safety

---

### Features Added
- Execution State Machine with retry logic
- Orchestrator lifecycle management
- Tool execution abstraction layer (`ToolRouter`)
- Non-blocking Observation system that captures runtime events
- Persistent `MemoryEngine` with atomic writes and corruption recovery
- Context Manager for efficient task context handling
- Memory enable/disable toggle (`MEMORY_ENABLED` / `NODE_ENV=test`) for CI-safe runs

---

### Configuration
- `MEMORY_ENABLED=true|false` — explicitly enable or disable in-process memory persistence.
- `NODE_ENV=test` — memory is disabled automatically by default during tests.
- Default behavior: memory enabled when not in `test` mode.
- No-op mode: when memory is disabled, observation ingestion and memory writes become no-ops; calls are non-blocking and will not throw.

---

### Architecture
CLI → Orchestrator → StateMachine → ToolRouter → ObservationHook → MemoryEngine → ContextManager

---

### Stability
- All unit and integration tests pass in the repository.
- Changes are additive and do not introduce breaking API changes to the core runtime.
- Memory integration is safe and non-blocking.

---

### Next Steps
- Dependency Graph Engine — compute and manage inter-file dependency maps.
- Code Intelligence Layer — richer analysis and code-change recommendations.
- Architecture Audit System — automated checks and recommendations for large codebases.
