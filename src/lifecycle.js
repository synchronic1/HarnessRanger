/**
 * Lifecycle Management for HarnessRanger
 *
 * Provides a unified lifecycle interface for all HarnessRanger components:
 * EnhancedToolRegistry, PermissionContext, SessionManager, StreamingResponseHandler.
 *
 * Each component gets a standard lifecycle: created -> starting -> running -> stopping -> stopped.
 * The LifecycleManager orchestrates start/stop across all registered components,
 * with graceful shutdown (drain, save, cleanup) bounded by a configurable timeout.
 *
 * Usage:
 *   import { LifecycleManager, createToolRegistryAdapter } from './lifecycle.js';
 *
 *   const manager = new LifecycleManager({ shutdownTimeoutMs: 10000 });
 *   manager.register(createToolRegistryAdapter(registry));
 *   manager.register(createPermissionContextAdapter(permissionCtx));
 *   await manager.start();
 *   // ... use components ...
 *   await manager.stop();
 *
 * Pattern from Claude Code porting workspace
 */

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Default graceful shutdown timeout in milliseconds */
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 10000;

/** Valid lifecycle statuses in order */
const STATUSES = Object.freeze({
  CREATED:  'created',
  STARTING: 'starting',
  RUNNING:  'running',
  STOPPING: 'stopping',
  STOPPED:  'stopped',
  ERROR:    'error'
});

/** Transition map: which statuses can transition to which */
const ALLOWED_TRANSITIONS = Object.freeze({
  [STATUSES.CREATED]:  [STATUSES.STARTING, STATUSES.ERROR],
  [STATUSES.STARTING]: [STATUSES.RUNNING, STATUSES.STOPPING, STATUSES.ERROR],
  [STATUSES.RUNNING]:  [STATUSES.STOPPING, STATUSES.ERROR],
  [STATUSES.STOPPING]: [STATUSES.STOPPED, STATUSES.ERROR],
  [STATUSES.STOPPED]:  [STATUSES.STARTING, STATUSES.ERROR],
  [STATUSES.ERROR]:    [STATUSES.STARTING, STATUSES.STOPPING, STATUSES.STOPPED]
});

// ---------------------------------------------------------------------------
// ComponentAdapter (Base Class)
// ---------------------------------------------------------------------------

/**
 * Base class for lifecycle-aware component adapters.
 *
 * Subclasses override start(), stop(), and health() to implement
 * component-specific lifecycle behavior. The base class manages the
 * status state machine and event emission.
 */
export class ComponentAdapter {
  /**
   * @param {string} name - Unique component name
   * @param {object} [options]
   * @param {object} [options.hooks] - Event hooks: { onStart, onStop, onError, onHealthChange }
   */
  constructor(name, options = {}) {
    if (!name || typeof name !== 'string') {
      throw new Error('ComponentAdapter requires a non-empty string name');
    }

    /** @type {string} */
    this.name = name;

    /** @type {string} */
    this._status = STATUSES.CREATED;

    /** @type {number} */
    this._startedAt = 0;

    /** @type {number} */
    this._uptime = 0;

    /** @type {Error|null} */
    this._lastError = null;

    /** @type {object} */
    this._hooks = {
      onStart: null,
      onStop: null,
      onError: null,
      onHealthChange: null,
      ...(options.hooks || {})
    };
  }

  // -----------------------------------------------------------------------
  // Status management
  // -----------------------------------------------------------------------

  /**
   * Get the current lifecycle status.
   * @returns {string} One of STATUSES values
   */
  get status() {
    return this._status;
  }

  /**
   * Transition to a new status, validating the transition.
   * @param {string} newStatus
   * @throws {Error} If transition is not allowed
   */
  _setStatus(newStatus) {
    const allowed = ALLOWED_TRANSITIONS[this._status];
    if (!allowed || !allowed.includes(newStatus)) {
      throw new Error(
        `Invalid status transition: ${this._status} -> ${newStatus} for component '${this.name}'`
      );
    }

    const oldStatus = this._status;
    this._status = newStatus;

    // Track uptime
    if (newStatus === STATUSES.RUNNING) {
      this._startedAt = Date.now();
    }
    if (newStatus === STATUSES.STOPPED || newStatus === STATUSES.ERROR) {
      if (this._startedAt > 0) {
        this._uptime = Date.now() - this._startedAt;
      }
    }

    // Emit health change hook
    if (oldStatus !== newStatus && typeof this._hooks.onHealthChange === 'function') {
      try {
        this._hooks.onHealthChange(this.name, oldStatus, newStatus);
      } catch (hookError) {
        console.warn(
          `[lifecycle] onHealthChange hook error for '${this.name}':`,
          hookError
        );
      }
    }
  }

  // -----------------------------------------------------------------------
  // Lifecycle methods (override in subclasses)
  // -----------------------------------------------------------------------

  /**
   * Start the component. Override to implement component-specific startup.
   * @returns {Promise<void>}
   */
  async start() {
    this._setStatus(STATUSES.STARTING);

    try {
      await this._doStart();
      this._setStatus(STATUSES.RUNNING);

      if (typeof this._hooks.onStart === 'function') {
        try {
          this._hooks.onStart(this.name);
        } catch (hookError) {
          console.warn(
            `[lifecycle] onStart hook error for '${this.name}':`,
            hookError
          );
        }
      }
    } catch (error) {
      this._lastError = error;
      this._setStatus(STATUSES.ERROR);

      if (typeof this._hooks.onError === 'function') {
        try {
          this._hooks.onError(this.name, error);
        } catch (hookError) {
          console.warn(
            `[lifecycle] onError hook error for '${this.name}':`,
            hookError
          );
        }
      }

      throw error;
    }
  }

  /**
   * Stop the component. Override to implement component-specific shutdown.
   *
   * If the component is in CREATED status (never started, or reset after error),
   * it transitions directly to STOPPED without calling _doStop().
   *
   * @returns {Promise<void>}
   */
  async stop() {
    // If never started, skip directly to stopped
    if (this._status === STATUSES.CREATED) {
      this._status = STATUSES.STOPPED;
      if (typeof this._hooks.onStop === 'function') {
        try {
          this._hooks.onStop(this.name);
        } catch (hookError) {
          console.warn(
            `[lifecycle] onStop hook error for '${this.name}':`,
            hookError
          );
        }
      }
      return;
    }

    this._setStatus(STATUSES.STOPPING);

    try {
      await this._doStop();
      this._setStatus(STATUSES.STOPPED);

      if (typeof this._hooks.onStop === 'function') {
        try {
          this._hooks.onStop(this.name);
        } catch (hookError) {
          console.warn(
            `[lifecycle] onStop hook error for '${this.name}':`,
            hookError
          );
        }
      }
    } catch (error) {
      this._lastError = error;
      this._setStatus(STATUSES.ERROR);

      if (typeof this._hooks.onError === 'function') {
        try {
          this._hooks.onError(this.name, error);
        } catch (hookError) {
          console.warn(
            `[lifecycle] onError hook error for '${this.name}':`,
            hookError
          );
        }
      }

      throw error;
    }
  }

  /**
   * Component-specific start logic. Override in subclasses.
   * @protected
   * @returns {Promise<void>}
   */
  async _doStart() {
    // Default: no-op
  }

  /**
   * Component-specific stop logic. Override in subclasses.
   * @protected
   * @returns {Promise<void>}
   */
  async _doStop() {
    // Default: no-op
  }

  // -----------------------------------------------------------------------
  // Health & readiness
  // -----------------------------------------------------------------------

  /**
   * Return health information for this component.
   * Override to add component-specific health data.
   * @returns {object} Health report
   */
  health() {
    return {
      name: this.name,
      status: this._status,
      uptime: this._uptime,
      startedAt: this._startedAt > 0 ? new Date(this._startedAt).toISOString() : null,
      lastError: this._lastError ? this._lastError.message : null,
      ready: this._status === STATUSES.RUNNING
    };
  }

  /**
   * Quick readiness check.
   * @returns {boolean} True if the component is in RUNNING status
   */
  ready() {
    return this._status === STATUSES.RUNNING;
  }

  /**
   * Reset error state, allowing the component to be restarted.
   * Only valid from ERROR status.
   */
  reset() {
    if (this._status !== STATUSES.ERROR) {
      throw new Error(
        `Cannot reset component '${this.name}' in status '${this._status}' — only ERROR status can be reset`
      );
    }
    this._lastError = null;
    this._status = STATUSES.CREATED;
  }
}

// ---------------------------------------------------------------------------
// Concrete Adapters
// ---------------------------------------------------------------------------

/**
 * Adapter for EnhancedToolRegistry.
 *
 * Start: validates the registry is in a usable state.
 * Stop: clears tool registrations and metadata.
 */
export class ToolRegistryAdapter extends ComponentAdapter {
  /**
   * @param {import('./tool-registry.js').EnhancedToolRegistry} registry
   * @param {object} [options]
   */
  constructor(registry, options = {}) {
    super('EnhancedToolRegistry', options);
    this._registry = registry;
  }

  /**
   * Get the underlying registry instance.
   * @returns {import('./tool-registry.js').EnhancedToolRegistry}
   */
  get registry() {
    return this._registry;
  }

  async _doStart() {
    // Validate the registry is in a usable state
    if (!this._registry || typeof this._registry.registerTool !== 'function') {
      throw new Error('EnhancedToolRegistry instance is invalid or missing registerTool()');
    }

    // Log registration count on startup
    const toolCount = this._registry.getToolCount();
    console.log(
      `[lifecycle] EnhancedToolRegistry started with ${toolCount} registered tool(s)`
    );
  }

  async _doStop() {
    // Graceful shutdown: clear tool registrations and metadata
    const toolCount = this._registry.getToolCount();

    // Export tool list before clearing (for audit/logging)
    const tools = this._registry.export();

    // Clear all tools
    for (const [name] of this._registry.tools) {
      this._registry.removeTool(name);
    }

    console.log(
      `[lifecycle] EnhancedToolRegistry stopped — cleared ${toolCount} tool(s)`
    );
  }

  health() {
    const base = super.health();
    return {
      ...base,
      toolCount: this._registry.getToolCount(),
      lenientMode: this._registry.lenientMode
    };
  }
}

/**
 * Adapter for PermissionContext.
 *
 * Start: validates the permission context is configured.
 * Stop: disposes rate-limit timers and clears state.
 */
export class PermissionContextAdapter extends ComponentAdapter {
  /**
   * @param {import('./permission-context.js').PermissionContext} permissionContext
   * @param {object} [options]
   */
  constructor(permissionContext, options = {}) {
    super('PermissionContext', options);
    this._permissionContext = permissionContext;
  }

  /**
   * Get the underlying PermissionContext instance.
   * @returns {import('./permission-context.js').PermissionContext}
   */
  get permissionContext() {
    return this._permissionContext;
  }

  async _doStart() {
    if (!this._permissionContext || typeof this._permissionContext.canExecute !== 'function') {
      throw new Error('PermissionContext instance is invalid or missing canExecute()');
    }

    const deniedCount = this._permissionContext.getDeniedTools().length;
    console.log(
      `[lifecycle] PermissionContext started — ${deniedCount} denied tool(s), ` +
      `${this._permissionContext.getCheckCount()} prior check(s)`
    );
  }

  async _doStop() {
    // Dispose rate-limit timers and clear state
    this._permissionContext.dispose();

    console.log('[lifecycle] PermissionContext stopped — rate-limit timers disposed');
  }

  health() {
    const base = super.health();
    return {
      ...base,
      checkCount: this._permissionContext.getCheckCount(),
      deniedTools: this._permissionContext.getDeniedTools().length,
      rateLimitEnabled: this._permissionContext._rateLimitConfig?.enabled ?? false
    };
  }
}

/**
 * Adapter for SessionManager.
 *
 * Start: validates the session manager is configured.
 * Stop: saves all active sessions to persistent storage, then clears in-memory state.
 */
export class SessionManagerAdapter extends ComponentAdapter {
  /**
   * @param {import('./session-manager.js').SessionManager} sessionManager
   * @param {object} [options]
   */
  constructor(sessionManager, options = {}) {
    super('SessionManager', options);
    this._sessionManager = sessionManager;
  }

  /**
   * Get the underlying SessionManager instance.
   * @returns {import('./session-manager.js').SessionManager}
   */
  get sessionManager() {
    return this._sessionManager;
  }

  async _doStart() {
    if (!this._sessionManager || typeof this._sessionManager.getSession !== 'function') {
      throw new Error('SessionManager instance is invalid or missing getSession()');
    }

    const sessionCount = this._sessionManager.getSessionCount();
    console.log(
      `[lifecycle] SessionManager started — ${sessionCount} active session(s)`
    );
  }

  async _doStop() {
    // Save all active sessions to persistent storage
    const sessionIds = Array.from(this._sessionManager.sessions.keys());
    let savedCount = 0;
    let errorCount = 0;

    for (const sessionId of sessionIds) {
      try {
        await this._sessionManager.saveSession(sessionId);
        savedCount++;
      } catch (saveError) {
        console.error(
          `[lifecycle] Failed to save session '${sessionId}' during shutdown:`,
          saveError
        );
        errorCount++;
      }
    }

    // Clear in-memory state
    this._sessionManager.sessions.clear();
    this._sessionManager.metrics.clear();

    console.log(
      `[lifecycle] SessionManager stopped — saved ${savedCount}/${sessionIds.length} session(s)` +
      (errorCount > 0 ? ` (${errorCount} error(s))` : '')
    );
  }

  health() {
    const base = super.health();
    return {
      ...base,
      sessionCount: this._sessionManager.getSessionCount(),
      config: {
        maxContextTurns: this._sessionManager.config.maxContextTurns,
        maxBudgetTokens: this._sessionManager.config.maxBudgetTokens,
        compactAfterTurns: this._sessionManager.config.compactAfterTurns
      }
    };
  }
}

/**
 * Adapter for StreamingResponseHandler.
 *
 * Start: validates the handler is configured.
 * Stop: no-op (streaming handler is stateless), but logs the stop event.
 */
export class StreamingResponseHandlerAdapter extends ComponentAdapter {
  /**
   * @param {import('./streaming-responses.js').StreamingResponseHandler} handler
   * @param {object} [options]
   */
  constructor(handler, options = {}) {
    super('StreamingResponseHandler', options);
    this._handler = handler;
  }

  /**
   * Get the underlying StreamingResponseHandler instance.
   * @returns {import('./streaming-responses.js').StreamingResponseHandler}
   */
  get handler() {
    return this._handler;
  }

  async _doStart() {
    if (!this._handler || typeof this._handler.streamResponse !== 'function') {
      throw new Error(
        'StreamingResponseHandler instance is invalid or missing streamResponse()'
      );
    }

    console.log('[lifecycle] StreamingResponseHandler started');
  }

  async _doStop() {
    // StreamingResponseHandler is stateless — no cleanup needed.
    // Log for audit trail.
    console.log('[lifecycle] StreamingResponseHandler stopped (stateless — no cleanup)');
  }

  health() {
    const base = super.health();
    return {
      ...base,
      stateless: true
    };
  }
}

// ---------------------------------------------------------------------------
// Adapter Factory Functions
// ---------------------------------------------------------------------------

/**
 * Create a lifecycle adapter for an EnhancedToolRegistry.
 * @param {import('./tool-registry.js').EnhancedToolRegistry} registry
 * @param {object} [options]
 * @returns {ToolRegistryAdapter}
 */
export function createToolRegistryAdapter(registry, options = {}) {
  return new ToolRegistryAdapter(registry, options);
}

/**
 * Create a lifecycle adapter for a PermissionContext.
 * @param {import('./permission-context.js').PermissionContext} permissionContext
 * @param {object} [options]
 * @returns {PermissionContextAdapter}
 */
export function createPermissionContextAdapter(permissionContext, options = {}) {
  return new PermissionContextAdapter(permissionContext, options);
}

/**
 * Create a lifecycle adapter for a SessionManager.
 * @param {import('./session-manager.js').SessionManager} sessionManager
 * @param {object} [options]
 * @returns {SessionManagerAdapter}
 */
export function createSessionManagerAdapter(sessionManager, options = {}) {
  return new SessionManagerAdapter(sessionManager, options);
}

/**
 * Create a lifecycle adapter for a StreamingResponseHandler.
 * @param {import('./streaming-responses.js').StreamingResponseHandler} handler
 * @param {object} [options]
 * @returns {StreamingResponseHandlerAdapter}
 */
export function createStreamingResponseHandlerAdapter(handler, options = {}) {
  return new StreamingResponseHandlerAdapter(handler, options);
}

// ---------------------------------------------------------------------------
// LifecycleManager
// ---------------------------------------------------------------------------

/**
 * Orchestrates lifecycle management across all registered components.
 *
 * Features:
 * - Ordered start/stop with dependency awareness
 * - Graceful shutdown with configurable timeout
 * - Aggregate health reporting
 * - Event hooks for lifecycle events
 * - Error isolation (one component failure doesn't block others)
 */
export class LifecycleManager {
  /**
   * @param {object} [config]
   * @param {number} [config.shutdownTimeoutMs=10000] - Max time (ms) to wait for graceful shutdown
   * @param {object} [config.hooks] - Global lifecycle hooks: { onStart, onStop, onError, onHealthChange }
   */
  constructor(config = {}) {
    /** @type {Map<string, ComponentAdapter>} */
    this._components = new Map();

    /** @type {number} */
    this._shutdownTimeoutMs = config.shutdownTimeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS;

    /** @type {number} */
    this._startedAt = 0;

    /** @type {string} */
    this._status = STATUSES.CREATED;

    /** @type {object} */
    this._hooks = {
      onStart: null,
      onStop: null,
      onError: null,
      onHealthChange: null,
      ...(config.hooks || {})
    };
  }

  // -----------------------------------------------------------------------
  // Registration
  // -----------------------------------------------------------------------

  /**
   * Register a component adapter with the lifecycle manager.
   *
   * @param {ComponentAdapter} component - A ComponentAdapter instance
   * @returns {this} For chaining
   * @throws {Error} If component is not a ComponentAdapter, or name is already registered
   */
  register(component) {
    if (!(component instanceof ComponentAdapter)) {
      throw new Error(
        'LifecycleManager.register() requires a ComponentAdapter instance'
      );
    }

    if (this._components.has(component.name)) {
      throw new Error(
        `Component '${component.name}' is already registered with LifecycleManager`
      );
    }

    this._components.set(component.name, component);
    return this;
  }

  /**
   * Unregister a component by name.
   *
   * @param {string} name - Component name to unregister
   * @returns {boolean} True if the component was found and removed
   */
  unregister(name) {
    return this._components.delete(name);
  }

  // -----------------------------------------------------------------------
  // Lifecycle orchestration
  // -----------------------------------------------------------------------

  /**
   * Start all registered components in registration order.
   *
   * If a component fails to start, the error is collected and remaining
   * components still attempt to start. After all start attempts complete,
   * if any errors occurred, an aggregate error is thrown.
   *
   * @returns {Promise<void>}
   * @throws {AggregateError} If one or more components failed to start
   */
  async start() {
    if (this._components.size === 0) {
      console.warn('[lifecycle] LifecycleManager.start() called with no registered components');
      return;
    }

    this._startedAt = Date.now();
    this._status = STATUSES.STARTING;

    const errors = [];

    for (const [name, component] of this._components) {
      try {
        console.log(`[lifecycle] Starting component: ${name}`);
        await component.start();
        console.log(`[lifecycle] Component started: ${name}`);
      } catch (error) {
        console.error(`[lifecycle] Component failed to start: ${name} — ${error.message}`);
        errors.push({ name, error });

        // Emit global onError hook
        if (typeof this._hooks.onError === 'function') {
          try {
            this._hooks.onError(name, error);
          } catch (hookError) {
            console.warn('[lifecycle] Global onError hook error:', hookError);
          }
        }
      }
    }

    if (errors.length > 0) {
      this._status = STATUSES.ERROR;

      // Emit global onHealthChange
      if (typeof this._hooks.onHealthChange === 'function') {
        try {
          this._hooks.onHealthChange('LifecycleManager', STATUSES.STARTING, STATUSES.ERROR);
        } catch (hookError) {
          console.warn('[lifecycle] Global onHealthChange hook error:', hookError);
        }
      }

      throw new AggregateError(
        errors.map(e => e.error),
        `LifecycleManager: ${errors.length} component(s) failed to start: ` +
        errors.map(e => `'${e.name}'`).join(', ')
      );
    }

    this._status = STATUSES.RUNNING;

    // Emit global onStart hook
    if (typeof this._hooks.onStart === 'function') {
      try {
        this._hooks.onStart('LifecycleManager');
      } catch (hookError) {
        console.warn('[lifecycle] Global onStart hook error:', hookError);
      }
    }

    // Emit global onHealthChange
    if (typeof this._hooks.onHealthChange === 'function') {
      try {
        this._hooks.onHealthChange('LifecycleManager', STATUSES.STARTING, STATUSES.RUNNING);
      } catch (hookError) {
        console.warn('[lifecycle] Global onHealthChange hook error:', hookError);
      }
    }

    console.log(
      `[lifecycle] LifecycleManager started — ${this._components.size} component(s) running`
    );
  }

  /**
   * Gracefully stop all registered components in reverse registration order.
   *
   * Each component is given up to `shutdownTimeoutMs` to complete its stop.
   * If a component exceeds the timeout, it is force-stopped (status set to ERROR).
   * Errors are collected; an aggregate error is thrown if any component fails.
   *
   * @returns {Promise<void>}
   * @throws {AggregateError} If one or more components failed to stop
   */
  async stop() {
    if (this._components.size === 0) {
      this._status = STATUSES.STOPPED;
      return;
    }

    this._status = STATUSES.STOPPING;

    // Emit global onHealthChange
    if (typeof this._hooks.onHealthChange === 'function') {
      try {
        this._hooks.onHealthChange('LifecycleManager', STATUSES.RUNNING, STATUSES.STOPPING);
      } catch (hookError) {
        console.warn('[lifecycle] Global onHealthChange hook error:', hookError);
      }
    }

    // Stop in reverse registration order (last registered, first stopped)
    const componentNames = Array.from(this._components.keys()).reverse();
    const errors = [];

    for (const name of componentNames) {
      const component = this._components.get(name);
      if (!component) continue;

      // Skip components that are already stopped or in error
      if (component.status === STATUSES.STOPPED) continue;

      try {
        console.log(`[lifecycle] Stopping component: ${name}`);

        // Race the component's stop against the shutdown timeout
        await this._withTimeout(
          component.stop(),
          this._shutdownTimeoutMs,
          `Component '${name}' exceeded shutdown timeout (${this._shutdownTimeoutMs}ms)`
        );

        console.log(`[lifecycle] Component stopped: ${name}`);
      } catch (error) {
        console.error(`[lifecycle] Component failed to stop: ${name} — ${error.message}`);

        // Force-stop: mark as error so the manager can proceed
        try {
          component._setStatus(STATUSES.ERROR);
        } catch {
          // If status transition fails, force it directly
          component._status = STATUSES.ERROR;
        }

        errors.push({ name, error });

        // Emit global onError hook
        if (typeof this._hooks.onError === 'function') {
          try {
            this._hooks.onError(name, error);
          } catch (hookError) {
            console.warn('[lifecycle] Global onError hook error:', hookError);
          }
        }
      }
    }

    this._status = STATUSES.STOPPED;

    // Emit global onStop hook
    if (typeof this._hooks.onStop === 'function') {
      try {
        this._hooks.onStop('LifecycleManager');
      } catch (hookError) {
        console.warn('[lifecycle] Global onStop hook error:', hookError);
      }
    }

    // Emit global onHealthChange
    if (typeof this._hooks.onHealthChange === 'function') {
      try {
        this._hooks.onHealthChange('LifecycleManager', STATUSES.STOPPING, STATUSES.STOPPED);
      } catch (hookError) {
        console.warn('[lifecycle] Global onHealthChange hook error:', hookError);
      }
    }

    if (errors.length > 0) {
      throw new AggregateError(
        errors.map(e => e.error),
        `LifecycleManager: ${errors.length} component(s) failed to stop: ` +
        errors.map(e => `'${e.name}'`).join(', ')
      );
    }

    console.log(
      `[lifecycle] LifecycleManager stopped — ${this._components.size} component(s) shut down`
    );
  }

  /**
   * Execute a promise with a timeout.
   * @private
   * @param {Promise} promise
   * @param {number} ms - Timeout in milliseconds
   * @param {string} timeoutMessage
   * @returns {Promise}
   */
  async _withTimeout(promise, ms, timeoutMessage) {
    let timer;

    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error(timeoutMessage));
      }, ms);
    });

    try {
      return await Promise.race([promise, timeoutPromise]);
    } finally {
      clearTimeout(timer);
    }
  }

  // -----------------------------------------------------------------------
  // Health & status
  // -----------------------------------------------------------------------

  /**
   * Get aggregate health for all registered components.
   *
   * @returns {object} Health report with:
   *   - status: Overall status ('healthy' | 'degraded' | 'unhealthy')
   *   - components: Array of individual component health reports
   *   - uptime: Milliseconds since the manager was started
   *   - startedAt: ISO timestamp of when the manager was started
   *   - componentCount: Number of registered components
   */
  health() {
    const componentHealths = [];
    let allRunning = true;
    let anyError = false;

    for (const [name, component] of this._components) {
      const h = component.health();
      componentHealths.push(h);

      if (h.status === STATUSES.ERROR) {
        anyError = true;
        allRunning = false;
      } else if (h.status !== STATUSES.RUNNING) {
        allRunning = false;
      }
    }

    let overallStatus;
    if (anyError) {
      overallStatus = 'unhealthy';
    } else if (!allRunning) {
      overallStatus = 'degraded';
    } else {
      overallStatus = 'healthy';
    }

    const uptime = this._startedAt > 0 ? Date.now() - this._startedAt : 0;

    return {
      status: overallStatus,
      managerStatus: this._status,
      components: componentHealths,
      uptime,
      startedAt: this._startedAt > 0 ? new Date(this._startedAt).toISOString() : null,
      componentCount: this._components.size
    };
  }

  /**
   * Get the lifecycle status of the manager itself.
   * @returns {string}
   */
  getStatus() {
    return this._status;
  }

  /**
   * List all registered components with their current status.
   *
   * @returns {Array<{ name: string, status: string, ready: boolean }>}
   */
  listComponents() {
    const list = [];
    for (const [name, component] of this._components) {
      list.push({
        name,
        status: component.status,
        ready: component.ready()
      });
    }
    return list;
  }

  /**
   * Get a specific component adapter by name.
   *
   * @param {string} name - Component name
   * @returns {ComponentAdapter|undefined}
   */
  getComponent(name) {
    return this._components.get(name);
  }

  /**
   * Check if all registered components are ready.
   * @returns {boolean}
   */
  allReady() {
    for (const [, component] of this._components) {
      if (!component.ready()) return false;
    }
    return true;
  }
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

export { STATUSES };
