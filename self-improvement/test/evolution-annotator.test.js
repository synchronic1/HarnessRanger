import { describe, it } from 'node:test';
import assert from 'node:assert';
import { EvolutionAnnotator } from '../src/evolution-annotator.js';

describe('EvolutionAnnotator correlation', () => {
  it('uses native call ids when identical tool calls finish out of order', () => {
    const records = [];
    const annotator = new EvolutionAnnotator({
      logger: { append: async (record) => { records.push(record); return true; } }
    });
    const ctx = { sessionId: 'session' };
    annotator._onBeforeToolCall({ toolName: 'read', toolCallId: 'first', ctx });
    annotator._onBeforeToolCall({ toolName: 'read', toolCallId: 'second', ctx });
    annotator._onAfterToolCall({ toolName: 'read', toolCallId: 'second', result: 'two', ctx });
    annotator._onAfterToolCall({ toolName: 'read', toolCallId: 'first', result: 'one', ctx });

    const after = records.filter((record) => record.type === 'after_tool_call');
    assert.deepStrictEqual(after.map((record) => record.callId), ['second', 'first']);
    assert.strictEqual(annotator._pendingCalls.size, 0);
  });
});
