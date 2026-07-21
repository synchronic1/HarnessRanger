/**
 * Self-Improvement Subsystem Public API
 *
 * Re-exports the components that the wiring agent will import into
 * harness-ranger's index.js.
 */

export { EvolutionLogger } from './evolution-logger.js';
export { EvolutionAnnotator } from './evolution-annotator.js';
export { collector } from './signal-collector.js';
export { ArtifactRegistry } from './artifact-registry.js';
export { ConstraintRunner } from './constraint-runner.js';
export { TelemetryRedactor, createEventEnvelope, validateEventEnvelope, TELEMETRY_SCHEMA_VERSION } from './telemetry.js';
export { EvolutionStore } from './evolution-store.js';
export { EvolutionManager } from './evolution-manager.js';
export { evaluateOfflinePromotion, evaluateCanaryPromotion, DEFAULT_PROMOTION_THRESHOLDS } from './promotion-gate.js';
export { normalizeHostEvent, hostCapabilities } from './host-adapter.js';
export { pairedBootstrapInterval, summarizeBehaviorResults, evaluateAA } from './behavior-evaluator.js';
export { measureEvidenceCoverage, summarizeJudgments, triageEvaluationRecord, summarizeEvaluationDiagnostics, triageEvaluationResults } from './evaluation-diagnostics.js';
export { EvaluationReplayCache, planEvaluationReplay } from './evaluation-replay.js';
export { HostLatencyBaselineStore, runHostLatencyBenchmark } from './host-latency-benchmark.js';
export { EvidenceProviderRegistry } from './evidence-provider-registry.js';
export { JUDGE_PROFILES, checkJudgeHealth, getJudgeDashboard, normalizeJudgeConfig } from './llm-judge.js';
export { buildLocalJudgeLaunchCommand } from './local-judge-launcher.js';
export { JudgeProvider, JUDGE_VERDICT_SCHEMA } from './judge-provider.js';
export { decomposeEvidenceNeeds, selectMultiEvidence } from './multi-evidence-selector.js';
export { extractIsoDates, parseTemporalQuery, TemporalEventIndex, searchTemporalEvidence } from './temporal-event-index.js';
export { validateCandidateContent } from './candidate-validator.js';
