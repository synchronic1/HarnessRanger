/**
 * Safe memory facade over the legacy HeurChain broker bridge.
 *
 * The bridge owns transport and fail-open behavior. This provider owns the
 * memory contract used by the harness: typed records, bounded redaction,
 * explicit recall, and dashboard-safe capability state. It deliberately does
 * not inject recalled text into prompts or change a host request path.
 */

import { randomUUID } from 'crypto';
import { TelemetryRedactor } from '../self-improvement/src/telemetry.js';

const VALID_KINDS = new Set(['fact', 'procedure', 'episode']);
const VALID_TAGS = new Set([
  'credential',
  'decision',
  'fact',
  'project-context',
  'system-config',
  'conversation',
  'code'
]);

function normalizedTags(tags, kind) {
  const supplied = Array.isArray(tags) ? tags : [];
  const accepted = [...new Set(supplied.map((tag) => String(tag).toLowerCase()).filter((tag) => VALID_TAGS.has(tag)))];
  if (accepted.length > 0) return accepted.slice(0, 16);
  return kind === 'episode' ? ['conversation'] : ['fact'];
}

function normalizedSessionId(sessionId) {
  if (sessionId == null) return null;
  return String(sessionId).slice(0, 160);
}

export class HeurChainMemoryProvider {
  constructor({ bridge, config = {} } = {}) {
    if (!bridge || typeof bridge.isEnabled !== 'function') {
      throw new TypeError('HeurChainMemoryProvider requires a HeurChainBridge-compatible transport');
    }
    this.bridge = bridge;
    this.config = {
      enabled: config.enabled ?? false,
      captureCompaction: config.captureCompaction ?? true,
      captureIncidents: config.captureIncidents ?? true,
      recallMode: config.recallMode ?? 'explicit',
      maxRecordChars: config.maxRecordChars ?? 4000,
      maxRecallResults: config.maxRecallResults ?? 5,
      maxRecallChars: config.maxRecallChars ?? 1000
    };
    this.redactor = new TelemetryRedactor({
      maxStringLength: this.config.maxRecordChars,
      maxDepth: 4
    });
    this.metrics = {
      remembers: 0,
      recallRequests: 0,
      rejectedRecords: 0,
      compactionCaptures: 0,
      incidentCaptures: 0
    };
  }

  isEnabled() {
    return this.config.enabled === true && this.bridge.isEnabled();
  }

  getDashboardSnapshot() {
    const automaticRecallRequested = this.config.recallMode === 'automatic';
    return {
      feature: 'heurchain_memory_provider',
      enabled: this.isEnabled(),
      bridgeEnabled: this.bridge.isEnabled(),
      transport: this.bridge.transport ?? 'local-broker',
      automaticCapture: {
        compaction: this.isEnabled() && this.config.captureCompaction,
        incidents: this.isEnabled() && this.config.captureIncidents
      },
      recall: {
        configured: this.config.recallMode,
        active: 'explicit',
        automaticAvailable: false,
        automaticDisabledReason: automaticRecallRequested
          ? 'Automatic prompt recall requires a host-owned prompt injection point and remains disabled.'
          : null
      },
      allowedKinds: [...VALID_KINDS],
      allowedTags: [...VALID_TAGS],
      limits: {
        maxRecordChars: this.config.maxRecordChars,
        maxRecallResults: this.config.maxRecallResults,
        maxRecallChars: this.config.maxRecallChars
      },
      metrics: { ...this.metrics }
    };
  }

  async remember(record = {}) {
    if (!this.isEnabled()) return null;
    const kind = record.kind ?? 'fact';
    const text = typeof record.text === 'string' ? record.text.trim() : '';
    if (!VALID_KINDS.has(kind) || text.length === 0) {
      this.metrics.rejectedRecords++;
      return {
        stored: false,
        reason: !VALID_KINDS.has(kind) ? 'invalid_kind' : 'empty_text'
      };
    }

    const safeText = this.redactor.redact(text);
    const safeSessionId = normalizedSessionId(record.sessionId);
    const key = `memory:${kind}:${this.bridge.config.agentName}:${randomUUID()}`;
    const content = JSON.stringify({
      schemaVersion: 1,
      kind,
      tags: normalizedTags(record.tags, kind),
      text: safeText,
      sessionId: safeSessionId,
      createdAt: new Date().toISOString(),
      source: record.source ?? 'harness-ranger'
    });
    const result = await this.bridge.agentStore({
      key,
      content,
      tags: normalizedTags(record.tags, kind),
      sessionId: safeSessionId,
      persist: true
    });
    if (result) this.metrics.remembers++;
    return result;
  }

  async recall(query, options = {}) {
    if (!this.isEnabled()) return null;
    if (typeof query !== 'string' || query.trim().length === 0) {
      return { results: [], reason: 'empty_query' };
    }
    const limit = Math.min(Math.max(Number(options.limit) || this.config.maxRecallResults, 1), this.config.maxRecallResults);
    const result = await this.bridge.search(this.redactor.redact(query.trim()), {
      limit,
      tier: options.tier ?? 'longterm'
    });
    this.metrics.recallRequests++;
    const sourceResults = Array.isArray(result) ? result : result?.results ?? result?.items ?? [];
    return {
      results: sourceResults.slice(0, limit).map((entry) => ({
        key: entry.key ?? entry.id ?? null,
        score: Number.isFinite(entry.score) ? entry.score : null,
        content: this.redactor.redact(String(entry.content ?? entry.text ?? '')).slice(0, this.config.maxRecallChars),
        untrusted: true
      })),
      note: 'Recall is explicit and untrusted. Corroborate retrieved memory before acting on it.'
    };
  }

  async captureCompaction(info = {}) {
    if (!this.isEnabled() || !this.config.captureCompaction) return null;
    const evicted = this.redactor.redact(info.evictedMessages ?? []);
    const result = await this.remember({
      kind: 'episode',
      tags: ['conversation', 'project-context'],
      sessionId: info.sessionId,
      source: 'session_compaction',
      text: JSON.stringify({
        event: 'compaction',
        level: info.level ?? null,
        messagesKept: info.messagesKept ?? null,
        summary: this.redactor.redact(info.summary ?? null),
        evictedMessages: evicted
      })
    });
    if (result) this.metrics.compactionCaptures++;
    return result;
  }

  async captureIncident(incident = {}) {
    if (!this.isEnabled() || !this.config.captureIncidents) return null;
    const result = await this.remember({
      kind: 'episode',
      tags: ['system-config', 'conversation'],
      sessionId: incident.sessionId,
      source: 'tool_incident',
      text: JSON.stringify(this.redactor.redact({ event: 'tool_error', ...incident }))
    });
    if (result) this.metrics.incidentCaptures++;
    return result;
  }
}
