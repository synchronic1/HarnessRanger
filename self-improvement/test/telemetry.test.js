import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  TelemetryRedactor,
  createEventEnvelope,
  validateEventEnvelope
} from '../src/telemetry.js';

describe('telemetry safety', () => {
  it('redacts secrets, paths, and identifiers before persistence', () => {
    const redactor = new TelemetryRedactor({ salt: 'fixed', maxStringLength: 100 });
    const event = createEventEnvelope('after_tool_call', {
      sessionId: 'real-session',
      data: {
        authorization: 'Bearer secret-value',
        output: 'token=very-secret-value at C:\\Users\\person\\secret.txt'
      }
    }, { host: 'codex', redactor });

    assert.strictEqual(validateEventEnvelope(event), true);
    assert.notStrictEqual(event.sessionPseudonym, 'real-session');
    assert.strictEqual(event.data.authorization, '[redacted]');
    assert.ok(!JSON.stringify(event).includes('very-secret-value'));
    assert.ok(!JSON.stringify(event).includes('person'));
  });

  it('bounds deeply nested and oversized untrusted values', () => {
    const redactor = new TelemetryRedactor({ salt: 'fixed', maxStringLength: 50, maxDepth: 2 });
    const redacted = redactor.redact({ outer: { inner: { text: 'x'.repeat(500) } } });
    assert.strictEqual(redacted.outer.inner, '[depth-limited]');
  });
});
