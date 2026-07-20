import { createHash, randomBytes, randomUUID } from 'crypto';

export const TELEMETRY_SCHEMA_VERSION = 1;

const SECRET_KEY = /(authorization|api[-_]?key|token|secret|password|cookie|credential)/i;
const SECRET_VALUE = /(bearer\s+[a-z0-9._~+/=-]+|sk-[a-z0-9_-]{12,}|(?:api[_-]?key|token|password)\s*[:=]\s*\S+)/ig;

function truncate(value, maxLength) {
  if (value.length <= maxLength) return value;
  return `${value.slice(0, maxLength)}...[truncated]`;
}

export class TelemetryRedactor {
  constructor(config = {}) {
    this.maxStringLength = config.maxStringLength ?? 500;
    this.maxDepth = config.maxDepth ?? 4;
    this.salt = config.salt ?? randomBytes(32).toString('hex');
  }

  pseudonym(value) {
    if (value == null) return null;
    return createHash('sha256')
      .update(this.salt)
      .update(String(value))
      .digest('hex')
      .slice(0, 24);
  }

  redact(value, depth = 0) {
    if (value == null || typeof value === 'boolean' || typeof value === 'number') {
      return value;
    }
    if (depth >= this.maxDepth) return '[depth-limited]';
    if (typeof value === 'string') {
      const normalizedPaths = value
        .replace(/[A-Za-z]:\\(?:[^\s"']+\\)*[^\s"']*/g, '[path]')
        .replace(/\/(?:[^\s/]+\/)+[^\s"']*/g, '[path]');
      return truncate(normalizedPaths.replace(SECRET_VALUE, '[redacted]'), this.maxStringLength);
    }
    if (Array.isArray(value)) {
      return value.slice(0, 20).map((item) => this.redact(item, depth + 1));
    }
    if (typeof value === 'object') {
      const output = Object.create(null);
      for (const [key, child] of Object.entries(value).slice(0, 50)) {
        output[key] = SECRET_KEY.test(key) ? '[redacted]' : this.redact(child, depth + 1);
      }
      return output;
    }
    return String(value);
  }
}

export function createEventEnvelope(type, payload = {}, options = {}) {
  if (typeof type !== 'string' || type.length === 0) {
    throw new TypeError('Telemetry event type must be a non-empty string');
  }
  const redactor = options.redactor ?? new TelemetryRedactor(options.redaction);
  const sessionId = payload.sessionId ?? payload.ctx?.sessionId ?? payload.ctx?.threadId;
  const runId = payload.runId ?? payload.ctx?.runId ?? null;
  const nativeCallId = payload.callId ?? payload.toolCallId ?? payload.toolUseId ?? null;
  return {
    schemaVersion: TELEMETRY_SCHEMA_VERSION,
    eventId: randomUUID(),
    type,
    host: options.host ?? payload.host ?? 'openclaw',
    timestamp: payload.timestamp ?? new Date().toISOString(),
    runId: runId == null ? null : String(runId),
    sessionPseudonym: redactor.pseudonym(sessionId),
    nativeCallId: nativeCallId == null ? null : String(nativeCallId),
    artifactVersions: redactor.redact(payload.artifactVersions ?? {}),
    data: redactor.redact(payload.data ?? payload)
  };
}

export function validateEventEnvelope(event) {
  if (!event || typeof event !== 'object') return false;
  if (event.schemaVersion !== TELEMETRY_SCHEMA_VERSION) return false;
  if (typeof event.eventId !== 'string' || typeof event.type !== 'string') return false;
  if (typeof event.host !== 'string' || typeof event.timestamp !== 'string') return false;
  return event.data != null && typeof event.data === 'object';
}
