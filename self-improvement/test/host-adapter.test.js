import { describe, it } from 'node:test';
import assert from 'node:assert';
import { hostCapabilities, normalizeHostEvent } from '../src/host-adapter.js';

describe('host adapters', () => {
  it('normalizes Claude tool events without host-specific fields leaking into the envelope', () => {
    const normalized = normalizeHostEvent('claude', 'PostToolUse', {
      session_id: 's1', tool_use_id: 'c1', tool_name: 'Read', tool_input: { file_path: '/tmp/x' }
    });
    assert.strictEqual(normalized.type, 'after_tool_call');
    assert.strictEqual(normalized.payload.toolCallId, 'c1');
    assert.strictEqual(normalized.payload.data.toolName, 'Read');
  });

  it('fails capability conformance when Codex omits required lifecycle events', () => {
    const capability = hostCapabilities('codex', ['PreToolUse', 'SessionEnd']);
    assert.strictEqual(capability.conformant, false);
    assert.deepStrictEqual(capability.missing, ['SessionStart', 'PostToolUse']);
  });
});
