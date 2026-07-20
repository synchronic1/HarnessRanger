/**
 * Protocol Adapter
 *
 * Normalizes multiple tool-calling response formats (OpenAI, Anthropic, Ollama,
 * text-based TOOL_CALL: prefix, XML <tool> tags, JSON-in-markdown code blocks)
 * into a canonical internal shape.
 *
 * Pattern from Claude Code porting workspace
 *
 * @module protocol-adapter
 */

// =============================================================================
// JSDoc Type Definitions
// =============================================================================

/**
 * A tool call in the canonical internal shape.
 *
 * @typedef {Object} CanonicalToolCall
 * @property {string}  toolName   - The name of the tool to invoke
 * @property {Object}  toolArgs   - Arguments to pass to the tool (parsed object)
 * @property {string}  source     - Format name that produced this call
 *                                 (e.g. 'openai', 'anthropic', 'ollama',
 *                                  'text-tool-call', 'xml-tool', 'json-markdown')
 * @property {number}  confidence - Detection confidence in range [0, 1]
 */

/**
 * Report of a silent-failure condition.
 *
 * @typedef {Object} SilentFailureReport
 * @property {boolean} silentFailure - True if tools were sent but none returned
 * @property {string}  detail        - Human-readable explanation
 */

/**
 * Result of a normalizeResponse() call.
 *
 * @typedef {Object} NormalizeResult
 * @property {CanonicalToolCall[]} calls         - Extracted tool calls (may be empty)
 * @property {SilentFailureReport} silentFailure - Silent-failure analysis
 */

/**
 * A registered normalizer entry.
 *
 * @typedef {Object} NormalizerEntry
 * @property {function(any): number}           detector   - Scores a response 0-1
 * @property {function(any): CanonicalToolCall[]|null} normalizer - Extracts tool calls,
 *                                                           or null if unhandled
 */

// =============================================================================
// Format Detectors
// =============================================================================

/**
 * Detect OpenAI tool_calls format.
 *
 * Expected shape:
 *   { choices: [{ message: { tool_calls: [{ id, function: { name, arguments } }] } }] }
 *
 * @param {any} response - Raw LLM response
 * @returns {number} Confidence score 0-1
 */
function detectOpenAI(response) {
  if (!response || typeof response !== 'object') return 0;
  const choices = response.choices;
  if (!Array.isArray(choices) || choices.length === 0) return 0;
  const message = choices[0]?.message;
  if (!message) return 0;
  const toolCalls = message.tool_calls;
  if (!Array.isArray(toolCalls) || toolCalls.length === 0) return 0;
  // Verify at least one entry has the expected function structure
  const valid = toolCalls.some(
    tc => tc?.function?.name && typeof tc.function.name === 'string',
  );
  return valid ? 1.0 : 0.3;
}

/**
 * Detect Anthropic tool_use format.
 *
 * Expected shape:
 *   { content: [{ type: "tool_use", name: string, input: object }] }
 *
 * @param {any} response - Raw LLM response
 * @returns {number} Confidence score 0-1
 */
function detectAnthropic(response) {
  if (!response || typeof response !== 'object') return 0;
  const content = response.content;
  if (!Array.isArray(content) || content.length === 0) return 0;
  const valid = content.some(
    item => item?.type === 'tool_use' && item?.name && typeof item.name === 'string',
  );
  return valid ? 1.0 : 0;
}

/**
 * Detect Ollama tool_calls format.
 *
 * Expected shape:
 *   { message: { tool_calls: [{ function: { name: string, arguments: object|string } }] } }
 *
 * @param {any} response - Raw LLM response
 * @returns {number} Confidence score 0-1
 */
function detectOllama(response) {
  if (!response || typeof response !== 'object') return 0;
  const message = response.message;
  if (!message) return 0;
  const toolCalls = message.tool_calls;
  if (!Array.isArray(toolCalls) || toolCalls.length === 0) return 0;
  const valid = toolCalls.some(
    tc => tc?.function?.name && typeof tc.function.name === 'string',
  );
  return valid ? 1.0 : 0.3;
}

/**
 * Detect text-based TOOL_CALL: prefix format.
 *
 * Expected shape:
 *   "TOOL_CALL: { \"toolName\": \"...\", \"toolArgs\": { ... } }"
 *
 * @param {any} response - Raw LLM response (string)
 * @returns {number} Confidence score 0-1
 */
function detectTextToolCall(response) {
  if (typeof response !== 'string') return 0;
  const trimmed = response.trim();
  if (!trimmed.startsWith('TOOL_CALL:')) return 0;
  const jsonPart = trimmed.slice('TOOL_CALL:'.length).trim();
  try {
    const parsed = JSON.parse(jsonPart);
    const items = Array.isArray(parsed) ? parsed : [parsed];
    const hasToolName = items.some(i => i?.toolName || i?.name);
    return hasToolName ? 1.0 : 0.5;
  } catch {
    return 0.3;
  }
}

/**
 * Detect XML <tool> tag format.
 *
 * Expected shape:
 *   <tool><name>toolName</name><args>{ ... }</args></tool>
 *
 * @param {any} response - Raw LLM response (string)
 * @returns {number} Confidence score 0-1
 */
function detectXmlTool(response) {
  if (typeof response !== 'string') return 0;
  const hasToolTag = /<tool[^>]*>[\s\S]*?<\/tool>/i.test(response);
  if (!hasToolTag) return 0;
  const hasNameTag = /<name>[\s\S]*?<\/name>/i.test(response);
  return hasNameTag ? 1.0 : 0.3;
}

/**
 * Detect JSON-in-markdown code block format.
 *
 * Expected shape:
 *   ```json
 *   { "toolName": "...", "toolArgs": { ... } }
 *   ```
 *
 * @param {any} response - Raw LLM response (string)
 * @returns {number} Confidence score 0-1
 */
function detectJsonMarkdown(response) {
  if (typeof response !== 'string') return 0;
  const jsonBlockRegex = /```(?:json)?\s*\n?([\s\S]*?)```/g;
  let match;
  while ((match = jsonBlockRegex.exec(response)) !== null) {
    const content = match[1].trim();
    try {
      const parsed = JSON.parse(content);
      const items = Array.isArray(parsed) ? parsed : [parsed];
      if (items.some(item => item?.toolName || item?.name)) return 0.8;
    } catch {
      // Not valid JSON in this block — keep looking
    }
  }
  return 0;
}

// =============================================================================
// Normalizers
// =============================================================================

/**
 * Normalize an OpenAI-format response into canonical tool calls.
 *
 * @param {any} response - Raw LLM response
 * @returns {CanonicalToolCall[]|null} Array of calls, or null if unhandled
 */
function normalizeOpenAI(response) {
  const choices = response?.choices;
  if (!Array.isArray(choices) || choices.length === 0) return null;
  const message = choices[0]?.message;
  if (!message) return null;
  const toolCalls = message.tool_calls;
  if (!Array.isArray(toolCalls)) return null;

  const calls = [];
  for (const tc of toolCalls) {
    if (!tc?.function?.name) continue;

    let args = {};
    const rawArgs = tc.function.arguments;
    if (typeof rawArgs === 'string' && rawArgs.trim()) {
      try {
        args = JSON.parse(rawArgs);
      } catch {
        args = { _raw: rawArgs };
      }
    } else if (rawArgs && typeof rawArgs === 'object') {
      args = rawArgs;
    }

    calls.push({
      toolName: tc.function.name,
      toolArgs: args,
      source: 'openai',
      confidence: 1.0,
    });
  }

  return calls;
}

/**
 * Normalize an Anthropic-format response into canonical tool calls.
 *
 * @param {any} response - Raw LLM response
 * @returns {CanonicalToolCall[]|null} Array of calls, or null if unhandled
 */
function normalizeAnthropic(response) {
  const content = response?.content;
  if (!Array.isArray(content)) return null;

  const calls = [];
  for (const item of content) {
    if (item?.type !== 'tool_use' || !item?.name) continue;

    calls.push({
      toolName: item.name,
      toolArgs: item.input && typeof item.input === 'object' ? item.input : {},
      source: 'anthropic',
      confidence: 1.0,
    });
  }

  return calls;
}

/**
 * Normalize an Ollama-format response into canonical tool calls.
 *
 * @param {any} response - Raw LLM response
 * @returns {CanonicalToolCall[]|null} Array of calls, or null if unhandled
 */
function normalizeOllama(response) {
  const message = response?.message;
  if (!message) return null;
  const toolCalls = message.tool_calls;
  if (!Array.isArray(toolCalls)) return null;

  const calls = [];
  for (const tc of toolCalls) {
    if (!tc?.function?.name) continue;

    let args = {};
    const rawArgs = tc.function.arguments;
    if (rawArgs && typeof rawArgs === 'object') {
      args = rawArgs;
    } else if (typeof rawArgs === 'string' && rawArgs.trim()) {
      try {
        args = JSON.parse(rawArgs);
      } catch {
        args = { _raw: rawArgs };
      }
    }

    calls.push({
      toolName: tc.function.name,
      toolArgs: args,
      source: 'ollama',
      confidence: 1.0,
    });
  }

  return calls;
}

/**
 * Normalize a text-based TOOL_CALL: prefix response into canonical tool calls.
 *
 * @param {any} response - Raw LLM response (string)
 * @returns {CanonicalToolCall[]|null} Array of calls, or null if unhandled
 */
function normalizeTextToolCall(response) {
  if (typeof response !== 'string') return null;
  const trimmed = response.trim();
  if (!trimmed.startsWith('TOOL_CALL:')) return null;

  const jsonPart = trimmed.slice('TOOL_CALL:'.length).trim();
  let parsed;
  try {
    parsed = JSON.parse(jsonPart);
  } catch {
    return null;
  }

  const items = Array.isArray(parsed) ? parsed : [parsed];
  const calls = [];
  for (const item of items) {
    const toolName = item?.toolName || item?.name;
    if (!toolName) continue;

    calls.push({
      toolName,
      toolArgs: item.toolArgs || item.arguments || item.args || item.input || {},
      source: 'text-tool-call',
      confidence: 1.0,
    });
  }

  return calls;
}

/**
 * Normalize an XML <tool> tag response into canonical tool calls.
 *
 * Supports:
 *   <tool><name>...</name><args>...</args></tool>
 *   <tool><name>...</name><arguments>...</arguments></tool>
 *   <tool><name>...</name><input>...</input></tool>
 *   <tool><name>...</name><params>...</params></tool>
 *
 * @param {any} response - Raw LLM response (string)
 * @returns {CanonicalToolCall[]|null} Array of calls, or null if unhandled
 */
function normalizeXmlTool(response) {
  if (typeof response !== 'string') return null;
  const toolRegex = /<tool[^>]*>([\s\S]*?)<\/tool>/gi;
  const calls = [];
  let match;

  while ((match = toolRegex.exec(response)) !== null) {
    const body = match[1];
    const nameMatch = body.match(/<name>([\s\S]*?)<\/name>/i);
    if (!nameMatch) continue;

    const toolName = nameMatch[1].trim();
    if (!toolName) continue;

    // Try multiple possible argument tag names in priority order
    const argsTagMatch = body.match(
      /<(?:args|arguments|input|params|parameters)>([\s\S]*?)<\/(?:args|arguments|input|params|parameters)>/i,
    );

    let toolArgs = {};
    if (argsTagMatch) {
      const argsText = argsTagMatch[1].trim();
      // First try JSON parse
      try {
        toolArgs = JSON.parse(argsText);
      } catch {
        // Fall back to key="value" or key='value' pair parsing
        const kvPattern = /(\w+)\s*=\s*"([^"]*)"|(\w+)\s*=\s*'([^']*)'/g;
        let kvMatch;
        let hasKv = false;
        while ((kvMatch = kvPattern.exec(argsText)) !== null) {
          hasKv = true;
          const key = kvMatch[1] || kvMatch[3];
          const value = kvMatch[2] || kvMatch[4];
          toolArgs[key] = value;
        }
        if (!hasKv) {
          toolArgs = { _raw: argsText };
        }
      }
    }

    calls.push({
      toolName,
      toolArgs,
      source: 'xml-tool',
      confidence: 1.0,
    });
  }

  return calls.length > 0 ? calls : null;
}

/**
 * Normalize a JSON-in-markdown code block response into canonical tool calls.
 *
 * @param {any} response - Raw LLM response (string)
 * @returns {CanonicalToolCall[]|null} Array of calls, or null if unhandled
 */
function normalizeJsonMarkdown(response) {
  if (typeof response !== 'string') return null;
  const jsonBlockRegex = /```(?:json)?\s*\n?([\s\S]*?)```/g;
  const calls = [];
  let match;

  while ((match = jsonBlockRegex.exec(response)) !== null) {
    const content = match[1].trim();
    let parsed;
    try {
      parsed = JSON.parse(content);
    } catch {
      continue;
    }

    const items = Array.isArray(parsed) ? parsed : [parsed];
    for (const item of items) {
      const toolName = item?.toolName || item?.name;
      if (!toolName) continue;

      calls.push({
        toolName,
        toolArgs: item.toolArgs || item.arguments || item.args || item.input || {},
        source: 'json-markdown',
        confidence: 0.8,
      });
    }
  }

  return calls.length > 0 ? calls : null;
}

// =============================================================================
// ProtocolAdapter Class
// =============================================================================

export class ProtocolAdapter {
  /**
   * @param {Object} [config] - Configuration options
   * @param {number} [config.silentFailureThreshold=0] - Minimum confidence to
   *   consider a format match when checking for silent failure
   */
  constructor(config = {}) {
    this.config = {
      silentFailureThreshold: 0,
      ...config,
    };

    /** @type {Map<string, NormalizerEntry>} */
    this.normalizers = new Map();

    this._registerDefaults();
  }

  /**
   * Register the six built-in normalizers in specificity order.
   *
   * Structured API response formats (OpenAI, Anthropic, Ollama) are registered
   * first because their shape is unambiguous. Text-based formats follow in
   * decreasing specificity: TOOL_CALL: prefix (explicit protocol marker), then
   * XML <tool> tags (structured markup), then JSON-in-markdown (most ambiguous).
   *
   * @private
   */
  _registerDefaults() {
    // Structured API formats — highest specificity
    this.registerNormalizer('openai', detectOpenAI, normalizeOpenAI);
    this.registerNormalizer('anthropic', detectAnthropic, normalizeAnthropic);
    this.registerNormalizer('ollama', detectOllama, normalizeOllama);

    // Text-based formats — lower specificity
    this.registerNormalizer('text-tool-call', detectTextToolCall, normalizeTextToolCall);
    this.registerNormalizer('xml-tool', detectXmlTool, normalizeXmlTool);
    this.registerNormalizer('json-markdown', detectJsonMarkdown, normalizeJsonMarkdown);
  }

  /**
   * Register a custom normalizer.
   *
   * Normalizers are tried in registration order during normalizeResponse().
   * Register more specific formats first so they take priority.
   *
   * @param {string}   name      - Unique format name (used as `source` in output)
   * @param {function(any): number} detector   - Scores a response 0-1.
   *   Should return 0 when the format clearly does not match.
   * @param {function(any): CanonicalToolCall[]|null} normalizer - Extracts tool calls
   *   from a response. Must return null when the input cannot be handled
   *   (not an error — the chain will try the next normalizer).
   * @throws {Error} If detector or normalizer is not a function
   */
  registerNormalizer(name, detector, normalizer) {
    if (typeof detector !== 'function') {
      throw new Error(
        `ProtocolAdapter.registerNormalizer: detector for '${name}' must be a function`,
      );
    }
    if (typeof normalizer !== 'function') {
      throw new Error(
        `ProtocolAdapter.registerNormalizer: normalizer for '${name}' must be a function`,
      );
    }
    this.normalizers.set(name, { detector, normalizer });
  }

  /**
   * Detect which protocol format a response uses, with confidence scoring.
   *
   * Runs all registered detectors against the response and returns the
   * best-matching format along with the full score table.
   *
   * @param {any} response - Raw response from an LLM
   * @returns {{ format: string|null, confidence: number, scores: Object<string, number> }}
   *   - `format`: the best-matching format name, or null if no detector matched
   *   - `confidence`: the score of the best match (0 if none)
   *   - `scores`: map of every format name to its score
   */
  detectFormat(response) {
    /** @type {Object<string, number>} */
    const scores = {};
    let bestFormat = null;
    let bestScore = 0;

    for (const [name, entry] of this.normalizers) {
      try {
        const score = entry.detector(response);
        scores[name] = score;
        if (score > bestScore) {
          bestScore = score;
          bestFormat = name;
        }
      } catch {
        // Detector threw — treat as no match
        scores[name] = 0;
      }
    }

    return {
      format: bestScore > 0 ? bestFormat : null,
      confidence: bestScore,
      scores,
    };
  }

  /**
   * Detect silent failure: tools were included in the request but the response
   * contains zero tool calls and no meaningful content.
   *
   * A "silent failure" means the model was given tools but produced neither
   * tool calls nor a text response — suggesting a protocol-level issue rather
   * than the model choosing not to use tools.
   *
   * @param {any}       response  - Raw response from an LLM
   * @param {Object[]} [sentTools] - Array of tool definitions that were sent
   *   in the request (each should at least have a `name` or `function.name`)
   * @returns {SilentFailureReport}
   */
  detectSilentFailure(response, sentTools) {
    // No tools were sent — nothing to fail silently about
    if (!Array.isArray(sentTools) || sentTools.length === 0) {
      return {
        silentFailure: false,
        detail: 'No tools were sent in the request',
      };
    }

    // Response has a detectable format — but verify the normalizer
    // actually extracts tool calls, not just that a detector scored >0.
    const detection = this.detectFormat(response);
    if (detection.format !== null) {
      // Run the normalizer to verify actual tool call extraction
      const normalized = this.normalizeResponse(response, sentTools);
      const hasToolCalls = Array.isArray(normalized) && normalized.length > 0;

      if (hasToolCalls) {
        return {
          silentFailure: false,
          detail: `Format detected: ${detection.format} (confidence: ${detection.confidence.toFixed(2)}), ${normalized.length} tool call(s) extracted`,
        };
      }

      // Format was detected but normalizer extracted zero calls —
      // this is the exact failure mode we exist to catch (malformed
      // TOOL_CALL: JSON, <tool> without <name>, tool_calls missing
      // function.name, etc.)
      return {
        silentFailure: true,
        detail: `Format detected as '${detection.format}' (confidence: ${detection.confidence.toFixed(2)}) but normalizer extracted zero tool calls — malformed tool syntax`,
      };
    }

    // Response is a non-empty string — model chose text over tools
    if (typeof response === 'string' && response.trim().length > 0) {
      const preview = response.trim().slice(0, 120);
      return {
        silentFailure: false,
        detail: `Model responded with text instead of tool calls: "${preview}${response.trim().length > 120 ? '...' : ''}"`,
      };
    }

    // Response is an object with content but no tool calls
    if (response && typeof response === 'object') {
      const contentText =
        response.content ||
        response.message?.content ||
        response.choices?.[0]?.message?.content;

      if (contentText && typeof contentText === 'string' && contentText.trim().length > 0) {
        return {
          silentFailure: false,
          detail: 'Response has text content but no tool calls — model chose not to use tools',
        };
      }

      // Object has no content and no tool calls — possible silent failure
      return {
        silentFailure: true,
        detail: `Sent ${sentTools.length} tool(s) but response contains neither tool calls nor text content`,
      };
    }

    // Response is empty, null, or unrecognized type
    return {
      silentFailure: true,
      detail: `Sent ${sentTools.length} tool(s) but response is empty or unrecognized (type: ${typeof response})`,
    };
  }

  /**
   * Normalize a response into canonical tool calls.
   *
   * Handles both single responses and arrays of responses (batch mode).
   * Runs the normalizer chain in registration order (most specific first)
   * and returns the first successful result.
   *
   * Never throws on unrecognized formats — returns an empty calls array
   * with a silent-failure report instead.
   *
   * @param {any}       response  - Raw response from an LLM (object, string,
   *   or array of either for batch processing)
   * @param {Object[]} [sentTools] - Tools that were sent in the request
   *   (used for silent-failure detection when no format matches)
   * @returns {NormalizeResult}
   */
  normalizeResponse(response, sentTools) {
    // -----------------------------------------------------------------------
    // Handle null / undefined
    // -----------------------------------------------------------------------
    if (response == null) {
      return {
        calls: [],
        silentFailure: this.detectSilentFailure(response, sentTools),
      };
    }

    // -----------------------------------------------------------------------
    // Handle array of responses (batch mode)
    // -----------------------------------------------------------------------
    if (Array.isArray(response)) {
      const allCalls = [];
      for (const item of response) {
        const result = this.normalizeResponse(item, sentTools);
        allCalls.push(...result.calls);
      }

      return {
        calls: allCalls,
        silentFailure:
          allCalls.length === 0
            ? this.detectSilentFailure(response, sentTools)
            : {
                silentFailure: false,
                detail: `${allCalls.length} tool call(s) extracted from ${response.length} response(s)`,
              },
      };
    }

    // -----------------------------------------------------------------------
    // Run the normalizer chain in registration order
    // -----------------------------------------------------------------------
    for (const [name, entry] of this.normalizers) {
      try {
        // Quick detector check first — skip if clearly not a match
        const score = entry.detector(response);
        if (score <= 0) continue;

        // Try the normalizer — null means "can't handle, try next"
        const calls = entry.normalizer(response);
        if (calls === null) continue;

        if (Array.isArray(calls) && calls.length > 0) {
          return {
            calls,
            silentFailure: {
              silentFailure: false,
              detail: `Format: ${name}, ${calls.length} call(s) extracted (confidence: ${score.toFixed(2)})`,
            },
          };
        }
      } catch {
        // Normalizer threw — skip to next format
        continue;
      }
    }

    // -----------------------------------------------------------------------
    // No normalizer matched — return empty with silent-failure analysis
    // -----------------------------------------------------------------------
    return {
      calls: [],
      silentFailure: this.detectSilentFailure(response, sentTools),
    };
  }
}
