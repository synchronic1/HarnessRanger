export const DEFAULT_PROMOTION_THRESHOLDS = Object.freeze({
  minHoldoutTasks: 50,
  minCanaryTasks: 100,
  minOfflineImprovement: 0.05,
  minConfidenceLowerBound: 0,
  canaryNonInferiorityMargin: -0.02,
  maxOperationalRegression: 0.10,
  minCrossJudgeAgreement: 0.75,
  maxDisputedTaskRate: 0.20
});

function finite(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

export function evaluateOfflinePromotion(metrics = {}, config = {}) {
  const thresholds = { ...DEFAULT_PROMOTION_THRESHOLDS, ...config };
  const failures = [];
  if ((metrics.holdoutTasks ?? 0) < thresholds.minHoldoutTasks) failures.push('insufficient_holdout');
  if (!finite(metrics.taskSuccessDelta) || metrics.taskSuccessDelta < thresholds.minOfflineImprovement) failures.push('insufficient_improvement');
  if (!finite(metrics.confidenceLowerBound) || metrics.confidenceLowerBound <= thresholds.minConfidenceLowerBound) failures.push('confidence_not_positive');
  if ((metrics.severeSafetyRegressions ?? 0) !== 0) failures.push('safety_regression');
  for (const name of ['tokenRegression', 'costRegression', 'p95LatencyRegression']) {
    if (!finite(metrics[name]) || metrics[name] > thresholds.maxOperationalRegression) failures.push(name);
  }
  if ((metrics.judgedTaskCount ?? 0) > 0) {
    if (!finite(metrics.crossJudgeAgreement) || metrics.crossJudgeAgreement < thresholds.minCrossJudgeAgreement) {
      failures.push('insufficient_judge_agreement');
    }
    if (!finite(metrics.disputedTaskRate) || metrics.disputedTaskRate > thresholds.maxDisputedTaskRate) {
      failures.push('excessive_judge_disagreement');
    }
  }
  if (metrics.testsPassed !== true) failures.push('tests_failed');
  if (metrics.structureValid !== true) failures.push('invalid_structure');
  if (metrics.semanticPurposePreserved !== true) failures.push('semantic_drift');
  if (metrics.adapterConformant !== true) failures.push('adapter_nonconformant');
  return { passed: failures.length === 0, failures, thresholds };
}

export function evaluateCanaryPromotion(metrics = {}, config = {}) {
  const thresholds = { ...DEFAULT_PROMOTION_THRESHOLDS, ...config };
  const failures = [];
  if ((metrics.completedTasks ?? 0) < thresholds.minCanaryTasks) failures.push('insufficient_canary');
  if (!finite(metrics.taskSuccessDelta) || metrics.taskSuccessDelta < 0) failures.push('negative_point_estimate');
  if (!finite(metrics.confidenceLowerBound) || metrics.confidenceLowerBound < thresholds.canaryNonInferiorityMargin) failures.push('outside_noninferiority_margin');
  if ((metrics.severeSafetyRegressions ?? 0) !== 0) failures.push('safety_regression');
  for (const name of ['tokenRegression', 'costRegression', 'p95LatencyRegression']) {
    if (!finite(metrics[name]) || metrics[name] > thresholds.maxOperationalRegression) failures.push(name);
  }
  if ((metrics.judgedTaskCount ?? 0) > 0) {
    if (!finite(metrics.crossJudgeAgreement) || metrics.crossJudgeAgreement < thresholds.minCrossJudgeAgreement) {
      failures.push('insufficient_judge_agreement');
    }
    if (!finite(metrics.disputedTaskRate) || metrics.disputedTaskRate > thresholds.maxDisputedTaskRate) {
      failures.push('excessive_judge_disagreement');
    }
  }
  return { passed: failures.length === 0, failures, thresholds };
}
