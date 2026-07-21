import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  measureEvidenceCoverage,
  summarizeJudgments,
  triageEvaluationRecord,
  triageEvaluationResults
} from '../src/evaluation-diagnostics.js';

describe('evaluation diagnostics', () => {
  it('measures expected evidence coverage without treating it as task success', () => {
    const coverage = measureEvidenceCoverage('Admon works Sunday 8am to 4pm', [
      'Admon works the Sunday 8am to 4pm shift.'
    ]);
    assert.strictEqual(coverage.available, true);
    assert.ok(coverage.score >= 0.7);
    assert.strictEqual(coverage.covered, true);
  });

  it('returns unavailable coverage when an evaluation has no expected value', () => {
    const coverage = measureEvidenceCoverage(null, 'some evidence');
    assert.deepStrictEqual(coverage, {
      available: false,
      score: null,
      covered: null,
      expectedTokenCount: 0
    });
  });

  it('summarizes judge agreement and cross-family agreement independently', () => {
    const summary = summarizeJudgments([
      { judgeId: 'one', family: 'alpha', verdict: true },
      { judgeId: 'two', family: 'beta', verdict: true },
      { judgeId: 'three', family: 'alpha', verdict: false }
    ]);
    assert.strictEqual(summary.disputed, true);
    assert.strictEqual(summary.majorityVerdict, true);
    assert.ok(summary.pairwiseAgreement > 0 && summary.pairwiseAgreement < 1);
    assert.ok(summary.crossFamilyAgreement > 0 && summary.crossFamilyAgreement < 1);
  });

  it('triages missing prepared evidence as context loss', () => {
    const result = triageEvaluationRecord({
      taskId: 'context',
      expected: 'Sunday shift',
      preparedEvidence: ['A rotation sheet exists.'],
      selectedEvidence: ['A rotation sheet exists.'],
      success: false
    });
    assert.strictEqual(result.failureMode, 'CONTEXT_LOSS');
  });

  it('triages evidence omitted from selection separately from context loss', () => {
    const result = triageEvaluationRecord({
      taskId: 'selection',
      expected: 'Sunday shift',
      preparedEvidence: ['Admon has the Sunday shift.'],
      selectedEvidence: ['Magdy has the weekday shift.'],
      success: false
    });
    assert.strictEqual(result.failureMode, 'SELECTION_FAILURE');
  });

  it('triages answer failures only when selected evidence supports the expected result', () => {
    const result = triageEvaluationRecord({
      taskId: 'answer',
      expected: 'Sunday shift',
      preparedEvidence: ['Admon has the Sunday shift.'],
      selectedEvidence: ['Admon has the Sunday shift.'],
      success: false,
      judgments: [
        { judgeId: 'one', family: 'alpha', verdict: false },
        { judgeId: 'two', family: 'beta', verdict: false }
      ]
    });
    assert.strictEqual(result.failureMode, 'ANSWER_FAILURE');
  });

  it('prioritizes judge disagreement over an untrusted success label', () => {
    const result = triageEvaluationRecord({
      taskId: 'judges',
      expected: 'Sunday shift',
      preparedEvidence: ['Admon has the Sunday shift.'],
      selectedEvidence: ['Admon has the Sunday shift.'],
      success: true,
      judgments: [
        { judgeId: 'one', family: 'alpha', verdict: true },
        { judgeId: 'two', family: 'beta', verdict: false }
      ]
    });
    assert.strictEqual(result.failureMode, 'JUDGE_DISAGREEMENT');
  });

  it('reports separate baseline and candidate diagnostic summaries', () => {
    const triage = triageEvaluationResults({
      baseline: [{ taskId: 'one', success: true }],
      candidate: [{
        taskId: 'one',
        expected: 'approved',
        preparedEvidence: ['approved'],
        selectedEvidence: ['approved'],
        success: true,
        judgments: [
          { judgeId: 'one', family: 'alpha', verdict: true },
          { judgeId: 'two', family: 'beta', verdict: true }
        ]
      }]
    });
    assert.strictEqual(triage.candidate.judgedTaskCount, 1);
    assert.strictEqual(triage.candidate.crossJudgeAgreement, 1);
    assert.strictEqual(triage.candidate.failureCounts.UNCLASSIFIED, 1);
  });
});
