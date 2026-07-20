/**
 * Observability Infrastructure
 *
 * Structured logging, metrics collection, and health checking for HarnessRanger.
 * Replaces ad-hoc console.log/warn/error with structured JSON output,
 * provides a metrics pipeline for monitoring, and exposes health endpoints
 * for runtime diagnostics.
 *
 * Pattern from Claude Code porting workspace
 */

import { randomUUID } from 'crypto';

// =============================================================================
// Constants
// =============================================================================

/**
 * Log level definitions with numeric priority.
 * Higher number = more severe. Used for level-based filtering.
 */
const LOG_LEVELS = Object.freeze({
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
  fatal: 4,
});

/**
 * Default log level when none is configured.
 */
const DEFAULT_LOG_LEVEL = 'info';

/**
 * Metric type identifiers for serialization and introspection.
 */
const METRIC_TYPES = Object.freeze({
  COUNTER: 'counter',
  GAUGE: 'gauge',
  HISTOGRAM: 'histogram',
});

// =============================================================================
// Logger
// =============================================================================

/**
 * Structured logger with level filtering, child loggers, and correlation ID
 * propagation. Outputs JSON lines to stdout/stderr for log aggregators.
 *
 * @example
 * const logger = new Logger({ level: 'info', service: 'harness-ranger' });
 * logger.info('Plugin initialized', { version: '0.3.3' });
 * const child = logger.child({ module: 'tool-registry' });
 * child.warn('Tool not found', { toolName: 'foo' });
 */
export class Logger {
  /**
   * @param {object} [options]
   * @param {string} [options.level='info'] - Minimum log level to emit
   * @param {string} [options.service='harness-ranger'] - Service name
   * @param {string} [options.correlationId] - Base correlation ID
   * @param {object} [options.defaultMeta={}] - Default metadata on every entry
   * @param {boolean} [options.prettyPrint=false] - Pretty-print for development
   * @param {WritableStream|object} [options.stream=process.stdout] - Output stream
   */
  constructor(options = {}) {
    this.level = options.level ?? DEFAULT_LOG_LEVEL;
    this.service = options.service ?? 'harness-ranger';
    this.correlationId = options.correlationId ?? randomUUID();
    this.defaultMeta = { ...(options.defaultMeta ?? {}) };
    this.prettyPrint = options.prettyPrint ?? false;
    this.stream = options.stream ?? process.stdout;
    this.errorStream = options.errorStream ?? process.stderr;

    this._validateLevel(this.level);
  }

  /**
   * Create a child logger that inherits the parent's configuration and
   * merges additional default metadata. The child shares the same
   * correlation ID unless a new one is explicitly provided.
   *
   * @param {object} [meta={}] - Additional default metadata for the child
   * @param {string} [meta.correlationId] - Override correlation ID
   * @returns {Logger}
   */
  child(meta = {}) {
    const mergedMeta = { ...this.defaultMeta };

    // Separate correlationId from regular meta
    const correlationId = meta.correlationId ?? this.correlationId;

    for (const [key, value] of Object.entries(meta)) {
      if (key !== 'correlationId') {
        mergedMeta[key] = value;
      }
    }

    return new Logger({
      level: this.level,
      service: this.service,
      correlationId,
      defaultMeta: mergedMeta,
      prettyPrint: this.prettyPrint,
      stream: this.stream,
      errorStream: this.errorStream,
    });
  }

  /**
   * Create a logger scoped to a specific correlation ID (e.g. per-request).
   *
   * @param {string} correlationId - New correlation ID
   * @returns {Logger}
   */
  withCorrelationId(correlationId) {
    return this.child({ correlationId });
  }

  /**
   * Set the minimum log level at runtime.
   *
   * @param {string} level - One of 'debug', 'info', 'warn', 'error', 'fatal'
   */
  setLevel(level) {
    this._validateLevel(level);
    this.level = level;
  }

  // ---------------------------------------------------------------------------
  // Logging methods
  // ---------------------------------------------------------------------------

  /**
   * @param {string} message - Log message
   * @param {object} [meta={}] - Structured metadata
   */
  debug(message, meta = {}) {
    this._log('debug', message, meta);
  }

  /**
   * @param {string} message - Log message
   * @param {object} [meta={}] - Structured metadata
   */
  info(message, meta = {}) {
    this._log('info', message, meta);
  }

  /**
   * @param {string} message - Log message
   * @param {object} [meta={}] - Structured metadata
   */
  warn(message, meta = {}) {
    this._log('warn', message, meta);
  }

  /**
   * @param {string} message - Log message
   * @param {object} [meta={}] - Structured metadata
   */
  error(message, meta = {}) {
    this._log('error', message, meta);
  }

  /**
   * @param {string} message - Log message
   * @param {object} [meta={}] - Structured metadata
   */
  fatal(message, meta = {}) {
    this._log('fatal', message, meta);
  }

  // ---------------------------------------------------------------------------
  // Internal
  // ---------------------------------------------------------------------------

  /**
   * Core log emission method.
   *
   * @param {string} level - Log level name
   * @param {string} message - Log message
   * @param {object} meta - Structured metadata
   * @private
   */
  _log(level, message, meta = {}) {
    if (LOG_LEVELS[level] < LOG_LEVELS[this.level]) {
      return; // Below minimum level — skip
    }

    const entry = {
      timestamp: new Date().toISOString(),
      level,
      service: this.service,
      correlationId: this.correlationId,
      message,
      ...this.defaultMeta,
      ...meta,
    };

    const output = this.prettyPrint
      ? this._formatPretty(entry)
      : JSON.stringify(entry);

    const stream = level === 'error' || level === 'fatal'
      ? this.errorStream
      : this.stream;

    stream.write(output + '\n');
  }

  /**
   * Human-readable format for development.
   *
   * @param {object} entry - Structured log entry
   * @returns {string}
   * @private
   */
  _formatPretty(entry) {
    const { timestamp, level, message, ...rest } = entry;
    const time = new Date(timestamp).toLocaleTimeString();
    const prefix = `${time} [${level.toUpperCase()}]`;
    const metaStr = Object.keys(rest).length > 0
      ? ` ${JSON.stringify(rest, null, 2)}`
      : '';
    return `${prefix} ${message}${metaStr}`;
  }

  /**
   * Validate that a level string is recognized.
   *
   * @param {string} level
   * @throws {Error} If level is not a valid log level
   * @private
   */
  _validateLevel(level) {
    if (!(level in LOG_LEVELS)) {
      throw new Error(
        `Invalid log level '${level}'. Must be one of: ${Object.keys(LOG_LEVELS).join(', ')}`,
      );
    }
  }
}

// =============================================================================
// Metrics Collector
// =============================================================================

/**
 * In-memory metrics collector supporting Counter, Gauge, and Histogram metric
 * types. Designed for periodic snapshot export to monitoring systems.
 *
 * @example
 * const metrics = new MetricsCollector();
 * const counter = metrics.createCounter('tool_calls_total', 'Total tool calls');
 * counter.inc({ tool: 'read' });
 * counter.inc({ tool: 'write' }, 3);
 * console.log(metrics.getMetrics());
 */
export class MetricsCollector {
  constructor() {
    /** @type {Map<string, import('./observability.js').Metric>} */
    this._metrics = new Map();
  }

  /**
   * Create or retrieve a counter metric.
   * Counters track cumulative values that only increase (e.g. total requests).
   *
   * @param {string} name - Metric name (snake_case convention)
   * @param {string} [description=''] - Human-readable description
   * @returns {Counter}
   */
  createCounter(name, description = '') {
    if (!this._metrics.has(name)) {
      this._metrics.set(name, new Counter(name, description));
    }
    const metric = this._metrics.get(name);
    if (!(metric instanceof Counter)) {
      throw new Error(
        `Metric '${name}' already exists with type ${metric.constructor.name}, not Counter`,
      );
    }
    return metric;
  }

  /**
   * Create or retrieve a gauge metric.
   * Gauges track values that can go up or down (e.g. active sessions).
   *
   * @param {string} name - Metric name (snake_case convention)
   * @param {string} [description=''] - Human-readable description
   * @returns {Gauge}
   */
  createGauge(name, description = '') {
    if (!this._metrics.has(name)) {
      this._metrics.set(name, new Gauge(name, description));
    }
    const metric = this._metrics.get(name);
    if (!(metric instanceof Gauge)) {
      throw new Error(
        `Metric '${name}' already exists with type ${metric.constructor.name}, not Gauge`,
      );
    }
    return metric;
  }

  /**
   * Create or retrieve a histogram metric.
   * Histograms track distributions of values (e.g. latency in ms).
   *
   * @param {string} name - Metric name (snake_case convention)
   * @param {string} [description=''] - Human-readable description
   * @param {number[]} [buckets] - Custom bucket boundaries (default: standard latency buckets)
   * @returns {Histogram}
   */
  createHistogram(name, description = '', buckets) {
    if (!this._metrics.has(name)) {
      this._metrics.set(name, new Histogram(name, description, buckets));
    }
    const metric = this._metrics.get(name);
    if (!(metric instanceof Histogram)) {
      throw new Error(
        `Metric '${name}' already exists with type ${metric.constructor.name}, not Histogram`,
      );
    }
    return metric;
  }

  /**
   * Get a snapshot of all metrics.
   *
   * @returns {object} Metrics keyed by name with type, description, and values
   */
  getMetrics() {
    const snapshot = {};
    for (const [name, metric] of this._metrics) {
      snapshot[name] = metric.snapshot();
    }
    return snapshot;
  }

  /**
   * Get metrics formatted as Prometheus exposition format text.
   * Useful for /metrics endpoints consumed by Prometheus.
   *
   * @returns {string}
   */
  toPrometheus() {
    const lines = [];
    for (const [, metric] of this._metrics) {
      lines.push(metric.toPrometheus());
    }
    return lines.join('\n');
  }

  /**
   * Reset all metrics to their initial state.
   */
  reset() {
    for (const [, metric] of this._metrics) {
      metric.reset();
    }
  }

  /**
   * Remove all metrics from the collector.
   */
  clear() {
    this._metrics.clear();
  }
}

// =============================================================================
// Metric Types
// =============================================================================

/**
 * Counter — monotonically increasing value.
 *
 * Use for: total tool calls, total errors, total permission checks.
 */
class Counter {
  /**
   * @param {string} name
   * @param {string} description
   */
  constructor(name, description = '') {
    this.name = name;
    this.description = description;
    this.type = METRIC_TYPES.COUNTER;
    /** @type {Map<string, number>} */
    this._values = new Map();
    this._total = 0;
  }

  /**
   * Increment the counter.
   *
   * @param {object} [labels={}] - Label key-value pairs for dimensional tracking
   * @param {number} [value=1] - Amount to increment by (must be >= 0)
   */
  inc(labels = {}, value = 1) {
    if (value < 0) {
      throw new Error('Counter cannot decrement. Use a Gauge for negative deltas.');
    }
    this._total += value;
    const key = this._labelKey(labels);
    this._values.set(key, (this._values.get(key) ?? 0) + value);
  }

  /**
   * Get the total value across all label combinations.
   *
   * @returns {number}
   */
  get total() {
    return this._total;
  }

  /**
   * Snapshot the counter state.
   *
   * @returns {object}
   */
  snapshot() {
    return {
      name: this.name,
      description: this.description,
      type: this.type,
      total: this._total,
      values: Array.from(this._values.entries()).map(([key, value]) => ({
        labels: this._parseLabelKey(key),
        value,
      })),
    };
  }

  /**
   * Reset the counter to zero.
   */
  reset() {
    this._values.clear();
    this._total = 0;
  }

  /**
   * Format as a Prometheus metric line.
   *
   * @returns {string}
   */
  toPrometheus() {
    const lines = [];
    if (this.description) {
      lines.push(`# HELP ${this.name} ${this.description}`);
    }
    lines.push(`# TYPE ${this.name} counter`);
    for (const [key, value] of this._values) {
      const labels = this._parseLabelKey(key);
      const labelStr = Object.keys(labels).length > 0
        ? `{${Object.entries(labels).map(([k, v]) => `${k}="${v}"`).join(',')}}`
        : '';
      lines.push(`${this.name}${labelStr} ${value}`);
    }
    return lines.join('\n');
  }

  /**
   * Serialize labels object to a stable string key.
   *
   * @param {object} labels
   * @returns {string}
   * @private
   */
  _labelKey(labels) {
    const keys = Object.keys(labels).sort();
    return keys.map((k) => `${k}=${String(labels[k])}`).join(',');
  }

  /**
   * Deserialize a label key string back to an object.
   *
   * @param {string} key
   * @returns {object}
   * @private
   */
  _parseLabelKey(key) {
    if (!key) return {};
    const obj = {};
    for (const part of key.split(',')) {
      const eqIdx = part.indexOf('=');
      if (eqIdx !== -1) {
        obj[part.slice(0, eqIdx)] = part.slice(eqIdx + 1);
      }
    }
    return obj;
  }
}

/**
 * Gauge — value that can go up or down.
 *
 * Use for: active sessions, memory usage, queue depth.
 */
class Gauge {
  /**
   * @param {string} name
   * @param {string} description
   */
  constructor(name, description = '') {
    this.name = name;
    this.description = description;
    this.type = METRIC_TYPES.GAUGE;
    /** @type {Map<string, number>} */
    this._values = new Map();
  }

  /**
   * Set the gauge to a specific value.
   *
   * @param {number} value - The value to set
   * @param {object} [labels={}] - Label key-value pairs
   */
  set(value, labels = {}) {
    const key = this._labelKey(labels);
    this._values.set(key, value);
  }

  /**
   * Increment the gauge by a delta (positive or negative).
   *
   * @param {number} [delta=1] - Amount to change by
   * @param {object} [labels={}] - Label key-value pairs
   */
  inc(delta = 1, labels = {}) {
    const key = this._labelKey(labels);
    this._values.set(key, (this._values.get(key) ?? 0) + delta);
  }

  /**
   * Decrement the gauge by a delta.
   *
   * @param {number} [delta=1] - Amount to decrease by
   * @param {object} [labels={}] - Label key-value pairs
   */
  dec(delta = 1, labels = {}) {
    this.inc(-delta, labels);
  }

  /**
   * Get the current value for a label set (or the unlabeled value).
   *
   * @param {object} [labels={}]
   * @returns {number|undefined}
   */
  get(labels = {}) {
    return this._values.get(this._labelKey(labels));
  }

  /**
   * Snapshot the gauge state.
   *
   * @returns {object}
   */
  snapshot() {
    return {
      name: this.name,
      description: this.description,
      type: this.type,
      values: Array.from(this._values.entries()).map(([key, value]) => ({
        labels: this._parseLabelKey(key),
        value,
      })),
    };
  }

  /**
   * Reset the gauge (clear all label sets).
   */
  reset() {
    this._values.clear();
  }

  /**
   * Format as a Prometheus metric line.
   *
   * @returns {string}
   */
  toPrometheus() {
    const lines = [];
    if (this.description) {
      lines.push(`# HELP ${this.name} ${this.description}`);
    }
    lines.push(`# TYPE ${this.name} gauge`);
    for (const [key, value] of this._values) {
      const labels = this._parseLabelKey(key);
      const labelStr = Object.keys(labels).length > 0
        ? `{${Object.entries(labels).map(([k, v]) => `${k}="${v}"`).join(',')}}`
        : '';
      lines.push(`${this.name}${labelStr} ${value}`);
    }
    return lines.join('\n');
  }

  /**
   * @param {object} labels
   * @returns {string}
   * @private
   */
  _labelKey(labels) {
    const keys = Object.keys(labels).sort();
    return keys.map((k) => `${k}=${String(labels[k])}`).join(',');
  }

  /**
   * @param {string} key
   * @returns {object}
   * @private
   */
  _parseLabelKey(key) {
    if (!key) return {};
    const obj = {};
    for (const part of key.split(',')) {
      const eqIdx = part.indexOf('=');
      if (eqIdx !== -1) {
        obj[part.slice(0, eqIdx)] = part.slice(eqIdx + 1);
      }
    }
    return obj;
  }
}

/**
 * Default histogram buckets (milliseconds).
 * Covers typical tool execution latencies from fast (5ms) to slow (30s).
 */
const DEFAULT_HISTOGRAM_BUCKETS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 30000];

/**
 * Histogram — observes values and counts them into buckets.
 *
 * Use for: latency distributions, payload sizes, batch sizes.
 */
class Histogram {
  /**
   * @param {string} name
   * @param {string} description
   * @param {number[]} [buckets] - Sorted bucket boundaries
   */
  constructor(name, description = '', buckets) {
    this.name = name;
    this.description = description;
    this.type = METRIC_TYPES.HISTOGRAM;
    this.buckets = (buckets ?? DEFAULT_HISTOGRAM_BUCKETS).slice().sort((a, b) => a - b);
    /** @type {Map<string, Map<number, number>>} */
    this._observations = new Map();
    /** @type {Map<string, number>} */
    this._sums = new Map();
    /** @type {Map<string, number>} */
    this._counts = new Map();
  }

  /**
   * Observe a value, recording it into the appropriate bucket.
   *
   * @param {number} value - The observed value
   * @param {object} [labels={}] - Label key-value pairs
   */
  observe(value, labels = {}) {
    const key = this._labelKey(labels);

    if (!this._observations.has(key)) {
      this._observations.set(key, new Map());
    }
    if (!this._sums.has(key)) {
      this._sums.set(key, 0);
    }
    if (!this._counts.has(key)) {
      this._counts.set(key, 0);
    }

    const buckets = this._observations.get(key);
    const sum = this._sums.get(key);
    const count = this._counts.get(key);

    // Find the bucket this value falls into
    let bucketIdx = this.buckets.length;
    for (let i = 0; i < this.buckets.length; i++) {
      if (value <= this.buckets[i]) {
        bucketIdx = i;
        break;
      }
    }

    const bucketBoundary = bucketIdx < this.buckets.length
      ? this.buckets[bucketIdx]
      : '+Inf';

    buckets.set(bucketBoundary, (buckets.get(bucketBoundary) ?? 0) + 1);
    this._sums.set(key, sum + value);
    this._counts.set(key, count + 1);
  }

  /**
   * Time a function and record its duration.
   *
   * @template T
   * @param {Function} fn - Function to time
   * @param {object} [labels={}] - Label key-value pairs
   * @returns {Promise<T>} The result of the function
   */
  async time(fn, labels = {}) {
    const start = Date.now();
    try {
      return await fn();
    } finally {
      const duration = Date.now() - start;
      this.observe(duration, labels);
    }
  }

  /**
   * Snapshot the histogram state.
   *
   * @returns {object}
   */
  snapshot() {
    const allKeys = new Set([
      ...this._observations.keys(),
      ...this._sums.keys(),
      ...this._counts.keys(),
    ]);

    const values = [];
    for (const key of allKeys) {
      const buckets = this._observations.get(key) ?? new Map();
      const sum = this._sums.get(key) ?? 0;
      const count = this._counts.get(key) ?? 0;

      const bucketEntries = [];
      for (const boundary of this.buckets) {
        bucketEntries.push({
          le: boundary,
          count: buckets.get(boundary) ?? 0,
        });
      }
      // +Inf bucket
      bucketEntries.push({
        le: '+Inf',
        count: buckets.get('+Inf') ?? 0,
      });

      values.push({
        labels: this._parseLabelKey(key),
        sum,
        count,
        buckets: bucketEntries,
      });
    }

    return {
      name: this.name,
      description: this.description,
      type: this.type,
      buckets: this.buckets,
      values,
    };
  }

  /**
   * Reset the histogram.
   */
  reset() {
    this._observations.clear();
    this._sums.clear();
    this._counts.clear();
  }

  /**
   * Format as a Prometheus metric lines.
   *
   * @returns {string}
   */
  toPrometheus() {
    const lines = [];
    if (this.description) {
      lines.push(`# HELP ${this.name} ${this.description}`);
    }
    lines.push(`# TYPE ${this.name} histogram`);

    const allKeys = new Set([
      ...this._observations.keys(),
      ...this._sums.keys(),
      ...this._counts.keys(),
    ]);

    for (const key of allKeys) {
      const labels = this._parseLabelKey(key);
      const labelPairs = Object.entries(labels);
      const hasLabels = labelPairs.length > 0;
      const buckets = this._observations.get(key) ?? new Map();
      const sum = this._sums.get(key) ?? 0;
      const count = this._counts.get(key) ?? 0;

      let cumulative = 0;
      for (const boundary of this.buckets) {
        cumulative += buckets.get(boundary) ?? 0;
        const allLabels = hasLabels
          ? `${labelPairs.map(([k, v]) => `${k}="${v}"`).join(',')},le="${boundary}"`
          : `le="${boundary}"`;
        lines.push(`${this.name}_bucket{${allLabels}} ${cumulative}`);
      }
      cumulative += buckets.get('+Inf') ?? 0;
      const infLabels = hasLabels
        ? `${labelPairs.map(([k, v]) => `${k}="${v}"`).join(',')},le="+Inf"`
        : 'le="+Inf"';
      lines.push(`${this.name}_bucket{${infLabels}} ${cumulative}`);

      const labelStr = hasLabels
        ? `{${labelPairs.map(([k, v]) => `${k}="${v}"`).join(',')}}`
        : '';
      lines.push(`${this.name}_sum${labelStr} ${sum}`);
      lines.push(`${this.name}_count${labelStr} ${count}`);
    }

    return lines.join('\n');
  }

  /**
   * @param {object} labels
   * @returns {string}
   * @private
   */
  _labelKey(labels) {
    const keys = Object.keys(labels).sort();
    return keys.map((k) => `${k}=${String(labels[k])}`).join(',');
  }

  /**
   * @param {string} key
   * @returns {object}
   * @private
   */
  _parseLabelKey(key) {
    if (!key) return {};
    const obj = {};
    for (const part of key.split(',')) {
      const eqIdx = part.indexOf('=');
      if (eqIdx !== -1) {
        obj[part.slice(0, eqIdx)] = part.slice(eqIdx + 1);
      }
    }
    return obj;
  }
}

// =============================================================================
// Default Metrics
// =============================================================================

/**
 * Create the standard set of default metrics for HarnessRanger.
 *
 * @param {MetricsCollector} metrics - Metrics collector instance
 * @returns {object} Object with named metric references
 */
export function createDefaultMetrics(metrics) {
  return {
    /** Counter: total tool calls, labeled by tool name and status */
    toolCallsTotal: metrics.createCounter(
      'tool_calls_total',
      'Total number of tool calls, partitioned by tool and status',
    ),

    /** Gauge: currently active sessions */
    sessionsActive: metrics.createGauge(
      'sessions_active',
      'Number of currently active sessions',
    ),

    /** Counter: total permission checks, labeled by result (allowed/blocked) */
    permissionChecksTotal: metrics.createCounter(
      'permission_checks_total',
      'Total number of permission checks, partitioned by result',
    ),

    /** Counter: total session compactions */
    compactionTotal: metrics.createCounter(
      'compaction_total',
      'Total number of session compactions performed',
    ),

    /** Counter: total errors, labeled by error type */
    errorsTotal: metrics.createCounter(
      'errors_total',
      'Total number of errors, partitioned by error type',
    ),

    /** Histogram: tool execution latency in milliseconds */
    toolLatencyMs: metrics.createHistogram(
      'tool_latency_ms',
      'Tool execution latency in milliseconds',
    ),
  };
}

// =============================================================================
// Health Checker
// =============================================================================

/**
 * Health check result status values.
 */
const HEALTH_STATUS = Object.freeze({
  HEALTHY: 'healthy',
  DEGRADED: 'degraded',
  UNHEALTHY: 'unhealthy',
});

/**
 * HealthChecker — register and run health checks for subsystems.
 *
 * @example
 * const health = new HealthChecker();
 * health.registerCheck('tool-registry', async () => {
 *   if (registry.getToolCount() === 0) {
 *     return { status: 'degraded', message: 'No tools registered' };
 *   }
 *   return { status: 'healthy', message: `${registry.getToolCount()} tools registered` };
 * });
 * const result = await health.runChecks();
 */
export class HealthChecker {
  constructor() {
    /** @type {Map<string, HealthCheckEntry>} */
    this._checks = new Map();
  }

  /**
   * Register a health check function.
   *
   * @param {string} name - Unique check name (e.g. 'tool-registry', 'session-manager')
   * @param {HealthCheckFn} checkFn - Async function returning a HealthCheckResult
   * @param {object} [options]
   * @param {boolean} [options.critical=true] - If true, failure makes overall status unhealthy
   * @param {number} [options.timeout=5000] - Timeout in ms for this check
   */
  registerCheck(name, checkFn, options = {}) {
    if (this._checks.has(name)) {
      throw new Error(`Health check '${name}' is already registered`);
    }
    this._checks.set(name, {
      fn: checkFn,
      critical: options.critical ?? true,
      timeout: options.timeout ?? 5000,
    });
  }

  /**
   * Remove a previously registered health check.
   *
   * @param {string} name
   */
  unregisterCheck(name) {
    this._checks.delete(name);
  }

  /**
   * Run all registered health checks and aggregate results.
   *
   * @param {object} [options]
   * @param {AbortSignal} [options.signal] - Abort signal to cancel checks
   * @returns {Promise<HealthCheckAggregate>}
   */
  async runChecks(options = {}) {
    const checks = [];
    const startTime = Date.now();

    for (const [name, entry] of this._checks) {
      checks.push(this._runSingleCheck(name, entry, options.signal));
    }

    const results = await Promise.allSettled(checks);
    const checkResults = [];

    let hasUnhealthy = false;
    let hasDegraded = false;

    for (const result of results) {
      if (result.status === 'fulfilled') {
        checkResults.push(result.value);
        if (result.value.status === HEALTH_STATUS.UNHEALTHY) {
          hasUnhealthy = true;
        } else if (result.value.status === HEALTH_STATUS.DEGRADED) {
          hasDegraded = true;
        }
      } else {
        // Check itself threw an error
        checkResults.push({
          name: 'unknown',
          status: HEALTH_STATUS.UNHEALTHY,
          message: `Health check threw: ${result.reason?.message ?? String(result.reason)}`,
          duration: 0,
        });
        hasUnhealthy = true;
      }
    }

    let overallStatus;
    if (hasUnhealthy) {
      overallStatus = HEALTH_STATUS.UNHEALTHY;
    } else if (hasDegraded) {
      overallStatus = HEALTH_STATUS.DEGRADED;
    } else {
      overallStatus = HEALTH_STATUS.HEALTHY;
    }

    return {
      status: overallStatus,
      timestamp: new Date().toISOString(),
      duration: Date.now() - startTime,
      checks: checkResults,
    };
  }

  /**
   * Run a single health check with timeout.
   *
   * @param {string} name
   * @param {object} entry
   * @param {Function} entry.fn
   * @param {boolean} entry.critical
   * @param {number} entry.timeout
   * @param {AbortSignal} [signal]
   * @returns {Promise<object>}
   * @private
   */
  async _runSingleCheck(name, entry, signal) {
    const start = Date.now();

    try {
      const result = await this._withTimeout(entry.fn(), entry.timeout, signal);

      const duration = Date.now() - start;

      // Validate the check result shape
      const status = result.status ?? HEALTH_STATUS.UNHEALTHY;
      if (!Object.values(HEALTH_STATUS).includes(status)) {
        return {
          name,
          status: HEALTH_STATUS.UNHEALTHY,
          message: `Invalid status '${status}' returned from health check`,
          duration,
        };
      }

      // If a critical check is degraded, escalate to unhealthy
      const effectiveStatus = entry.critical && status === HEALTH_STATUS.DEGRADED
        ? HEALTH_STATUS.UNHEALTHY
        : status;

      return {
        name,
        status: effectiveStatus,
        message: result.message ?? '',
        duration,
        ...(result.metrics ? { metrics: result.metrics } : {}),
      };
    } catch (err) {
      const duration = Date.now() - start;
      const isTimeout = err.name === 'TimeoutError';
      return {
        name,
        status: entry.critical ? HEALTH_STATUS.UNHEALTHY : HEALTH_STATUS.DEGRADED,
        message: isTimeout
          ? `Health check timed out after ${entry.timeout}ms`
          : `Health check failed: ${err.message}`,
        duration,
      };
    }
  }

  /**
   * Wrap a promise with a timeout.
   *
   * @template T
   * @param {Promise<T>} promise
   * @param {number} ms
   * @param {AbortSignal} [signal]
   * @returns {Promise<T>}
   * @private
   */
  _withTimeout(promise, ms, signal) {
    return new Promise((resolve, reject) => {
      let timer;

      const onAbort = () => {
        clearTimeout(timer);
        const err = new Error('Health check aborted');
        err.name = 'AbortError';
        reject(err);
      };

      if (signal) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }

      timer = setTimeout(() => {
        if (signal) signal.removeEventListener('abort', onAbort);
        const err = new Error(`Timed out after ${ms}ms`);
        err.name = 'TimeoutError';
        reject(err);
      }, ms);

      promise.then(
        (result) => {
          clearTimeout(timer);
          if (signal) signal.removeEventListener('abort', onAbort);
          resolve(result);
        },
        (err) => {
          clearTimeout(timer);
          if (signal) signal.removeEventListener('abort', onAbort);
          reject(err);
        },
      );
    });
  }
}

// =============================================================================
// Plugin Integration
// =============================================================================

/**
 * Integrate observability into an OpenClaw plugin instance.
 *
 * Wraps the plugin's `register(api)` function to inject structured logging,
 * metrics collection, and health check endpoints. The original plugin
 * registration is called with an augmented API that includes:
 *   - `api.observability.logger` — structured Logger instance
 *   - `api.observability.metrics` — MetricsCollector instance
 *   - `api.observability.health` — HealthChecker instance
 *   - `api.observability.getStatus()` — combined status snapshot
 *
 * Hook instrumentation is applied automatically:
 *   - `before_tool_call` / `after_tool_call` are wrapped with metrics
 *   - Errors are counted and logged
 *   - Latency is recorded via histogram
 *
 * @param {object} plugin - Plugin definition object with `register(api)`
 * @param {object} [options]
 * @param {string} [options.logLevel='info'] - Initial log level
 * @param {boolean} [options.prettyPrint=false] - Pretty-print logs (dev mode)
 * @param {Logger} [options.logger] - Pre-configured Logger (overrides logLevel/prettyPrint)
 * @param {MetricsCollector} [options.metrics] - Pre-configured MetricsCollector
 * @param {HealthChecker} [options.health] - Pre-configured HealthChecker
 * @returns {object} The augmented plugin definition
 *
 * @example
 * import { integrateWithPlugin } from './src/observability.js';
 * import myPlugin from './index.js';
 *
 * const observedPlugin = integrateWithPlugin(myPlugin, { logLevel: 'debug' });
 * export default observedPlugin;
 */
export function integrateWithPlugin(plugin, options = {}) {
  if (!plugin || typeof plugin.register !== 'function') {
    throw new Error(
      'integrateWithPlugin requires a plugin object with a register(api) function',
    );
  }

  // ---------------------------------------------------------------------------
  // Create observability instances
  // ---------------------------------------------------------------------------
  const logger = options.logger ?? new Logger({
    level: options.logLevel ?? 'info',
    service: plugin.id ?? 'harness-ranger',
    prettyPrint: options.prettyPrint ?? false,
  });

  const metrics = options.metrics ?? new MetricsCollector();
  const health = options.health ?? new HealthChecker();

  // Create default metrics
  const defaultMetrics = createDefaultMetrics(metrics);

  // ---------------------------------------------------------------------------
  // Register default health checks
  // ---------------------------------------------------------------------------
  health.registerCheck(
    'metrics-collector',
    async () => {
      const snapshot = metrics.getMetrics();
      const metricCount = Object.keys(snapshot).length;
      return {
        status: HEALTH_STATUS.HEALTHY,
        message: `${metricCount} metrics registered`,
        metrics: { metricCount },
      };
    },
    { critical: false },
  );

  // ---------------------------------------------------------------------------
  // Return augmented plugin
  // ---------------------------------------------------------------------------
  return {
    ...plugin,
    id: plugin.id,
    name: plugin.name,
    description: plugin.description,

    register(api) {
      // -----------------------------------------------------------------------
      // Attach observability to the API object
      // -----------------------------------------------------------------------
      api.observability = {
        logger,
        metrics,
        health,
        defaultMetrics,

        /**
         * Get a combined status snapshot of all observability subsystems.
         *
         * @returns {Promise<object>}
         */
        async getStatus() {
          const healthResult = await health.runChecks();
          return {
            service: plugin.id ?? 'harness-ranger',
            version: plugin.version ?? 'unknown',
            uptime: process.uptime(),
            health: healthResult,
            metrics: metrics.getMetrics(),
          };
        },
      };

      // -----------------------------------------------------------------------
      // Instrument hooks with metrics
      // -----------------------------------------------------------------------

      // Wrap before_tool_call with metrics tracking
      const originalOn = api.on.bind(api);
      api.on = function (hookName, handler) {
        if (hookName === 'before_tool_call') {
          const wrappedHandler = async (event, ctx) => {
            const toolName = event?.toolName ?? event?.name ?? 'unknown';

            // Increment tool calls counter
            defaultMetrics.toolCallsTotal.inc({ tool: toolName, status: 'pending' });

            // Track active sessions gauge
            const sessionId = ctx?.sessionId ?? ctx?.threadId;
            if (sessionId) {
              defaultMetrics.sessionsActive.inc(1, { sessionId });
            }

            // Time the handler execution
            const start = Date.now();
            try {
              const result = await handler(event, ctx);

              const duration = Date.now() - start;
              defaultMetrics.toolLatencyMs.observe(duration, { tool: toolName });

              if (result?.blocked) {
                defaultMetrics.toolCallsTotal.inc({ tool: toolName, status: 'blocked' });
                logger.warn('Tool call blocked', {
                  tool: toolName,
                  reason: result.reason,
                  duration,
                });
              } else {
                defaultMetrics.toolCallsTotal.inc({ tool: toolName, status: 'allowed' });
              }

              return result;
            } catch (err) {
              const duration = Date.now() - start;
              defaultMetrics.toolCallsTotal.inc({ tool: toolName, status: 'error' });
              defaultMetrics.errorsTotal.inc({ type: 'tool_call', tool: toolName });
              defaultMetrics.toolLatencyMs.observe(duration, { tool: toolName });

              logger.error('Tool call error', {
                tool: toolName,
                error: err.message,
                duration,
              });

              throw err;
            }
          };

          return originalOn(hookName, wrappedHandler);
        }

        if (hookName === 'after_tool_call') {
          const wrappedHandler = async (event, ctx) => {
            const toolName = event?.toolName ?? event?.name ?? 'unknown';

            try {
              const result = await handler(event, ctx);

              // Check for errors in the result
              const hasError = event?.error ?? event?.result?.error ?? false;
              if (hasError) {
                defaultMetrics.errorsTotal.inc({ type: 'tool_result', tool: toolName });
                logger.error('Tool returned error', {
                  tool: toolName,
                  error: typeof hasError === 'string' ? hasError : 'unknown',
                });
              }

              return result;
            } catch (err) {
              defaultMetrics.errorsTotal.inc({ type: 'after_tool_call', tool: toolName });
              logger.error('Error in after_tool_call handler', {
                tool: toolName,
                error: err.message,
              });
              throw err;
            }
          };

          return originalOn(hookName, wrappedHandler);
        }

        // Pass through for all other hooks
        return originalOn(hookName, handler);
      };

      // -----------------------------------------------------------------------
      // Register observability service
      // -----------------------------------------------------------------------
      if (typeof api.registerService === 'function') {
        api.registerService({
          id: `${plugin.id ?? 'harness-ranger'}-observability`,

          start() {
            logger.info('Observability service started');
          },

          /** Get structured logger */
          getLogger() {
            return logger;
          },

          /** Get metrics collector */
          getMetrics() {
            return metrics;
          },

          /** Get health checker */
          getHealth() {
            return health;
          },

          /** Run health checks */
          async checkHealth() {
            return health.runChecks();
          },

          /** Get metrics snapshot */
          getMetricsSnapshot() {
            return metrics.getMetrics();
          },

          /** Get Prometheus-formatted metrics */
          getPrometheusMetrics() {
            return metrics.toPrometheus();
          },

          /** Reset all metrics */
          resetMetrics() {
            metrics.reset();
          },
        });
      }

      // -----------------------------------------------------------------------
      // Call the original plugin register
      // -----------------------------------------------------------------------
      plugin.register(api);
    },
  };
}

// =============================================================================
// Type Definitions (JSDoc)
// =============================================================================

/**
 * @typedef {'healthy'|'degraded'|'unhealthy'} HealthStatus
 */

/**
 * @typedef {Object} HealthCheckResult
 * @property {HealthStatus} status - Check result status
 * @property {string} [message] - Human-readable description
 * @property {object} [metrics] - Optional additional metrics from the check
 */

/**
 * @callback HealthCheckFn
 * @returns {Promise<HealthCheckResult>}
 */

/**
 * @typedef {Object} HealthCheckAggregate
 * @property {HealthStatus} status - Overall health status
 * @property {string} timestamp - ISO 8601 timestamp
 * @property {number} duration - Total check duration in ms
 * @property {Array<{name: string, status: HealthStatus, message: string, duration: number}>} checks
 *   Individual check results
 */

/**
 * @typedef {Object} MetricSnapshot
 * @property {string} name - Metric name
 * @property {string} description - Human-readable description
 * @property {string} type - Metric type ('counter', 'gauge', 'histogram')
 * @property {number} [total] - Counter total (counters only)
 * @property {Array<{labels: object, value: number}>} [values] - Labeled values
 * @property {number[]} [buckets] - Bucket boundaries (histograms only)
 * @property {Array<{labels: object, sum: number, count: number, buckets: Array<{le: number|string, count: number}>}>} [histogramValues] - Histogram data
 */

/**
 * @typedef {Object} HealthCheckEntry
 * @property {HealthCheckFn} fn - The check function
 * @property {boolean} critical - Whether this check is critical
 * @property {number} timeout - Timeout in ms
 */
