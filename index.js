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
    // Check permissions
    const permissionResult = this.permissionContext.canExecute(
      toolName,
      context.user,
      context.resource
    );

    if (!permissionResult.allowed) {
      return {
        blocked: true,
        reason: permissionResult.reason,
        constraints: permissionResult.constraints
      };
    }

    // Track in session
    if (context.sessionId) {
      this.sessionManager.recordToolCall(context.sessionId, toolName, params);
    }

    return { allowed: true };
  }

  /**
   * Hook: Post-tool execution
   * Updates session state and usage tracking
   */
  async afterToolExecution(toolName, result, context) {
    if (context.sessionId) {
      this.sessionManager.recordToolResult(context.sessionId, toolName, result);
    }
    return result;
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
   */
  registerTool(name, handler, metadata) {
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

export default EnhancedHarnessPlugin;
