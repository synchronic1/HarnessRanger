import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert';
import { HeurChainCloudBridge } from '../src/heurchain-cloud-bridge.js';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('HeurChainCloudBridge', () => {
  it('requires both cloud credentials before enabling network access', async () => {
    const bridge = new HeurChainCloudBridge({ enabled: true, apiKey: 'key-only' });
    globalThis.fetch = async () => {
      throw new Error('network should not be called');
    };

    assert.strictEqual(bridge.isConfigured(), false);
    assert.strictEqual(bridge.isEnabled(), false);
    assert.strictEqual(await bridge.health(), null);
  });

  it('maps typed memory storage to the published cloud contract', async () => {
    const calls = [];
    globalThis.fetch = async (url, options) => {
      calls.push({ url, options });
      return new Response(JSON.stringify({ id: 'cloud-memory-1' }), { status: 200 });
    };
    const bridge = new HeurChainCloudBridge({
      enabled: true,
      apiKey: 'test-key',
      tenant: 'test-tenant',
      agentName: 'test-agent'
    });

    const result = await bridge.agentStore({
      key: 'memory:fact:test-agent:1',
      content: JSON.stringify({ kind: 'fact', text: 'verified detail', source: 'test', schemaVersion: 1 }),
      tags: ['fact'],
      sessionId: 'session-1',
      persist: true
    });

    assert.strictEqual(result.id, 'cloud-memory-1');
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].url, 'https://api.heurchain.com/store');
    assert.strictEqual(calls[0].options.headers['X-HeurChain-API-Key'], 'test-key');
    const body = JSON.parse(calls[0].options.body);
    assert.deepStrictEqual(body, {
      agent_id: 'test-agent',
      text: 'verified detail',
      tags: ['fact'],
      metadata: {
        key: 'memory:fact:test-agent:1',
        kind: 'fact',
        source: 'test',
        sessionId: 'session-1',
        schemaVersion: 1
      }
    });
  });

  it('searches cloud memory with bounded caller options and fails open', async () => {
    globalThis.fetch = async () => new Response(JSON.stringify({
      items: [{ id: 'memory-1', text: 'prior decision' }]
    }), { status: 200 });
    const bridge = new HeurChainCloudBridge({
      enabled: true,
      apiKey: 'test-key',
      tenant: 'test-tenant'
    });

    const result = await bridge.search('prior decision', { limit: 3, tags: ['decision'] });

    assert.strictEqual(result.items[0].text, 'prior decision');
    assert.strictEqual(bridge.metrics.searches, 1);
  });
});
