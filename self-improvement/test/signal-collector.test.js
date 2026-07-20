/**
 * Signal Collector Tests
 */

import { describe, it } from 'node:test';
import assert from 'node:assert';
import { collector } from '../src/signal-collector.js';

describe('SignalCollector', () => {
  it('should deliver signals to subscribers', () => {
    const received = [];
    const listener = (type, payload) => received.push({ type, payload });

    collector.on('test_event', listener);
    collector.emit('test_event', { value: 42 });
    collector.off('test_event', listener);

    assert.strictEqual(received.length, 1);
    assert.strictEqual(received[0].type, 'test_event');
    assert.strictEqual(received[0].payload.value, 42);
  });

  it('should support multiple types in one subscription', () => {
    const received = [];
    const listener = (type) => received.push(type);

    collector.on(['a', 'b'], listener);
    collector.emit('a');
    collector.emit('b');
    collector.off(['a', 'b'], listener);

    assert.deepStrictEqual(received, ['a', 'b']);
  });

  it('should not throw when emitting with no listeners', () => {
    assert.doesNotThrow(() => collector.emit('no_one_listening'));
  });
});
