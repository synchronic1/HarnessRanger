# Feasibility Report: Hermes Self-Evolution Protocol → harness-ranger

**Date:** 2026-04-25  
**Investigated by:** Multi-agent parallel analysis  
**Source Protocol:** [NousResearch/hermes-agent-self-evolution](https://github.com/NousResearch/hermes-agent-self-evolution)  
**Target System:** harness-ranger OpenClaw plugin (`~/Documents/DevProjects/harness-ranger/`)  
**Host Environment:** 192.168.1.243 (Hermes Agent v0.11.0 + DSPy 3.2.0 + GEPA 0.0.27)  

---

## 1. Executive Summary

**Yes — the Hermes self-evolution protocol can be implemented within harness-ranger for automated self-improvement, but it requires a hybrid architecture.**

 harness-ranger is an OpenClaw plugin that provides semantic tool matching, permission-aware execution, token-aware session compaction, and structured streaming. The Hermes self-evolution methodology (DSPy + GEPA with constraint-gated benchmark regression) is **framework-agnostic** and operates on plain-text artifacts. Because OpenClaw skills, tool descriptions, and session logs are all file-based, an external Python optimizer can safely read from and write to the harness-ranger/OpenClaw ecosystem without runtime coupling.

**Critical finding:** The target host (`192.168.1.243`) already has `hermes-agent-self-evolution` v0.1.0 installed with DSPy 3.2.0 and GEPA 0.0.27. This means the optimization engine is already present — the work is purely integration and adaptation.

| Dimension | Hermes Protocol | harness-ranger / OpenClaw | Compatibility |
|-----------|-----------------|---------------------------|---------------|
| Skill format | YAML + Markdown `SKILL.md` | YAML + Markdown `SKILL.md` | **✅ Identical** |
| Session storage | SQLite + JSON (`~/.hermes/`) | JSONL (`~/.openclaw/agents/*/sessions/`) | **✅ Adaptable** |
| Test runner | pytest | vitest | **✅ Adaptable** |
| Plugin hooks | Internal (Python) | `before_tool_call`, `after_tool_call`, `agent_end` | **✅ Rich** |
| Optimizer engine | DSPy + GEPA (Python) | Not present | **⚠️ External required** |
| Cost per run | ~$2–20 | Same | **✅ Identical** |

---

## 2. What is harness-ranger?

**Repository:** `C:\Users\NM2\Documents\DevProjects\harness-ranger`  
**Origin:** `https://github.com/synchronic1/enhanced-harness-plugin`  
**Package:** `@synchronic1/harness-ranger` v0.3.3 (MIT)  

 harness-ranger is an **enhanced OpenClaw plugin** that extends the agent's tool execution layer with four capabilities:

1. **Semantic Tool Discovery** (`src/tool-registry.js`) — Matches user intent to tools using semantic similarity, not just keyword matching.
2. **Permission Context** (`src/permission-context.js`) — Gates tool execution behind permission checks and approval workflows.
3. **Token-Aware Session Management** (`src/session-manager.js`) — Compacts and manages session context to stay within token budgets.
4. **Structured Streaming Responses** (`src/streaming-responses.js`) — Provides deterministic, schema-validated output streams.

**Manifest:** `openclaw.plugin.json` registers it as a standard OpenClaw extension with a `register()` entrypoint.

---

## 3. What is the Hermes Self-Evolution Protocol?

A standalone optimization pipeline (not embedded in the host) that uses **DSPy + GEPA** (Genetic-Pareto Prompt Evolution) to automatically improve agent artifacts through reflective evolutionary search.

### Core Methodology

```
1. SELECT TARGET      → Skill, tool description, or prompt section
2. LOAD BASELINE      → Parse current artifact
3. BUILD EVAL DATA    → Synthetic / SessionDB / Golden / Auto-eval
4. WRAP AS DSPy MODULE→ Text becomes optimizable parameter
5. RUN GEPA           → Mutate, evaluate, reflect on failures
6. CONSTRAINT GATE    → pytest 100%, size limits, structure
7. HOLDOUT EVAL       → Baseline vs evolved on unseen data
8. BENCHMARK GATE     → TBLite / TerminalBench2 regression check
9. COMPARE & REPORT   → Diff, metrics, cost
10. DEPLOY VIA PR     → Git branch + human review
```

### Key Properties

- **No GPU training:** All optimization is text mutation + LLM API evaluation.
- **Framework-agnostic:** GEPA can optimize any text artifact via `optimize_anything()`.
- **Benchmarks are gates, not fitness:** Task-specific eval datasets drive improvement; benchmarks ensure no regression.
- **Never auto-commit:** All changes go through PR with full metrics.

### Constraint Gates (Hard Rejection)

| Gate | Rule |
|------|------|
| Test suite | `pytest tests/ -q` must pass 100% |
| Size limit | Skills ≤15KB, tool desc ≤500 chars |
| Growth limit | ≤20% larger than baseline |
| Structural | Valid YAML frontmatter (`name`, `description`) |
| Semantic | Must not drift from original purpose |

---

## 4. Feasibility Assessment

### 4.1 Skill Format: ✅ Native Compatibility

Both Hermes and OpenClaw use the **exact same `SKILL.md` format**:

```yaml
---
name: skill-name
description: When to use this skill...
---

# Markdown body with instructions...
```

OpenClaw adds progressive disclosure (`scripts/`, `references/`, `assets/`), but the core optimizable text is identical. The `load_skill()` and `reassemble_skill()` functions from Hermes work **unchanged** on OpenClaw skills.

### 4.2 Session / Trajectory Capture: ✅ Adaptable

| System | Format | Location | Adapter Needed |
|--------|--------|----------|----------------|
| Hermes | SQLite + JSON | `~/.hermes/state.db`, `~/.hermes/sessions/*.json` | Native |
| OpenClaw | JSONL | `~/.openclaw/agents/<agentId>/sessions/<id>.jsonl` | **Simple parser** |

OpenClaw session lines are structured JSON objects with `type: "message"`, `role`, `content`, and `usage.cost`. A Python adapter can read these JSONL files and extract (task, response, tool_calls) tuples identically to Hermes' `HermesSessionImporter`.

**harness-ranger enhancement:** Because harness-ranger already has `session-manager.js` for token-aware compaction, it can be extended to **tag sessions** with skill usage metadata (which skill was triggered, success/failure signals) to make SessionDB mining more accurate.

### 4.3 Plugin Hooks: ✅ Rich Integration Surface

OpenClaw exposes 14+ lifecycle hooks that a self-evolution plugin can use for trajectory capture:

| Hook | When Fired | Self-Evolution Use |
|------|-----------|-------------------|
| `before_agent_start` | Before agent run | Inject evaluation metadata |
| `after_tool_call` | After tool execution | Capture tool selection accuracy |
| `tool_result_persist` | Before writing tool result | Annotate success/failure |
| `agent_end` | After agent run completes | Write trajectory snapshot |
| `session_end` | Session ended | Trigger eval dataset update |
| `message_received` | Inbound message received | Log task input |
| `message_sent` | After message sent | Log final response |

**harness-ranger specifically** can leverage its existing `permission-context.js` to log **approval/rejection signals** as explicit fitness feedback (user rejected a tool call → negative example for that tool's description).

### 4.4 Test Runner Adaptation: ✅ Straightforward

| Hermes | OpenClaw / harness-ranger |
|--------|---------------------------|
| `pytest tests/ -q --tb=no` | `vitest run --reporter=dot` |
| 2550+ tests | `src/**/*.test.ts` + `extensions/**/*.test.ts` |
| 300s timeout | 120s default (configurable) |

The `ConstraintValidator.run_test_suite()` method needs only a command substitution. Coverage gates differ (Hermes: 100% pass required; OpenClaw: 70% lines threshold), but the **constraint gate principle is identical**.

### 4.5 Optimizer Engine: ⚠️ Python Required

**DSPy + GEPA is Python-only.** There is no TypeScript port and reimplementing it would forfeit upstream improvements.

**Solutions:**
1. **Subprocess bridge** (Recommended): harness-ranger spawns the Python optimizer as a child process.
2. **Docker wrapper**: Containerize the optimizer for reproducible runs.
3. **Standalone CLI**: Run `openclaw-evolve` independently and point it at the harness-ranger workspace.

Because the host (`192.168.1.243`) already has the engine installed, a subprocess bridge is the fastest path.

---

## 5. Recommended Architecture

### 5.1 High-Level Design

```
┌─────────────────────────────────────────────────────────────┐
│                    OpenClaw Runtime                          │
│  ┌───────────────────────────────────────────────────────┐  │
│  │              harness-ranger Plugin                     │  │
│  │  ┌─────────────┐  ┌─────────────┐  ┌──────────────┐  │  │
│  │  │ Tool Registry│  │ Session Mgr │  │ Permission   │  │  │
│  │  │ (semantic)   │  │ (token-aware)│  │ Context      │  │  │
│  │  └─────────────┘  └─────────────┘  └──────────────┘  │  │
│  │                                                        │  │
│  │  ┌─────────────────────────────────────────────────┐  │  │
│  │  │  Evolution Hook Collector                       │  │  │
│  │  │  • Captures after_tool_call trajectories        │  │  │
│  │  │  • Logs skill triggers + outcomes               │  │  │
│  │  │  • Writes JSONL eval-snippets to workspace      │  │  │
│  │  └─────────────────────────────────────────────────┘  │  │
│  └───────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────┘
                              │
                              │ spawn / CLI
                              ▼
┌─────────────────────────────────────────────────────────────┐
│              Python Optimizer (External)                     │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────────────┐  │
│  │ DSPy + GEPA │  │ Constraint  │  │  Eval Dataset       │  │
│  │ Optimizer   │  │ Validator   │  │  Builder            │  │
│  │             │  │ (vitest)    │  │  (Synthetic + JSONL)│  │
│  └─────────────┘  └─────────────┘  └─────────────────────┘  │
│                                                              │
│  Reads:  skills/      →  SKILL.md files                      │
│  Reads:  sessions/    →  JSONL trajectories                  │
│  Writes: output/      →  evolved_skill.md + metrics.json     │
│  Writes: git branch   →  PR with diff + scores               │
└─────────────────────────────────────────────────────────────┘
```

### 5.2 harness-ranger Extensions for Self-Evolution

**A. Trajectory Annotator (`src/evolution-annotator.js`)**

```javascript
// Register on after_tool_call and agent_end hooks
api.on('after_tool_call', ({ tool, args, result, duration }) => {
  evolutionLogger.log({
    type: 'tool_call',
    tool: tool.name,
    args,
    result: result.ok ? 'success' : 'failure',
    duration,
    skillContext: getActiveSkill(),
  });
});

api.on('agent_end', ({ sessionId, messages, cost }) => {
  evolutionLogger.flushSession(sessionId, {
    messages,
    cost,
    skillOutcomes: getSkillOutcomes(),
  });
});
```

**B. Skill Outcome Tracker**

harness-ranger's `permission-context.js` already knows when users approve or reject tool calls. Extend it to write **outcome signals**:

```javascript
// In permission-context.js
onApprovalDecision(decision) {
  evolutionLogger.recordSignal({
    type: 'user_decision',
    decision, // 'approve' | 'reject'
    tool: this.pendingTool,
    skill: this.activeSkill,
  });
}
```

**C. Token-Compaction Metadata**

harness-ranger's `session-manager.js` compacts sessions when token limits are approached. Log **compaction events** as signals that a skill may be too verbose:

```javascript
// In session-manager.js
onCompaction(trigger, originalTokens, compressedTokens) {
  evolutionLogger.recordSignal({
    type: 'token_compaction',
    trigger, // 'limit_approached' | 'explicit'
    originalTokens,
    compressedTokens,
    reductionRatio: compressedTokens / originalTokens,
    activeSkills: getLoadedSkills(),
  });
}
```

### 5.3 Python Optimizer Adapter

A thin Python adapter bridges harness-ranger/OpenClaw conventions to the Hermes evolution engine:

```python
# openclaw_adapter.py
class OpenClawAdapter:
    def __init__(self, workspace_dir: Path):
        self.workspace = workspace_dir
        self.skills_dir = workspace_dir / "skills"
        self.sessions_dir = Path.home() / ".openclaw" / "agents"

    def load_skill(self, name: str) -> dict:
        # Identical to Hermes load_skill()
        skill_path = self.skills_dir / name / "SKILL.md"
        return parse_skill_md(skill_path)

    def mine_sessions(self, skill_name: str) -> EvalDataset:
        # Read OpenClaw JSONL → convert to EvalExample
        examples = []
        for agent_dir in self.sessions_dir.iterdir():
            for session_file in agent_dir.glob("*.jsonl"):
                examples.extend(parse_openclaw_session(session_file, skill_name))
        return build_dataset(examples)

    def run_test_suite(self) -> ConstraintResult:
        # vitest instead of pytest
        result = subprocess.run(
            ["pnpm", "test", "--run", "--reporter=dot"],
            cwd=self.workspace,
            capture_output=True,
            text=True,
            timeout=300,
        )
        return ConstraintResult(
            passed=result.returncode == 0,
            constraint_name="vitest_suite",
            message="vitest passed" if result.returncode == 0 else "vitest failed",
        )
```

---

## 6. Implementation Roadmap

### Phase 0: Foundation (1 week)
1. **Configure Git on host:** `git config --global user.name` and `user.email` on `192.168.1.243`.
2. **Free disk space:** Root is at 85%; clean up before evolution runs.
3. **Validate existing engine:** Run `hermes evolve` dry-run on the host to confirm DSPy+GEPA works.

### Phase 1: harness-ranger Evolution Hooks (2 weeks)
1. **Add `evolution-annotator.js`** to harness-ranger:
   - Subscribe to `after_tool_call`, `agent_end`, `session_end` hooks.
   - Write annotated trajectories to `workspace/.evolution/trajectories/<date>.jsonl`.
2. **Extend `permission-context.js`** to log approval/rejection decisions.
3. **Extend `session-manager.js`** to log compaction events.
4. **Add CLI command** to harness-ranger: `/evolve status` shows last optimization run and current skill scores.

### Phase 2: Python Adapter & Skill Evolution (2 weeks)
1. **Create `tools/openclaw-evolve/`** (or a standalone repo) on the host:
   - Port `evolution/skills/evolve_skill.py` → `openclaw_evolve/skills/evolve_skill.py`
   - Replace pytest gate with vitest gate.
   - Add `OpenClawAdapter` for JSONL session parsing.
2. **Run first optimization:** Evolve one harness-ranger skill (e.g., `healthcheck` or `github`).
3. **Validate constraints:** Size, growth, structural, semantic.
4. **Holdout evaluation:** Compare baseline vs evolved.

### Phase 3: Tool Description & Prompt Evolution (2–3 weeks)
1. **Evolve harness-ranger tool descriptions:** Use GEPA's `enable_tool_optimization=True` on the semantic tool registry.
2. **Evolve OpenClaw system prompt sections:** Target tool-usage guidance and formatting instructions.
3. **Benchmark gate:** Define a harness-ranger-specific regression suite (e.g., a set of deterministic tool-selection tests).

### Phase 4: Continuous Loop (2 weeks)
1. **Auto-triage:** Rank skills by failure rate (from evolution-annotator signals).
2. **Scheduled optimization:** Cron job or OpenClaw internal scheduler triggers GEPA when a skill's score drops.
3. **Auto-PR generation:** Git branch + metrics summary, ready for human review.

---

## 7. Risk Analysis

| Risk | Likelihood | Impact | Mitigation |
|------|------------|--------|------------|
| **Root disk full (85%)** | Medium | High | Clean up before runs; monitor during evolution |
| **Git not configured on host** | Certain | Medium | Fix in Phase 0 (1-minute task) |
| **MCP server failures** | Current | Low | Evolution doesn't depend on MCP; ignore for skill optimization |
| **vitest slower than pytest** | Medium | Medium | Use `--run` mode; filter to relevant tests only |
| **GEPA prompt bloat** | High | Medium | Implement length-aware custom proposer (4× compression possible) |
| **Session JSONL schema drift** | Low | Medium | Version the adapter; pin OpenClaw version during evolution |
| **User rejects evolved skill** | Medium | Low | PR gate ensures human review; rollback via `git revert` |
| **Cost overruns** | Low | Medium | Hard cap ($20/run); use `auto="light"` for experimentation |
| **AGPL contamination** | Low | High | Never import Darwinian Evolver; keep it external CLI only |

---

## 8. Specific Findings from Host Audit

**Host:** `192.168.1.243` (user: `rm`)  
**Hermes Agent:** v0.11.0 (2026.4.23)  
**Self-Evolution:** v0.1.0 + DSPy 3.2.0 + GEPA 0.0.27 ✅  
**Skills:** 21 skills present in `~/.hermes/skills/`  
**Session DB:** `state.db` active (69KB), 3 recent session JSONs  
**Disk:** `/` at 85% (88GB free); `/rag` at 4% (5.5TB free)  
**Git:** Installed but **missing `user.name` / `user.email`**  
**Package Manager:** `uv 0.10.3` ✅  

**Conclusion:** The host is **evolution-ready** except for git identity and disk cleanup.

---

## 9. Conclusion

Implementing the Hermes self-evolution protocol within harness-ranger is **technically feasible and architecturally sound.** The skill formats are identical, OpenClaw's hook system provides rich trajectory capture, and the target host already runs the DSPy+GEPA engine.

**Recommended path:**
1. **Enhance harness-ranger** with an `evolution-annotator` module that subscribes to OpenClaw lifecycle hooks and writes annotated trajectories.
2. **Bridge via Python adapter** that reads OpenClaw JSONL sessions and runs `vitest` constraint gates.
3. **Keep the optimizer external** (subprocess or standalone CLI) to avoid reimplementing GEPA and to preserve upstream compatibility.
4. **Deploy via PR** with full metrics, maintaining the Hermes principle that evolved artifacts are never auto-committed.

**Estimated effort:** 7–9 weeks for full implementation (Phases 0–4), with a working skill-evolution MVP achievable in **3–4 weeks**.

---

*Report generated from parallel sub-agent investigation of filesystem, source code, host environment, and DSPy/GEPA technical requirements.*
