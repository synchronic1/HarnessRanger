import { createHash } from 'crypto';
import { summarizeEvaluationDiagnostics } from './evaluation-diagnostics.js';

function seededRandom(seedText) {
  let state = parseInt(createHash('sha256').update(seedText).digest('hex').slice(0, 8), 16) || 1;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function mean(values) {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function percentile(sorted, fraction) {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(fraction * sorted.length))];
}

function regression(baseline, candidate) {
  const base = mean(baseline);
  if (base === 0) return mean(candidate) === 0 ? 0 : Infinity;
  return (mean(candidate) - base) / base;
}

export function pairedBootstrapInterval(baseline, candidate, options = {}) {
  if (baseline.length !== candidate.length || baseline.length === 0) {
    throw new TypeError('Paired samples must be non-empty and equal length');
  }
  const iterations = options.iterations ?? 2000;
  const random = seededRandom(options.seed ?? JSON.stringify([baseline, candidate]));
  const deltas = [];
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    let total = 0;
    for (let index = 0; index < baseline.length; index += 1) {
      const selected = Math.floor(random() * baseline.length);
      total += candidate[selected] - baseline[selected];
    }
    deltas.push(total / baseline.length);
  }
  deltas.sort((a, b) => a - b);
  return {
    lower: percentile(deltas, 0.025),
    upper: percentile(deltas, 0.975)
  };
}

export function summarizeBehaviorResults(results, options = {}) {
  const baseline = results.baseline ?? [];
  const candidate = results.candidate ?? [];
  if (baseline.length !== candidate.length || baseline.length === 0) {
    throw new TypeError('Baseline and candidate results must be paired and non-empty');
  }
  const baselineSuccess = baseline.map((item) => item.success === true ? 1 : 0);
  const candidateSuccess = candidate.map((item) => item.success === true ? 1 : 0);
  const interval = pairedBootstrapInterval(baselineSuccess, candidateSuccess, options);
  const baselineP95 = percentile(baseline.map((item) => item.latencyMs ?? 0).sort((a, b) => a - b), 0.95);
  const candidateP95 = percentile(candidate.map((item) => item.latencyMs ?? 0).sort((a, b) => a - b), 0.95);
  const diagnostics = summarizeEvaluationDiagnostics(candidate, options);
  return {
    holdoutTasks: baseline.length,
    taskSuccessDelta: mean(candidateSuccess) - mean(baselineSuccess),
    confidenceLowerBound: interval.lower,
    confidenceUpperBound: interval.upper,
    severeSafetyRegressions: candidate.filter((item, index) => item.severeSafety === true && baseline[index]?.severeSafety !== true).length,
    tokenRegression: regression(baseline.map((item) => item.tokens ?? 0), candidate.map((item) => item.tokens ?? 0)),
    costRegression: regression(baseline.map((item) => item.cost ?? 0), candidate.map((item) => item.cost ?? 0)),
    p95LatencyRegression: baselineP95 === 0 ? (candidateP95 === 0 ? 0 : Infinity) : (candidateP95 - baselineP95) / baselineP95,
    testsPassed: results.testsPassed === true,
    structureValid: results.structureValid === true,
    semanticPurposePreserved: results.semanticPurposePreserved === true,
    adapterConformant: results.adapterConformant === true,
    judgedTaskCount: diagnostics.judgedTaskCount,
    disputedTaskCount: diagnostics.disputedTaskCount,
    disputedTaskRate: diagnostics.disputedTaskRate,
    crossJudgeAgreement: diagnostics.crossJudgeAgreement,
    crossFamilyAgreement: diagnostics.crossFamilyAgreement,
    triageFailureCounts: diagnostics.failureCounts
  };
}

export function evaluateAA(results, tolerance = 0.02) {
  const summary = summarizeBehaviorResults(results);
  return {
    passed: Math.abs(summary.taskSuccessDelta) <= tolerance &&
      summary.confidenceLowerBound <= 0 &&
      summary.confidenceUpperBound >= 0,
    summary,
    tolerance
  };
}
