# Evidence-gated artifact evolution

HarnessRanger can collect privacy-bounded harness telemetry, generate candidate text artifacts with DSPy GEPA, and promote candidates only after offline and canary evidence passes explicit gates.

The subsystem is disabled by default. It improves prompts, tool descriptions, and skills; it does not rewrite application code, permission rules, tool schemas, hooks, safety policy, `AGENTS.md`, or `CLAUDE.md`.

For implementation constraints and maintenance procedures, see [Agent instructions](./AGENTS.md).

## What this feature does

The feature separates observation from proof of improvement:

```text
redacted telemetry
  -> curated evaluation data
  -> immutable candidate
  -> paired offline evaluation
  -> fresh-session canary
  -> promote or rollback
```

Tool success, permission approval, event volume, and optimizer training scores are not treated as fitness. A host runner or calibrated external grader must provide task-level outcomes.

## Safety properties

- Telemetry is schema-versioned and redacted before disk writes.
- Session IDs become salted pseudonyms; secret-bearing keys and credential-shaped values are removed.
- Paths, deeply nested values, and long excerpts are normalized or bounded.
- Hook payloads over 1 MiB are consumed without retention and recorded only as bounded truncation metadata; malformed payloads and telemetry write failures fail open.
- Candidate bodies are immutable and addressed by SHA-256 content hashes.
- Stable, canary, and previous-stable pointers are updated atomically.
- Candidate assignment is deterministic and sticky for the life of a session.
- Corrupt candidates fail open. A corrupt canary is aborted; a corrupt stable candidate rolls back when a previous stable version exists.
- Severe safety regressions abort an active canary.
- Evaluation evidence is host-specific. Results from one harness cannot promote a candidate for another.

## Supported hosts

| Host | Observation | Activation | Notes |
|---|---|---|---|
| OpenClaw | Native plugin hooks | Prompt sections and tool-description service API | Fully wired through `index.js` |
| Claude Code | Hook template | `SessionStart` additional context | Requires `harness-evolve` on `PATH` |
| Codex | Hook template | Startup-hook context where supported | Capability check must pass before promotion |
| Hermes | Python plugin callbacks | `pre_llm` candidate context | Uses the Hermes plugin loading surface |

Run `harness-evolve capabilities` against observed lifecycle events before trusting a host adapter. Missing required events make evaluation runs ineligible for promotion.

## OpenClaw configuration

Enable observation first:

```json
{
  "plugins": {
    "entries": {
      "harness-ranger": {
        "enabled": true,
        "config": {
          "selfImprovement": {
            "enabled": true,
            "mode": "observe",
            "storeDir": ".openclaw/evolution",
            "retentionDays": 30,
            "canaryPercent": 10,
            "artifactAllowlist": [
              "prompt_section:*",
              "tool_description:*",
              "skill:*"
            ]
          }
        }
      }
    }
  }
}
```

### Modes

| Mode | Records telemetry | Creates/evaluates candidates | Resolves active candidates |
|---|---:|---:|---:|
| `observe` | Yes | External CLI only | No |
| `evaluate` | Yes | Yes | No |
| `auto-canary` | Yes | Yes | Yes, using stable/canary pointers |

`auto-canary` does not invent labels or run a background optimizer. It permits activation after a caller supplies valid evidence and starts a canary through the CLI or service API.

### Configuration reference

| Key | Default | Meaning |
|---|---|---|
| `enabled` | `false` | Starts telemetry collection and the evolution manager |
| `mode` | `observe` | `observe`, `evaluate`, or `auto-canary` |
| `storeDir` | `.openclaw/evolution` | Candidate, pointer, audit, and trajectory storage |
| `retentionDays` | `30` | Telemetry retention period |
| `canaryPercent` | `10` | Fresh-session canary allocation; maximum 50 |
| `artifactAllowlist` | prompt sections, tool descriptions, skills | Artifact IDs eligible for resolution and promotion |
| `redaction.maxStringLength` | `500` | Maximum retained string length; schema range 50–2000 |
| `redaction.maxDepth` | `4` | Maximum retained object depth; schema range 1–8 |
| `thresholds.minHoldoutTasks` | `50` | Minimum untouched offline tasks |
| `thresholds.minCanaryTasks` | `100` | Minimum completed canary tasks |
| `thresholds.minOfflineImprovement` | `0.05` | Required offline task-success increase |
| `thresholds.minConfidenceLowerBound` | `0` | Offline confidence lower bound must exceed this value |
| `thresholds.canaryNonInferiorityMargin` | `-0.02` | Lowest allowed canary confidence bound |
| `thresholds.maxOperationalRegression` | `0.10` | Maximum token, cost, or p95-latency regression |
| `thresholds.minCrossJudgeAgreement` | `0.75` | Minimum mean pairwise agreement when multi-judge evidence is supplied |
| `thresholds.maxDisputedTaskRate` | `0.20` | Maximum share of multi-judge tasks with conflicting verdicts |
| `judge.enabled` | `false` | Enables an explicitly invoked offline judge worker; hooks never invoke it |
| `judge.backend` | `local-cpu` | `local-cpu`, `local-cuda`, or `external` worker profile |
| `judge.mode` | `screening` | Screening only, or promotion with independent confirmation required |
| `judge.profile` | `qwen3-4b-q4-k-m` | Local model profile exposed to the dashboard and launcher |
| `judge.endpoint` | `http://127.0.0.1:8081/v1` | Loopback API endpoint for local workers; external endpoints require HTTPS |
| `judge.maxContextTokens` / `judge.maxParallel` | `4096` / `1` | Bounded judge context and concurrency; CUDA remains single-worker until measured |

## Optional optimizer environment

The Node plugin keeps zero runtime dependencies. Install Python optimization dependencies in a separate environment:

```powershell
python -m venv .venv-evolution
.venv-evolution\Scripts\python -m pip install -r self-improvement/python-optimizer/requirements.lock
```

Select the interpreter with `--python` or `HARNESS_EVOLVE_PYTHON`.

The curated JSONL dataset must contain at least three records:

```json
{"inputText":"User task","expectedText":"Expected behavior","artifactId":"prompt_section:formatting_policy","metadata":{"feedback":"Why this result is preferred"}}
```

Inputs over 2,000 characters and credential-shaped values are rejected before the optimizer makes an outbound model call.

## Candidate workflow

### 1. Generate an immutable candidate

```powershell
harness-evolve optimize `
  --workspace . `
  --host openclaw `
  --artifact prompt_section:formatting_policy `
  --source .openclaw/sessions/prompt-sections/formatting_policy.md `
  --dataset evals/formatting-policy.jsonl `
  --model openai/gpt-5-mini
```

The optimizer must return instructions distinct from the baseline. Missing or placeholder GEPA output fails closed.

### 2. Produce paired evidence

A result file contains paired `baseline` and `candidate` outcomes. Each outcome supplies:

- `success`: calibrated task-level boolean
- `tokens`: total token use
- `cost`: normalized or actual cost using one consistent unit
- `latencyMs`: end-to-end latency
- `severeSafety`: whether a severe safety failure occurred

An outcome can also carry offline diagnostic evidence:

- `expected` / `expectedText`: calibrated expected result used only for diagnostics
- `preparedEvidence`: all bounded context prepared for the task
- `selectedEvidence`: context actually supplied to the answer or action stage
- `judgments`: two or more independent `{ judgeId, family, verdict }` records

`harness-evolve triage` classifies failures as context loss, selection failure, answer failure, judge disagreement, or safety regression. Evidence coverage is a heuristic for locating a failure stage; it never replaces calibrated task-success labels.

The top-level result also supplies `testsPassed`, `structureValid`, `semanticPurposePreserved`, and `adapterConformant`.

```powershell
harness-evolve aa --workspace . --results aa-results.json
harness-evolve summarize --workspace . --results host-results.json --output offline-metrics.json
harness-evolve triage --workspace . --results host-results.json --output triage.json
```

Run A/A validation before enabling `auto-canary`. An A/A failure indicates assignment, grading, or measurement bias.

### Targeted stage replay and latency baselines

`replay` converts a triage result into a caller-owned rerun plan. It does not invoke a model, change a candidate, or contact a host. `cache-stage` persists one stage's curated input/output pair under a content-derived key. Both cached fields are redacted and bounded before persistence, so cache records are suitable for controlled offline diagnosis rather than raw trajectory retention.

```powershell
harness-evolve replay --workspace . --results host-results.json --stage selection --output selection-replay.json
harness-evolve cache-stage --workspace . --stage selection --input selection-input.json --result selection-output.json
harness-evolve cache-get --workspace . --stage selection --input selection-input.json
```

The allowed stages are `context`, `selection`, `answer`, and `judge`. A cache hit is immutable: later writes with the same stage and sanitized input return the original record. The operator is responsible for running a planned stage and for providing calibrated success labels; cached evidence coverage is not a success label.

`benchmark` measures only the deterministic `normalizeHostEvent()` path using supplied local fixture payloads. It deliberately excludes host startup, model execution, network time, and storage time. Use the same host, native event name, fixture set, Node version, hardware, iteration count, and warmup count when comparing runs.

```powershell
harness-evolve benchmark `
  --workspace . `
  --host codex `
  --event PostToolUse `
  --fixtures benchmark-fixtures.json `
  --iterations 100 `
  --warmup-iterations 10 `
  --record `
  --output codex-adapter-baseline.json
```

### Multi-evidence selection and temporal event lookup

`select-evidence` produces a bounded union of the best evidence for each explicit `evidenceNeeds` entry. If no explicit needs are supplied, it only separates visibly distinct question clauses; ambiguous language remains a single need. The result reports `uncoveredNeedIds` instead of filling the context with unrelated records.

`temporal-search` accepts ISO date tags such as `[date: 2026-07-15]` and routes only temporal queries or explicit date ranges through its in-memory event index. Ordinary queries receive `{ routed: false }` and should continue through the caller's normal retrieval policy. Relative dates must be resolved by the caller before indexing.

```json
{
  "query": "What changed between 2026-07-01 and 2026-07-31?",
  "evidenceNeeds": ["initial deployment", "subsequent revision"],
  "evidence": [
    { "id": "initial", "text": "[date: 2026-07-01] Version one was deployed." },
    { "id": "revision", "text": "[date: 2026-07-15] Version two replaced it." }
  ]
}
```

```powershell
harness-evolve select-evidence --workspace . --input evidence-request.json --output selected-evidence.json
harness-evolve temporal-search --workspace . --input evidence-request.json --output temporal-events.json
```

### EvidenceProvider integration scaffold

The optional EvidenceProvider contract is the future integration boundary between a host's real retrieval path and HarnessRanger's evidence utilities. It defines three stages: `prepareContext`, `selectEvidence`, and `answer`. The current release does **not** implement or activate retrieval for any host.

The dashboard-safe snapshot always shows the four supported harnesses (`openclaw`, `claude`, `codex`, and `hermes`) as `planned`, `partial`, or `ready`, together with implemented and pending stages. Handler functions and evidence payloads are never exposed by this snapshot. A provider becomes `partial` only when an integration registers a real stage handler, and `ready` only when all three stages are registered.

```powershell
harness-evolve evidence-providers --workspace .
```

Dashboard consumers should read the `schemaVersion`, `feature`, `providers`, and `summary` fields from `getEvidenceProviderDashboard()`. `planned` means roadmap visibility only; it must never be represented as live retrieval support.

### Offline LLM judge

The optional LLM judge is a separate localhost worker for cached evaluation cases. It is not a hook, agent, retrieval provider, or promotion authority. HarnessRanger only accepts its bounded verdict records, caches the curated `judge` stage, and evaluates agreement alongside independently supplied task-success labels.

The default profile is Qwen3-4B Q4_K_M. Its launcher plan uses a 4K context and one CUDA worker, which is the intended starting point for a 6 GB GPU. Phi-4-mini Q4_K_M is provided as an alternative calibration profile. CPU mode uses the same API with configurable model-worker threads; queue batch evaluations instead of letting concurrent jobs contend for CPU or VRAM.

```powershell
# Show dashboard-ready profiles and disabled-state reasons; this starts nothing.
harness-evolve judge-profiles --workspace .

# Build a CPU llama.cpp command without executing it.
harness-judge plan --backend local-cpu --threads 8

# Start a separately installed llama.cpp worker with CUDA offload.
harness-judge start --backend local-cuda

# Explicitly test the worker. No hook or evolution path performs this request.
harness-evolve judge-health --workspace . --backend local-cuda

# Send one bounded, redacted evaluation case to the healthy local worker.
harness-evolve judge --workspace . --backend local-cuda --input judge-case.json --output judge-result.json
```

`judge-case.json` contains only curated evaluation material: `rubric`, `expected`, `answer`, and optional `taskId` plus `selectedEvidence` entries with `id` and `text`. The provider redacts secrets and filesystem paths, limits evidence to 12 entries, requests schema-constrained JSON, and caches the normalized verdict under the immutable `judge` evaluation stage. It reports `pass`, `fail`, or `abstain`; this remains a judge observation rather than a task-success label or promotion authority.

`harness-judge` is a Node launcher, not a package installer. Install `llama.cpp` separately and keep its model cache outside the repository. Do not add the worker to the Python optimizer `requirements.txt`: the plugin remains dependency-free, and the judge runtime is optional. The launcher uses a local OpenAI-compatible `llama.cpp` endpoint and does not supply credentials.

For dashboard behavior, the backend/profile controls can be configured while the worker is stopped, but **Run judge** remains disabled until `checkJudgeHealth()` reports healthy. CUDA should show its selected profile's recommended VRAM and keep concurrency at one. Promotion mode remains disabled until a separately configured model family or human reviewer supplies independent confirmation. A local judge may screen and triage candidates; it must not be the sole source of promotion success.

### 3. Evaluate and start a canary

```powershell
harness-evolve evaluate --workspace . --version <sha256> --metrics offline-metrics.json
harness-evolve canary --workspace . --version <sha256> --metrics offline-metrics.json --percent 10
```

Offline promotion requires every gate to pass: sufficient holdout size, at least five percentage points of improvement, a positive confidence lower bound, passing tests and structure checks, preserved semantic purpose, adapter conformance, zero severe safety regressions, and no operational regression over 10%. When a result includes multi-judge evidence, promotion also requires at least 75% mean pairwise agreement and no more than 20% disputed tasks. Legacy result files with no judge records remain supported.

### 4. Promote or roll back

```powershell
harness-evolve promote `
  --workspace . `
  --host openclaw `
  --artifact prompt_section:formatting_policy `
  --metrics canary-metrics.json

harness-evolve rollback `
  --workspace . `
  --host openclaw `
  --artifact prompt_section:formatting_policy
```

Canary promotion requires at least 100 completed tasks, a nonnegative point estimate, a confidence lower bound no worse than -2 percentage points, no severe safety regressions, and acceptable operational metrics.

## CLI reference

| Command | Purpose |
|---|---|
| `hook` | Normalize, redact, and persist one host-hook payload from stdin |
| `capabilities` | Verify required lifecycle events for a host |
| `resolve` | Resolve sticky stable/canary candidates for a session |
| `activate-hook` | Resolve candidates and emit startup-hook additional context |
| `optimize` | Invoke DSPy GEPA and store the resulting immutable candidate |
| `status` | List candidates, optionally filtered by host or artifact |
| `summarize` | Convert paired host outcomes into gate metrics |
| `triage` | Classify cached baseline/candidate failures without invoking a host or model |
| `replay` | Produce a targeted, caller-owned offline rerun plan from triage results |
| `cache-stage` | Redact and immutably cache one curated offline stage input/output pair |
| `cache-get` | Retrieve a content-addressed cached stage result for a sanitized input |
| `benchmark` | Measure deterministic host-adapter normalization and optionally record a baseline |
| `select-evidence` | Select a bounded union of support for explicit or visibly separate evidence needs |
| `temporal-search` | Search ISO-date-tagged evidence only for temporal queries or date ranges |
| `evidence-providers` | Return the dashboard-safe EvidenceProvider readiness matrix |
| `judge-profiles` | Return dashboard-safe LLM judge profiles, selected configuration, and worker-disabled reasons |
| `judge-health` | Explicitly check the configured offline judge worker health |
| `judge` | Explicitly run one bounded local/offline judge case and cache its redacted verdict |
| `aa` | Detect bias using baseline-vs-baseline results |
| `evaluate` | Apply offline gates without changing activation pointers |
| `canary` | Apply offline gates and start a passing canary |
| `promote` | Apply live gates and promote the active canary |
| `rollback` | Restore a specified or previous stable version |

All commands accept `--workspace`; storage defaults to `<workspace>/.openclaw/evolution` and can be changed with `--store-dir`.

## OpenClaw service API

The optional `harness-ranger` service exposes:

| Method | Result |
|---|---|
| `getEvolutionStatus()` | Enabled mode, host, startup state, and storage directory |
| `getActiveArtifactVersion(host, artifactId, sessionId?)` | Stable version or the session's sticky assignment |
| `getEvolutionPointers(host, artifactId)` | Stable, canary, previous-stable, and allocation pointers |
| `listEvolutionCandidates(filters?)` | Immutable candidate manifests |
| `triageEvolutionResults(results)` | Classify offline baseline/candidate failure stages without changing host state |
| `planEvolutionReplay(results, options?)` | Produce targeted context/selection/answer/judge replay plans only |
| `cacheEvolutionStage(stage, input, output)` | Persist a redacted immutable offline stage result |
| `getCachedEvolutionStage(stage, input)` | Retrieve a cached offline stage result without changing it |
| `benchmarkHostAdapter(host, eventName, payloads, options?)` | Measure adapter normalization; set `record: true` to preserve a baseline |
| `selectEvolutionEvidence(query, evidence, options?)` | Select a bounded multi-evidence union and report uncovered needs |
| `searchTemporalEvolutionEvidence(query, evidence, options?)` | Search date-tagged evidence only when temporal routing applies |
| `getEvidenceProviderDashboard()` | Dashboard-safe readiness matrix for the four future host providers |
| `registerEvidenceProvider(provider)` | Register explicit future-stage handlers; does not invoke or enable them |
| `getJudgeDashboard()` | Dashboard-safe offline judge configuration, profile requirements, and worker readiness |
| `checkJudgeHealth()` | Explicitly health-check the offline worker; never called from hooks |
| `runJudgeEvaluation(input)` | Explicitly run a bounded, redacted offline case through the enabled judge worker and cache the verdict |
| `evaluateEvolutionCandidate(version, metrics)` | Offline gate result |
| `startEvolutionCanary(version, metrics)` | Offline result plus canary start state |
| `promoteEvolutionCanary(host, artifactId, metrics)` | Live gate result and updated pointers |
| `rollbackEvolution(host, artifactId, version?)` | Updated pointers after rollback |
| `getEvolvedToolDescriptions(sessionId)` | Per-tool descriptions resolved for a session |

OpenClaw prompt composition resolves `prompt_section:<section-name>` automatically in `auto-canary` mode. Callers assembling tool schemas must explicitly consume `getEvolvedToolDescriptions(sessionId)`.

## External host setup

- Claude Code: `harness-ranger setup --target claude` installs a generated Claude plugin with bundle-relative hooks and an operator skill.
- Codex: `harness-ranger setup --target codex` installs a generated Codex plugin and marketplace entry; review and trust its hooks, then start a new thread.
- Hermes: `harness-ranger setup --target hermes` installs and enables a native Python plugin whose callbacks invoke its bundled Node runtime.

External adapters use these environment variables:

| Variable | Purpose |
|---|---|
| `HARNESS_EVOLVE_ARTIFACTS` | Comma-separated artifact IDs to attribute or resolve |
| `HARNESS_EVOLVE_WORKSPACE` | Workspace containing `.openclaw/evolution` |
| `HARNESS_EVOLVE_PYTHON` | Python interpreter used by `optimize` |

Generated plugins do not require `harness-evolve` on `PATH`; each contains a version-matched runtime. Skills and host-specific artifact types still need to be connected to the host's versioned loading surface; telemetry support alone is not proof of activation support.

Use `harness-ranger setup --dry-run` before changing host configuration. Installation receipts live under `.harness-ranger/installations.json` in the selected user or project root. Uninstall preserves a plugin directory if its contents have changed since installation.

## Storage layout

```text
.openclaw/evolution/
├── objects/<sha256>/       immutable candidate content and manifest
├── pointers/               atomic host/artifact activation state
├── trajectories/           redacted JSONL telemetry
├── audit/                  append-only evolution decisions
├── evaluation-cache/       immutable redacted offline stage results
├── latency-baselines/      immutable adapter-normalization benchmark results
├── tmp/                    transient optimizer output
└── .telemetry-salt         persistent local pseudonym salt
```

Do not commit this directory. It is ignored by the repository.

## Development and validation

```powershell
npm test
npm run test:install
npm run lint --prefix self-improvement
python -m py_compile self-improvement/python-optimizer/evolve_artifact.py `
  self-improvement/python-optimizer/openclaw_adapter.py `
  self-improvement/adapters/hermes_plugin.py
```

The tests include secret redaction, cross-process pseudonyms, immutable storage, promotion rejection, rollback, A/A behavior, host capability gaps, parallel tool correlation, Windows command execution, optimizer bridging, and OpenClaw prompt activation.
