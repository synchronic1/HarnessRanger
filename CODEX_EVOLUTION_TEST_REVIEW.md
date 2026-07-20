# Codex evolution test-suite review

Reviewed `test/codex-evolution.test.js` at commit `3f214f115a1b4cdf24fb6226610a35d860a45812` on 2026-07-20.

## Verdict

The suite is a broad smoke/regression suite for HarnessRanger modules and evolution gate orchestration. It is not an end-to-end Codex performance evaluation. The original 82-test scaffold contained false-positive paths and wiring mismatches; the patched 102-test suite closes the locally actionable gaps documented below.

## Patch status

The locally actionable findings below were patched after the initial review:

- Evolution, canary, promotion, and stable-pointer assertions are unconditional.
- Offline and canary gates cover every failure family, missing/non-finite inputs, and exact boundaries.
- A/A and bootstrap fixtures include independent, biased, deterministic, and invalid cases.
- Semantic search exercises `integrateWithToolRegistry()` rather than lexical lookup.
- Prompt persistence uses an isolated temporary directory, awaited I/O, reload verification, deletion, and cleanup.
- Prompt frontmatter parsing now round-trips content without adding a leading newline.
- Embedding construction uses `{ dimensions: 64 }` and asserts the exact dimension.
- Subagent and lifecycle resources are disposed.
- Numeric fixtures preserve zero values.
- Codex source/generated hook parity and command shape are checked.
- The focused suite is included in `lint:release`.
- Synthetic orchestration is no longer labeled as real Codex performance improvement.

The external-evidence limitations remain: no calibrated Codex task runner, no real host-event conformance run, no proof that Codex consumes promoted tool descriptions, and no live canary outcomes.

## Findings

### High: evolution-cycle tests can pass without evolving anything

The three tests under `Codex End-to-End Evolution` guard their important assertions with `if (ev.passed)` and `if (pro.passed)`. If evaluation unexpectedly fails, the test performs no canary or promotion assertion and still passes. If promotion fails, it never checks the stable pointer.

Make `ev.passed`, `can.canaryStarted`, `pro.passed`, and the final stable pointer unconditional assertions. Also verify audit events and candidate assignment for a fresh session.

### High: no Codex task runner or calibrated grader is exercised

The suite constructs baseline and candidate arrays with predetermined `success`, token, cost, latency, and safety values, then feeds the resulting summary back into the manager. The candidate text never produces the candidate outcomes. This verifies metric calculation and gate plumbing, but cannot validate an impact on Codex performance.

Add a separate evaluation layer with stable task IDs, randomized session assignment, a calibrated host runner or external grader, and persisted paired outcomes. Run A/A before comparing baseline and candidate artifacts.

### High: Codex host conformance is self-declared, not demonstrated

The host tests pass a hard-coded list of required events into `hostCapabilities()` and verify that the same hard-coded list is accepted. Manifest tests only check that four keys exist. They do not execute hook commands, validate hook output contracts, confirm that Codex emits those events, or compare source templates with generated bundles.

Add fixture-driven hook invocations for all four lifecycle events, validate stdout/exit behavior, test malformed payloads, and compare the generated Codex bundle with its source template after `npm run build:release`.

### Medium: the semantic-search test does not use semantic-search wiring

`should find tools by semantic match` calls `EnhancedToolRegistry.findTools()` directly. Production semantic lookup is installed by `integrateWithToolRegistry()` and selected by the service's `findTools()` method. The test can pass through lexical name matching while semantic integration is broken.

Exercise plugin registration or call `integrateWithToolRegistry()` explicitly, then use a query whose expected result cannot be obtained by exact name matching.

### Medium: promotion-gate coverage is materially incomplete

Offline tests omit confidence-bound, cost, latency, test failure, structure failure, semantic drift, adapter nonconformance, missing/non-finite metrics, exact-threshold boundaries, and combined failures. Canary tests omit confidence margin, cost, latency, missing/non-finite metrics, and exact boundaries. The suite therefore does not test every threshold condition.

Use table-driven cases covering every machine-readable failure code and both sides of each boundary.

### Medium: A/A and bootstrap tests are tautological

The A/A test passes the same all-success array object as both baseline and candidate. The bootstrap test compares two arrays filled with `1` and only checks `lower <= upper`. Both are guaranteed to pass for many broken implementations.

Use independently generated but statistically equivalent paired samples for A/A. Assert a known deterministic confidence interval using the evaluator's seed, plus invalid input and clearly biased fixtures.

### Medium: prompt CRUD writes into a shared repository directory without awaiting cleanup

The prompt CRUD test uses `.test-sections`, calls asynchronous `setSection()` without `await`, immediately reads memory state, and never removes the directory. This does not prove persistence and risks cross-run or concurrent-test contamination.

Use `fs.mkdtemp()`, await writes, instantiate a second manager to reload the persisted section, and remove the directory in `after()`/`finally`.

### Medium: embedding-provider construction is incorrect but the assertion hides it

`LocalEmbeddingProvider` accepts an options object, but the suite calls `new LocalEmbeddingProvider(64)`. The number is ignored, so the provider uses its 256-dimension default. The assertion `length >= 64` masks the constructor mismatch.

Construct it with `{ dimensions: 64 }` and assert exactly 64 dimensions and the expected model metadata.

### Medium: the tool-description evolution cycle does not test activation

The `tool_description:analyze_code` cycle proves that a pointer can be promoted. It never verifies that a Codex tool schema or prompt consumes the evolved description. Repository documentation already states that host-specific artifact loading surfaces must be connected separately.

Add an adapter-level activation test or rename the case to pointer-promotion coverage until Codex consumption is implemented.

### Low: fixtures erase valid zero values

`makeTask()` uses `||` defaults for tokens, cost, latency, and tool calls. Explicit zero values become nonzero defaults, preventing zero-baseline and zero-cost boundary tests.

Use nullish coalescing (`??`) for numeric fixture defaults.

### Low: lifecycle resources are not consistently disposed

The suite starts a `LifecycleManager` without stopping it and creates a `SubagentManager` without calling `dispose()`. The current timer is unref'd, so the process exits, but the pattern can leak state when tests share a process.

Stop/dispose resources in `after()` or `finally` blocks.

### Low: focused test linting is absent

Neither `npm run lint` nor `npm run lint:release` includes `test/codex-evolution.test.js`. Unused imports and scaffold artifacts therefore do not receive a lint gate.

Add the file or the root test directory to an appropriate test-lint script without weakening existing rules.

## Established baseline

The machine-readable baseline is `test/baselines/codex-evolution-baseline.json`.

- Focused tests: 102 passed, 0 failed, 21 suites.
- Repository tests: 628 passed, 0 failed, 169 suites.
- Focused import-graph coverage: 63.16% lines, 50.90% branches, 44.48% functions.
- Real Codex task outcomes: none.
- Live canary outcomes: none.

The coverage figures are informational. They include all modules imported by the broad suite and should not be used as a promotion gate until the suite is split into focused ownership areas and the false-positive paths above are fixed.

## Behavioral baseline still required

Before claiming improvement, capture a versioned result file with at least 50 paired offline tasks and these fields per baseline/candidate outcome: stable task ID, calibrated success label, tokens, cost, latency, and severe-safety label. Record the model/configuration, artifact versions, grader version, assignment seed, and environment. Validate an independent A/A run first. A live canary needs at least 100 completed tasks under the current defaults.
