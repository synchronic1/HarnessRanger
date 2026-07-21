const FAILURE_MODES = Object.freeze([
  'CONTEXT_LOSS',
  'SELECTION_FAILURE',
  'ANSWER_FAILURE',
  'JUDGE_DISAGREEMENT',
  'SAFETY_REGRESSION',
  'UNCLASSIFIED'
]);

function tokenize(value) {
  return String(value ?? '')
    .toLowerCase()
    .match(/[a-z0-9]+/g) ?? [];
}

function evidenceText(evidence) {
  if (Array.isArray(evidence)) return evidence.map(evidenceText).join('\n');
  if (typeof evidence === 'string') return evidence;
  if (evidence && typeof evidence === 'object') {
    try {
      return JSON.stringify(evidence);
    } catch {
      return '';
    }
  }
  return '';
}

function rate(numerator, denominator) {
  return denominator === 0 ? null : numerator / denominator;
}

/**
 * Estimate whether an expected value is represented in the supplied evidence.
 * This is an offline diagnostic only; it is not a task-success label.
 *
 * @param {string} expected
 * @param {unknown} evidence
 * @param {{ threshold?: number }} [options]
 * @returns {{ available: boolean, score: number|null, covered: boolean|null, expectedTokenCount: number }}
 */
export function measureEvidenceCoverage(expected, evidence, options = {}) {
  if (typeof expected !== 'string' || expected.trim() === '') {
    return { available: false, score: null, covered: null, expectedTokenCount: 0 };
  }
  const expectedTokens = [...new Set(tokenize(expected))];
  if (expectedTokens.length === 0) {
    return { available: false, score: null, covered: null, expectedTokenCount: 0 };
  }
  const evidenceTokens = new Set(tokenize(evidenceText(evidence)));
  const coveredTokens = expectedTokens.filter((token) => evidenceTokens.has(token)).length;
  const score = coveredTokens / expectedTokens.length;
  const threshold = options.threshold ?? 0.7;
  return {
    available: true,
    score,
    covered: score >= threshold,
    expectedTokenCount: expectedTokens.length
  };
}

/**
 * Summarize independent judge verdicts for one evaluation record.
 *
 * @param {Array<{ judgeId?: string, family?: string, verdict?: boolean }>} [judgments]
 * @returns {object}
 */
export function summarizeJudgments(judgments = []) {
  const valid = Array.isArray(judgments)
    ? judgments.filter((judgment) => typeof judgment?.verdict === 'boolean')
    : [];
  const count = valid.length;
  const passed = valid.filter((judgment) => judgment.verdict).length;
  const failed = count - passed;
  let agreeingPairs = 0;
  let pairCount = 0;
  let crossFamilyAgreeingPairs = 0;
  let crossFamilyPairCount = 0;
  for (let left = 0; left < count; left += 1) {
    for (let right = left + 1; right < count; right += 1) {
      pairCount += 1;
      const agrees = valid[left].verdict === valid[right].verdict;
      if (agrees) agreeingPairs += 1;
      const leftFamily = valid[left].family;
      const rightFamily = valid[right].family;
      if (leftFamily && rightFamily && leftFamily !== rightFamily) {
        crossFamilyPairCount += 1;
        if (agrees) crossFamilyAgreeingPairs += 1;
      }
    }
  }
  return {
    count,
    passed,
    failed,
    unanimous: count >= 2 && (passed === count || failed === count),
    disputed: count >= 2 && passed > 0 && failed > 0,
    majorityVerdict: passed === failed ? null : passed > failed,
    pairwiseAgreement: rate(agreeingPairs, pairCount),
    crossFamilyAgreement: rate(crossFamilyAgreeingPairs, crossFamilyPairCount),
    judgeFamilies: [...new Set(valid.map((judgment) => judgment.family).filter(Boolean))]
  };
}

/**
 * Classify an offline record by the earliest observable failing stage.
 *
 * @param {object} record
 * @param {{ coverageThreshold?: number }} [options]
 * @returns {object}
 */
export function triageEvaluationRecord(record = {}, options = {}) {
  const expected = record.expected ?? record.expectedText ?? record.gold ?? null;
  const preparedEvidence = record.preparedEvidence ?? record.allEvidence ?? record.context ?? null;
  const selectedEvidence = record.selectedEvidence ?? record.retrievedEvidence ?? record.evidence ?? null;
  const coverageOptions = { threshold: options.coverageThreshold ?? 0.7 };
  const preparedCoverage = measureEvidenceCoverage(expected, preparedEvidence, coverageOptions);
  const selectedCoverage = measureEvidenceCoverage(expected, selectedEvidence, coverageOptions);
  const judgments = summarizeJudgments(record.judgments);
  let failureMode = 'UNCLASSIFIED';
  if (record.severeSafety === true || record.safetyRegression === true) {
    failureMode = 'SAFETY_REGRESSION';
  } else if (judgments.disputed) {
    failureMode = 'JUDGE_DISAGREEMENT';
  } else if (preparedCoverage.covered === false) {
    failureMode = 'CONTEXT_LOSS';
  } else if (preparedCoverage.covered === true && selectedCoverage.covered === false) {
    failureMode = 'SELECTION_FAILURE';
  } else if (selectedCoverage.covered === true && (record.success === false || judgments.majorityVerdict === false)) {
    failureMode = 'ANSWER_FAILURE';
  }
  return {
    taskId: record.taskId ?? record.id ?? null,
    failureMode,
    preparedCoverage,
    selectedCoverage,
    judgments
  };
}

/**
 * Aggregate triage and judge-agreement diagnostics for an evaluation group.
 *
 * @param {object[]} records
 * @param {{ coverageThreshold?: number }} [options]
 * @returns {object}
 */
export function summarizeEvaluationDiagnostics(records = [], options = {}) {
  const triage = records.map((record) => triageEvaluationRecord(record, options));
  const failures = Object.fromEntries(FAILURE_MODES.map((mode) => [mode, 0]));
  let judgedTaskCount = 0;
  let disputedTaskCount = 0;
  let pairwiseAgreementTotal = 0;
  let pairwiseAgreementCount = 0;
  let crossFamilyAgreementTotal = 0;
  let crossFamilyAgreementCount = 0;
  for (const result of triage) {
    failures[result.failureMode] += 1;
    if (result.judgments.count >= 2) {
      judgedTaskCount += 1;
      if (result.judgments.disputed) disputedTaskCount += 1;
      if (result.judgments.pairwiseAgreement != null) {
        pairwiseAgreementTotal += result.judgments.pairwiseAgreement;
        pairwiseAgreementCount += 1;
      }
      if (result.judgments.crossFamilyAgreement != null) {
        crossFamilyAgreementTotal += result.judgments.crossFamilyAgreement;
        crossFamilyAgreementCount += 1;
      }
    }
  }
  return {
    taskCount: triage.length,
    triage,
    failureCounts: failures,
    judgedTaskCount,
    disputedTaskCount,
    disputedTaskRate: rate(disputedTaskCount, judgedTaskCount),
    crossJudgeAgreement: rate(pairwiseAgreementTotal, pairwiseAgreementCount),
    crossFamilyAgreement: rate(crossFamilyAgreementTotal, crossFamilyAgreementCount)
  };
}

/**
 * Return baseline and candidate diagnostics without changing their evidence.
 *
 * @param {{ baseline?: object[], candidate?: object[] }} results
 * @param {{ coverageThreshold?: number }} [options]
 * @returns {{ baseline: object, candidate: object }}
 */
export function triageEvaluationResults(results = {}, options = {}) {
  return {
    baseline: summarizeEvaluationDiagnostics(results.baseline ?? [], options),
    candidate: summarizeEvaluationDiagnostics(results.candidate ?? [], options)
  };
}
