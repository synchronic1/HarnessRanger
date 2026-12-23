# HarnessRanger Repository Guidance

## Project

HarnessRanger is an OpenClaw plugin (`@synchronic1/harness-ranger`) that implements agent-harness patterns including tool registration, permission gating, session compaction, protocol adaptation, prompt management, and safety subsystems.

The project uses pure ESM, supports Node.js 20.10 or newer, and has zero runtime dependencies. Use `crypto.randomUUID()` instead of adding `uuid`.

## Commands

```powershell
npm test
node --test test/session-manager.test.js
node --test --test-name-pattern="compact" test/session-manager.test.js
npm run lint
npm run test:install
```

Tests use Node's built-in `node:test` module and `node:assert`.

## Code Style

- Use 2-space indentation, single quotes, and semicolons.
- Do not add trailing commas.
- Preserve the pure ESM module structure.
- Keep runtime dependencies at zero unless the user explicitly approves a change.
- Use `apply_patch` for targeted source edits.

## Architecture

- `index.js` is the OpenClaw integration point. It applies configuration, creates subsystems, registers hooks, and exposes the `harness-ranger` service.
- `src/` contains flat, mostly self-contained subsystem modules.
- `openclaw.plugin.json` defines the plugin manifest, configuration schema, and UI hints.
- `test/` contains the Node test suite.

Configuration defaults are duplicated in three places: the manifest schema, the `config` object in `index.js#register`, and module constructors. Update all three when changing a configuration key.

Keep the version in `package.json` synchronized with `openclaw.plugin.json`.

## Compatibility and Safety Invariants

- Use OpenClaw v2026.4+ hook names: `before_tool_call` and `after_tool_call`.
- Call `api.registerService` optionally, and ensure the service includes `start()`.
- A `before_tool_call` hook veto returns `{ blocked: true, reason }`; `undefined` allows execution.
- Internal sessions without `ctx.user` bypass permission checks.
- Hook handlers must catch internal errors and fail open rather than throw.
- Every subsystem constructor must accept an omitted config object.
- Keep `sanitizeSessionId()` in front of session-file access keyed by session ID.
- Session data belongs under `config.sessionDir`, defaulting to `.openclaw/sessions`.

## Working Practices

- Check whether a subsystem is actually wired through a hook or service method before extending it. Several instantiated modules remain unreachable at runtime.
- Preserve unrelated working-tree changes.
- Prefer focused tests for touched modules, followed by `npm test` and `npm run lint` when proportionate.
- Treat `prompt-section-manager.test.js` and `protocol-adapter.test.js` as incomplete coverage rather than proof of behavior.

## Reference Documents

- `self-improvement/README.md` documents evidence-gated artifact evolution for operators and integrators.
- `self-improvement/AGENTS.md` contains mandatory scoped instructions for agents changing that subsystem.
- `CLAUDE.md` contains additional architecture and historical context.
- `OPENCLAW_COMPATIBILITY.md` documents plugin API compatibility.
- `CACLAW_GATEWAY_FIXES.md` and `CACLAW_INTEGRATION.md` document deployment behavior.
- `071926_harness_improvements.md` contains protocol-coupling working notes.
- `072026_code_review.md` describes known wiring and coverage gaps.
