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
import { Logger, MetricsCollector, HealthChecker, createDefaultMetrics } from './src/observability.js';
import { HeurChainBridge } from './src/heurchain-bridge.js';
import { HeurChainCloudBridge } from './src/heurchain-cloud-bridge.js';
import { HeurChainMemoryProvider } from './src/heurchain-memory-provider.js';
import { LifecycleManager, createToolRegistryAdapter, createPermissionContextAdapter, createSessionManagerAdapter, createStreamingResponseHandlerAdapter } from './src/lifecycle.js';
import { EvolutionManager, collector, searchTemporalEvidence, selectMultiEvidence, triageEvaluationResults } from './self-improvement/src/index.js';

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
      ...pluginConfig,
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
      selfImprovement: pluginConfig.selfImprovement ?? {
        enabled: false,
        mode: 'observe',
        storeDir: '.openclaw/evolution',
        retentionDays: 30,
        canaryPercent: 10,
        artifactAllowlist: ['prompt_section:*', 'tool_description:*', 'skill:*'],
        thresholds: {
          minHoldoutTasks: 50,
          minCanaryTasks: 100,
          minOfflineImprovement: 0.05,
          minConfidenceLowerBound: 0,
          canaryNonInferiorityMargin: -0.02,
          maxOperationalRegression: 0.10,
          minCrossJudgeAgreement: 0.75,
          maxDisputedTaskRate: 0.20
        },
        judge: {
          enabled: false,
          backend: 'local-cpu',
          mode: 'screening',
          profile: 'qwen3-4b-q4-k-m',
          endpoint: 'http://127.0.0.1:8081/v1',
          timeoutMs: 30000,
          maxContextTokens: 4096,
          maxParallel: 1,
          requireIndependentConfirmation: true
        }
      },
      heurchain: {
        enabled: pluginConfig.heurchain?.enabled ?? false,
        transport: pluginConfig.heurchain?.transport ?? 'local-broker',
        brokerUrl: pluginConfig.heurchain?.brokerUrl ?? 'http://192.168.1.203:3012',
        agentName: pluginConfig.heurchain?.agentName ?? 'openclaw',
        enableLegacyTools: pluginConfig.heurchain?.enableLegacyTools ?? false,
        apiKey: pluginConfig.heurchain?.apiKey ?? null,
        tenant: pluginConfig.heurchain?.tenant ?? null,
        timeoutMs: pluginConfig.heurchain?.timeoutMs ?? 4000,
        maxSpillChars: pluginConfig.heurchain?.maxSpillChars ?? 200000,
        cloud: {
          baseUrl: pluginConfig.heurchain?.cloud?.baseUrl ?? 'https://api.heurchain.com',
          apiKey: pluginConfig.heurchain?.cloud?.apiKey ?? null,
          tenant: pluginConfig.heurchain?.cloud?.tenant ?? null
        },
        memory: {
          enabled: pluginConfig.heurchain?.memory?.enabled ?? false,
          captureCompaction: pluginConfig.heurchain?.memory?.captureCompaction ?? true,
          captureIncidents: pluginConfig.heurchain?.memory?.captureIncidents ?? true,
          recallMode: pluginConfig.heurchain?.memory?.recallMode ?? 'explicit',
          maxRecordChars: pluginConfig.heurchain?.memory?.maxRecordChars ?? 4000,
          maxRecallResults: pluginConfig.heurchain?.memory?.maxRecallResults ?? 5,
          maxRecallChars: pluginConfig.heurchain?.memory?.maxRecallChars ?? 1000
        }
      }
    };

    // -----------------------------------------------------------------------
    // Instantiate all subsystems
    // -----------------------------------------------------------------------

    // HeurChain bridge (constructed first: SessionManager's onCompact
    // callback spills evicted context to it). Disabled by default; all
    // methods no-op when disabled.
    const heurchainBridge = config.heurchain.transport === 'cloud-api'
      ? new HeurChainCloudBridge({
        enabled: config.heurchain.enabled,
        ...config.heurchain.cloud,
        agentName: config.heurchain.agentName,
        timeoutMs: config.heurchain.timeoutMs
      })
      : new HeurChainBridge(config.heurchain);
    const heurchainMemory = new HeurChainMemoryProvider({
      bridge: heurchainBridge,
      config: config.heurchain.memory
    });

    // Core (existing)
    const toolRegistry = new EnhancedToolRegistry(config);
    const permissionContext = new PermissionContext(config);
    const metricsCollector = new MetricsCollector();
    const defaultMetrics = createDefaultMetrics(metricsCollector);
    const sessionManager = new SessionManager({
      ...config,
      onCompact: (info) => {
        defaultMetrics.compactionTotal.inc({ level: String(info.level) });
        collector.emit('token_compaction', {
          sessionId: info.sessionId,
          trigger: 'session_manager',
          level: info.level,
          messagesKept: info.messagesKept
        });
        return heurchainMemory.captureCompaction(info);
      }
    });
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
    // FallbackLadder is a utility object (writeThroughCache, retryWithBackoff,
    // CircuitBreaker, ...), not a class — `new` here crashed registration.
    const fallbackLadder = FallbackLadder;

    // Meta
    const incidentLog = new IncidentLog();
    const promptBudgetAnalyzer = new PromptBudgetAnalyzer();
    const unknownUnknowns = new UnknownUnknownsFramework();
    const embeddingMatcher = new SemanticMatcher(new LocalEmbeddingProvider({ dimensions: 64 }));
    const logger = new Logger({ module: 'harness-ranger' });
    const healthChecker = new HealthChecker();
    const lifecycleManager = new LifecycleManager();
    const toolCallStartedAt = new Map();
    const evolutionManager = new EvolutionManager({
      ...config.selfImprovement,
      host: 'openclaw'
    });

    // Integrate embedding matcher with tool registry
    integrateWithToolRegistry(toolRegistry, { matcher: embeddingMatcher, threshold: config.semanticMatchingThreshold });

    // -------------------------------------------------------------------
    // Wire prompt modules into PromptSectionManager at startup.
    // Each module's toPromptSection() output becomes an independently
    // editable, versioned section in the composed system prompt.
    // setSection(name, section) is async (persists to disk) — install in
    // the background and surface failures through the plugin logger.
    // -------------------------------------------------------------------
    // The five modules do not share a toPromptSection() contract:
    // formatting-policy/anti-engagement return full section objects,
    // citation-rules a partial object, injection-defense/negative-examples
    // a raw markdown string. Normalize all shapes to a valid section here.
    const toSection = (raw, fallbackName, order) => {
      if (typeof raw === 'string') {
        return { name: fallbackName, content: raw, enabled: true, order };
      }
      return { enabled: true, order, ...raw, name: raw.name ?? fallbackName };
    };
    const promptModuleSections = [
      toSection(formattingPolicy.toPromptSection(), 'formatting_policy', 2),
      toSection(antiEngagement.toPromptSection(), 'anti_engagement', 3),
      toSection(citationRules.toPromptSection(), 'citation_rules', 4),
      toSection(injectionDefense.toPromptSection(), 'injection_defense', 5),
      toSection(negativeExamples.toPromptSection(), 'negative_examples', 6),
      {
        name: 'context_preservation',
        version: '1.0.0',
        enabled: true,
        order: 7,
        tags: ['context', 'compaction', 'reliability'],
        description: 'Preserve answer-bearing structured and temporal context',
        content: 'When summarizing or compacting context, preserve the answer-bearing content of tables, lists, schedules, rosters, code blocks, tool results, decisions, dates, durations, quantities, and state changes. Keep row-to-value mappings explicit instead of replacing them with a meta-summary. Resolve relative dates only when the session timestamp provides a reliable anchor; otherwise mark the date as ambiguous. Retain the final version of a revised assignment and note superseded values when they remain relevant.'
      }
    ];
    Promise.all(
      promptModuleSections.map((sec) => promptSectionManager.setSection(sec.name, sec))
    ).catch((err) => {
      api.logger.warn(`[harness-ranger] Failed to install prompt sections: ${err.message}`);
    });

    // -------------------------------------------------------------------
    // Register lifecycle adapters so start/stop/health flows through
    // all core components.
    // -------------------------------------------------------------------
    lifecycleManager.register(createToolRegistryAdapter(toolRegistry));
    lifecycleManager.register(createPermissionContextAdapter(permissionContext));
    lifecycleManager.register(createSessionManagerAdapter(sessionManager));
    lifecycleManager.register(createStreamingResponseHandlerAdapter(streamingHandler));

    // -------------------------------------------------------------------
    // Wire observability: seed default metrics on the exposed collector
    // (incremented from the hooks below) and register health checks
    // against the live subsystems, so getMetrics()/runChecks() return
    // real data.
    // -------------------------------------------------------------------
    function nativeToolCallId(event) {
      return event?.toolCallId ?? event?.toolUseId ?? event?.callId;
    }

    function toolCallMetricKey(event, ctx, toolName) {
      const nativeCallId = nativeToolCallId(event);
      if (nativeCallId) return `native:${nativeCallId}`;
      const sessionId = ctx?.sessionId ?? ctx?.threadId ?? 'unknown';
      return `fallback:${sessionId}:${toolName}`;
    }

    function rememberToolCallStart(event, ctx, toolName) {
      const key = toolCallMetricKey(event, ctx, toolName);
      toolCallStartedAt.set(key, Date.now());
      if (toolCallStartedAt.size > 10000) {
        toolCallStartedAt.delete(toolCallStartedAt.keys().next().value);
      }
      return key;
    }

    function observedToolDurationMs(event, ctx, toolName) {
      const reported = Number(event?.durationMs ?? event?.duration);
      if (Number.isFinite(reported) && reported >= 0) return reported;
      const key = toolCallMetricKey(event, ctx, toolName);
      const startedAt = toolCallStartedAt.get(key);
      toolCallStartedAt.delete(key);
      return startedAt == null ? null : Math.max(0, Date.now() - startedAt);
    }

    function forgetToolCallStart(event, ctx, toolName) {
      toolCallStartedAt.delete(toolCallMetricKey(event, ctx, toolName));
    }

    healthChecker.registerCheck('tool-registry', async () => {
      const count = toolRegistry.getToolCount();
      if (count === 0) {
        return { status: 'degraded', message: 'No tools registered' };
      }
      return { status: 'healthy', message: `${count} tools registered` };
    });
    healthChecker.registerCheck('sessions', async () => {
      return { status: 'healthy', message: `${sessionManager.getSessionCount()} active sessions` };
    });
    healthChecker.registerCheck('subagents', async () => {
      const active = subagentManager.listActive().length;
      return { status: 'healthy', message: `${active} active subagents` };
    });
    healthChecker.registerCheck('heurchain', async () => {
      if (!heurchainBridge.isEnabled()) {
        return { status: 'healthy', message: 'HeurChain bridge disabled' };
      }
      const health = await heurchainBridge.health();
      if (!health) {
        return { status: 'degraded', message: `Broker unreachable: ${heurchainBridge.metrics.lastError ?? 'unknown'}` };
      }
      return { status: 'healthy', message: `Broker ok (${heurchainBridge.metrics.stores} stores, ${heurchainBridge.metrics.storeFailures} failures)` };
    });

    // -------------------------------------------------------------------
    // When the bridge is enabled, expose broker memory as first-class,
    // semantically discoverable tools for agents without an MCP surface.
    // -------------------------------------------------------------------
    if (heurchainBridge.isEnabled() && heurchainBridge.transport !== 'cloud-api' && config.heurchain.enableLegacyTools) {
      toolRegistry.registerTool(
        'heurchain_store',
        async (params) => heurchainBridge.agentStore({
          key: params.key,
          content: params.content,
          tags: params.tags ?? [],
          sessionId: params.sessionId ?? null,
          persist: params.persist ?? true
        }),
        {
          name: 'heurchain_store',
          description: 'Persist a durable memory (fact, decision, finding, procedure) to the HeurChain memory broker so it survives context compaction and session restarts',
          category: 'memory',
          paramsSchema: {
            type: 'object',
            properties: {
              key: { type: 'string', required: true, minLength: 1, maxLength: 256 },
              content: { type: 'string', required: true, minLength: 1, maxLength: 200000 },
              tags: { type: 'array', items: { type: 'string' }, maxItems: 16 },
              sessionId: { type: 'string', maxLength: 160 },
              persist: { type: 'boolean' }
            }
          }
        }
      );
      toolRegistry.registerTool(
        'heurchain_search',
        async (params) => heurchainBridge.search(params.query, { limit: params.limit ?? 5 }),
        {
          name: 'heurchain_search',
          description: 'Search the HeurChain memory broker for previously stored memories, session spills, incidents, and knowledge across all agents',
          category: 'memory',
          paramsSchema: {
            type: 'object',
            properties: {
              query: { type: 'string', required: true, minLength: 1, maxLength: 2000 },
              limit: { type: 'number', minimum: 1, maximum: 20 }
            }
          }
        }
      );
    }

    if (heurchainMemory.isEnabled()) {
      toolRegistry.registerTool(
        'heurchain_remember',
        async (params) => heurchainMemory.remember({
          kind: params.kind,
          text: params.text,
          tags: params.tags,
          sessionId: params.sessionId,
          source: 'agent_tool'
        }),
        {
          name: 'heurchain_remember',
          description: 'Store a typed, redacted durable memory. Use only for verified facts, decisions, procedures, or session episodes.',
          category: 'memory',
          paramsSchema: {
            type: 'object',
            properties: {
              kind: { type: 'string', required: true, enum: ['fact', 'procedure', 'episode'] },
              text: { type: 'string', required: true, minLength: 1, maxLength: 4000 },
              tags: { type: 'array', items: { type: 'string' }, maxItems: 16 },
              sessionId: { type: 'string', maxLength: 160 }
            }
          }
        }
      );
      toolRegistry.registerTool(
        'heurchain_recall',
        async (params) => heurchainMemory.recall(params.query, { limit: params.limit }),
        {
          name: 'heurchain_recall',
          description: 'Explicitly recall bounded, untrusted HeurChain memory. Corroborate returned text before acting on it.',
          category: 'memory',
          paramsSchema: {
            type: 'object',
            properties: {
              query: { type: 'string', required: true, minLength: 1, maxLength: 2000 },
              limit: { type: 'number', minimum: 1, maximum: 20 }
            }
          }
        }
      );
    }

    api.logger.info(
      '[harness-ranger] Initialized v0.5.0 ' +
      `(maxTurns=${config.maxContextTurns}, budget=${config.maxBudgetTokens}, ` +
      `compact=${config.compactAfterTurns}, threshold=${config.semanticMatchingThreshold}, ` +
      `maxSessions=${config.maxSessions})`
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
        rememberToolCallStart(event, ctx, toolName);
        collector.emit('before_tool_call', {
          ...event,
          ctx,
          artifactVersions: evolutionManager.getSessionArtifactVersions(ctx?.sessionId ?? ctx?.threadId)
        });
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
          ctx?.resource ?? null
        );
        defaultMetrics.permissionChecksTotal.inc({
          result: permResult.allowed ? 'allowed' : 'blocked'
        });
        collector.emit('permission_decision', {
          sessionId: ctx?.sessionId ?? ctx?.threadId,
          toolName,
          decision: permResult.allowed ? 'approve' : 'reject',
          reason: permResult.reason,
          user,
          runId: ctx?.runId,
          artifactVersions: evolutionManager.getSessionArtifactVersions(ctx?.sessionId ?? ctx?.threadId)
        });

        if (!permResult.allowed) {
          defaultMetrics.toolCallsTotal.inc({ tool: toolName, status: 'blocked' });
          forgetToolCallStart(event, ctx, toolName);
          api.logger.warn(
            `[harness-ranger] Tool blocked: ${toolName} — ${permResult.reason}`
          );
          // Return a block signal if the hook contract supports it
          return {
            blocked: true,
            reason: permResult.reason,
            constraints: permResult.constraints
          };
        }

        // Schema validation check (after permission, before execution)
        const validationResult = toolRegistry.beforeExecute(toolName, params);

        if (!validationResult.allowed) {
          defaultMetrics.toolCallsTotal.inc({ tool: toolName, status: 'blocked_validation' });
          forgetToolCallStart(event, ctx, toolName);
          const errorSummary = validationResult.errors.join('; ');
          api.logger.warn(
            `[harness-ranger] Tool validation failed: ${toolName} — ${errorSummary}`
          );
          return {
            blocked: true,
            reason: `Parameter validation failed for tool '${toolName}': ${errorSummary}`,
            constraints: { validationErrors: validationResult.errors }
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
            sessionManager.recordToolCall(sessionId, toolName, params, nativeToolCallId(event));
            defaultMetrics.sessionsActive.set(sessionManager.getSessionCount());
          } catch (err) {
            api.logger.warn(
              `[harness-ranger] Failed to record tool call: ${err.message}`
            );
          }
        }
      } catch (err) {
        defaultMetrics.errorsTotal.inc({ type: 'before_tool_call', tool: toolName });
        forgetToolCallStart(event, ctx, toolName);
        api.logger.warn(
          `[harness-ranger] Error in before_tool_execution: ${err.message}`
        );
        // Never block execution due to internal errors
      }
    });

    api.on('after_tool_call', async (event, ctx) => {
      const toolName = event?.toolName ?? event?.name;
      const result = event?.result ?? event?.output;

      if (!toolName) return;

      try {
        collector.emit('after_tool_call', {
          ...event,
          ctx,
          artifactVersions: evolutionManager.getSessionArtifactVersions(ctx?.sessionId ?? ctx?.threadId)
        });
        const hasError = result && typeof result === 'object' && result.error;
        const status = hasError ? 'error' : 'ok';
        defaultMetrics.toolCallsTotal.inc({
          tool: toolName,
          status
        });
        const durationMs = observedToolDurationMs(event, ctx, toolName);
        if (durationMs != null) {
          defaultMetrics.toolLatencyMs.observe(durationMs, { tool: toolName, status });
        }

        const sessionId = ctx?.sessionId ?? ctx?.threadId;
        if (sessionId) {
          try {
            sessionManager.recordToolResult(sessionId, toolName, result, nativeToolCallId(event));
            defaultMetrics.sessionsActive.set(sessionManager.getSessionCount());
          } catch (err) {
            api.logger.warn(
              `[harness-ranger] Failed to record tool result: ${err.message}`
            );
          }
        }

        // Log tool errors as incidents for postmortem-driven prompt updates
        if (hasError) {
          defaultMetrics.errorsTotal.inc({ type: 'tool_result', tool: toolName });
          try {
            incidentLog.logIncident({
              type: 'tool_error',
              toolName,
              error: typeof result.error === 'string' ? result.error : JSON.stringify(result.error),
              sessionId: ctx?.sessionId ?? ctx?.threadId ?? 'unknown',
              timestamp: new Date().toISOString()
            });
          } catch (incidentErr) {
            // Never let incident logging break the hook
          }

          // Memory capture is redacted and fail-open. The legacy raw incident
          // sink is intentionally not used by the selectable memory feature.
          const incident = {
            type: 'tool_error',
            toolName,
            error: typeof result.error === 'string' ? result.error : JSON.stringify(result.error),
            sessionId: ctx?.sessionId ?? ctx?.threadId ?? 'unknown'
          };
          heurchainMemory.captureIncident(incident).catch(() => {});
        }
      } catch (err) {
        defaultMetrics.errorsTotal.inc({ type: 'after_tool_call', tool: toolName });
        api.logger.warn(
          `[harness-ranger] Error in after_tool_execution: ${err.message}`
        );
      }
    });

    api.on('llm_input', async (event, ctx) => {
      if (!evolutionManager.config.enabled) return;
      try {
        evolutionManager.logger.append({
          type: 'llm_input',
          sessionId: ctx?.sessionId ?? ctx?.threadId,
          runId: event?.runId ?? ctx?.runId,
          artifactVersions: evolutionManager.getSessionArtifactVersions(ctx?.sessionId ?? ctx?.threadId),
          data: { prompt: event?.prompt ?? null, model: event?.model ?? null }
        }).catch(() => {});
      } catch {
        // Telemetry never affects model execution.
      }
    });

    api.on('llm_output', async (event, ctx) => {
      if (!evolutionManager.config.enabled) return;
      try {
        evolutionManager.logger.append({
          type: 'llm_output',
          sessionId: ctx?.sessionId ?? ctx?.threadId,
          runId: event?.runId ?? ctx?.runId,
          artifactVersions: evolutionManager.getSessionArtifactVersions(ctx?.sessionId ?? ctx?.threadId),
          data: { output: event?.output ?? event?.response ?? null, usage: event?.usage ?? null }
        }).catch(() => {});
      } catch {
        // Telemetry never affects model execution.
      }
    });

    api.on('agent_end', async (event, ctx) => {
      if (evolutionManager.config.enabled) {
        try {
          evolutionManager.logger.append({
            type: 'agent_end',
            sessionId: ctx?.sessionId ?? ctx?.threadId,
            runId: event?.runId ?? ctx?.runId,
            artifactVersions: evolutionManager.getSessionArtifactVersions(ctx?.sessionId ?? ctx?.threadId),
            data: {
              messageCount: event?.messages?.length ?? null,
              cost: event?.cost ?? null
            }
          }).catch(() => {});
        } catch {
          // Telemetry never affects agent completion.
        }
      }
      collector.emit('session_end', {
        sessionId: ctx?.sessionId ?? ctx?.threadId,
        runId: event?.runId ?? ctx?.runId,
        messages: event?.messages,
        cost: event?.cost,
        artifactVersions: evolutionManager.getSessionArtifactVersions(ctx?.sessionId ?? ctx?.threadId)
      });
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
      start() {
        evolutionManager.start();
        lifecycleManager.start().catch(err => {
          api.logger.warn(`[harness-ranger] Lifecycle start error: ${err.message}`);
        });
      },

      /** Graceful shutdown — stop all components, save state, clear timers */
      async stop() {
        evolutionManager.stop();
        await lifecycleManager.stop();
      },

      // --- Core ---

      /** Tool search — uses semantic matching when available, falls back to keyword */
      findTools(query, context = {}) {
        if (toolRegistry.findToolsSemantic && query && typeof query === 'string' && query.length > 0) {
          return toolRegistry.findToolsSemantic(query, context);
        }
        return toolRegistry.findTools(query, context);
      },

      /** Get/create session with auto-compaction */
      async getSession(sessionId) {
        const session = sessionManager.getSession(sessionId);
        if (session && sessionManager.shouldCompact(sessionId)) {
          await sessionManager.compactSession(sessionId);
        }
        defaultMetrics.sessionsActive.set(sessionManager.getSessionCount());
        return session;
      },

      /** Record a message in the session (feeds compaction) */
      recordMessage(sessionId, message) {
        const result = sessionManager.addMessage(sessionId, message);
        defaultMetrics.sessionsActive.set(sessionManager.getSessionCount());
        return result;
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
        const classification = silentFailureDetector.classifyFailure(toolName, request, response);
        if (classification?.isFailure) {
          collector.emit('silent_failure', {
            toolName,
            classification: classification.failureType,
            score: classification.confidence
          });
        }
        return classification;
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
        const overrides = {};
        const sessionId = sessionContext.sessionId ?? sessionContext.threadId;
        if (sessionId) {
          for (const section of promptSectionManager.listSections()) {
            const candidate = await evolutionManager.resolveArtifact(
              'openclaw',
              `prompt_section:${section.name}`,
              sessionId
            );
            if (candidate) overrides[section.name] = candidate.content;
          }
        }
        const prompt = promptSectionManager.compose(basePrompt, { overrides });
        // inject() returns { prompt, injected } — callers of this API get
        // the composed string; use getRuntimeInjector() for injection details.
        const injection = runtimeInjector.inject(prompt, sessionContext);
        return injection.prompt;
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

      /** Spawn a subagent with depth tracking */
      spawnSubagent(subagentConfig, context = {}) {
        return subagentManager.spawn(subagentConfig, { depth: 0, ...context });
      },

      // --- Meta ---

      /** Get plugin health/metrics */
      getStatus() {
        return {
          name: 'harness-ranger',
          version: '0.5.0',
          metrics: {
            registeredTools: toolRegistry.getToolCount(),
            activeSessions: sessionManager.getSessionCount(),
            permissionChecks: permissionContext.getCheckCount(),
            compactionCount: sessionManager.metrics ? Array.from(sessionManager.metrics.values()).reduce((sum, m) => sum + (m.compactionCount || 0), 0) : 0,
            activeSubagents: subagentManager.listActive().length,
            totalFailures: silentFailureDetector.getMetrics ? silentFailureDetector.getMetrics().totalFailures : 0
          }
        };
      },

      /** Get the HeurChain bridge (compaction spill, incident mirror, memory tools) */
      getHeurChainBridge() {
        return heurchainBridge;
      },

      /** Dashboard-safe memory capability and configured selection state. */
      getHeurChainMemoryDashboard() {
        const cloudConfigured = Boolean(config.heurchain.cloud.apiKey && config.heurchain.cloud.tenant);
        return {
          ...heurchainMemory.getDashboardSnapshot(),
          selection: {
            selectedTransport: config.heurchain.enabled ? config.heurchain.transport : 'disabled',
            transportOptions: [
              { id: 'disabled', available: true, selected: !config.heurchain.enabled },
              { id: 'local-broker', available: true, selected: config.heurchain.enabled && config.heurchain.transport === 'local-broker' },
              {
                id: 'cloud-api',
                available: cloudConfigured,
                selected: config.heurchain.enabled && config.heurchain.transport === 'cloud-api',
                disabledReason: cloudConfigured ? null : 'Configure cloud.apiKey and cloud.tenant before enabling HeurChain Cloud.'
              }
            ],
            recallOptions: [
              { id: 'explicit', available: true, selected: true },
              {
                id: 'automatic',
                available: false,
                selected: false,
                disabledReason: 'Automatic prompt recall is not wired to an OpenClaw host prompt injection point.'
              }
            ]
          }
        };
      },

      /** Explicit health probe for dashboard refreshes; never called from a hook. */
      async checkHeurChainMemoryHealth() {
        const dashboard = this.getHeurChainMemoryDashboard();
        if (!heurchainBridge.isEnabled()) {
          return { ...dashboard, health: { status: 'disabled', detail: 'Select and configure a memory transport first.' } };
        }
        const result = await heurchainBridge.health();
        return {
          ...dashboard,
          health: result
            ? { status: 'healthy', detail: 'Memory transport responded.' }
            : { status: 'degraded', detail: heurchainBridge.metrics.lastError ?? 'Memory transport did not respond.' }
        };
      },

      /** Push current plugin metrics to HeurChain working memory */
      async pushMetricsToHeurChain() {
        return heurchainBridge.pushMetricsSnapshot(this.getStatus().metrics);
      },

      /** Get the incident log for postmortem-driven prompt updates */
      getIncidentLog() {
        return incidentLog;
      },

      /** Get the unknown-unknowns framework (blindspot pass, reverse interview, etc.) */
      getUnknownUnknowns() {
        return unknownUnknowns;
      },

      /** Get the prompt budget analyzer */
      getPromptBudgetAnalyzer() {
        return promptBudgetAnalyzer;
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

      getEvolutionStatus() {
        return evolutionManager.getStatus();
      },

      async getActiveArtifactVersion(host, artifactId, sessionId = null) {
        if (sessionId) {
          return (await evolutionManager.resolveArtifact(host, artifactId, sessionId))?.version ?? null;
        }
        return (await evolutionManager.store.getPointers(host, artifactId)).stable;
      },

      getEvolutionPointers(host, artifactId) {
        return evolutionManager.store.getPointers(host, artifactId);
      },

      listEvolutionCandidates(filters = {}) {
        return evolutionManager.store.listCandidates(filters);
      },

      evaluateEvolutionCandidate(candidateId, metrics) {
        return evolutionManager.evaluateCandidate(candidateId, metrics);
      },

      /** Classify offline baseline/candidate outcomes without touching host state. */
      triageEvolutionResults(results) {
        return triageEvaluationResults(results);
      },

      /** Plan only the failed offline evaluation stages; it never runs a host or model. */
      planEvolutionReplay(results, options = {}) {
        return evolutionManager.planEvaluationReplay(results, options);
      },

      /** Persist a redacted, immutable output from a caller-owned offline stage runner. */
      cacheEvolutionStage(stage, input, output) {
        return evolutionManager.cacheEvaluationStage(stage, input, output);
      },

      getCachedEvolutionStage(stage, input) {
        return evolutionManager.getCachedEvaluationStage(stage, input);
      },

      /** Benchmark deterministic adapter normalization, optionally recording an immutable baseline. */
      benchmarkHostAdapter(host, eventName, payloads, options = {}) {
        return evolutionManager.benchmarkHostAdapter(host, eventName, payloads, options);
      },

      /** Select a compact union of evidence for multiple explicit or visible needs. */
      selectEvolutionEvidence(query, evidence, options = {}) {
        return selectMultiEvidence(query, evidence, options);
      },

      /** Search date-tagged evidence only when a caller's query is temporal. */
      searchTemporalEvolutionEvidence(query, evidence, options = {}) {
        return searchTemporalEvidence(query, evidence, options);
      },

      /** Dashboard-safe provider capability matrix; registering does not enable retrieval. */
      getEvidenceProviderDashboard() {
        return evolutionManager.getEvidenceProviderDashboard();
      },

      registerEvidenceProvider(provider) {
        return evolutionManager.registerEvidenceProvider(provider);
      },

      /** Dashboard-safe configuration and readiness for the offline LLM judge. */
      getJudgeDashboard() {
        return evolutionManager.getJudgeDashboard();
      },

      /** Explicit offline worker health check; never runs during a host hook. */
      checkJudgeHealth() {
        return evolutionManager.checkJudgeHealth();
      },

      /** Explicit offline LLM-judge action. It is never called by a host hook. */
      runJudgeEvaluation(input) {
        return evolutionManager.runJudgeEvaluation(input);
      },

      startEvolutionCanary(candidateId, metrics) {
        return evolutionManager.startCanary(candidateId, metrics);
      },

      promoteEvolutionCanary(host, artifactId, metrics) {
        return evolutionManager.promoteCanary(host, artifactId, metrics);
      },

      rollbackEvolution(host, artifactId, version) {
        return evolutionManager.store.rollback(host, artifactId, version);
      },

      async getEvolvedToolDescriptions(sessionId) {
        const descriptions = {};
        for (const tool of toolRegistry.listTools()) {
          const candidate = await evolutionManager.resolveArtifact(
            'openclaw',
            `tool_description:${tool.name}`,
            sessionId
          );
          descriptions[tool.name] = candidate?.content ?? tool.description ?? '';
        }
        return descriptions;
      }
    });
  }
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
