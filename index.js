/**
 * HarnessRanger — OpenClaw Plugin
 *
 * Enhanced tool registry, session management, and permission context patterns.
 *
 * Implements the OpenClaw plugin API contract:
 *   - Exports a plugin definition object with `id`, `name`, `register(api)`
 *   - Hooks registered via `api.on()` / `api.registerHook()` inside `register()`
 *   - Config schema declared in openclaw.plugin.json (validated by AJV at load time)
 *
 * @see https://docs.openclaw.ai/help/plugins
 */

import { EnhancedToolRegistry } from './src/tool-registry.js';
import { PermissionContext } from './src/permission-context.js';
import { SessionManager } from './src/session-manager.js';
import { StreamingResponseHandler } from './src/streaming-responses.js';

/**
 * OpenClaw plugin definition.
 *
 * OpenClaw discovers this via `openclaw.extensions` in package.json,
 * then calls `register(api)` with the plugin runtime API.
 */
const harnessRangerPlugin = {
  id: 'harness-ranger',
  name: 'HarnessRanger',
  description:
    'Enhanced tool registry with semantic matching, permission-aware execution, ' +
    'token-aware session management, and structured streaming responses.',

  /**
   * Plugin registration entry point.
   *
   * Called by OpenClaw's plugin loader after manifest validation.
   * All hooks, tools, and services are registered here via the `api` object.
   *
   * @param {import('openclaw/plugin-sdk').OpenClawPluginApi} api
   */
  register(api) {
    // -----------------------------------------------------------------------
    // Read plugin config (validated against configSchema by OpenClaw before
    // this function runs — values here already have defaults applied).
    // -----------------------------------------------------------------------
    const pluginConfig = api.pluginConfig ?? {};

    const config = {
      maxContextTurns: pluginConfig.maxContextTurns ?? 12,
      maxBudgetTokens: pluginConfig.maxBudgetTokens ?? 4000,
      compactAfterTurns: pluginConfig.compactAfterTurns ?? 16,
      semanticMatchingThreshold: pluginConfig.semanticMatchingThreshold ?? 0.6,
    };

    // -----------------------------------------------------------------------
    // Instantiate subsystems
    // -----------------------------------------------------------------------
    const toolRegistry = new EnhancedToolRegistry(config);
    const permissionContext = new PermissionContext(config);
    const sessionManager = new SessionManager(config);
    const streamingHandler = new StreamingResponseHandler();

    api.logger.info(
      `[harness-ranger] Initialized (maxTurns=${config.maxContextTurns}, ` +
        `budget=${config.maxBudgetTokens}, compact=${config.compactAfterTurns}, ` +
        `threshold=${config.semanticMatchingThreshold})`,
    );

    // -----------------------------------------------------------------------
    // Register hooks via api.on() — the standard OpenClaw hook API.
    //
    // Hook names use the OpenClaw event bus naming convention (v2026.4+):
    //   "before_tool_call" / "after_tool_call"
    //
    // Note: prior to v2026.4, these were "before_tool_execution" /
    // "after_tool_execution". Updated in harness-ranger v0.3.2.
    // The hook handler receives (event, ctx) where event contains
    // tool-specific data.
    // -----------------------------------------------------------------------

    api.on('before_tool_call', async (event, ctx) => {
      const toolName = event?.toolName ?? event?.name;
      const params = event?.params ?? event?.input;

      if (!toolName) return; // No tool context — nothing to check

      try {
        // Build a lightweight user context from the OpenClaw ctx.
        // Internal sessions (heartbeat, cron, system) have no user context —
        // pass through without a permission check. OpenClaw's own auth layer
        // (dmPolicy, groupPolicy, allowFrom) already gates external access.
        const user = ctx?.user ?? ctx?.sender ?? null;
        if (!user) return; // Internal session — allow all tools

        // Permission check
        const permResult = permissionContext.canExecute(
          toolName,
          user,
          ctx?.resource ?? null,
        );

        if (!permResult.allowed) {
          api.logger.warn(
            `[harness-ranger] Tool blocked: ${toolName} — ${permResult.reason}`,
          );
          // Return a block signal if the hook contract supports it
          return {
            blocked: true,
            reason: permResult.reason,
            constraints: permResult.constraints,
          };
        }

        // Track tool call in session
        const sessionId = ctx?.sessionId ?? ctx?.threadId;
        if (sessionId) {
          try {
            sessionManager.recordToolCall(sessionId, toolName, params);
          } catch (err) {
            api.logger.warn(
              `[harness-ranger] Failed to record tool call: ${err.message}`,
            );
          }
        }
      } catch (err) {
        api.logger.warn(
          `[harness-ranger] Error in before_tool_execution: ${err.message}`,
        );
        // Never block execution due to internal errors
      }
    });

    api.on('after_tool_call', async (event, ctx) => {
      const toolName = event?.toolName ?? event?.name;
      const result = event?.result ?? event?.output;

      if (!toolName) return;

      try {
        const sessionId = ctx?.sessionId ?? ctx?.threadId;
        if (sessionId) {
          try {
            sessionManager.recordToolResult(sessionId, toolName, result);
          } catch (err) {
            api.logger.warn(
              `[harness-ranger] Failed to record tool result: ${err.message}`,
            );
          }
        }
      } catch (err) {
        api.logger.warn(
          `[harness-ranger] Error in after_tool_execution: ${err.message}`,
        );
      }
    });

    // -----------------------------------------------------------------------
    // Expose public API methods via the plugin service registry.
    //
    // Other plugins (or the gateway) can access these via:
    //   api.runtime.plugins.get('harness-ranger').findTools(query)
    // -----------------------------------------------------------------------
    api.registerService?.({
      id: 'harness-ranger',

      /** Required by OpenClaw plugin service lifecycle (v2026.4+) */
      start() {},

      /** Semantic tool search */
      findTools(query, context = {}) {
        return toolRegistry.findTools(query, context);
      },

      /** Get/create session with auto-compaction */
      async getSession(sessionId) {
        const session = sessionManager.getSession(sessionId);
        if (session && sessionManager.shouldCompact(sessionId)) {
          await sessionManager.compactSession(sessionId);
        }
        return session;
      },

      /** Register a custom tool */
      registerTool(name, handler, metadata) {
        return toolRegistry.registerTool(name, handler, metadata);
      },

      /** Stream response with structured events */
      streamResponse(generator, context = {}) {
        return streamingHandler.streamResponse(generator, context);
      },

      /** Plugin health/metrics */
      getStatus() {
        return {
          name: 'harness-ranger',
          version: '0.3.3',
          metrics: {
            registeredTools: toolRegistry.getToolCount(),
            activeSessions: sessionManager.getSessionCount(),
            permissionChecks: permissionContext.getCheckCount(),
          },
        };
      },
    });
  },
};

// =========================================================================
// Module exports — OpenClaw plugin loader accepts either:
//   1. A default export that is a plugin definition object
//   2. A default export that is a function (api) => void
//
// We use option 1 (object with `register`).
// =========================================================================
export default harnessRangerPlugin;
export { harnessRangerPlugin };
