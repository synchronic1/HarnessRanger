import { createHash, randomUUID } from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import { TelemetryRedactor } from './telemetry.js';
import { triageEvaluationResults } from './evaluation-diagnostics.js';

const STAGES = new Set(['context', 'selection', 'answer', 'judge']);

const STAGE_FAILURES = Object.freeze({
  context: new Set(['CONTEXT_LOSS']),
  selection: new Set(['SELECTION_FAILURE']),
  answer: new Set(['ANSWER_FAILURE']),
  judge: new Set(['JUDGE_DISAGREEMENT'])
});

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function requireStage(stage) {
  if (!STAGES.has(stage)) throw new TypeError(`Unsupported evaluation stage: ${stage}`);
}

function cacheKey(stage, input) {
  return createHash('sha256')
    .update(stableJson({ schemaVersion: 1, stage, input }))
    .digest('hex');
}

async function readJson(filePath) {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf-8'));
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

/**
 * Immutable, redacted cache for curated offline evaluation-stage artifacts.
 * It is never consulted by a host request path or an activation decision.
 */
export class EvaluationReplayCache {
  constructor(config = {}) {
    this.rootDir = config.rootDir ?? path.join(process.cwd(), '.evolution', 'evaluation-cache');
    this.redactor = config.redactor ?? new TelemetryRedactor(config.redaction);
  }

  async get(stage, input) {
    requireStage(stage);
    const sanitizedInput = this.redactor.redact(input);
    const key = cacheKey(stage, sanitizedInput);
    return readJson(path.join(this.rootDir, key, 'record.json'));
  }

  async put(stage, input, output) {
    requireStage(stage);
    const sanitizedInput = this.redactor.redact(input);
    const key = cacheKey(stage, sanitizedInput);
    const recordPath = path.join(this.rootDir, key, 'record.json');
    const existing = await readJson(recordPath);
    if (existing) return existing;

    await fs.mkdir(path.dirname(recordPath), { recursive: true });
    const record = {
      schemaVersion: 1,
      key,
      stage,
      input: sanitizedInput,
      output: this.redactor.redact(output),
      createdAt: new Date().toISOString()
    };
    const temporaryPath = `${recordPath}.${process.pid}.${randomUUID()}.tmp`;
    await fs.writeFile(temporaryPath, JSON.stringify(record, null, 2), 'utf-8');
    try {
      // link() publishes an already-complete temporary file without allowing a
      // concurrent producer to overwrite an existing immutable cache record.
      await fs.link(temporaryPath, recordPath);
      return record;
    } catch (err) {
      if (err.code === 'EEXIST') {
        const concurrent = await readJson(recordPath);
        if (concurrent) return concurrent;
      }
      throw err;
    } finally {
      await fs.rm(temporaryPath, { force: true }).catch(() => {});
    }
  }
}

/**
 * Produce a targeted offline replay plan. The caller supplies the actual
 * stage runner; this helper never invokes a model or mutates host state.
 */
export function planEvaluationReplay(results = {}, options = {}) {
  const stage = options.stage ?? null;
  if (stage != null) requireStage(stage);
  const diagnostics = triageEvaluationResults(results, options);
  const plans = {};
  for (const track of ['baseline', 'candidate']) {
    const records = results[track] ?? [];
    plans[track] = diagnostics[track].triage
      .map((diagnostic, index) => ({ diagnostic, record: records[index], index }))
      .filter(({ diagnostic }) => stage == null || STAGE_FAILURES[stage].has(diagnostic.failureMode))
      .map(({ diagnostic, record, index }) => ({
        taskId: diagnostic.taskId ?? index,
        stage: stage ?? Object.keys(STAGE_FAILURES).find((name) => STAGE_FAILURES[name].has(diagnostic.failureMode)) ?? null,
        failureMode: diagnostic.failureMode,
        input: record ?? {}
      }))
      .filter((plan) => plan.stage != null);
  }
  return { diagnostics, plans };
}
