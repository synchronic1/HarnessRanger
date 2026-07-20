/**
 * Subagent Manager
 *
 * Manages subagent lifecycle with depth-1 cap and worktree isolation.
 * Subagents are lightweight agent records managed by the harness — spawn
 * creates a record, the runtime executes the subagent, and updateStatus
 * records the result. No recursive agent trees: a subagent cannot spawn
 * sub-subagents (enforced at spawn time).
 *
 * Pattern from Grok Build / Claude Code porting workspace
 */

import { randomUUID } from 'crypto';
import { execFileSync } from 'child_process';
import path from 'path';
import fs from 'fs';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/**
 * Maximum subagent nesting depth.
 * Set to 1: subagents cannot spawn sub-subagents.
 * Enforced at spawn time by checking the context depth parameter.
 */
export const MAX_SUBAGENT_DEPTH = 1;

// ---------------------------------------------------------------------------
// Types (JSDoc)
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} Subagent
 * @property {string} id - Unique subagent identifier (UUID)
 * @property {string} name - Human-readable subagent name
 * @property {string} model - Model identifier (e.g. 'claude-sonnet-5')
 * @property {string} prompt - System prompt for the subagent
 * @property {string[]} tools - Tool names this subagent can use
 * @property {'worktree'|'none'} isolation - Isolation mode
 * @property {'idle'|'running'|'completed'|'failed'} status - Current status
 * @property {any} result - Last assistant message (result protocol)
 * @property {number} createdAt - Timestamp (ms since epoch)
 * @property {number|null} completedAt - Timestamp (ms since epoch), null if not done
 * @property {{ input: number, output: number }} tokenUsage - Token consumption
 * @private
 * @property {string|undefined} _worktreePath - Internal: worktree filesystem path
 * @private
 * @property {string|undefined} _worktreeBranch - Internal: worktree branch name
 */

/**
 * @typedef {Object} SpawnConfig
 * @property {string} name - Subagent name
 * @property {string} model - Model identifier
 * @property {string} prompt - System prompt
 * @property {string[]} [tools] - Allowed tool names
 * @property {'worktree'|'none'} [isolation='none'] - Isolation mode
 */

/**
 * @typedef {Object} SpawnContext
 * @property {number} [depth=0] - Current nesting depth
 * @property {string} [parentId] - Parent subagent ID
 * @property {string} [sessionId] - Session ID for session-manager integration
 */

/**
 * @typedef {Object} StatusUpdate
 * @property {'completed'|'failed'} status - New status
 * @property {any} [result] - Final result (last assistant message)
 * @property {{ input?: number, output?: number }} [tokenUsage] - Token usage delta
 */

// ---------------------------------------------------------------------------
// SubagentManager
// ---------------------------------------------------------------------------

export class SubagentManager {
  /**
   * @param {object} [config] - Configuration
   * @param {number} [config.defaultTTL=3600000] - Auto-cleanup TTL in ms (default 1 hour)
   * @param {string} [config.worktreeBaseDir='.claude/worktrees'] - Base directory for worktrees
   * @param {number} [config.cleanupInterval=60000] - Auto-cleanup check interval in ms
   */
  constructor(config = {}) {
    config = config ?? {};
    this.config = {
      defaultTTL: config.defaultTTL ?? 3600000,
      worktreeBaseDir: config.worktreeBaseDir ?? '.claude/worktrees',
      cleanupInterval: config.cleanupInterval ?? 60000,
      ...config
    };

    /** @type {Map<string, Subagent>} */
    this.subagents = new Map();

    /**
     * Depth and parent tracking.
     * @type {Map<string, { depth: number, parentId: string|null, sessionId: string|null }>}
     */
    this.depthTracker = new Map();

    /**
     * Session-to-subagent mapping for session-manager integration.
     * @type {Map<string, string[]>}
     */
    this.sessionSubagents = new Map();

    // Start auto-cleanup interval
    this._cleanupTimer = setInterval(() => {
      this._autoCleanup();
    }, this.config.cleanupInterval);

    // Allow the timer to not prevent process exit
    if (this._cleanupTimer && typeof this._cleanupTimer.unref === 'function') {
      this._cleanupTimer.unref();
    }
  }

  // ---------------------------------------------------------------------------
  // Spawn
  // ---------------------------------------------------------------------------

  /**
   * Spawn a new subagent.
   *
   * Creates a subagent record and returns its ID. The runtime is responsible
   * for executing the subagent and calling updateStatus() when done.
   *
   * @param {SpawnConfig} config - Subagent configuration
   * @param {SpawnContext} [context] - Spawn context for depth tracking
   * @returns {string} The subagent ID
   * @throws {Error} If depth limit would be exceeded
   */
  spawn(config, context = {}) {
    if (!config || typeof config !== 'object') {
      throw new Error('Subagent spawn requires a config object');
    }
    if (!config.name || typeof config.name !== 'string') {
      throw new Error('Subagent spawn requires a name');
    }
    if (!config.model || typeof config.model !== 'string') {
      throw new Error('Subagent spawn requires a model');
    }
    if (!config.prompt || typeof config.prompt !== 'string') {
      throw new Error('Subagent spawn requires a prompt');
    }

    const parentId = context.parentId ?? null;
    const sessionId = context.sessionId ?? null;

    // Derive depth: explicit context.depth, or parent's depth + 1 when
    // spawned with a parentId — so nested spawns are capped even if the
    // caller doesn't thread depth manually.
    let depth = context.depth ?? 0;
    if (parentId && this.depthTracker.has(parentId)) {
      depth = Math.max(depth, this.depthTracker.get(parentId).depth + 1);
    }

    // Enforce depth-1 cap
    if (depth >= MAX_SUBAGENT_DEPTH) {
      throw new Error(
        `Cannot spawn subagent '${config.name}': maximum subagent depth ` +
        `(${MAX_SUBAGENT_DEPTH}) exceeded. Current depth: ${depth}. ` +
        'Subagents cannot spawn sub-subagents.'
      );
    }

    // Enforce maxSubagents cap
    const maxSubagents = this.config.maxSubagents ?? 8;
    const activeCount = this.getActiveCount();
    if (activeCount >= maxSubagents) {
      throw new Error(
        `Cannot spawn subagent '${config.name}': maximum active subagents ` +
        `(${maxSubagents}) reached. Currently ${activeCount} active.`
      );
    }

    const id = randomUUID();

    /** @type {Subagent} */
    const subagent = {
      id,
      name: config.name,
      model: config.model,
      prompt: config.prompt,
      tools: config.tools ?? [],
      isolation: config.isolation ?? 'none',
      status: 'idle',
      result: null,
      createdAt: Date.now(),
      completedAt: null,
      tokenUsage: { input: 0, output: 0 }
    };

    this.subagents.set(id, subagent);
    this.depthTracker.set(id, { depth, parentId, sessionId });

    // Track session association
    if (sessionId) {
      if (!this.sessionSubagents.has(sessionId)) {
        this.sessionSubagents.set(sessionId, []);
      }
      this.sessionSubagents.get(sessionId).push(id);
    }

    // Handle worktree isolation
    if (subagent.isolation === 'worktree') {
      this._createWorktree(id, subagent);
    }

    console.log(
      `[subagent-manager] Spawned subagent '${subagent.name}' (${id}) ` +
      `at depth ${depth}${sessionId ? ` in session ${sessionId}` : ''}`
    );

    return id;
  }

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  /**
   * Get the status and full record of a subagent.
   *
   * @param {string} id - Subagent ID
   * @returns {Subagent|null} The subagent record, or null if not found
   */
  getStatus(id) {
    return this.subagents.get(id) ?? null;
  }

  /**
   * Cancel a running or idle subagent.
   *
   * Sets status to 'failed' with a cancellation result. Cleans up worktree
   * if applicable. No-op if the subagent is already completed or failed.
   *
   * @param {string} id - Subagent ID
   * @returns {boolean} True if the subagent was cancelled, false otherwise
   */
  cancel(id) {
    const subagent = this.subagents.get(id);
    if (!subagent) return false;
    if (subagent.status === 'completed' || subagent.status === 'failed') return false;

    subagent.status = 'failed';
    subagent.completedAt = Date.now();
    subagent.result = {
      error: 'Cancelled by parent',
      cancelledAt: subagent.completedAt
    };

    // Clean up worktree if applicable
    if (subagent.isolation === 'worktree') {
      this._removeWorktree(id, subagent);
    }

    console.log(`[subagent-manager] Cancelled subagent '${subagent.name}' (${id})`);
    return true;
  }

  /**
   * List all active (idle or running) subagents.
   *
   * @returns {Subagent[]} Array of active subagent records
   */
  listActive() {
    const active = [];
    for (const subagent of this.subagents.values()) {
      if (subagent.status === 'idle' || subagent.status === 'running') {
        active.push(subagent);
      }
    }
    return active;
  }

  /**
   * List all completed (completed or failed) subagents.
   *
   * @returns {Subagent[]} Array of completed subagent records
   */
  listCompleted() {
    const completed = [];
    for (const subagent of this.subagents.values()) {
      if (subagent.status === 'completed' || subagent.status === 'failed') {
        completed.push(subagent);
      }
    }
    return completed;
  }

  // ---------------------------------------------------------------------------
  // Status Updates
  // ---------------------------------------------------------------------------

  /**
   * Update a subagent's status and result.
   *
   * Called by the runtime when a subagent finishes execution. The result
   * is the subagent's last assistant message (simple result protocol).
   *
   * @param {string} id - Subagent ID
   * @param {StatusUpdate} update - Status update
   * @returns {boolean} True if the update was applied
   */
  updateStatus(id, update) {
    const subagent = this.subagents.get(id);
    if (!subagent) return false;

    subagent.status = update.status;
    subagent.completedAt = Date.now();

    if (update.result !== undefined) {
      subagent.result = update.result;
    }

    if (update.tokenUsage) {
      subagent.tokenUsage.input += update.tokenUsage.input ?? 0;
      subagent.tokenUsage.output += update.tokenUsage.output ?? 0;
    }

    // Clean up worktree on completion
    if (subagent.isolation === 'worktree') {
      this._removeWorktree(id, subagent);
    }

    const usage = update.tokenUsage;
    console.log(
      `[subagent-manager] Subagent '${subagent.name}' (${id}) ${update.status}` +
      (usage
        ? ` — ${usage.input ?? 0} in / ${usage.output ?? 0} out tokens`
        : '')
    );

    return true;
  }

  /**
   * Record token usage for a subagent.
   *
   * Accumulates token counts into the subagent's running total.
   *
   * @param {string} id - Subagent ID
   * @param {number} inputTokens - Input tokens consumed
   * @param {number} outputTokens - Output tokens produced
   * @returns {boolean} True if recorded
   */
  recordTokenUsage(id, inputTokens, outputTokens) {
    const subagent = this.subagents.get(id);
    if (!subagent) return false;

    subagent.tokenUsage.input += inputTokens;
    subagent.tokenUsage.output += outputTokens;
    return true;
  }

  // ---------------------------------------------------------------------------
  // Token Tracking
  // ---------------------------------------------------------------------------

  /**
   * Get total token usage across all subagents (active and completed).
   *
   * @returns {{ input: number, output: number, total: number }}
   */
  getTotalTokenUsage() {
    let input = 0;
    let output = 0;
    for (const subagent of this.subagents.values()) {
      input += subagent.tokenUsage.input;
      output += subagent.tokenUsage.output;
    }
    return { input, output, total: input + output };
  }

  // ---------------------------------------------------------------------------
  // Cleanup
  // ---------------------------------------------------------------------------

  /**
   * Run cleanup: remove expired subagents and their worktrees.
   *
   * Subagents whose completedAt age exceeds defaultTTL are removed.
   * Can be called manually or runs automatically via the cleanup interval.
   *
   * @returns {number} Number of subagents cleaned up
   */
  cleanup() {
    const now = Date.now();
    const ttl = this.config.defaultTTL;
    let cleaned = 0;

    for (const [id, subagent] of this.subagents.entries()) {
      if (subagent.status === 'completed' || subagent.status === 'failed') {
        const age = now - (subagent.completedAt ?? subagent.createdAt);
        if (age >= ttl) {
          // Ensure worktree is cleaned up
          if (subagent.isolation === 'worktree') {
            this._removeWorktree(id, subagent);
          }
          this.subagents.delete(id);
          this.depthTracker.delete(id);
          cleaned++;
        }
      }
    }

    if (cleaned > 0) {
      console.log(`[subagent-manager] Cleaned up ${cleaned} expired subagents`);
    }

    return cleaned;
  }

  // ---------------------------------------------------------------------------
  // Queries
  // ---------------------------------------------------------------------------

  /**
   * Get the nesting depth of a subagent.
   *
   * @param {string} id - Subagent ID
   * @returns {number|null} Depth (0 for root-level), or null if not found
   */
  getDepth(id) {
    const entry = this.depthTracker.get(id);
    return entry ? entry.depth : null;
  }

  /**
   * Get the parent subagent ID.
   *
   * @param {string} id - Subagent ID
   * @returns {string|null} Parent ID, or null if root-level or not found
   */
  getParentId(id) {
    const entry = this.depthTracker.get(id);
    return entry ? entry.parentId : null;
  }

  /**
   * Get the session ID associated with a subagent.
   *
   * @param {string} id - Subagent ID
   * @returns {string|null} Session ID, or null if not associated or not found
   */
  getSessionId(id) {
    const entry = this.depthTracker.get(id);
    return entry ? entry.sessionId : null;
  }

  /**
   * Get all subagent IDs associated with a session.
   *
   * @param {string} sessionId - Session ID
   * @returns {string[]} Array of subagent IDs
   */
  getSubagentsBySession(sessionId) {
    return this.sessionSubagents.get(sessionId) ?? [];
  }

  /**
   * Get the count of active subagents.
   *
   * @returns {number}
   */
  getActiveCount() {
    return this.listActive().length;
  }

  /**
   * Get the count of completed subagents.
   *
   * @returns {number}
   */
  getCompletedCount() {
    return this.listCompleted().length;
  }

  /**
   * Get the total count of all subagents (active + completed).
   *
   * @returns {number}
   */
  getTotalCount() {
    return this.subagents.size;
  }

  // ---------------------------------------------------------------------------
  // Integration Helpers
  // ---------------------------------------------------------------------------

  /**
   * Register the subagent spawn tool with a tool registry.
   *
   * Exposes subagent spawning as a tool that other parts of the harness
   * (or the runtime) can invoke. The tool handler validates input, calls
   * spawn(), and returns the subagent ID.
   *
   * @param {import('./tool-registry.js').EnhancedToolRegistry} toolRegistry
   * @param {object} [options]
   * @param {number} [options.depth=0] - Depth to use for spawned subagents
   * @param {string} [options.parentId=null] - Parent ID for spawned subagents
   * @param {string} [options.sessionId] - Session ID for spawned subagents
   * @returns {string} The tool ID
   */
  registerSpawnTool(toolRegistry, options = {}) {
    const depth = options.depth ?? 0;
    const parentId = options.parentId ?? null;
    const sessionId = options.sessionId ?? null;

    return toolRegistry.registerTool(
      'subagent_spawn',
      (params) => {
        const id = this.spawn(
          {
            name: params.name,
            model: params.model,
            prompt: params.prompt,
            tools: params.tools,
            isolation: params.isolation ?? 'none'
          },
          { depth, parentId, sessionId }
        );
        return { subagentId: id };
      },
      {
        description: 'Spawn a subagent with depth-1 cap and optional worktree isolation',
        category: 'subagent',
        tags: ['subagent', 'spawn', 'lifecycle'],
        sourceHint: 'subagent-manager',
        permission: 'user',
        paramsSchema: {
          type: 'object',
          properties: {
            name: {
              type: 'string',
              required: true,
              description: 'Human-readable subagent name'
            },
            model: {
              type: 'string',
              required: true,
              description: 'Model identifier (e.g. claude-sonnet-5)'
            },
            prompt: {
              type: 'string',
              required: true,
              description: 'System prompt for the subagent'
            },
            tools: {
              type: 'array',
              required: false,
              description: 'Tool names this subagent can use',
              items: { type: 'string' }
            },
            isolation: {
              type: 'string',
              required: false,
              description: 'Isolation mode: worktree or none',
              enum: ['worktree', 'none']
            }
          }
        }
      }
    );
  }

  /**
   * Register the subagent status tool with a tool registry.
   *
   * @param {import('./tool-registry.js').EnhancedToolRegistry} toolRegistry
   * @returns {string} The tool ID
   */
  registerStatusTool(toolRegistry) {
    return toolRegistry.registerTool(
      'subagent_status',
      (params) => {
        const subagent = this.getStatus(params.id);
        if (!subagent) {
          return { found: false, error: `Subagent '${params.id}' not found` };
        }
        return {
          found: true,
          id: subagent.id,
          name: subagent.name,
          model: subagent.model,
          status: subagent.status,
          isolation: subagent.isolation,
          createdAt: subagent.createdAt,
          completedAt: subagent.completedAt,
          tokenUsage: subagent.tokenUsage,
          hasResult: subagent.result !== null
        };
      },
      {
        description: 'Get the status of a subagent by ID',
        category: 'subagent',
        tags: ['subagent', 'status', 'lifecycle'],
        sourceHint: 'subagent-manager',
        permission: 'user',
        paramsSchema: {
          type: 'object',
          properties: {
            id: {
              type: 'string',
              required: true,
              description: 'Subagent ID'
            }
          }
        }
      }
    );
  }

  /**
   * Register the subagent list tool with a tool registry.
   *
   * @param {import('./tool-registry.js').EnhancedToolRegistry} toolRegistry
   * @returns {string} The tool ID
   */
  registerListTool(toolRegistry) {
    return toolRegistry.registerTool(
      'subagent_list',
      (params) => {
        const filter = params.filter ?? 'all';
        let agents;
        if (filter === 'active') {
          agents = this.listActive();
        } else if (filter === 'completed') {
          agents = this.listCompleted();
        } else {
          agents = [...this.subagents.values()];
        }

        return {
          count: agents.length,
          agents: agents.map(a => ({
            id: a.id,
            name: a.name,
            model: a.model,
            status: a.status,
            isolation: a.isolation,
            createdAt: a.createdAt,
            completedAt: a.completedAt,
            tokenUsage: a.tokenUsage
          }))
        };
      },
      {
        description: 'List subagents with optional filter (all, active, completed)',
        category: 'subagent',
        tags: ['subagent', 'list', 'lifecycle'],
        sourceHint: 'subagent-manager',
        permission: 'user',
        paramsSchema: {
          type: 'object',
          properties: {
            filter: {
              type: 'string',
              required: false,
              description: 'Filter: all, active, or completed',
              enum: ['all', 'active', 'completed']
            }
          }
        }
      }
    );
  }

  /**
   * Register the subagent cancel tool with a tool registry.
   *
   * @param {import('./tool-registry.js').EnhancedToolRegistry} toolRegistry
   * @returns {string} The tool ID
   */
  registerCancelTool(toolRegistry) {
    return toolRegistry.registerTool(
      'subagent_cancel',
      (params) => {
        const cancelled = this.cancel(params.id);
        return {
          cancelled,
          subagentId: params.id,
          message: cancelled
            ? `Subagent '${params.id}' cancelled`
            : `Subagent '${params.id}' not found or already completed`
        };
      },
      {
        description: 'Cancel a running or idle subagent',
        category: 'subagent',
        tags: ['subagent', 'cancel', 'lifecycle'],
        sourceHint: 'subagent-manager',
        permission: 'user',
        paramsSchema: {
          type: 'object',
          properties: {
            id: {
              type: 'string',
              required: true,
              description: 'Subagent ID to cancel'
            }
          }
        }
      }
    );
  }

  /**
   * Register all subagent tools with a tool registry.
   *
   * Convenience method that registers spawn, status, list, and cancel tools
   * in one call. Pass context options to set the spawn depth/parent/session.
   *
   * @param {import('./tool-registry.js').EnhancedToolRegistry} toolRegistry
   * @param {object} [spawnOptions] - Options passed to registerSpawnTool
   * @returns {string[]} Array of registered tool IDs
   */
  registerAllTools(toolRegistry, spawnOptions = {}) {
    return [
      this.registerSpawnTool(toolRegistry, spawnOptions),
      this.registerStatusTool(toolRegistry),
      this.registerListTool(toolRegistry),
      this.registerCancelTool(toolRegistry)
    ];
  }

  // ---------------------------------------------------------------------------
  // Export / Serialization
  // ---------------------------------------------------------------------------

  /**
   * Export subagent data for integration with other modules.
   *
   * Returns a snapshot of all subagents and aggregate metrics.
   *
   * @returns {object} Exported data
   */
  export() {
    const agents = [];
    for (const subagent of this.subagents.values()) {
      agents.push({
        id: subagent.id,
        name: subagent.name,
        model: subagent.model,
        status: subagent.status,
        isolation: subagent.isolation,
        tools: subagent.tools,
        createdAt: subagent.createdAt,
        completedAt: subagent.completedAt,
        tokenUsage: { ...subagent.tokenUsage },
        hasResult: subagent.result !== null
      });
    }

    return {
      maxDepth: MAX_SUBAGENT_DEPTH,
      activeCount: this.getActiveCount(),
      completedCount: this.getCompletedCount(),
      totalCount: this.getTotalCount(),
      totalTokenUsage: this.getTotalTokenUsage(),
      agents
    };
  }

  /**
   * Dispose the manager — stop cleanup timer and clean up.
   *
   * Call this when the plugin is shutting down to prevent resource leaks.
   */
  dispose() {
    if (this._cleanupTimer) {
      clearInterval(this._cleanupTimer);
      this._cleanupTimer = null;
    }
    this.cleanup();
  }

  // ---------------------------------------------------------------------------
  // Private: Worktree Management
  // ---------------------------------------------------------------------------

  /**
   * Create a git worktree for subagent isolation.
   *
   * Creates a detached worktree under the configured base directory.
   * Falls back to no isolation if not in a git repository or if the
   * worktree creation fails.
   *
   * @private
   * @param {string} id - Subagent ID
   * @param {Subagent} subagent - Subagent record (mutated in place)
   */
  _createWorktree(id, subagent) {
    try {
      const worktreePath = path.resolve(
        process.cwd(),
        this.config.worktreeBaseDir,
        `subagent-${id.slice(0, 8)}`
      );

      // Check if we're in a git repository
      const gitTopLevel = execFileSync(
        'git', ['rev-parse', '--show-toplevel'],
        { encoding: 'utf-8', timeout: 5000 }
      ).trim();

      if (!gitTopLevel) {
        console.warn(
          `[subagent-manager] Cannot create worktree for '${subagent.name}': ` +
          'not in a git repository'
        );
        subagent.isolation = 'none';
        return;
      }

      // Ensure the parent directory exists
      fs.mkdirSync(path.dirname(worktreePath), { recursive: true });

      // Create the worktree (detached HEAD — no branch needed)
      execFileSync(
        'git', ['worktree', 'add', '--detach', worktreePath, 'HEAD'],
        { encoding: 'utf-8', timeout: 15000 }
      );

      // Store the worktree path for cleanup
      subagent._worktreePath = worktreePath;

      console.log(
        `[subagent-manager] Created worktree for '${subagent.name}' at ${worktreePath}`
      );
    } catch (error) {
      console.warn(
        `[subagent-manager] Failed to create worktree for '${subagent.name}': ` +
        `${error.message}`
      );
      subagent.isolation = 'none';
    }
  }

  /**
   * Remove a git worktree for a subagent.
   *
   * Attempts normal removal first, then force removal if that fails.
   * Silently handles missing worktrees (already cleaned up externally).
   *
   * @private
   * @param {string} id - Subagent ID
   * @param {Subagent} subagent - Subagent record (mutated in place)
   */
  _removeWorktree(id, subagent) {
    const worktreePath = subagent._worktreePath;
    if (!worktreePath) return;

    try {
      if (fs.existsSync(worktreePath)) {
        execFileSync(
          'git', ['worktree', 'remove', worktreePath],
          { encoding: 'utf-8', timeout: 10000 }
        );
        console.log(
          `[subagent-manager] Removed worktree for '${subagent.name}' at ${worktreePath}`
        );
      }
    } catch (error) {
      // If normal removal fails (e.g., dirty worktree), try force removal
      try {
        execFileSync(
          'git', ['worktree', 'remove', '--force', worktreePath],
          { encoding: 'utf-8', timeout: 10000 }
        );
        console.log(
          `[subagent-manager] Force-removed worktree for '${subagent.name}' at ${worktreePath}`
        );
      } catch (forceError) {
        console.warn(
          `[subagent-manager] Failed to remove worktree for '${subagent.name}': ` +
          `${forceError.message}`
        );
      }
    }

    // Clean up stored paths regardless of outcome
    delete subagent._worktreePath;
    delete subagent._worktreeBranch;
  }

  // ---------------------------------------------------------------------------
  // Private: Auto-Cleanup
  // ---------------------------------------------------------------------------

  /**
   * Auto-cleanup expired subagents.
   *
   * Called periodically by the cleanup timer. Wraps cleanup() in a try/catch
   * so a single failure doesn't kill the timer.
   *
   * @private
   */
  _autoCleanup() {
    try {
      this.cleanup();
    } catch (error) {
      console.error(`[subagent-manager] Auto-cleanup error: ${error.message}`);
    }
  }
}
