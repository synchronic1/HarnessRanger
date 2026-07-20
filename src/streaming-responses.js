/**
 * Streaming Response Handler
 *
 * Structured streaming pipeline from Claude Code patterns
 */

/**
 * Estimate token count from a chunk of text or object.
 * Rough estimation: ~1 token per 4 characters.
 * @param {string|object} chunk - Text or object to estimate tokens for
 * @returns {number} Estimated token count
 */
export function estimateTokens(chunk) {
  let text = '';

  if (typeof chunk === 'string') {
    text = chunk;
  } else if (typeof chunk === 'object' && chunk !== null) {
    text = JSON.stringify(chunk);
  }

  return Math.ceil(text.length / 4);
}

export class StreamingResponseHandler {
  constructor(config = {}) {
    this.config = config;
  }

  /**
   * Stream response with structured events
   * Yields: message_start → command_match → tool_match → message_delta → message_stop
   */
  async *streamResponse(generator, context = {}) {
    const startTime = Date.now();

    yield {
      type: 'message_start',
      timestamp: startTime,
      sessionId: context.sessionId,
      requestId: context.requestId
    };

    let commandMatches = [];
    let toolMatches = [];
    let totalTokens = 0;

    try {
      for await (const chunk of generator) {
        // Parse chunk for commands/tools if applicable
        if (typeof chunk === 'object') {
          if (chunk.type === 'command_match') {
            commandMatches.push(chunk);
            yield {
              type: 'command_match',
              ...chunk,
              timestamp: Date.now()
            };
          } else if (chunk.type === 'tool_match') {
            toolMatches.push(chunk);
            yield {
              type: 'tool_match',
              ...chunk,
              timestamp: Date.now()
            };
          } else {
            // Non-command/tool object chunks — skip content accumulation
          }
        } else {
          // String chunks — no accumulation needed
        }

        // Yield delta with token estimation
        const tokenCount = this.estimateTokens(chunk);
        totalTokens += tokenCount;

        yield {
          type: 'message_delta',
          content: chunk,
          tokenCount,
          cumulativeTokens: totalTokens,
          timestamp: Date.now()
        };
      }

      yield {
        type: 'message_stop',
        timestamp: Date.now(),
        duration: Date.now() - startTime,
        totalTokens,
        commandMatches: commandMatches.length,
        toolMatches: toolMatches.length,
        metadata: {
          sessionId: context.sessionId,
          requestId: context.requestId
        }
      };
    } catch (error) {
      yield {
        type: 'message_error',
        error: error.message,
        timestamp: Date.now(),
        duration: Date.now() - startTime
      };
    }
  }

  /**
   * Stream tool execution with structured events
   */
  async *streamToolExecution(toolName, params, executor, context = {}) {
    yield {
      type: 'tool_start',
      toolName,
      params,
      timestamp: Date.now()
    };

    try {
      const result = await executor(toolName, params);

      // If executor returns an async iterable, stream it
      if (result && typeof result[Symbol.asyncIterator] === 'function') {
        for await (const chunk of result) {
          yield {
            type: 'tool_delta',
            content: chunk,
            timestamp: Date.now()
          };
        }
      } else {
        yield {
          type: 'tool_delta',
          content: result,
          timestamp: Date.now()
        };
      }

      yield {
        type: 'tool_complete',
        toolName,
        timestamp: Date.now(),
        success: true
      };
    } catch (error) {
      yield {
        type: 'tool_error',
        toolName,
        error: error.message,
        timestamp: Date.now(),
        success: false
      };
    }
  }

  /**
   * Stream permission checks
   */
  async *streamPermissionCheck(toolName, context, permissionChecker) {
    yield {
      type: 'permission_check_start',
      toolName,
      timestamp: Date.now()
    };

    try {
      const result = await permissionChecker(toolName, context);

      yield {
        type: 'permission_check_result',
        toolName,
        allowed: result.allowed,
        reason: result.reason,
        timestamp: Date.now()
      };

      if (!result.allowed) {
        yield {
          type: 'permission_denied',
          toolName,
          reason: result.reason,
          constraints: result.constraints,
          timestamp: Date.now()
        };
      }
    } catch (error) {
      yield {
        type: 'permission_check_error',
        toolName,
        error: error.message,
        timestamp: Date.now()
      };
    }
  }

  /**
   * Batch stream response chunks
   * Useful for reducing message overhead
   */
  async *batchStream(generator, batchSize = 10) {
    let batch = [];

    for await (const chunk of generator) {
      batch.push(chunk);

      if (batch.length >= batchSize) {
        yield {
          type: 'batch',
          chunks: batch,
          count: batch.length,
          timestamp: Date.now()
        };
        batch = [];
      }
    }

    // Flush remaining
    if (batch.length > 0) {
      yield {
        type: 'batch',
        chunks: batch,
        count: batch.length,
        timestamp: Date.now()
      };
    }
  }

  /**
   * Transform stream with middleware
   */
  async *transformStream(generator, middleware = []) {
    for await (const chunk of generator) {
      let transformed = chunk;

      for (const transform of middleware) {
        transformed = await transform(transformed);
      }

      yield transformed;
    }
  }

  /**
   * Token estimation for a chunk (delegates to standalone function)
   */
  estimateTokens(chunk) {
    return estimateTokens(chunk);
  }

  /**
   * Create a simple response logger
   */
  createLogger() {
    return {
      onStart: (context) => console.log(`[${context.requestId}] Start`),
      onDelta: (chunk) => console.log(`[Delta] ${chunk.length || '?'} bytes`),
      onStop: (context) => console.log(`[${context.requestId}] Complete (${context.totalTokens} tokens)`),
      onError: (error) => console.error(`[Error] ${error.message}`)
    };
  }
}
