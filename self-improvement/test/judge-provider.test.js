import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { EvolutionManager } from '../src/evolution-manager.js';
import { JudgeProvider, JUDGE_VERDICT_SCHEMA } from '../src/judge-provider.js';

const temporaryDirectories = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => fs.rm(directory, { recursive: true, force: true })));
});

function enabledJudgeConfig() {
  return {
    enabled: true,
    backend: 'local-cpu',
    profile: 'qwen3-4b-q4-k-m',
    endpoint: 'http://127.0.0.1:8081/v1'
  };
}

function mockResponse(verdict = {
  verdict: 'pass',
  confidence: 0.9,
  failureTags: [],
  evidenceIds: ['schedule']
}) {
  return {
    ok: true,
    json: async () => ({ choices: [{ message: { content: JSON.stringify(verdict) } }] })
  };
}

function sampleCase() {
  return {
    taskId: 'case-1',
    rubric: 'State the correct Sunday assignee.',
    expected: 'Admon',
    answer: 'Admon is assigned to Sunday.',
    selectedEvidence: [{
      id: 'schedule',
      text: 'Admon has the Sunday shift. Authorization: Bearer private-judge-token. Source: C:\\Users\\person\\schedule.md'
    }]
  };
}

describe('JudgeProvider', () => {
  it('posts a bounded redacted case to the local OpenAI-compatible worker and normalizes its verdict', async () => {
    let requestedUrl = null;
    let request = null;
    const provider = new JudgeProvider({
      judge: enabledJudgeConfig(),
      fetch: async (url, options) => {
        requestedUrl = url;
        request = options;
        return mockResponse();
      }
    });

    const result = await provider.judge(sampleCase());
    const payload = JSON.parse(request.body);
    assert.strictEqual(requestedUrl, 'http://127.0.0.1:8081/v1/chat/completions');
    assert.deepStrictEqual(payload.response_format.schema, JUDGE_VERDICT_SCHEMA);
    assert.strictEqual(payload.temperature, 0);
    assert.strictEqual(payload.chat_template_kwargs.enable_thinking, false);
    assert.strictEqual(request.body.includes('private-judge-token'), false);
    assert.strictEqual(request.body.includes('C:\\Users\\person'), false);
    assert.deepStrictEqual({ ...result }, {
      taskId: 'case-1',
      judgeId: 'local-cpu:qwen3-4b-q4-k-m',
      family: 'qwen',
      verdict: true,
      decision: 'pass',
      confidence: 0.9,
      failureTags: [],
      evidenceIds: ['schedule'],
      model: 'ggml-org/Qwen3-4B-GGUF:Q4_K_M',
      promptVersion: 1
    });
  });

  it('rejects unavailable citations and never calls a disabled judge', async () => {
    const invalid = new JudgeProvider({
      judge: enabledJudgeConfig(),
      fetch: async () => mockResponse({
        verdict: 'fail',
        confidence: 0.8,
        failureTags: ['wrong_answer'],
        evidenceIds: ['not-supplied']
      })
    });
    await assert.rejects(() => invalid.judge(sampleCase()), /unavailable evidence/);

    let calls = 0;
    const disabled = new JudgeProvider({
      fetch: async () => {
        calls += 1;
        return mockResponse();
      }
    });
    await assert.rejects(() => disabled.judge(sampleCase()), /disabled/);
    assert.strictEqual(calls, 0);
  });

  it('uses an immutable redacted replay record instead of calling the worker twice', async () => {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'harness-ranger-judge-'));
    temporaryDirectories.push(directory);
    let calls = 0;
    const manager = new EvolutionManager({
      storeDir: directory,
      judge: enabledJudgeConfig(),
      fetch: async () => {
        calls += 1;
        return mockResponse();
      }
    });

    const first = await manager.runJudgeEvaluation(sampleCase());
    const second = await manager.runJudgeEvaluation(sampleCase());
    assert.strictEqual(first.cacheHit, false);
    assert.strictEqual(second.cacheHit, true);
    assert.strictEqual(calls, 1);
    assert.strictEqual(JSON.stringify(second.record).includes('private-judge-token'), false);
    assert.strictEqual(JSON.stringify(second.record).includes('C:\\Users\\person'), false);
  });
});
