# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

HarnessRanger is an **OpenClaw plugin** (`@synchronic1/harness-ranger`) implementing agent-harness patterns: tool registry with semantic matching, permission gating, token-aware session compaction, protocol adaptation, prompt management, and safety subsystems. Pure ESM, **zero runtime dependencies** (CI enforces no `uuid` — use `crypto.randomUUID()`). Node >= 20 (CI runs 22).

## Commands

```bash
npm test                                  # all tests (node --test test/**/*.test.js)
node --test test/session-manager.test.js  # single test file
node --test --test-name-pattern="compact" test/session-manager.test.js  # single test by name
npm run lint                              # eslint src/ (note: index.js is NOT linted)
npm run test:install                      # install validation only
```

Tests use `node:test` (`describe`/`it`) + `node:assert` — no test framework dependency. Style (enforced by eslint): 2-space indent, single quotes, semicolons, no trailing comma, `no-unused-vars` off.

## Architecture

The plugin has a hub-and-spoke shape:

- **`index.js`** — the only integration point. Exports a plugin definition object with `register(api)`, which:
  1. reads `api.pluginConfig` and applies defaults,
  2. instantiates all ~24 subsystem classes from `src/`,
  3. registers two hooks on the OpenClaw event bus: `before_tool_call` (permission check → schema validation → session recording) and `after_tool_call` (result recording),
  4. exposes subsystems via `api.registerService({ id: 'harness-ranger', ... })` for other plugins/the gateway.

- **`src/*.js`** — 23 flat, self-contained modules. Almost none import each other; the exceptions are the deliberate seams: `session-manager.js` imports `estimateTokens` from `streaming-responses.js`, and `embedding-matcher.js` exports `integrateWithToolRegistry(registry, opts)` which monkey-patches semantic search onto the tool registry. `lifecycle.js` wraps other components via adapter classes rather than importing them.

- **`openclaw.plugin.json`** — plugin manifest with `configSchema` (JSON Schema, `additionalProperties: false`) and `uiHints`. **Config defaults are duplicated three places**: the manifest schema, the `config` object in `index.js#register`, and each module's constructor. When adding/changing a config key, update all three, and keep `version` in sync between `package.json` and `openclaw.plugin.json` (a past release broke on this — see git history for 0.1.8).

### OpenClaw compatibility constraints

- Hook names follow OpenClaw v2026.4+ (`before_tool_call`/`after_tool_call`); pre-2026.4 names were `before_tool_execution`/`after_tool_execution`.
- `api.registerService` is called optionally (`?.`) and the service must include a `start()` method (v2026.4+ lifecycle requirement).
- The hook for `before_tool_call` returns `{ blocked: true, reason }` to veto a tool call; returning `undefined` allows it. Internal sessions (no `ctx.user`) bypass permission checks entirely — OpenClaw's own auth gates external access.
- Hook handlers must never throw: every handler wraps its body in try/catch and fails open ("Never block execution due to internal errors").

### Design invariants

- Every subsystem class accepts a single `config` object with nullish-coalescing defaults and works with `new Foo()` (no args) — tests rely on this.
- `sanitizeSessionId()` in `session-manager.js` gates all session-file paths (alphanumeric/hyphen/underscore only) — keep it in front of any new filesystem access keyed by session ID.
- Session persistence lives under `config.sessionDir` (default `.openclaw/sessions`), prompt sections under `<sessionDir>/prompt-sections`.

## CI (.github/workflows/ci.yml)

Runs on push/PR touching `src/`, `index.js`, `package.json`: security audit (npm audit + hardcoded-secret grep + uuid-dependency check), lint, tests, build. There is also a `code-review.yml` workflow. `.github/OPENCLAW_PACKAGE_STANDARD.md` and `CONFIGURATION.md` document packaging expectations.

## Known wiring gaps (v0.4.0)

A large fraction of `src/` is instantiated in `index.js` but never reachable at runtime — no hook calls it and no service method exposes the functional path. Before building on any subsystem, verify it is actually wired: as of the 2026-07-20 review (`072026_code_review.md`), semantic matching, session compaction, the subagent depth/count caps, lifecycle shutdown, observability metrics, and the injection-defense/citation/anti-engagement/negative-examples/incident-log/unknown-unknowns modules were all dead or non-functional despite appearing in `getStatus()` and the file banner. Two test files (`prompt-section-manager.test.js`, `protocol-adapter.test.js`) are unfailable stubs; 16/23 modules have no tests. Don't trust "217 passing" as coverage.

## HeurChain bridge (src/heurchain-bridge.js)

Optional integration with the HeurChain memory broker (CT 203, `192.168.1.203:3012`).
Disabled by default; enable via plugin config `heurchain: { enabled: true, agentName: "<agent>" }`.
When enabled: session compaction spills evicted messages verbatim to `session:spill:*` keys
(via SessionManager's `onCompact` callback), tool-error incidents mirror to `doc:incident:*`,
and `heurchain_store`/`heurchain_search` register as semantic tools. All paths fail open —
a broker outage never affects tool execution or compaction. Broker quirks the bridge guards
against: valid tiers are only `working|longterm|both|auto` (unknown tiers are accepted but
written nowhere — the bridge validates locally and treats `wrote_to: []` as failure). The
hosted heurchain.com broker does not persist text; target the local broker.

## Docs worth reading before structural changes

- `OPENCLAW_COMPATIBILITY.md` — plugin API versioning history and why the factory/object export shape is what it is
- `CACLAW_GATEWAY_FIXES.md` / `CACLAW_INTEGRATION.md` — deployment quirks on the CaClaw gateway host
- `071926_harness_improvements.md` — working notes on protocol-coupling failure modes (why `protocol-adapter.js` and `silent-failure-detector.js` exist)
