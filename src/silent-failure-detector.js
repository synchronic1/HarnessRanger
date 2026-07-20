/**
 * Silent Failure Detector
 *
 * Detects and handles silent failures in tool execution.
 * Four detection modes:
 *   - EmptyResultDetector:  tools that return success but produce no meaningful output
 *   - ZeroToolCallDetector: "tools sent but zero tool_calls returned" — the worst failure mode
 *   - PhantomFieldDetector: extra/hallucinated fields in tool results
 *   - StaleResultDetector:  results identical to previous results (no-op loop)
 *
 * Pattern from AgentZero research on silent failure modes in LLM tool use.
 *
 * Integration points:
 *   - tool-registry.js:  beforeExecute() calls checkStaleResult()
 *   - index.js:          after_tool_call hook calls checkEmptyResult()
 *   - session-manager.js: records failure context alongside tool results
 */

/**
 * @typedef {Object} FailureReport
 * @property {boolean} isFailure - Whether a failure was detected
 * @property {'empty_result'|'zero_tool_calls'|'phantom_fields'|'stale_result'|null} failureType
 * @property {number} confidence - Confidence level (0-1)
 * @property {string} detail - Human-readable description of the failure
 * @property {string} suggestion - Recommended action to resolve the failure
 */

/**
 * @typedef {Object} DetectorConfig
 * @property {boolean} [enabled=true] - Whether this detector is active
 * @property {number} [confidenceThreshold=0.5] - Minimum confidence to report
 */

export class SilentFailureDetector {
  /**
   * @param {Object} config
   * @param {'warn'|'retry'|'loud-fail'|'inject-text'} [config.action='warn'] - Action on failure
   * @param {number} [config.maxRetries=2] - Max retries for retry action
   * @param {number} [config.staleResultWindow=5] - Number of previous results to keep for stale detection
   * @param {string} [config.injectTextTemplate] - Template for inject-text action
   * @param {string[]} [config.enabledDetectors] - Which detectors to enable
   */
  constructor(config = {}) {
    this.config = {
      action: config.action ?? 'warn',
      maxRetries: config.maxRetries ?? 2,
      staleResultWindow: config.staleResultWindow ?? 5,
      injectTextTemplate:
        config.injectTextTemplate ??
        'The previous tool call returned no results. Please try again with different parameters.',
      enabledDetectors:
        config.enabledDetectors ?? [
          'empty_result',
          'zero_tool_calls',
          'phantom_fields',
          'stale_result',
        ],
      ...config,
    };

    /** @type {Map<string, Array<{result: *, params: *, timestamp: number}>>} */
    this.resultHistory = new Map();

    /** @type {Map<string, Set<string>>} */
    this.toolSchemas = new Map();

    /** @type {{totalFailures: number, failuresByTool: Object<string, number>, failuresByType: Object<string, number>, totalChecks: number}} */
    this.metrics = {
      totalFailures: 0,
      failuresByTool: {},
      failuresByType: {
        empty_result: 0,
        zero_tool_calls: 0,
        phantom_fields: 0,
        stale_result: 0,
      },
      totalChecks: 0,
    };

    /** @type {Map<string, number>} */
    this.retryCounts = new Map();
    this._retryCountMaxSize = 10000;

    /** @type {Function|null} */
    this.executor = null;
  }

  setRuntime(runtime) {
    this.runtime = runtime;
  }

  /**
   * Set the executor function for retry action.
   * Called with (toolName, params) and must return the tool result.
   * @param {Function} executor - Async function (toolName, params) => result
   */
  setExecutor(executor) {
    this.executor = executor;
  }

  /**
   * Register a tool's output schema for phantom field detection.
   * @param {string} toolName
   * @param {string[]|Object} schema - Array of allowed field names, or a schema object
   */
  registerToolSchema(toolName, schema) {
    if (Array.isArray(schema)) {
      this.toolSchemas.set(toolName, new Set(schema));
    } else if (schema && typeof schema === 'object') {
      const fields = new Set(Object.keys(schema.properties || schema));
      this.toolSchemas.set(toolName, fields);
    }
  }

  // =========================================================================
  // Detector: Empty Result
  // =========================================================================

  /**
   * Detect tools that return success but produce no meaningful output.
   *
   * Checks for:
   *   - null / undefined
   *   - empty string
   *   - empty array
   *   - object with all null/empty values
   *   - { success: true, data: null } pattern
   *
   * @param {*} result - The tool execution result
   * @returns {FailureReport|null}
   */
  detectEmptyResult(result) {
    if (!this.config.enabledDetectors.includes('empty_result')) return null;

    // null / undefined
    if (result === null || result === undefined) {
      return {
        isFailure: true,
        failureType: 'empty_result',
        confidence: 0.95,
        detail: 'Tool returned null or undefined result',
        suggestion: 'Check tool implementation for missing return value',
      };
    }

    // Empty string
    if (typeof result === 'string' && result.trim().length === 0) {
      return {
        isFailure: true,
        failureType: 'empty_result',
        confidence: 0.9,
        detail: 'Tool returned empty string',
        suggestion: 'Verify tool produced output before returning',
      };
    }

    // Empty array
    if (Array.isArray(result) && result.length === 0) {
      return {
        isFailure: true,
        failureType: 'empty_result',
        confidence: 0.7,
        detail: 'Tool returned empty array — no items produced',
        suggestion: 'Check if the tool found any matching data',
      };
    }

    // Object with no meaningful data properties
    if (result && typeof result === 'object' && !Array.isArray(result)) {
      const keys = Object.keys(result);

      // Completely empty object
      if (keys.length === 0) {
        return {
          isFailure: true,
          failureType: 'empty_result',
          confidence: 0.85,
          detail: 'Tool returned empty object with no properties',
          suggestion: 'Check tool implementation for missing data population',
        };
      }

      // Object where all values are null/undefined/empty
      const meaningfulValues = keys.filter((k) => {
        const v = result[k];
        return (
          v !== null &&
          v !== undefined &&
          !(typeof v === 'string' && v.trim() === '') &&
          !(Array.isArray(v) && v.length === 0)
        );
      });

      if (meaningfulValues.length === 0) {
        return {
          isFailure: true,
          failureType: 'empty_result',
          confidence: 0.8,
          detail: `Tool returned object with ${keys.length} properties, all empty/null`,
          suggestion:
            'Check if tool parameters are correct and data source is accessible',
        };
      }

      // Check for common "success but no data" patterns
      const hasSuccessFlag =
        result.success === true ||
        result.status === 'ok' ||
        result.status === 'success';
      const hasDataField =
        'data' in result ||
        'result' in result ||
        'output' in result ||
        'value' in result;

      if (hasSuccessFlag && hasDataField) {
        const dataValue =
          result.data ?? result.result ?? result.output ?? result.value;
        if (
          dataValue === null ||
          dataValue === undefined ||
          (Array.isArray(dataValue) && dataValue.length === 0)
        ) {
          return {
            isFailure: true,
            failureType: 'empty_result',
            confidence: 0.75,
            detail: `Tool returned success=${true} but data field is empty`,
            suggestion: 'Verify the tool actually executed its operation',
          };
        }
      }
    }

    return null;
  }

  // =========================================================================
  // Detector: Zero Tool Calls
  // =========================================================================

  /**
   * Detect "tools sent but zero tool_calls returned" — the worst failure mode
   * from AgentZero research.
   *
   * @param {number} sentTools - Number of tools sent in the request
   * @param {Object} response - The LLM response
   * @returns {FailureReport|null}
   */
  detectZeroToolCalls(sentTools, response) {
    if (!this.config.enabledDetectors.includes('zero_tool_calls')) return null;

    if (!sentTools || sentTools <= 0) return null;
    if (!response) return null;

    const toolCalls =
      response.tool_calls ??
      response.toolCalls ??
      response.content?.filter?.((c) => c.type === 'tool_use') ??
      [];
    const toolCallCount = Array.isArray(toolCalls) ? toolCalls.length : 0;

    if (toolCallCount === 0) {
      // Check if response is a text-only refusal
      const textContent =
        response.content
          ?.filter?.((c) => c.type === 'text')
          ?.map?.((c) => c.text)
          ?.join(' ') ?? response.text ?? '';
      const isRefusal =
        /(i cannot|i can't|i'm not able|i am not able|cannot complete|unable to)/i.test(
          textContent,
        );

      return {
        isFailure: true,
        failureType: 'zero_tool_calls',
        confidence: isRefusal ? 0.6 : 0.9,
        detail: isRefusal
          ? `Model refused to use tools (${sentTools} available)`
          : `Model returned 0 tool calls despite ${sentTools} tools being sent`,
        suggestion: isRefusal
          ? 'Rephrase the request to avoid triggering refusal patterns'
          : 'Inject a text prompt instructing the model to use the available tools',
      };
    }

    return null;
  }

  // =========================================================================
  // Detector: Phantom Fields
  // =========================================================================

  /**
   * Detect extra/hallucinated fields in tool results that don't match the
   * tool's registered schema.
   *
   * @param {string} toolName - Name of the tool
   * @param {*} result - The tool execution result
   * @returns {FailureReport|null}
   */
  detectPhantomFields(toolName, result) {
    if (!this.config.enabledDetectors.includes('phantom_fields')) return null;

    const schema = this.toolSchemas.get(toolName);
    if (!schema) return null; // No schema registered — can't detect

    if (!result || typeof result !== 'object' || Array.isArray(result)) {
      return null;
    }

    const resultKeys = new Set(Object.keys(result));
    const phantomFields = [];

    for (const key of resultKeys) {
      if (!schema.has(key)) {
        phantomFields.push(key);
      }
    }

    if (phantomFields.length > 0) {
      const totalKeys = resultKeys.size;
      const phantomRatio = phantomFields.length / totalKeys;

      return {
        isFailure: true,
        failureType: 'phantom_fields',
        confidence: Math.min(0.5 + phantomRatio * 0.4, 0.95),
        detail: `Result contains ${phantomFields.length}/${totalKeys} fields not in tool schema: ${phantomFields.join(', ')}`,
        suggestion:
          'Verify the tool output format matches its registered schema',
      };
    }

    return null;
  }

  // =========================================================================
  // Detector: Stale Result
  // =========================================================================

  /**
   * Detect results that are identical to previous results (no-op loop).
   *
   * @param {string} toolName - Name of the tool
   * @param {*} result - The tool execution result
   * @param {Object} [params] - The tool parameters (for context)
   * @returns {FailureReport|null}
   */
  detectStaleResult(toolName, result, params) {
    if (!this.config.enabledDetectors.includes('stale_result')) return null;

    if (!this.resultHistory.has(toolName)) {
      this.resultHistory.set(toolName, []);
    }

    const history = this.resultHistory.get(toolName);

    // Check against previous results
    for (const entry of history) {
      if (this.deepEqual(entry.result, result)) {
        const stalenessCount = history.filter((e) =>
          this.deepEqual(e.result, result),
        ).length;

        return {
          isFailure: true,
          failureType: 'stale_result',
          confidence: Math.min(0.5 + stalenessCount * 0.15, 0.95),
          detail: `Result identical to previous result (seen ${stalenessCount + 1}x in last ${history.length} calls)`,
          suggestion:
            'Tool may be in a no-op loop — consider varying parameters or checking state',
        };
      }
    }

    return null;
  }

  /**
   * Record a result for stale detection history.
   *
   * @param {string} toolName
   * @param {*} result
   * @param {Object} [params]
   */
  recordResult(toolName, result, params) {
    if (!this.resultHistory.has(toolName)) {
      this.resultHistory.set(toolName, []);
    }

    const history = this.resultHistory.get(toolName);
    history.push({
      result: this.deepClone(result),
      params,
      timestamp: Date.now(),
    });

    // Trim history to window size
    if (history.length > this.config.staleResultWindow) {
      history.shift();
    }
  }

  // =========================================================================
  // Main Classification
  // =========================================================================

  /**
   * Classify a tool execution result for silent failures.
   *
   * Runs all enabled detectors and returns the highest-confidence failure
   * report, or a no-failure report if nothing was detected.
   *
   * @param {string} toolName - Name of the tool
   * @param {Object} request - The request context { params, sentTools, toolCount }
   * @param {Object} response - The response/result
   * @returns {FailureReport}
   */
  classifyFailure(toolName, request, response) {
    this.metrics.totalChecks++;

    const result = response?.result ?? response;
    const sentTools = request?.sentTools ?? request?.toolCount ?? 0;

    // Run all enabled detectors
    const detectors = [
      { check: () => this.detectEmptyResult(result), type: 'empty_result' },
      {
        check: () => this.detectZeroToolCalls(sentTools, response),
        type: 'zero_tool_calls',
      },
      {
        check: () => this.detectPhantomFields(toolName, result),
        type: 'phantom_fields',
      },
      {
        check: () => this.detectStaleResult(toolName, result, request?.params),
        type: 'stale_result',
      },
    ];

    let bestReport = null;

    for (const { check, type } of detectors) {
      try {
        const report = check();
        if (report && report.isFailure) {
          if (!bestReport || report.confidence > bestReport.confidence) {
            bestReport = report;
          }
        }
      } catch (err) {
        // Detector error — skip silently
      }
    }

    if (bestReport) {
      this.recordFailure(toolName, bestReport.failureType);
    }

    return (
      bestReport ?? {
        isFailure: false,
        failureType: null,
        confidence: 0,
        detail: 'No silent failure detected',
        suggestion: '',
      }
    );
  }

  // =========================================================================
  // Action Handling
  // =========================================================================

  /**
   * Handle a detected failure according to the configured action.
   *
   * Actions:
   *   'warn'        — log warning, continue (default)
   *   'retry'       — retry the tool call with same params (up to maxRetries)
   *   'loud-fail'   — throw an error visible to the user
   *   'inject-text' — return injectText for zero_tool_calls; warn otherwise
   *
   * @param {string} toolName
   * @param {FailureReport} report
   * @param {Object} [request] - Original request context { params }
   * @returns {Promise<{handled: boolean, action: string, result?: *, error?: string, injectText?: string}>}
   */
  async handleFailure(toolName, report, request = {}) {
    if (!report || !report.isFailure) {
      return { handled: false, action: 'none' };
    }

    const action = this.config.action;

    switch (action) {
      case 'warn':
        console.warn(
          `[harness-ranger] Silent failure detected: ${report.failureType} ` +
            `(confidence: ${report.confidence}) for tool '${toolName}': ${report.detail}`,
        );
        return { handled: true, action: 'warn' };

      case 'retry': {
        const retryKey = `${toolName}:${JSON.stringify(request?.params ?? {})}`;
        const currentRetries = this.retryCounts.get(retryKey) ?? 0;

        if (currentRetries < this.config.maxRetries && this.executor) {
          this.retryCounts.set(retryKey, currentRetries + 1);
          // Evict oldest entries if retryCounts grows too large
          if (this.retryCounts.size > this._retryCountMaxSize) {
            const oldest = this.retryCounts.keys().next().value;
            if (oldest) this.retryCounts.delete(oldest);
          }
          console.warn(
            `[harness-ranger] Retrying tool '${toolName}' (attempt ${currentRetries + 1}/${this.config.maxRetries})`,
          );
          try {
            const retryResult = await this.executor(toolName, request?.params);
            return { handled: true, action: 'retry', result: retryResult };
          } catch (err) {
            console.error(
              `[harness-ranger] Retry failed for '${toolName}': ${err.message}`,
            );
            return { handled: true, action: 'retry', error: err.message };
          }
        }

        console.warn(
          `[harness-ranger] Max retries (${this.config.maxRetries}) reached for '${toolName}'`,
        );
        return {
          handled: true,
          action: 'retry',
          error: 'max_retries_reached',
        };
      }

      case 'loud-fail':
        throw new Error(
          `[harness-ranger] Silent failure detected for tool '${toolName}': ` +
            `${report.failureType} — ${report.detail}`,
        );

      case 'inject-text':
        if (report.failureType === 'zero_tool_calls') {
          return {
            handled: true,
            action: 'inject-text',
            injectText: this.config.injectTextTemplate,
          };
        }
        // For non-zero_tool_calls, fall through to warn
        console.warn(
          `[harness-ranger] inject-text action only supported for zero_tool_calls; ` +
            `falling back to warn for '${toolName}': ${report.detail}`,
        );
        return { handled: true, action: 'warn' };

      default:
        console.warn(
          `[harness-ranger] Unknown action '${action}' for silent failure on '${toolName}'`,
        );
        return { handled: false, action: 'unknown' };
    }
  }

  // =========================================================================
  // Integration Methods
  // =========================================================================

  /**
   * Check for stale results before tool execution.
   *
   * Intended to be called from tool-registry.js's beforeExecute().
   * Returns null if no staleness detected, or an object with the stale
   * result if the last two results for this tool are identical.
   *
   * @param {string} toolName
   * @param {Object} params
   * @returns {{isStale: boolean, previousResult: *, detail: string}|null}
   */
  checkStaleResult(toolName, params) {
    const history = this.resultHistory.get(toolName);
    if (!history || history.length < 2) return null;

    const last = history[history.length - 1];
    const secondLast = history[history.length - 2];
    if (last && secondLast && this.deepEqual(last.result, secondLast.result)) {
      return {
        isStale: true,
        previousResult: last.result,
        detail: `Last 2 results for '${toolName}' are identical — possible no-op loop`,
      };
    }

    return null;
  }

  /**
   * Check for empty results after tool execution.
   *
   * Intended to be called from index.js's after_tool_call hook.
   *
   * @param {string} toolName
   * @param {*} result
   * @returns {FailureReport|null}
   */
  checkEmptyResult(toolName, result) {
    const report = this.detectEmptyResult(result);
    if (report) {
      this.recordFailure(toolName, 'empty_result');
    }
    return report;
  }

  // =========================================================================
  // Metrics
  // =========================================================================

  /**
   * Record a failure in metrics.
   * @param {string} toolName
   * @param {string} failureType
   */
  recordFailure(toolName, failureType) {
    this.metrics.totalFailures++;

    if (!this.metrics.failuresByTool[toolName]) {
      this.metrics.failuresByTool[toolName] = 0;
    }
    this.metrics.failuresByTool[toolName]++;

    if (this.metrics.failuresByType[failureType] !== undefined) {
      this.metrics.failuresByType[failureType]++;
    }
  }

  /**
   * Get failure metrics.
   * @returns {{totalFailures: number, failuresByTool: Object<string, number>, failuresByType: Object<string, number>, totalChecks: number}}
   */
  getMetrics() {
    return {
      totalFailures: this.metrics.totalFailures,
      failuresByTool: { ...this.metrics.failuresByTool },
      failuresByType: { ...this.metrics.failuresByType },
      totalChecks: this.metrics.totalChecks,
    };
  }

  /**
   * Reset all metrics.
   */
  resetMetrics() {
    this.metrics = {
      totalFailures: 0,
      failuresByTool: {},
      failuresByType: {
        empty_result: 0,
        zero_tool_calls: 0,
        phantom_fields: 0,
        stale_result: 0,
      },
      totalChecks: 0,
    };
  }

  /**
   * Reset result history for a specific tool.
   * @param {string} toolName
   */
  resetToolHistory(toolName) {
    this.resultHistory.delete(toolName);
  }

  /**
   * Reset all result history.
   */
  resetAllHistory() {
    this.resultHistory.clear();
  }

  // =========================================================================
  // Utilities
  // =========================================================================

  /**
   * Deep equality check (handles plain objects, arrays, primitives).
   * @param {*} a
   * @param {*} b
   * @returns {boolean}
   */
  deepEqual(a, b) {
    if (a === b) return true;
    if (a === null || b === null || a === undefined || b === undefined) {
      return a === b;
    }
    if (typeof a !== typeof b) return false;

    if (Array.isArray(a) && Array.isArray(b)) {
      if (a.length !== b.length) return false;
      return a.every((val, i) => this.deepEqual(val, b[i]));
    }

    if (typeof a === 'object' && typeof b === 'object') {
      const keysA = Object.keys(a);
      const keysB = Object.keys(b);
      if (keysA.length !== keysB.length) return false;
      return keysA.every((key) => key in b && this.deepEqual(a[key], b[key]));
    }

    return a === b;
  }

  /**
   * Deep clone a value (handles plain objects, arrays, primitives).
   * @param {*} value
   * @returns {*}
   */
  deepClone(value) {
    if (value === null || value === undefined) return value;
    if (typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map((v) => this.deepClone(v));

    const cloned = {};
    for (const key of Object.keys(value)) {
      cloned[key] = this.deepClone(value[key]);
    }
    return cloned;
  }
}
