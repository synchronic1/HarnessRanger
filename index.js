/**
 * HarnessRanger — OpenClaw Plugin
 *
 * A production-ready agent harness implementing advanced patterns from
 * Claude Code, Grok Build (xAI), and Fable 5 prompt architecture:
 *
 * Core:
 *   - Enhanced Tool Registry with semantic matching & tool-call validation
 *   - Permission-Aware Execution with rate limiting & admin bypass
 *   - Token-Aware Session Management with speculative compaction
 *   - Structured Streaming Responses with event pipeline
 *
 * Protocol:
 *   - Protocol Adapter Layer (normalizes OpenAI/Anthropic/Ollama/XML/text formats)
 *   - Silent-Failure Detection (empty results, zero tool_calls, phantom fields)
 *
 * Prompt:
 *   - Prompt Section Manager (independently editable, versioned prompt sections)
 *   - Runtime Injection Layer (classifier-triggered reminders)
 *   - Formatting Policy Engine (typed output formatting contracts)
 *   - Negative Example Registry (concrete anti-patterns with corrections)
 *   - Anti-Engagement Clause, Citation Rules, Injection Defense
 *
 * Safety:
 *   - OS-Level Command Safety (three-tier: sandbox, parser, network kill switch)
 *   - Doom-Loop Detection (thinking channel monitoring, max 2 resamples)
 *   - Subagent Manager (depth-1 cap, worktree isolation)
 *
 * Reliability:
 *   - Speculative Context Compaction (background summarization before gate fires)
 *   - Fallback Ladder (write-through cache, retry with backoff, circuit breaker)
 *   - Session Eviction Policy (LRU eviction, TTL-based cleanup)
 *
 * Meta:
 *   - Unknown Unknowns Framework (blindspot pass, reverse interview, deviations log)
 *   - Edge Case Postmortem Log (incident-driven prompt updates)
 *   - Prompt Budget Analyzer (tool-schema vs personality ratio reporting)
 *   - Observability Infrastructure (structured logging, metrics, health checks)
 *   - Lifecycle Management (start/stop/health for all components)
 *
 * @see https://docs.openclaw.ai/help/plugins
 */

import { EnhancedToolRegistry } from './src/tool-registry.js';
import { PermissionContext } from './src/permission-context.js';
import { SessionManager } from './src/session-manager.js';
import { StreamingResponseHandler } from './src/streaming-responses.js';
import { ProtocolAdapter } from './src/protocol-adapter.js';
import { PromptSectionManager } from './src/prompt-section-manager.js';
import { FormattingPolicy } from './src/formatting-policy.js';
import { SilentFailureDetector } from './src/silent-failure-detector.js';
import { RuntimeInjector } from './src/runtime-injector.js';
import { FallbackLadder } from './src/fallback-ladder.js';
import { CommandSafety } from './src/command-safety.js';
import { InjectionDefense } from './src/injection-defense.js';
import { CitationRules } from './src/citation-rules.js';
import { NegativeExampleRegistry } from './src/negative-examples.js';
import { AntiEngagement } from './src/anti-engagement.js';
import { DoomLoopDetector } from './src/doom-loop-detector.js';
import { SubagentManager } from './src/subagent-manager.js';
import { IncidentLog } from './src/incident-log.js';
import { PromptBudgetAnalyzer } from './src/prompt-budget.js';
import { UnknownUnknownsFramework } from './src/unknown-unknowns.js';
import { SemanticMatcher, LocalEmbeddingProvider, integrateWithToolRegistry } from './src/embedding-matcher.js';
import { Logger, MetricsCollector, HealthChecker } from './src/observability.js';
import { LifecycleManager } from './src/lifecycle.js';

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
    'Production-ready agent harness: protocol adapter, prompt section manager, ' +
    'speculative compaction, formatting policy, silent-failure detection, ' +
    'runtime injection, command safety, doom-loop detection, subagent manager, ' +
    'observability, and lifecycle management.',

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
      sessionDir: pluginConfig.sessionDir ?? '.openclaw/sessions',
      maxSessions: pluginConfig.maxSessions ?? 1000,
      sessionTTL: pluginConfig.sessionTTL ?? 86400000,
      rateLimit: pluginConfig.rateLimit ?? { enabled: true, defaultMaxRequests: 60, defaultWindowMs: 60000 },
      commandSafety: pluginConfig.commandSafety ?? { blockedCommands: ['rm', 'mv', 'cp', 'chmod', 'chown', 'dd', 'mkfs', 'shutdown', 'reboot'] },
      subagent: pluginConfig.subagent ?? { maxSubagents: 8, worktreeIsolation: false },
    };

    // -----------------------------------------------------------------------
    // Instantiate all subsystems
    // -----------------------------------------------------------------------

    // Core (existing)
    const toolRegistry = new EnhancedToolRegistry(config);
    const permissionContext = new PermissionContext(config);
    const sessionManager = new SessionManager(config);
    const streamingHandler = new StreamingResponseHandler();

    // Protocol
    const protocolAdapter = new ProtocolAdapter();
    const silentFailureDetector = new SilentFailureDetector();

    // Prompt
    const promptSectionManager = new PromptSectionManager({ sectionDir: config.sessionDir + '/prompt-sections' });
    const formattingPolicy = new FormattingPolicy();
    const runtimeInjector = new RuntimeInjector();
    const injectionDefense = new InjectionDefense();
    const citationRules = new CitationRules();
    const negativeExamples = new NegativeExampleRegistry();
    const antiEngagement = new AntiEngagement();

    // Safety
    const commandSafety = new CommandSafety(config.commandSafety);
    const doomLoopDetector = new DoomLoopDetector();
    const subagentManager = new SubagentManager(config.subagent);

    // Reliability
    const fallbackLadder = new FallbackLadder();

    // Meta
    const incidentLog = new IncidentLog();
    const promptBudgetAnalyzer = new PromptBudgetAnalyzer();
    const unknownUnknowns = new UnknownUnknownsFramework();
    const embeddingMatcher = new SemanticMatcher(new LocalEmbeddingProvider(64));
    const logger = new Logger({ module: 'harness-ranger' });
    const metricsCollector = new MetricsCollector();
    const healthChecker = new HealthChecker();
    const lifecycleManager = new LifecycleManager();

    // Integrate embedding matcher with tool registry
    integrateWithToolRegistry(toolRegistry, { matcher: embeddingMatcher, threshold: config.semanticMatchingThreshold });

    api.logger.info(
      `[harness-ranger] Initialized v0.4.0 ` +
      `(maxTurns=${config.maxContextTurns}, budget=${config.maxBudgetTokens}, ` +
      `compact=${config.compactAfterTurns}, threshold=${config.semanticMatchingThreshold}, ` +
      `maxSessions=${config.maxSessions})`,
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

        // Schema validation check (after permission, before execution)
        const validationResult = toolRegistry.beforeExecute(toolName, params);

        if (!validationResult.allowed) {
          const errorSummary = validationResult.errors.join('; ');
          api.logger.warn(
            `[harness-ranger] Tool validation failed: ${toolName} — ${errorSummary}`,
          );
          return {
            blocked: true,
            reason: `Parameter validation failed for tool '${toolName}': ${errorSummary}`,
            constraints: { validationErrors: validationResult.errors },
          };
        }

        // Log any warnings from validation (e.g. stripped unknown fields)
        if (validationResult.warnings.length > 0) {
          for (const warning of validationResult.warnings) {
            api.logger.warn(`[harness-ranger] ${warning}`);
          }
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

      // --- Core ---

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

      // --- Protocol ---

      /** Normalize tool calls from any protocol format */
      normalizeToolCalls(response, sentTools) {
        return protocolAdapter.normalizeResponse(response, sentTools);
      },

      /** Detect silent failures in tool execution */
      detectSilentFailure(toolName, request, response) {
        return silentFailureDetector.classifyFailure(toolName, request, response);
      },

      // --- Prompt ---

      /** Get the prompt section manager */
      getPromptSectionManager() {
        return promptSectionManager;
      },

      /** Get the formatting policy engine */
      getFormattingPolicy() {
        return formattingPolicy;
      },

      /** Get the runtime injector */
      getRuntimeInjector() {
        return runtimeInjector;
      },

      /** Compose system prompt with all sections and runtime injections */
      async composeSystemPrompt(basePrompt, sessionContext = {}) {
        let prompt = promptSectionManager.compose(basePrompt);
        const injection = runtimeInjector.inject(prompt, sessionContext);
        return injection;
      },

      // --- Safety ---

      /** Check command safety */
      checkCommand(command, options) {
        return commandSafety.checkCommand(command, options);
      },

      /** Get the doom-loop detector */
      getDoomLoopDetector() {
        return doomLoopDetector;
      },

      /** Spawn a subagent */
      spawnSubagent(subagentConfig) {
        return subagentManager.spawn(subagentConfig);
      },

      // --- Meta ---

      /** Get plugin health/metrics */
      getStatus() {
        return {
          name: 'harness-ranger',
          version: '0.4.0',
          metrics: {
            registeredTools: toolRegistry.getToolCount(),
            activeSessions: sessionManager.getSessionCount(),
            permissionChecks: permissionContext.getCheckCount(),
            compactionCount: sessionManager.metrics ? Array.from(sessionManager.metrics.values()).reduce((sum, m) => sum + (m.compactionCount || 0), 0) : 0,
            activeSubagents: subagentManager.listActive().length,
            totalFailures: silentFailureDetector.getMetrics ? silentFailureDetector.getMetrics().totalFailures : 0,
          },
        };
      },

      /** Get the lifecycle manager */
      getLifecycleManager() {
        return lifecycleManager;
      },

      /** Get the observability logger */
      getLogger() {
        return logger;
      },

      /** Get the metrics collector */
      getMetricsCollector() {
        return metricsCollector;
      },

      /** Get the health checker */
      getHealthChecker() {
        return healthChecker;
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
