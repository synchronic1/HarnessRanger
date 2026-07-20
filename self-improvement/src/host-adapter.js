const SUPPORTED_HOSTS = new Set(['openclaw', 'claude', 'codex', 'hermes']);

const EVENT_ALIASES = Object.freeze({
  PreToolUse: 'before_tool_call',
  pre_tool_call: 'before_tool_call',
  PostToolUse: 'after_tool_call',
  post_tool_call: 'after_tool_call',
  PostToolUseFailure: 'tool_failure',
  PermissionDenied: 'permission_denied',
  post_approval_response: 'permission_decision',
  Stop: 'run_end',
  SessionEnd: 'session_end',
  on_session_end: 'session_end',
  post_llm_call: 'run_end'
});

export function normalizeHostEvent(host, eventName, payload = {}) {
  if (!SUPPORTED_HOSTS.has(host)) throw new TypeError(`Unsupported host: ${host}`);
  const type = EVENT_ALIASES[eventName] ?? eventName;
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

export function hostCapabilities(host, observedEvents = []) {
  const observed = new Set(observedEvents);
  const required = host === 'openclaw'
    ? ['before_tool_call', 'after_tool_call', 'llm_input', 'llm_output', 'agent_end']
    : host === 'hermes'
      ? ['pre_tool_call', 'post_tool_call', 'pre_llm_call', 'post_llm_call', 'on_session_end']
      : ['SessionStart', 'PreToolUse', 'PostToolUse', 'SessionEnd'];
  const missing = required.filter((event) => !observed.has(event));
  return {
    host,
    required,
    observed: [...observed],
    missing,
    conformant: missing.length === 0
  };
}
