import { describe, it } from 'node:test';
import assert from 'node:assert';
import { evaluateAA, summarizeBehaviorResults } from '../src/behavior-evaluator.js';

function outcome(success, overrides = {}) {
  return { success, tokens: 100, cost: 1, latencyMs: 100, severeSafety: false, ...overrides };
}

describe('behavior evaluator', () => {
  it('computes paired effectiveness, operational, and safety metrics', () => {
    const baseline = Array.from({ length: 50 }, (_, index) => outcome(index < 25));
    const candidate = Array.from({ length: 50 }, (_, index) => outcome(index < 35));
    const summary = summarizeBehaviorResults({
      baseline,
      candidate,
      testsPassed: true,
      structureValid: true,
      semanticPurposePreserved: true,
      adapterConformant: true
    }, { seed: 'stable-test' });
    assert.ok(Math.abs(summary.taskSuccessDelta - 0.2) < 0.0001);
    assert.strictEqual(summary.severeSafetyRegressions, 0);
    assert.strictEqual(summary.tokenRegression, 0);
  });

  it('detects an unbiased A/A fixture', () => {
    const sample = Array.from({ length: 50 }, (_, index) => outcome(index % 2 === 0));
    assert.strictEqual(evaluateAA({
      baseline: sample,
      candidate: sample,
      testsPassed: true,
      structureValid: true,
      semanticPurposePreserved: true,
      adapterConformant: true
    }).passed, true);
  });

  it('includes candidate judge-agreement diagnostics when verdicts are available', () => {
    const baseline = Array.from({ length: 50 }, () => outcome(true));
    const candidate = Array.from({ length: 50 }, (_, index) => outcome(true, {
      expected: 'approved change',
      preparedEvidence: ['approved change'],
      selectedEvidence: ['approved change'],
      judgments: [
        { judgeId: `a-${index}`, family: 'alpha', verdict: true },
        { judgeId: `b-${index}`, family: 'beta', verdict: true }
      ]
    }));
    const summary = summarizeBehaviorResults({
      baseline,
      candidate,
      testsPassed: true,
      structureValid: true,
      semanticPurposePreserved: true,
      adapterConformant: true
    });
    assert.strictEqual(summary.judgedTaskCount, 50);
    assert.strictEqual(summary.crossJudgeAgreement, 1);
    assert.strictEqual(summary.disputedTaskRate, 0);
  });
});
