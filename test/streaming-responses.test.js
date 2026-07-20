/**
 * Streaming Response Handler — event pipeline, token estimation
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { StreamingResponseHandler, estimateTokens } from '../src/streaming-responses.js';

describe('estimateTokens (standalone)', () => {
  it('should estimate tokens from a string', () => {
    // "Hello" = 5 chars, ceil(5/4) = 2
    assert.strictEqual(estimateTokens('Hello'), 2);
  });

  it('should estimate tokens from a longer string', () => {
    // "Hello, world! This is a test." = 29 chars, ceil(29/4) = 8
    assert.strictEqual(estimateTokens('Hello, world! This is a test.'), 8);
  });

  it('should estimate tokens from an object', () => {
    const obj = { key: 'value' };
    // JSON.stringify({key:"value"}) = 15 chars, ceil(15/4) = 4
    assert.strictEqual(estimateTokens(obj), 4);
  });

  it('should return 0 for empty string', () => {
    assert.strictEqual(estimateTokens(''), 0);
  });

  it('should return 0 for null', () => {
    assert.strictEqual(estimateTokens(null), 0);
  });

  it('should return 0 for undefined', () => {
    assert.strictEqual(estimateTokens(undefined), 0);
  });

  it('should return 0 for number', () => {
    assert.strictEqual(estimateTokens(42), 0);
  });

  it('should return 0 for boolean', () => {
    assert.strictEqual(estimateTokens(true), 0);
  });

  it('should handle single character', () => {
    assert.strictEqual(estimateTokens('a'), 1);
  });

  it('should handle exactly 4 characters', () => {
    assert.strictEqual(estimateTokens('abcd'), 1);
  });

  it('should handle exactly 5 characters (ceil)', () => {
    assert.strictEqual(estimateTokens('abcde'), 2);
  });
});

describe('StreamingResponseHandler', () => {
  let handler;

  before(() => {
    handler = new StreamingResponseHandler();
  });

  describe('constructor', () => {
    it('should create instance with config', () => {
      const h = new StreamingResponseHandler({ test: true });
      assert.strictEqual(h.config.test, true);
    });

    it('should handle empty config', () => {
      const h = new StreamingResponseHandler();
      assert.deepStrictEqual(h.config, {});
    });

    it('should handle null config', () => {
      const h = new StreamingResponseHandler(null);
      assert.strictEqual(h.config, null);
    });

    it('should handle undefined config', () => {
      const h = new StreamingResponseHandler(undefined);
      assert.deepStrictEqual(h.config, {});
    });
  });

  describe('estimateTokens (method)', () => {
    it('should delegate to standalone function', () => {
      assert.strictEqual(handler.estimateTokens('Hello'), estimateTokens('Hello'));
    });

    it('should handle string input', () => {
      assert.strictEqual(handler.estimateTokens('test string'), 3);
    });

    it('should handle object input', () => {
      assert.strictEqual(handler.estimateTokens({ a: 1 }), 2);
    });

    it('should handle empty input', () => {
      assert.strictEqual(handler.estimateTokens(''), 0);
    });
  });

  describe('streamResponse', () => {
    it('should yield message_start as first event', async () => {
      async function* gen() {}
      const stream = handler.streamResponse(gen(), { sessionId: 's1', requestId: 'r1' });
      const first = await stream.next();
      assert.strictEqual(first.value.type, 'message_start');
      assert.strictEqual(first.value.sessionId, 's1');
      assert.strictEqual(first.value.requestId, 'r1');
    });

    it('should yield message_stop as last event on success', async () => {
      async function* gen() {}
      const stream = handler.streamResponse(gen(), {});
      let last;
      for await (const event of stream) {
        last = event;
      }
      assert.strictEqual(last.type, 'message_stop');
      assert.ok(last.duration >= 0);
      assert.strictEqual(last.totalTokens, 0);
    });

    it('should yield message_delta for each chunk', async () => {
      async function* gen() {
        yield 'Hello';
        yield ' World';
      }
      const deltas = [];
      for await (const event of handler.streamResponse(gen(), {})) {
        if (event.type === 'message_delta') {
          deltas.push(event);
        }
      }
      assert.strictEqual(deltas.length, 2);
      assert.strictEqual(deltas[0].content, 'Hello');
      assert.strictEqual(deltas[1].content, ' World');
    });

    it('should accumulate token counts across deltas', async () => {
      async function* gen() {
        yield 'abcd';  // 1 token
        yield 'efgh'; // 1 token
      }
      const deltas = [];
      for await (const event of handler.streamResponse(gen(), {})) {
        if (event.type === 'message_delta') {
          deltas.push(event);
        }
        if (event.type === 'message_stop') {
          assert.strictEqual(event.totalTokens, 2);
        }
      }
      assert.strictEqual(deltas[0].cumulativeTokens, 1);
      assert.strictEqual(deltas[1].cumulativeTokens, 2);
    });

    it('should yield command_match events', async () => {
      async function* gen() {
        yield { type: 'command_match', command: 'test' };
      }
      const events = [];
      for await (const event of handler.streamResponse(gen(), {})) {
        events.push(event);
      }
      assert.ok(events.some(e => e.type === 'command_match'));
    });

    it('should yield tool_match events', async () => {
      async function* gen() {
        yield { type: 'tool_match', tool: 'finder' };
      }
      const events = [];
      for await (const event of handler.streamResponse(gen(), {})) {
        events.push(event);
      }
      assert.ok(events.some(e => e.type === 'tool_match'));
    });

    it('should yield message_error on generator error', async () => {
      async function* gen() {
        throw new Error('test error');
      }
      const events = [];
      for await (const event of handler.streamResponse(gen(), {})) {
        events.push(event);
      }
      const errorEvent = events.find(e => e.type === 'message_error');
      assert.ok(errorEvent);
      assert.strictEqual(errorEvent.error, 'test error');
    });

    it('should include metadata in message_stop', async () => {
      async function* gen() {}
      const stream = handler.streamResponse(gen(), { sessionId: 's2', requestId: 'r2' });
      let stopEvent;
      for await (const event of stream) {
        if (event.type === 'message_stop') {
          stopEvent = event;
        }
      }
      assert.strictEqual(stopEvent.metadata.sessionId, 's2');
      assert.strictEqual(stopEvent.metadata.requestId, 'r2');
    });
  });

  describe('streamToolExecution', () => {
    it('should yield tool_start as first event', async () => {
      const stream = handler.streamToolExecution('test-tool', {}, async () => 'ok');
      const first = await stream.next();
      assert.strictEqual(first.value.type, 'tool_start');
      assert.strictEqual(first.value.toolName, 'test-tool');
    });

    it('should yield tool_complete on success', async () => {
      const events = [];
      for await (const event of handler.streamToolExecution('ok-tool', {}, async () => 'done')) {
        events.push(event);
      }
      const complete = events.find(e => e.type === 'tool_complete');
      assert.ok(complete);
      assert.strictEqual(complete.success, true);
    });

    it('should yield tool_error on executor failure', async () => {
      const events = [];
      for await (const event of handler.streamToolExecution('fail-tool', {}, async () => {
        throw new Error('execution failed');
      })) {
        events.push(event);
      }
      const error = events.find(e => e.type === 'tool_error');
      assert.ok(error);
      assert.strictEqual(error.success, false);
      assert.strictEqual(error.error, 'execution failed');
    });

    it('should yield tool_delta for async iterable results', async () => {
      async function* asyncResult() {
        yield 'chunk1';
        yield 'chunk2';
      }
      const deltas = [];
      for await (const event of handler.streamToolExecution('stream-tool', {}, async () => asyncResult())) {
        if (event.type === 'tool_delta') {
          deltas.push(event);
        }
      }
      assert.strictEqual(deltas.length, 2);
    });

    it('should yield single tool_delta for non-iterable result', async () => {
      const deltas = [];
      for await (const event of handler.streamToolExecution('simple-tool', {}, async () => 'result')) {
        if (event.type === 'tool_delta') {
          deltas.push(event);
        }
      }
      assert.strictEqual(deltas.length, 1);
      assert.strictEqual(deltas[0].content, 'result');
    });
  });

  describe('streamPermissionCheck', () => {
    it('should yield permission_check_start as first event', async () => {
      const stream = handler.streamPermissionCheck('tool', {}, async () => ({
        allowed: true, reason: 'ok',
      }));
      const first = await stream.next();
      assert.strictEqual(first.value.type, 'permission_check_start');
    });

    it('should yield permission_check_result with allowed=true', async () => {
      const events = [];
      for await (const event of handler.streamPermissionCheck('tool', {}, async () => ({
        allowed: true, reason: 'ok',
      }))) {
        events.push(event);
      }
      const result = events.find(e => e.type === 'permission_check_result');
      assert.ok(result);
      assert.strictEqual(result.allowed, true);
    });

    it('should yield permission_denied when not allowed', async () => {
      const events = [];
      for await (const event of handler.streamPermissionCheck('tool', {}, async () => ({
        allowed: false, reason: 'denied', constraints: { role: 'admin' },
      }))) {
        events.push(event);
      }
      const denied = events.find(e => e.type === 'permission_denied');
      assert.ok(denied);
      assert.strictEqual(denied.reason, 'denied');
    });

    it('should yield permission_check_error on checker failure', async () => {
      const events = [];
      for await (const event of handler.streamPermissionCheck('tool', {}, async () => {
        throw new Error('checker failed');
      })) {
        events.push(event);
      }
      const error = events.find(e => e.type === 'permission_check_error');
      assert.ok(error);
      assert.strictEqual(error.error, 'checker failed');
    });
  });

  describe('batchStream', () => {
    it('should batch chunks into groups', async () => {
      async function* gen() {
        yield 1; yield 2; yield 3; yield 4; yield 5;
      }
      const batches = [];
      for await (const event of handler.batchStream(gen(), 3)) {
        batches.push(event);
      }
      assert.strictEqual(batches.length, 2);
      assert.strictEqual(batches[0].chunks.length, 3);
      assert.strictEqual(batches[1].chunks.length, 2);
    });

    it('should handle empty generator', async () => {
      async function* gen() {}
      const batches = [];
      for await (const event of handler.batchStream(gen(), 3)) {
        batches.push(event);
      }
      assert.strictEqual(batches.length, 0);
    });

    it('should handle single chunk', async () => {
      async function* gen() {
        yield 'only';
      }
      const batches = [];
      for await (const event of handler.batchStream(gen(), 5)) {
        batches.push(event);
      }
      assert.strictEqual(batches.length, 1);
      assert.strictEqual(batches[0].chunks[0], 'only');
    });
  });

  describe('transformStream', () => {
    it('should apply middleware transforms', async () => {
      async function* gen() {
        yield 'hello';
      }
      const upper = (chunk) => String(chunk).toUpperCase();
      const results = [];
      for await (const event of handler.transformStream(gen(), [upper])) {
        results.push(event);
      }
      assert.strictEqual(results[0], 'HELLO');
    });

    it('should chain multiple middleware', async () => {
      async function* gen() {
        yield 'hello';
      }
      const upper = (chunk) => String(chunk).toUpperCase();
      const exclaim = (chunk) => String(chunk) + '!';
      const results = [];
      for await (const event of handler.transformStream(gen(), [upper, exclaim])) {
        results.push(event);
      }
      assert.strictEqual(results[0], 'HELLO!');
    });

    it('should handle empty middleware array', async () => {
      async function* gen() {
        yield 'passthrough';
      }
      const results = [];
      for await (const event of handler.transformStream(gen(), [])) {
        results.push(event);
      }
      assert.strictEqual(results[0], 'passthrough');
    });
  });

  describe('createLogger', () => {
    it('should return logger object with all methods', () => {
      const logger = handler.createLogger();
      assert.strictEqual(typeof logger.onStart, 'function');
      assert.strictEqual(typeof logger.onDelta, 'function');
      assert.strictEqual(typeof logger.onStop, 'function');
      assert.strictEqual(typeof logger.onError, 'function');
    });
  });
});
