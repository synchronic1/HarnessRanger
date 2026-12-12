/**
 * Evolution Annotator
 *
 * Subscribes to harness-ranger runtime signals and writes annotated trajectories
 * for the external Python optimizer (DSPy + GEPA).
 *
 * Integration contract:
 *   1. The wiring agent imports this module in index.js.
 *   2. It instantiates EvolutionAnnotator and calls attach().
 *   3. Subsystems emit signals via signal-collector.js.
 *   4. This class pairs before/after tool-call events and flushes session snapshots.
 */

import { EvolutionLogger } from './evolution-logger.js';
import { collector } from './signal-collector.js';

/**
 * @typedef {Object} AnnotatorConfig
 * @property {string} [workspaceDir] - harness-ranger workspace root
 * @property {EvolutionLogger} [logger] - Optional pre-built logger
 */

export class EvolutionAnnotator {
  /**
   * @param {AnnotatorConfig} [config={}]
   */
  constructor(config = {}) {
    this.logger = config.logger ?? new EvolutionLogger({ workspaceDir: config.workspaceDir });

    /**
     * Pending before_tool_call events, keyed by a call correlation id.
     * @type {Map<string, object>}
     */
    this._pendingCalls = new Map();

    /**
     * Bound listeners so they can be removed later.
     * @type {Function[]}
     */
    this._boundListeners = [];

    this._attached = false;
  }

  /**
   * Subscribe to all relevant signal types.
   */
  attach() {
    if (this._attached) return;
    this._attached = true;

    const subscribe = (types, handler) => {
      collector.on(types, handler);
      this._boundListeners.push(() => collector.off(types, handler));
    };

    subscribe('before_tool_call', (type, payload) => this._onBeforeToolCall(payload));
    subscribe('after_tool_call', (type, payload) => this._onAfterToolCall(payload));
    subscribe('permission_decision', (type, payload) => this._onPermissionDecision(payload));
    subscribe('token_compaction', (type, payload) => this._onTokenCompaction(payload));
    subscribe('silent_failure', (type, payload) => this._onSilentFailure(payload));
    subscribe('session_end', (type, payload) => this._onSessionEnd(payload));
  }

  /**
   * Unsubscribe all listeners.
   */
  detach() {
    for (const unsubscribe of this._boundListeners) {
      try {
        unsubscribe();
      } catch {
        // ignore
      }
    }
    this._boundListeners = [];
    this._attached = false;
  }

  /**
   * Build a stable correlation id for a tool call.
   * @private
   */
  _callId(payload) {
    const nativeId = payload?.toolCallId ?? payload?.toolUseId ?? payload?.callId;
    if (nativeId) return String(nativeId);
    const sessionId = payload?.ctx?.sessionId ?? payload?.ctx?.threadId ?? 'unknown';
    const toolName = payload?.toolName ?? payload?.name ?? 'unknown';
    return `${sessionId}::${toolName}::${Date.now()}::${this._pendingCalls.size}`;
  }

  /**
   * @private
   */
  _onBeforeToolCall(payload) {
    const callId = this._callId(payload);
    const record = {
      type: 'before_tool_call',
      callId,
      sessionId: payload?.ctx?.sessionId ?? payload?.ctx?.threadId ?? null,
      toolName: payload?.toolName ?? payload?.name ?? null,
      args: payload?.params ?? payload?.input ?? null,
      timestamp: new Date().toISOString(),
      activeSkill: payload?.activeSkill ?? null,
      artifactVersions: payload?.artifactVersions ?? {}
    };

    this._pendingCalls.set(callId, record);

    // Fire-and-forget; telemetry must never block execution.
    this.logger.append(record).catch(() => {});
  }

  /**
   * @private
   */
  _onAfterToolCall(payload) {
    const toolName = payload?.toolName ?? payload?.name ?? null;

    const nativeId = payload?.toolCallId ?? payload?.toolUseId ?? payload?.callId;
    // Prefer the native id. Fall back to FIFO matching for older hosts.
    const sessionId = payload?.ctx?.sessionId ?? payload?.ctx?.threadId ?? null;
    let matchedId = nativeId && this._pendingCalls.has(String(nativeId)) ? String(nativeId) : null;
    for (const [id, pending] of this._pendingCalls) {
      if (!matchedId && pending.toolName === toolName && pending.sessionId === sessionId) {
        matchedId = id;
        break;
      }
    }

    const beforeRecord = matchedId ? this._pendingCalls.get(matchedId) : null;
    const result = payload?.result ?? payload?.output ?? null;
    const isError = result && typeof result === 'object' && result.error != null;

    const record = {
      type: 'after_tool_call',
      callId: beforeRecord?.callId ?? this._callId(payload),
      sessionId,
      toolName,
      durationMs: Number.isFinite(payload?.durationMs) && payload.durationMs >= 0
        ? payload.durationMs
        : payload?.duration ?? null,
      status: isError ? 'error' : 'ok',
      error: isError ? (typeof result.error === 'string' ? result.error : JSON.stringify(result.error)) : null,
      resultSummary: this._summarizeResult(result),
      timestamp: new Date().toISOString(),
      activeSkill: beforeRecord?.activeSkill ?? payload?.activeSkill ?? null,
      artifactVersions: payload?.artifactVersions ?? beforeRecord?.artifactVersions ?? {}
    };

    if (matchedId) {
      this._pendingCalls.delete(matchedId);
    }

    this.logger.append(record).catch(() => {});
  }

  /**
   * @private
   */
  _onPermissionDecision(payload) {
    this.logger.append({
      type: 'permission_decision',
      sessionId: payload?.sessionId ?? null,
      toolName: payload?.tool ?? payload?.toolName ?? null,
      decision: payload?.decision ?? null,
      reason: payload?.reason ?? null,
      userId: payload?.user?.id ?? null,
      timestamp: new Date().toISOString(),
      activeSkill: payload?.activeSkill ?? null
    }).catch(() => {});
  }

  /**
   * @private
   */
  _onTokenCompaction(payload) {
    this.logger.append({
      type: 'token_compaction',
      sessionId: payload?.sessionId ?? null,
      trigger: payload?.trigger ?? null,
      originalTokens: payload?.originalTokens ?? null,
      compressedTokens: payload?.compressedTokens ?? null,
      reductionRatio: payload?.reductionRatio ?? null,
      activeSkills: payload?.activeSkills ?? null,
      timestamp: new Date().toISOString()
    }).catch(() => {});
  }

  /**
   * @private
   */
  _onSilentFailure(payload) {
    this.logger.append({
      type: 'silent_failure',
      sessionId: payload?.sessionId ?? null,
      toolName: payload?.toolName ?? null,
      classification: payload?.classification ?? null,
      score: payload?.score ?? null,
      timestamp: new Date().toISOString()
    }).catch(() => {});
  }

  /**
   * @private
   */
  _onSessionEnd(payload) {
    this.logger.append({
      type: 'session_end',
      sessionId: payload?.sessionId ?? null,
      messageCount: payload?.messages?.length ?? null,
      toolCallCount: payload?.toolCalls?.length ?? null,
      cost: payload?.cost ?? null,
      skillOutcomes: payload?.skillOutcomes ?? null,
      timestamp: new Date().toISOString(),
      artifactVersions: payload?.artifactVersions ?? {}
    }).catch(() => {});
  }

  /**
   * Reduce a tool result to a small summary for trajectory storage.
   * @private
   */
  _summarizeResult(result) {
    if (result == null) return null;
    if (typeof result === 'string') {
      return result.length > 200 ? `${result.slice(0, 200)}...` : result;
    }
    if (typeof result === 'object') {
      const keys = Object.keys(result);
      return { keys, hasError: result.error != null };
    }
    return null;
  }
}
