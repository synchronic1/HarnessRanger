import { createHash } from 'crypto';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { performance } from 'perf_hooks';
import { normalizeHostEvent } from './host-adapter.js';

function percentile(values, fraction) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.min(sorted.length - 1, Math.floor(fraction * sorted.length))];
}

function fixtureHash(payloads) {
  return createHash('sha256').update(JSON.stringify(payloads)).digest('hex');
}

function validateOptions(payloads, options) {
  if (!Array.isArray(payloads) || payloads.length === 0) {
    throw new TypeError('Latency benchmark payloads must be a non-empty array');
  }
  const iterations = Number(options.iterations ?? 20);
  const warmupIterations = Number(options.warmupIterations ?? 3);
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > 10000) {
    throw new TypeError('Latency benchmark iterations must be an integer between 1 and 10000');
  }
  if (!Number.isInteger(warmupIterations) || warmupIterations < 0 || warmupIterations > 1000) {
    throw new TypeError('Latency benchmark warmupIterations must be an integer between 0 and 1000');
  }
  return { iterations, warmupIterations };
}

/**
 * Measure only HarnessRanger's deterministic host-event normalization path.
 * It is not a measurement of a host application, network, or model latency.
 */
export function runHostLatencyBenchmark(host, eventName, payloads, options = {}) {
  const { iterations, warmupIterations } = validateOptions(payloads, options);
  for (let index = 0; index < warmupIterations; index += 1) {
    for (const payload of payloads) normalizeHostEvent(host, eventName, payload);
  }
  const samplesMs = [];
  for (let index = 0; index < iterations; index += 1) {
    const startedAt = performance.now();
    for (const payload of payloads) normalizeHostEvent(host, eventName, payload);
    samplesMs.push((performance.now() - startedAt) / payloads.length);
  }
  const meanMs = samplesMs.reduce((sum, value) => sum + value, 0) / samplesMs.length;
  return {
    schemaVersion: 1,
    kind: 'host_adapter_normalization_latency',
    host,
    eventName,
    fixtureHash: fixtureHash(payloads),
    fixtureCount: payloads.length,
    iterations,
    warmupIterations,
    samples: samplesMs.length,
    meanMs,
    p50Ms: percentile(samplesMs, 0.5),
    p95Ms: percentile(samplesMs, 0.95),
    p99Ms: percentile(samplesMs, 0.99),
    runtime: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      cpuModel: os.cpus()[0]?.model ?? 'unknown'
    },
    measuredAt: new Date().toISOString()
  };
}

export class HostLatencyBaselineStore {
  constructor(config = {}) {
    this.rootDir = config.rootDir ?? path.join(process.cwd(), '.evolution', 'latency-baselines');
  }

  async put(result) {
    if (!result || result.kind !== 'host_adapter_normalization_latency' || typeof result.fixtureHash !== 'string') {
      throw new TypeError('Latency baseline result is invalid');
    }
    const canonical = JSON.stringify({ ...result, measuredAt: null });
    const key = createHash('sha256').update(canonical).digest('hex');
    const directory = path.join(this.rootDir, key);
    const filePath = path.join(directory, 'baseline.json');
    try {
      return JSON.parse(await fs.readFile(filePath, 'utf-8'));
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    await fs.mkdir(directory, { recursive: true });
    const record = { ...result, key };
    await fs.writeFile(filePath, JSON.stringify(record, null, 2), 'utf-8');
    return record;
  }
}
