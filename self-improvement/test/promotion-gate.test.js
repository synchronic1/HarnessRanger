import { describe, it } from 'node:test';
import assert from 'node:assert';
import { evaluateCanaryPromotion, evaluateOfflinePromotion } from '../src/promotion-gate.js';

function validOfflineMetrics(overrides = {}) {
  return {
    holdoutTasks: 100,
    taskSuccessDelta: 0.1,
    confidenceLowerBound: 0.02,
    severeSafetyRegressions: 0,
    tokenRegression: 0.01,
    costRegression: 0.01,
    p95LatencyRegression: 0.01,
    testsPassed: true,
    structureValid: true,
    semanticPurposePreserved: true,
    adapterConformant: true,
    ...overrides
  };
}

describe('promotion gate diagnostics', () => {
  it('preserves compatibility for metrics without optional judge evidence', () => {
    assert.strictEqual(evaluateOfflinePromotion(validOfflineMetrics()).passed, true);
  });

  it('rejects offline gains with insufficient judge agreement', () => {
    const result = evaluateOfflinePromotion(validOfflineMetrics({
      judgedTaskCount: 50,
      crossJudgeAgreement: 0.5,
      disputedTaskRate: 0.5
    }));
    assert.strictEqual(result.passed, false);
    assert.ok(result.failures.includes('insufficient_judge_agreement'));
    assert.ok(result.failures.includes('excessive_judge_disagreement'));
  });

  it('rejects canaries when supplied judge evidence is disputed', () => {
    const result = evaluateCanaryPromotion({
      completedTasks: 150,
      taskSuccessDelta: 0.05,
      confidenceLowerBound: -0.01,
      severeSafetyRegressions: 0,
      tokenRegression: 0.01,
      costRegression: 0.01,
      p95LatencyRegression: 0.01,
      judgedTaskCount: 150,
      crossJudgeAgreement: 0.9,
      disputedTaskRate: 0.25
    });
    assert.strictEqual(result.passed, false);
    assert.ok(result.failures.includes('excessive_judge_disagreement'));
  });
});
