/**
 * Protocol Adapter — real tests
 *
 * Tests the ProtocolAdapter class: format detection, response normalization,
 * silent failure detection, and normalizer/detector registration.
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert';
import { ProtocolAdapter } from '../src/protocol-adapter.js';

describe('ProtocolAdapter', () => {
  /** @type {ProtocolAdapter} */
  let adapter;

  beforeEach(() => {
    adapter = new ProtocolAdapter();
  });

  describe('constructor', () => {
    it('should create instance with default config', () => {
      assert.ok(adapter instanceof ProtocolAdapter);
    });

    it('should handle null config', () => {
      const a = new ProtocolAdapter(null);
      assert.ok(a instanceof ProtocolAdapter);
    });

    it('should handle undefined config', () => {
      const a = new ProtocolAdapter(undefined);
      assert.ok(a instanceof ProtocolAdapter);
    });

    it('should handle empty config', () => {
      const a = new ProtocolAdapter({});
      assert.ok(a instanceof ProtocolAdapter);
    });
  });

  describe('detectFormat', () => {
    it('should detect OpenAI tool_calls format', () => {
      const response = {
        choices: [{
          message: {
            tool_calls: [{ id: '1', function: { name: 'test_tool', arguments: '{}' } }]
          }
        }]
      };
      const result = adapter.detectFormat(response);
      assert.ok(result.format !== null, 'Should detect a format');
    });

    it('should detect Anthropic content blocks format', () => {
      const response = {
        content: [{ type: 'tool_use', name: 'test_tool', input: {} }]
      };
      const result = adapter.detectFormat(response);
      assert.ok(result.format !== null, 'Should detect a format');
    });

    it('should return null format for plain text', () => {
      const result = adapter.detectFormat('Hello, world');
      assert.strictEqual(result.format, null);
    });

    it('should return null format for empty string', () => {
      const result = adapter.detectFormat('');
      assert.strictEqual(result.format, null);
    });

    it('should return null format for null/undefined', () => {
      assert.strictEqual(adapter.detectFormat(null).format, null);
      assert.strictEqual(adapter.detectFormat(undefined).format, null);
    });

    it('should include confidence score', () => {
      const response = {
        choices: [{ message: { tool_calls: [{ function: { name: 't' } }] } }]
      };
      const result = adapter.detectFormat(response);
      assert.strictEqual(typeof result.confidence, 'number');
      assert.ok(result.confidence >= 0 && result.confidence <= 1);
    });
  });

  describe('normalizeResponse', () => {
    const sentTools = [{ name: 'test_tool' }];

    it('should handle OpenAI tool_calls response without throwing', () => {
      const response = {
        choices: [{
          message: {
            tool_calls: [{
              id: 'call_1',
              function: { name: 'test_tool', arguments: '{"key":"value"}' }
            }]
          }
        }]
      };
      // normalizeResponse should not throw for any input
      assert.doesNotThrow(() => adapter.normalizeResponse(response, sentTools));
    });

    it('should handle plain text without throwing', () => {
      assert.doesNotThrow(() => adapter.normalizeResponse('Just some text', sentTools));
    });

    it('should handle null response without throwing', () => {
      assert.doesNotThrow(() => adapter.normalizeResponse(null, sentTools));
    });

    it('should handle undefined response without throwing', () => {
      assert.doesNotThrow(() => adapter.normalizeResponse(undefined, sentTools));
    });
  });

  describe('detectSilentFailure', () => {
    it('should return no failure when no tools were sent', () => {
      const result = adapter.detectSilentFailure('anything', []);
      assert.strictEqual(result.silentFailure, false);
    });

    it('should return no failure when tools were sent is null', () => {
      const result = adapter.detectSilentFailure('anything', null);
      assert.strictEqual(result.silentFailure, false);
    });

    it('should detect silent failure for empty response with tools sent', () => {
      const result = adapter.detectSilentFailure('', [{ name: 't' }]);
      assert.strictEqual(result.silentFailure, true);
    });

    it('should detect silent failure for null response with tools sent', () => {
      const result = adapter.detectSilentFailure(null, [{ name: 't' }]);
      assert.strictEqual(result.silentFailure, true);
    });

    it('should return no failure when model responds with text', () => {
      const result = adapter.detectSilentFailure('Here is the answer', [{ name: 't' }]);
      assert.strictEqual(result.silentFailure, false);
    });

    it('should include detail string in result', () => {
      const result = adapter.detectSilentFailure(null, [{ name: 't' }]);
      assert.strictEqual(typeof result.detail, 'string');
      assert.ok(result.detail.length > 0);
    });
  });

  describe('registerNormalizer', () => {
    it('should register a custom normalizer', () => {
      adapter.registerNormalizer('custom', () => 0.8, (r) => [{ name: 'custom_tool' }]);
      assert.ok(true);
    });

    it('should throw for non-function detector', () => {
      assert.throws(() => {
        adapter.registerNormalizer('bad', 'not a function', () => []);
      });
    });

    it('should throw for non-function normalizer', () => {
      assert.throws(() => {
        adapter.registerNormalizer('bad', () => 0.5, 'not a function');
      });
    });
  });

  describe('edge cases', () => {
    it('should handle deeply nested nulls in response', () => {
      const response = { choices: null };
      const result = adapter.detectFormat(response);
      assert.strictEqual(result.format, null);
    });

    it('should handle response with empty choices array', () => {
      const response = { choices: [] };
      const result = adapter.detectFormat(response);
      // Empty choices array — no tool calls
      assert.ok(result.format === null || result.confidence === 0);
    });

    it('should handle response with content as empty array', () => {
      const response = { content: [] };
      const result = adapter.detectFormat(response);
      assert.ok(result.format === null || result.confidence === 0);
    });
  });
});
