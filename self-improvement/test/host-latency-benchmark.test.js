import { describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { HostLatencyBaselineStore, runHostLatencyBenchmark } from '../src/host-latency-benchmark.js';

const FIXTURES = {
  openclaw: { sessionId: 'one', toolName: 'read', params: { path: 'notes.md' } },
  claude: { session_id: 'one', tool_name: 'Read', tool_input: { path: 'notes.md' } },
  codex: { session_id: 'one', tool_name: 'read', tool_input: { path: 'notes.md' } },
  hermes: { sessionId: 'one', toolName: 'read', params: { path: 'notes.md' } }
};

describe('host latency benchmark', () => {
  it('measures deterministic normalization for every supported host', () => {
    for (const [host, payload] of Object.entries(FIXTURES)) {
      const result = runHostLatencyBenchmark(host, host === 'openclaw' ? 'before_tool_call' : 'PreToolUse', [payload], {
        iterations: 2,
        warmupIterations: 0
      });
      assert.strictEqual(result.host, host);
      assert.strictEqual(result.fixtureCount, 1);
      assert.strictEqual(result.samples, 2);
      assert.ok(result.p95Ms >= 0);
      assert.strictEqual(result.kind, 'host_adapter_normalization_latency');
    }
  });

  it('records an immutable baseline without retaining fixture payloads', async () => {
    const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'host-latency-'));
    try {
      const result = runHostLatencyBenchmark('codex', 'PostToolUse', [FIXTURES.codex], {
        iterations: 2,
        warmupIterations: 0
      });
      const stored = await new HostLatencyBaselineStore({ rootDir }).put(result);
      assert.match(stored.key, /^[a-f0-9]{64}$/);
      assert.strictEqual(JSON.stringify(stored).includes('notes.md'), false);
    } finally {
      await fs.rm(rootDir, { recursive: true, force: true });
    }
  });

  it('rejects an empty fixture set', () => {
    assert.throws(() => runHostLatencyBenchmark('codex', 'PostToolUse', []), /non-empty array/);
  });
});
