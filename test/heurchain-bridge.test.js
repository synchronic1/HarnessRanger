/**
 * HeurChain Bridge — broker client, event sinks, and fail-open behavior.
 *
 * Tests run against a local mock broker (node:http) that mimics the
 * verified contract of memory-broker on CT 203, including its quirk of
 * accepting unknown tiers while writing to no backend (wrote_to: []).
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import http from 'http';
import { HeurChainBridge } from '../src/heurchain-bridge.js';
import { SessionManager } from '../src/session-manager.js';

/** Requests captured by the mock broker, newest last. */
let requests;
let server;
let brokerUrl;
let failMode; // null | 'http500' | 'hang' | 'emptyWroteTo'

function startMockBroker() {
  return new Promise((resolve) => {
    server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        const url = new URL(req.url, 'http://localhost');
        const record = {
          method: req.method,
          path: url.pathname,
          query: Object.fromEntries(url.searchParams),
          headers: req.headers,
          body: body ? JSON.parse(body) : null,
        };
        requests.push(record);

        if (failMode === 'hang') return; // never respond — triggers timeout
        if (failMode === 'http500') {
          res.writeHead(500).end('{"detail":"boom"}');
          return;
        }

        res.setHeader('Content-Type', 'application/json');
        if (url.pathname === '/health') {
          res.end(JSON.stringify({ status: 'ok', redis: 'connected' }));
        } else if (url.pathname === '/store') {
          const wroteTo = failMode === 'emptyWroteTo' ? [] : ['longterm'];
          res.end(JSON.stringify({ status: 'success', key: record.body.key, wrote_to: wroteTo }));
        } else if (url.pathname === '/agent/store') {
          res.end(JSON.stringify({ status: 'stored', agent_name: record.body.agent_name }));
        } else if (url.pathname === '/search') {
          res.end(JSON.stringify([{ key: 'k1', score: 9.9, content: 'hit' }]));
        } else if (url.pathname === '/get') {
          res.end(JSON.stringify({ key: url.searchParams.get('key'), content: 'stored content' }));
        } else {
          res.writeHead(404).end('{"detail":"Not Found"}');
        }
      });
    });
    server.listen(0, '127.0.0.1', () => {
      brokerUrl = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
}

function makeBridge(overrides = {}) {
  return new HeurChainBridge({
    enabled: true,
    brokerUrl,
    agentName: 'test-agent',
    timeoutMs: 400,
    ...overrides,
  });
}

describe('HeurChainBridge', () => {
  before(async () => {
    requests = [];
    failMode = null;
    await startMockBroker();
  });

  after(() => {
    server.close();
  });

  describe('disabled mode', () => {
    it('no-ops every method without touching the network', async () => {
      const countBefore = requests.length;
      const bridge = new HeurChainBridge({ enabled: false, brokerUrl });
      assert.strictEqual(bridge.isEnabled(), false);
      assert.strictEqual(await bridge.store({ key: 'k', content: 'c' }), null);
      assert.strictEqual(await bridge.search('q'), null);
      assert.strictEqual(await bridge.health(), null);
      assert.strictEqual(await bridge.recordCompactionSpill({ sessionId: 's' }), null);
      assert.strictEqual(await bridge.recordIncident({ type: 't' }), null);
      assert.strictEqual(requests.length, countBefore);
    });
  });

  describe('store', () => {
    it('POSTs the verified /store contract shape', async () => {
      failMode = null;
      const bridge = makeBridge();
      const result = await bridge.store({ key: 'doc:test:1', content: 'hello', tags: ['a'] });
      assert.strictEqual(result.status, 'success');
      const req = requests.at(-1);
      assert.strictEqual(req.path, '/store');
      assert.deepStrictEqual(req.body, {
        key: 'doc:test:1', content: 'hello', tags: ['a'], tier: 'auto', source: 'agent:test-agent',
      });
      assert.strictEqual(bridge.metrics.stores, 1);
    });

    it('rejects invalid tiers locally (broker would silently drop them)', async () => {
      const bridge = makeBridge();
      const countBefore = requests.length;
      const result = await bridge.store({ key: 'k', content: 'c', tier: 'session' });
      assert.strictEqual(result, null);
      assert.strictEqual(requests.length, countBefore, 'no request should be sent');
      assert.strictEqual(bridge.metrics.storeFailures, 1);
      assert.match(bridge.metrics.lastError, /Invalid tier/);
    });

    it('treats wrote_to: [] as a failure despite HTTP success', async () => {
      failMode = 'emptyWroteTo';
      const bridge = makeBridge();
      const result = await bridge.store({ key: 'k', content: 'c' });
      assert.strictEqual(result, null);
      assert.strictEqual(bridge.metrics.storeFailures, 1);
      assert.match(bridge.metrics.lastError, /no backend/);
      failMode = null;
    });

    it('sends hosted-broker auth headers when configured', async () => {
      const bridge = makeBridge({ apiKey: 'test-key', tenant: 'test-tenant' });
      await bridge.store({ key: 'k', content: 'c' });
      const req = requests.at(-1);
      assert.strictEqual(req.headers['x-heurchain-api-key'], 'test-key');
      assert.strictEqual(req.headers['x-heurchain-tenant'], 'test-tenant');
    });
  });

  describe('fail-open behavior', () => {
    it('returns null (never throws) on HTTP 500', async () => {
      failMode = 'http500';
      const bridge = makeBridge();
      assert.strictEqual(await bridge.store({ key: 'k', content: 'c' }), null);
      assert.strictEqual(await bridge.search('q'), null);
      assert.strictEqual(bridge.metrics.storeFailures, 1);
      assert.strictEqual(bridge.metrics.searchFailures, 1);
      failMode = null;
    });

    it('returns null (never throws) on timeout', async () => {
      failMode = 'hang';
      const bridge = makeBridge({ timeoutMs: 150 });
      const result = await bridge.store({ key: 'k', content: 'c' });
      assert.strictEqual(result, null);
      assert.strictEqual(bridge.metrics.storeFailures, 1);
      failMode = null;
    });
  });

  describe('search / get / agentStore', () => {
    it('search passes q/limit/tier and returns the result list', async () => {
      const bridge = makeBridge();
      const results = await bridge.search('find me', { limit: 3, tier: 'longterm' });
      assert.strictEqual(results[0].content, 'hit');
      const req = requests.at(-1);
      assert.deepStrictEqual(req.query, { q: 'find me', limit: '3', tier: 'longterm' });
    });

    it('agentStore sends agent_name and persist flags', async () => {
      const bridge = makeBridge();
      await bridge.agentStore({ key: 'note', content: 'x', persist: true, sessionId: 'sess-1' });
      const req = requests.at(-1);
      assert.strictEqual(req.path, '/agent/store');
      assert.strictEqual(req.body.agent_name, 'test-agent');
      assert.strictEqual(req.body.persist, true);
      assert.strictEqual(req.body.session_id, 'sess-1');
    });
  });

  describe('event sinks', () => {
    it('recordCompactionSpill stores raw evicted messages under session: prefix', async () => {
      const bridge = makeBridge();
      const result = await bridge.recordCompactionSpill({
        sessionId: 'sess-42',
        level: 3,
        summary: null,
        evictedMessages: [{ role: 'user', content: 'the important detail' }],
        messagesKept: 5,
      });
      assert.ok(result);
      const req = requests.at(-1);
      assert.match(req.body.key, /^session:spill:test-agent:sess-42:/);
      assert.match(req.body.content, /the important detail/);
      assert.match(req.body.content, /no summary — slice-based/);
      assert.ok(req.body.tags.includes('session-spill'));
      assert.strictEqual(bridge.metrics.spills, 1);
    });

    it('recordCompactionSpill truncates oversized content', async () => {
      const bridge = makeBridge({ maxSpillChars: 500 });
      await bridge.recordCompactionSpill({
        sessionId: 's',
        level: 1,
        summary: 'sum',
        evictedMessages: [{ content: 'x'.repeat(5000) }],
      });
      const req = requests.at(-1);
      assert.ok(req.body.content.includes('[truncated by maxSpillChars]'));
      assert.ok(req.body.content.length < 2000);
    });

    it('recordIncident stores under doc:incident: prefix with tool tag', async () => {
      const bridge = makeBridge();
      await bridge.recordIncident({ type: 'tool_error', toolName: 'fetch_page', error: 'ETIMEDOUT' });
      const req = requests.at(-1);
      assert.match(req.body.key, /^doc:incident:test-agent:/);
      assert.ok(req.body.tags.includes('fetch_page'));
      assert.match(req.body.content, /ETIMEDOUT/);
      assert.strictEqual(bridge.metrics.incidents, 1);
    });

    it('pushMetricsSnapshot writes to the memory: (working) prefix', async () => {
      const bridge = makeBridge();
      await bridge.pushMetricsSnapshot({ toolCalls: 7 });
      const req = requests.at(-1);
      assert.strictEqual(req.body.key, 'memory:harness-metrics:test-agent');
      assert.match(req.body.content, /"toolCalls": 7/);
    });
  });

  describe('SessionManager onCompact integration', () => {
    it('compaction invokes onCompact with the evicted originals', async () => {
      const spills = [];
      const manager = new SessionManager({
        maxContextTurns: 2,
        maxBudgetTokens: 50,
        compactAfterTurns: 2,
        onCompact: (info) => { spills.push(info); },
      });
      const session = manager.getSession('spill-test');
      for (let i = 0; i < 6; i++) {
        session.messages.push({ role: 'user', content: `message number ${i} with some padding text` });
      }
      await manager.compactSession('spill-test');
      assert.strictEqual(spills.length, 1);
      assert.strictEqual(spills[0].sessionId, 'spill-test');
      assert.ok(spills[0].evictedMessages.length > 0, 'evicted messages captured');
      assert.match(spills[0].evictedMessages[0].content, /message number 0/);
    });

    it('a throwing onCompact listener does not break compaction', async () => {
      const manager = new SessionManager({
        maxContextTurns: 2,
        maxBudgetTokens: 50,
        onCompact: () => { throw new Error('listener bug'); },
      });
      const session = manager.getSession('spill-throw');
      for (let i = 0; i < 6; i++) {
        session.messages.push({ role: 'user', content: `padding message ${i}` });
      }
      const result = await manager.compactSession('spill-throw');
      assert.ok(result, 'compaction still returns a result');
      assert.ok(session.messages.length <= 3);
    });
  });
});
