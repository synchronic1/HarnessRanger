# Self-Improvement Subsystem Agent Instructions

These instructions apply to all files under `self-improvement/`. Read the repository-level `../AGENTS.md` first; this file adds subsystem-specific constraints.

## Objective

Maintain an evidence-gated text-artifact evolution system. The subsystem may optimize prompt sections, tool descriptions, and skills only. It must not evolve executable code, permissions, tool schemas, hook configuration, safety policy, `AGENTS.md`, or `CLAUDE.md`.

Do not describe optimizer output as an improvement until paired offline evidence and live canary evidence pass the configured gates.

## Non-Negotiable Invariants

- Redact telemetry before persistence or outbound model use. Never log raw secrets, credentials, full filesystem paths, or unbounded excerpts.
- Treat tool exits, permission decisions, event counts, model confidence, and optimizer training scores as observations—not task-success labels.
- Require calibrated host-runner or external-grader outcomes for effectiveness metrics.
- Keep candidates immutable and content-addressed. Change pointers atomically; never overwrite a candidate body.
- Preserve session-sticky assignment. Do not switch artifact versions inside an active session.
- Fail open on telemetry, annotation, and artifact-resolution errors. A self-improvement failure must not break the host request.
- Abort a canary on any severe safety regression. Preserve a rollback path before stable promotion.
- Keep promotion evidence isolated by host and artifact ID.
- Keep the Node plugin at zero runtime dependencies. Python optimizer dependencies remain optional and separately installed.
- Validate candidate kinds and allowlists before evaluation, activation, promotion, or rollback.

## Architecture Map

- `src/telemetry.js`: envelope schema, redaction, bounds, and pseudonyms.
- `src/evolution-logger.js`: JSONL persistence, salt lifecycle, and retention.
- `src/evolution-store.js`: candidate objects, activation pointers, assignment, audit, and rollback.
- `src/behavior-evaluator.js`: paired metrics, bootstrap intervals, and A/A checks.
- `src/promotion-gate.js`: offline and canary acceptance criteria.
- `src/evolution-manager.js`: lifecycle, allowlists, resolution, evaluation, and promotion orchestration.
- `src/host-adapter.js`: normalized lifecycle events and host capability requirements.
- `src/evolution-annotator.js`: call correlation and artifact-version attribution.
- `bin/harness-evolve`: host-neutral operational CLI.
- `python-optimizer/evolve_artifact.py`: fail-closed DSPy GEPA bridge.
- `adapters/`: host-specific hook templates and plugin shims.
- `../integrations/`: deterministic native plugin templates and the shared operator skill.
- `../scripts/`: bundle generation and release validation.
- `../src/harness-installer.js`: detection, setup receipts, native registration, and safe uninstall.
- `../index.js`: native OpenClaw hooks, prompt activation, configuration, and service API.

## Change Rules

When adding or changing configuration, update all applicable defaults and validation in:

1. `../openclaw.plugin.json`
2. `../index.js`
3. The relevant subsystem constructor
4. `README.md`

When changing lifecycle events, update the host adapter, capability requirements, hook template, and conformance tests together. Never claim full host support from a hook file alone; confirm the artifact is actually consumed by the host.

When changing thresholds, keep the decision deterministic and return machine-readable failure reasons. Missing metrics fail closed. Do not silently substitute favorable defaults.

When changing telemetry, add adversarial tests for secret-bearing keys, credential-shaped values, paths, oversized strings, deep structures, and cross-process behavior.

When changing storage or pointers, test interrupted writes, missing objects, corrupt canaries, corrupt stable versions, rollback, host/artifact mismatch, and concurrent producers where relevant.

When changing optimizer inputs, preserve the outbound-data boundary: curated examples only, bounded excerpts, no trajectory dumps, and no credentials. A missing optimizer dependency or unchanged candidate must fail without creating a candidate.

## Required Validation

Run focused tests while iterating, then:

```powershell
npm test
npm run test:install
npm run lint --prefix self-improvement
node node_modules/eslint/bin/eslint.js index.js src/prompt-section-manager.js `
  self-improvement/src self-improvement/test self-improvement/bin/harness-evolve
```

If Python changed, also run:

```powershell
python -m py_compile self-improvement/python-optimizer/evolve_artifact.py `
  self-improvement/python-optimizer/openclaw_adapter.py `
  self-improvement/adapters/hermes_plugin.py
```

Use `npm pack --dry-run --json` after changing package boundaries. Verify that tests, telemetry, local stores, virtual environments, `__pycache__`, and `.pyc` files are excluded.

When changing installer or host templates, also run `npm run build:release`. Preserve shell-free bundle-relative hook commands, idempotent configuration merges, explicit multi-host selection, dry-run behavior, and modified-file protection during uninstall.

Repository-wide lint has historical failures in unrelated modules. Do not use that baseline to excuse new violations: lint every touched JavaScript file directly.

## Documentation Contract

Update `README.md` whenever commands, environment variables, configuration, thresholds, host support, activation behavior, service methods, storage layout, or safety boundaries change. Keep the root `../README.md` link to this document and to the feature guide intact.
