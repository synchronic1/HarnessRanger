/**
 * Enhanced Harness Plugin for OpenClaw
 * 
 * Implements patterns from Claude Code porting workspace:
 * - Enhanced tool registry with semantic matching
 * - Permission-aware tool execution
 * - Token-aware session management
 * - Structured streaming responses
 */

import { EnhancedToolRegistry } from './src/tool-registry.js';
import { PermissionContext } from './src/permission-context.js';
import { SessionManager } from './src/session-manager.js';
import { StreamingResponseHandler } from './src/streaming-responses.js';

class EnhancedHarnessPlugin {
  constructor(config = {}) {
    this.config = {
      maxContextTurns: config.maxContextTurns ?? 12,
      maxBudgetTokens: config.maxBudgetTokens ?? 4000,
      compactAfterTurns: config.compactAfterTurns ?? 16,
      semanticMatchingThreshold: config.semanticMatchingThreshold ?? 0.6,
      ...config
    };

    this.toolRegistry = new EnhancedToolRegistry(this.config);
    this.permissionContext = new PermissionContext(this.config);
    this.sessionManager = new SessionManager(this.config);
    this.streamingHandler = new StreamingResponseHandler();
  }

  /**
   * Initialize plugin with OpenClaw runtime context
   */
  async initialize(runtime) {
    this.runtime = runtime;
    this.toolRegistry.setRuntime(runtime);
    this.permissionContext.setRuntime(runtime);
    this.sessionManager.setRuntime(runtime);
    
    console.log('✅ Enhanced Harness Plugin initialized');
    return true;
  }

  /**
   * Hook: Pre-tool execution
   * Applies permission checks and tool routing
   */
  async beforeToolExecution(toolName, params, context) {
    try {
      // Validate context
      if (!context || typeof context !== 'object') {
        return {
          allowed: false,
          blocked: true,
          reason: 'Invalid execution context provided',
          constraints: {}
        };
      }

      // Check permissions
      const permissionResult = this.permissionContext.canExecute(
        toolName,
        context.user,
        context.resource
      );

      if (!permissionResult.allowed) {
        return {
          allowed: false,
          blocked: true,
          reason: permissionResult.reason,
          constraints: permissionResult.constraints
        };
      }

      // Track in session
      if (context.sessionId) {
        try {
          this.sessionManager.recordToolCall(context.sessionId, toolName, params);
        } catch (error) {
          console.warn(`Failed to record tool call: ${error.message}`);
          // Don't block execution if recording fails
        }
      }

      return { allowed: true, blocked: false };
    } catch (error) {
      console.error(`Error in beforeToolExecution hook: ${error.message}`);
      return {
        allowed: false,
        blocked: true,
        reason: 'Internal error during permission check',
        constraints: {}
      };
    }
  }

  /**
   * Hook: Post-tool execution
   * Updates session state and usage tracking
   */
  async afterToolExecution(toolName, result, context) {
    try {
      // Validate context
      if (!context || typeof context !== 'object') {
        console.warn('Invalid context in afterToolExecution hook');
        return result;
      }

      if (context.sessionId) {
        try {
          this.sessionManager.recordToolResult(context.sessionId, toolName, result);
        } catch (error) {
          console.warn(`Failed to record tool result: ${error.message}`);
          // Don't fail tool execution if recording fails
        }
      }

      return result;
    } catch (error) {
      console.error(`Error in afterToolExecution hook: ${error.message}`);
      return result;
    }
  }

  /**
   * Find tools matching a query using semantic matching
   */
  findTools(query, context = {}) {
    return this.toolRegistry.findTools(query, context);
  }

  /**
   * Get session with automatic compaction if needed
   */
  async getSession(sessionId) {
    const session = this.sessionManager.getSession(sessionId);
    
    if (session && this.sessionManager.shouldCompact(sessionId)) {
      await this.sessionManager.compactSession(sessionId);
    }

    return session;
  }

  /**
   * Stream response with structured events
   */
  async *streamResponse(generator, context = {}) {
    yield { type: 'response_start', timestamp: Date.now() };
    
    for await (const chunk of generator) {
      yield { 
        type: 'response_delta', 
        content: chunk,
        tokenCount: this.estimateTokens(chunk)
      };
    }

    yield { type: 'response_stop', timestamp: Date.now() };
  }

  /**
   * Register a custom tool with metadata
   * @param {string} name - Tool name (must be non-empty string)
   * @param {function} handler - Tool execution handler (must be callable)
   * @param {object} metadata - Optional tool metadata
   * @throws {Error} - If parameters are invalid
   */
  registerTool(name, handler, metadata) {
    // Validate inputs
    if (typeof name !== 'string' || name.length === 0) {
      throw new Error('Tool name must be a non-empty string');
    }

    if (typeof handler !== 'function') {
      throw new Error('Tool handler must be a callable function');
    }

    if (metadata && typeof metadata !== 'object') {
      throw new Error('Tool metadata must be an object');
    }

    return this.toolRegistry.registerTool(name, handler, metadata);
  }

  /**
   * Token estimation utility
   */
  estimateTokens(text) {
    // Rough estimation: ~1 token per 4 characters
    return Math.ceil(text.length / 4);
  }

  /**
   * Get plugin status and metrics
   */
  getStatus() {
    return {
      name: 'enhanced-harness',
      version: '0.1.0',
      initialized: !!this.runtime,
      metrics: {
        registeredTools: this.toolRegistry.getToolCount(),
        activeSessions: this.sessionManager.getSessionCount(),
        permissionChecks: this.permissionContext.getCheckCount()
      }
    };
  }
}

// Export as both default (for 'new EnhancedHarnessPlugin()') and factory (for 'EnhancedHarnessPlugin()')
let pluginInstance = null;

// Factory function wrapper to handle OpenClaw's instantiation
const createPlugin = (options = {}) => {
  if (pluginInstance) {
    return pluginInstance;
  }
  pluginInstance = new EnhancedHarnessPlugin(options);
  return pluginInstance;
};

// Support both:
// 1. Direct import: import Plugin from '...'; new Plugin()
// 2. Factory call: Plugin() as function
export default EnhancedHarnessPlugin;
export { EnhancedHarnessPlugin, createPlugin };

// Fallback: if called as function instead of with 'new'
if (typeof module !== 'undefined' && module.exports) {
  module.exports = createPlugin;
  module.exports.default = EnhancedHarnessPlugin;
  module.exports.EnhancedHarnessPlugin = EnhancedHarnessPlugin;
}
