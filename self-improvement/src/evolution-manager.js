import path from 'path';
import { EvolutionAnnotator } from './evolution-annotator.js';
import { EvolutionLogger } from './evolution-logger.js';
import { EvolutionStore } from './evolution-store.js';
import { EvidenceProviderRegistry } from './evidence-provider-registry.js';
import { EvaluationReplayCache, planEvaluationReplay } from './evaluation-replay.js';
import { HostLatencyBaselineStore, runHostLatencyBenchmark } from './host-latency-benchmark.js';
import { checkJudgeHealth, getJudgeDashboard, normalizeJudgeConfig } from './llm-judge.js';
import { JudgeProvider } from './judge-provider.js';
import { evaluateCanaryPromotion, evaluateOfflinePromotion } from './promotion-gate.js';

const MODES = new Set(['observe', 'evaluate', 'auto-canary']);

export class EvolutionManager {
  constructor(config = {}) {
    this.config = {
      enabled: config.enabled ?? false,
      mode: config.mode ?? 'observe',
      storeDir: config.storeDir ?? path.join(process.cwd(), '.evolution'),
      retentionDays: config.retentionDays ?? 30,
      canaryPercent: config.canaryPercent ?? 10,
      artifactAllowlist: config.artifactAllowlist ?? ['prompt_section:*', 'tool_description:*', 'skill:*'],
      thresholds: config.thresholds ?? {},
      host: config.host ?? 'openclaw',
      judge: normalizeJudgeConfig(config.judge)
    };
    if (!MODES.has(this.config.mode)) throw new TypeError(`Invalid evolution mode: ${this.config.mode}`);
    this.store = config.store ?? new EvolutionStore({ rootDir: this.config.storeDir });
    this.evidenceProviders = config.evidenceProviders ?? new EvidenceProviderRegistry();
    this.judgeRuntime = config.judgeRuntime ?? {};
    this.judgeProvider = config.judgeProvider ?? new JudgeProvider({
      judge: this.config.judge,
      redaction: config.redaction,
      fetch: config.fetch
    });
    this.judgeRuns = new Map();
    this.replayCache = config.replayCache ?? new EvaluationReplayCache({
      rootDir: path.join(this.config.storeDir, 'evaluation-cache'),
      redaction: config.redaction
    });
    this.latencyBaselines = config.latencyBaselines ?? new HostLatencyBaselineStore({
      rootDir: path.join(this.config.storeDir, 'latency-baselines')
    });
    this.logger = config.logger ?? new EvolutionLogger({
      trajectoryDir: path.join(this.config.storeDir, 'trajectories'),
      host: this.config.host,
      retentionDays: this.config.retentionDays,
      redaction: config.redaction
    });
    this.annotator = config.annotator ?? new EvolutionAnnotator({ logger: this.logger });
    this.started = false;
    this.sessionAssignments = new Map();
  }

  start() {
    if (!this.config.enabled || this.started) return;
    this.annotator.attach();
    this.started = true;
    this.logger.prune().catch(() => {});
  }

  stop() {
    this.annotator.detach();
    this.started = false;
  }

  getStatus() {
    return {
      enabled: this.config.enabled,
      mode: this.config.mode,
      host: this.config.host,
      started: this.started,
      storeDir: this.config.storeDir,
      evidenceProviders: this.evidenceProviders.getDashboardSnapshot().summary,
      judge: this.getJudgeDashboard().worker
    };
  }

  getSessionArtifactVersions(sessionId) {
    const pseudonym = this.logger.redactor.pseudonym(sessionId);
    const assignments = pseudonym ? this.sessionAssignments.get(pseudonym) : null;
    return assignments ? Object.fromEntries(assignments) : {};
  }

  async resolveArtifact(host, artifactId, sessionId) {
    if (!this.config.enabled || this.config.mode !== 'auto-canary' || !sessionId) return null;
    if (!this._artifactAllowed(artifactId)) return null;
    let assignedVersion = null;
    try {
      await this.logger.ready();
      const pseudonym = this.logger.redactor.pseudonym(sessionId);
      let assignments = this.sessionAssignments.get(pseudonym);
      if (!assignments) {
        assignments = new Map();
        this.sessionAssignments.set(pseudonym, assignments);
        if (this.sessionAssignments.size > 1000) {
          this.sessionAssignments.delete(this.sessionAssignments.keys().next().value);
        }
      }
      if (!assignments.has(artifactId)) {
        assignments.set(artifactId, await this.store.assignVersion(host, artifactId, pseudonym));
      }
      assignedVersion = assignments.get(artifactId);
      if (!assignedVersion) return null;
      const candidate = await this.store.getCandidate(assignedVersion);
      if (!candidate) throw new Error('Assigned candidate is missing');
      return candidate;
    } catch (err) {
      try {
        const pointers = await this.store.getPointers(host, artifactId);
        if (pointers.canary && assignedVersion === pointers.canary) {
          await this.store.abortCanary(host, artifactId, 'candidate_corruption');
        } else if (pointers.stable && assignedVersion === pointers.stable && pointers.previousStable) {
          await this.store.rollback(host, artifactId, pointers.previousStable);
        } else {
          await this.store.appendAudit('resolution_failed', { host, artifactId, error: err.message });
        }
      } catch {
        // Artifact resolution must never break prompt composition.
      }
      return null;
    }
  }

  async evaluateCandidate(version, metrics) {
    const candidate = await this.store.getCandidate(version);
    if (!candidate) throw new Error('Candidate not found');
    if (!this._artifactAllowed(candidate.artifactId)) throw new Error('Artifact is not allowlisted');
    const result = evaluateOfflinePromotion(metrics, this.config.thresholds);
    candidate.metrics = metrics;
    candidate.gates = { offline: result };
    await this.store.appendAudit('offline_evaluated', {
      version,
      host: candidate.host,
      artifactId: candidate.artifactId,
      passed: result.passed,
      failures: result.failures,
      metrics
    });
    return { candidate, ...result };
  }

  planEvaluationReplay(results, options = {}) {
    return planEvaluationReplay(results, options);
  }

  cacheEvaluationStage(stage, input, output) {
    return this.replayCache.put(stage, input, output);
  }

  getCachedEvaluationStage(stage, input) {
    return this.replayCache.get(stage, input);
  }

  async benchmarkHostAdapter(host, eventName, payloads, options = {}) {
    const result = runHostLatencyBenchmark(host, eventName, payloads, options);
    return options.record === true ? this.latencyBaselines.put(result) : result;
  }

  getEvidenceProviderDashboard() {
    return this.evidenceProviders.getDashboardSnapshot();
  }

  registerEvidenceProvider(provider) {
    return this.evidenceProviders.register(provider);
  }

  getJudgeDashboard() {
    return getJudgeDashboard(this.config.judge, this.judgeRuntime);
  }

  async checkJudgeHealth() {
    this.judgeRuntime = await checkJudgeHealth(this.config.judge);
    return this.getJudgeDashboard();
  }

  /**
   * Explicit offline operation only. The result is cached as a redacted judge
   * stage record and remains an observation, never an activation decision.
   */
  async runJudgeEvaluation(input) {
    if (!this.config.judge.enabled) throw new Error('Offline LLM judge is disabled');
    const prepared = this.judgeProvider.prepareCase(input);
    const cached = await this.replayCache.get('judge', prepared);
    if (cached) return { cacheHit: true, judgment: cached.output, record: cached };

    const runKey = JSON.stringify(prepared);
    const running = this.judgeRuns.get(runKey);
    if (running) return running;

    const operation = (async () => {
      try {
        const judgment = await this.judgeProvider.judge(prepared);
        const record = await this.replayCache.put('judge', prepared, judgment);
        return { cacheHit: false, judgment: record.output, record };
      } finally {
        this.judgeRuns.delete(runKey);
      }
    })();
    this.judgeRuns.set(runKey, operation);
    return operation;
  }

  async startCanary(version, metrics) {
    if (this.config.mode !== 'auto-canary') throw new Error('Auto-canary mode is not enabled');
    const evaluation = await this.evaluateCandidate(version, metrics);
    if (!evaluation.passed) return evaluation;
    await this.store.startCanary(
      evaluation.candidate.host,
      evaluation.candidate.artifactId,
      version,
      this.config.canaryPercent
    );
    return { ...evaluation, canaryStarted: true };
  }

  _artifactAllowed(artifactId) {
    return this.config.artifactAllowlist.some((pattern) => {
      if (pattern.endsWith('*')) return artifactId.startsWith(pattern.slice(0, -1));
      return artifactId === pattern;
    });
  }

  async promoteCanary(host, artifactId, metrics) {
    const result = evaluateCanaryPromotion(metrics, this.config.thresholds);
    if (!result.passed) {
      if ((metrics.severeSafetyRegressions ?? 0) > 0) {
        await this.store.abortCanary(host, artifactId, 'safety_regression');
        return { ...result, canaryAborted: true };
      }
      return result;
    }
    const pointers = await this.store.promoteCanary(host, artifactId);
    return { ...result, pointers };
  }
}
