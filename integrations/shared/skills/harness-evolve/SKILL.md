---
name: harness-evolve
description: Inspect, evaluate, canary, promote, and roll back HarnessRanger text-artifact candidates. Use when operating evidence-gated prompt, tool-description, or skill evolution, reviewing promotion metrics, checking adapter capability, or recovering an active artifact version.
---

# Harness Evolve

Use the bundled `harness-evolve` executable for deterministic operations. Never treat optimizer output, tool success, or event counts as proof of improvement.

## Workflow

1. Run `harness-evolve status --workspace <root> --host <host>` before changing pointers.
2. Confirm A/A evaluation passes with `harness-evolve aa --results <file>`.
3. Summarize paired baseline/candidate outcomes with `harness-evolve summarize`.
4. Run `evaluate`; inspect every machine-readable gate failure.
5. Start a canary only when offline gates pass.
6. Promote only from live canary metrics. Roll back immediately on a severe safety regression.

## Guardrails

- Preserve host/artifact isolation and session-sticky assignment.
- Do not edit immutable candidate bodies or pointer files by hand.
- Do not evolve code, permissions, tool schemas, hooks, safety policy, or agent instruction files.
- Require calibrated task outcomes from a host runner or external grader.
- Explain failed gates rather than bypassing thresholds.
- Use `rollback` instead of manually restoring files.
