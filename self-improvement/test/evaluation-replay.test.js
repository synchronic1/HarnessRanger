import { describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { EvaluationReplayCache, planEvaluationReplay } from '../src/evaluation-replay.js';

describe('evaluation replay', () => {
  it('stores a redacted immutable cache record addressed by stage and input', async () => {
    const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'evaluation-replay-'));
    try {
      const cache = new EvaluationReplayCache({ rootDir });
      const first = await cache.put('answer', {
        authorization: 'Bearer private-token',
        evidence: 'approved'
      }, { answer: 'approved' });
      const second = await cache.put('answer', {
        authorization: 'Bearer private-token',
        evidence: 'approved'
      }, { answer: 'changed later' });
      assert.strictEqual(first.key, second.key);
      assert.strictEqual(second.output.answer, 'approved');
      assert.strictEqual(JSON.stringify(first).includes('private-token'), false);
      assert.strictEqual((await cache.get('answer', {
        authorization: 'Bearer private-token',
        evidence: 'approved'
      })).key, first.key);
    } finally {
      await fs.rm(rootDir, { recursive: true, force: true });
    }
  });

  it('plans only the requested failing stage and never invokes a runner', () => {
    const replay = planEvaluationReplay({
      baseline: [],
      candidate: [{
        taskId: 'selection-loss',
        expected: 'Sunday shift',
        preparedEvidence: ['Sunday shift'],
        selectedEvidence: ['weekday shift'],
        success: false
      }]
    }, { stage: 'selection' });
    assert.deepStrictEqual(replay.plans.baseline, []);
    assert.strictEqual(replay.plans.candidate.length, 1);
    assert.strictEqual(replay.plans.candidate[0].stage, 'selection');
    assert.strictEqual(replay.plans.candidate[0].taskId, 'selection-loss');
  });

  it('keeps concurrent writes for one cache key immutable', async () => {
    const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'evaluation-replay-concurrent-'));
    try {
      const cache = new EvaluationReplayCache({ rootDir });
      const records = await Promise.all([
        cache.put('judge', { task: 'one' }, { verdict: true }),
        cache.put('judge', { task: 'one' }, { verdict: false })
      ]);
      assert.strictEqual(records[0].key, records[1].key);
      assert.strictEqual(records[0].output.verdict, records[1].output.verdict);
      assert.strictEqual((await cache.get('judge', { task: 'one' })).key, records[0].key);
    } finally {
      await fs.rm(rootDir, { recursive: true, force: true });
    }
  });

  it('rejects unknown stages', async () => {
    const cache = new EvaluationReplayCache();
    await assert.rejects(cache.put('retrieve', {}, {}), /Unsupported evaluation stage/);
  });
});
