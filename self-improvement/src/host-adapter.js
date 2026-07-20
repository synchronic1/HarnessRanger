const SUPPORTED_HOSTS = new Set(['openclaw', 'claude', 'codex', 'hermes']);

// Canonical event aliases shared across every host. Names that mean the same
// thing regardless of host (tool-call boundaries, permission decisions, session
// lifecycle) live here so all hosts canonicalize them identically.
const SHARED_ALIASES = Object.freeze({
  PreToolUse: 'before_tool_call',
  pre_tool_call: 'before_tool_call',
  PostToolUse: 'after_tool_call',
  post_tool_call: 'after_tool_call',
  PostToolUseFailure: 'tool_failure',
  PermissionDenied: 'permission_denied',
  post_approval_response: 'permission_decision',
  SessionStart: 'session_start',
  on_session_start: 'session_start',
  SessionEnd: 'session_end',
  on_session_end: 'session_end'
});

// Per-host aliases, merged OVER the shared map. Keeping these host-scoped
// prevents a future name collision between hosts from silently
// mis-canonicalizing (e.g. two hosts using the same native name for different
// semantics). A host entry may also override a shared alias if it ever needs to.
const HOST_ALIASES = Object.freeze({
  openclaw: Object.freeze({}),
  // Claude Code fires `Stop` once when the agent run terminates.
  claude: Object.freeze({
    Stop: 'run_end'
  }),
  codex: Object.freeze({}),
  // Hermes fires pre/post_llm_call around EVERY model call (N per run), so they
  // are per-model-call boundaries, not run boundaries. They map to the same
  // llm_input/llm_output vocabulary OpenClaw emits natively; the terminal event
  // for a hermes run stays on_session_end -> session_end.
  hermes: Object.freeze({
    pre_llm_call: 'llm_input',
    post_llm_call: 'llm_output'
  })
});

function aliasesForHost(host) {
  return { ...SHARED_ALIASES, ...(HOST_ALIASES[host] ?? {}) };
}

export function normalizeHostEvent(host, eventName, payload = {}) {
  if (!SUPPORTED_HOSTS.has(host)) throw new TypeError(`Unsupported host: ${host}`);
  const type = aliasesForHost(host)[eventName] ?? eventName;
  const sessionId = payload.session_id ?? payload.sessionId ?? payload.thread_id ?? payload.threadId;
  const runId = payload.run_id ?? payload.runId ?? payload.task_id ?? payload.taskId;
  const toolCallId = payload.tool_use_id ?? payload.toolUseId ?? payload.tool_call_id ?? payload.toolCallId;
  const toolName = payload.tool_name ?? payload.toolName ?? payload.name;
  const toolInput = payload.tool_input ?? payload.params ?? payload.args ?? payload.input;
  const toolOutput = payload.tool_response ?? payload.result ?? payload.output;
  return {
    type,
    payload: {
      host,
      sessionId,
      runId,
      toolCallId,
      artifactVersions: payload.artifact_versions ?? payload.artifactVersions ?? {},
      data: {
        eventName,
        toolName,
        toolInput,
        toolOutput,
        error: payload.error ?? null,
        durationMs: payload.duration_ms ?? payload.durationMs ?? null,
        completed: payload.completed ?? null,
        interrupted: payload.interrupted ?? payload.is_interrupt ?? null,
        decision: payload.decision ?? payload.approved ?? null,
        model: payload.model ?? null,
        platform: payload.platform ?? host
      }
    }
  };
}

// Required events gate conformance; optional events are wired by the host
// template but are not required for a host to be considered conformant. Claude
// wires 7 hooks total — only 4 are load-bearing for the evolution pipeline, the
// other 3 (failure/permission/stop) are best-effort enrichment.
const HOST_EVENTS = Object.freeze({
  openclaw: Object.freeze({
    required: ['before_tool_call', 'after_tool_call', 'llm_input', 'llm_output', 'agent_end'],
    optional: []
  }),
  hermes: Object.freeze({
    required: ['pre_tool_call', 'post_tool_call', 'pre_llm_call', 'post_llm_call', 'on_session_end'],
    optional: []
  }),
  claude: Object.freeze({
    required: ['SessionStart', 'PreToolUse', 'PostToolUse', 'SessionEnd'],
    optional: ['PostToolUseFailure', 'PermissionDenied', 'Stop']
  }),
  codex: Object.freeze({
    required: ['SessionStart', 'PreToolUse', 'PostToolUse', 'SessionEnd'],
    optional: []
  })
});

export function hostCapabilities(host, observedEvents = []) {
  const observed = new Set(observedEvents);
  const spec = HOST_EVENTS[host] ?? HOST_EVENTS.codex;
  const required = spec.required;
  const optional = spec.optional;
  const missing = required.filter((event) => !observed.has(event));
  const optionalMissing = optional.filter((event) => !observed.has(event));
  return {
    host,
    required,
    optional,
    observed: [...observed],
    missing,
    optionalMissing,
    conformant: missing.length === 0
  };
}
