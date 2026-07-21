import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert';
import { checkJudgeHealth, getJudgeDashboard, normalizeJudgeConfig } from '../src/llm-judge.js';
import { buildLocalJudgeLaunchCommand } from '../src/local-judge-launcher.js';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('offline LLM judge scaffold', () => {
  it('defaults to a disabled CPU screening profile and keeps worker state offline', () => {
    const dashboard = getJudgeDashboard();
    assert.deepStrictEqual(dashboard.selected, {
      enabled: false,
      backend: 'local-cpu',
      mode: 'screening',
      profile: 'qwen3-4b-q4-k-m',
      endpoint: 'http://127.0.0.1:8081/v1',
      timeoutMs: 30000,
      maxContextTokens: 4096,
      maxParallel: 1,
      requireIndependentConfirmation: true
    });
    assert.strictEqual(dashboard.activation, 'offline_only');
    assert.strictEqual(dashboard.worker.runnable, false);
    assert.strictEqual(dashboard.requirements.recommendedCudaVramMb, 6144);
  });

  it('builds bounded CPU and CUDA llama.cpp launch plans without starting a process', () => {
    const cpu = buildLocalJudgeLaunchCommand({ enabled: true, backend: 'local-cpu' }, { threads: 6 });
    const cuda = buildLocalJudgeLaunchCommand({ enabled: true, backend: 'local-cuda' });
    assert.deepStrictEqual(cpu.args.slice(-4), ['-t', '6', '--n-gpu-layers', '0']);
    assert.ok(cuda.args.includes('--n-gpu-layers'));
    assert.ok(cuda.args.includes('all'));
    assert.ok(cuda.args.includes('--fit'));
    assert.strictEqual(cuda.args.includes('-t'), false);
  });

  it('rejects unsafe local endpoints and unconfirmed promotion mode', () => {
    assert.throws(
      () => normalizeJudgeConfig({ backend: 'local-cpu', endpoint: 'https://example.test/v1' }),
      /loopback/
    );
    assert.throws(
      () => normalizeJudgeConfig({ mode: 'promotion', requireIndependentConfirmation: false }),
      /independent confirmation/
    );
  });

  it('performs health checks only when explicitly requested', async () => {
    let requested = false;
    globalThis.fetch = async (url) => {
      requested = true;
      assert.strictEqual(String(url), 'http://127.0.0.1:8081/health');
      return { ok: true };
    };
    const status = await checkJudgeHealth({ enabled: true });
    assert.strictEqual(requested, true);
    assert.strictEqual(status.workerHealth, 'healthy');
  });
});
