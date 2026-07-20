/**
 * Permission Context
 *
 * Permission-aware tool execution from Claude Code patterns
 *
 * Rate Limiting:
 *   Per-user, per-tool sliding window rate limiter using in-memory Map storage.
 *   Tracks request timestamps and evicts expired entries on a configurable interval.
 */

const DEFAULT_CLEANUP_INTERVAL_MS = 60000;

/**
 * Normalize restrictedResources config into a Map.
 * Accepts a Map, an array of [toolName, resources] entries, or a plain
 * object ({ toolName: resources }) — the natural JSON config shape.
 *
 * @param {Map|Array|Object|null|undefined} value
 * @returns {Map<string, string[]>}
 */
function normalizeRestrictedResources(value) {
  if (!value) return new Map();
  if (value instanceof Map || Array.isArray(value)) return new Map(value);
  if (typeof value === 'object') return new Map(Object.entries(value));
  return new Map();
}

export class PermissionContext {
  constructor(config) {
    config = config ?? {};
    this.config = config;
    this.runtime = null;
    this.checkCount = 0;
    this.deniedTools = new Set(config.deniedTools || []);
    this.restrictedResources = normalizeRestrictedResources(config.restrictedResources);

    // Rate limiting state
    this._rateLimitStore = new Map();
    this._rateLimitConfig = this._resolveRateLimitConfig(config.rateLimit);
    this._cleanupTimer = null;

    this._initRateLimiter();
  }

  /**
   * Resolve and validate the rate limit configuration with defaults.
   */
  _resolveRateLimitConfig(rateLimit) {
    if (!rateLimit || rateLimit.enabled === false) {
      return { enabled: false };
    }

    return {
      enabled: rateLimit.enabled !== false,
      defaultMaxRequests: Number.isFinite(rateLimit.defaultMaxRequests)
        ? rateLimit.defaultMaxRequests
        : 60,
      defaultWindowMs: Number.isFinite(rateLimit.defaultWindowMs)
        ? rateLimit.defaultWindowMs
        : 60000,
      cleanupIntervalMs: Number.isFinite(rateLimit.cleanupIntervalMs)
        ? rateLimit.cleanupIntervalMs
        : DEFAULT_CLEANUP_INTERVAL_MS,
      overrides: rateLimit.overrides || {}
    };
  }

  /**
   * Initialise the rate limiter: start periodic cleanup timer.
   */
  _initRateLimiter() {
    if (!this._rateLimitConfig.enabled) return;

    this._clearCleanupTimer();

    this._cleanupTimer = setInterval(() => {
      this._cleanupExpired();
    }, this._rateLimitConfig.cleanupIntervalMs);

    // Allow the timer to not block process exit
    if (this._cleanupTimer && this._cleanupTimer.unref) {
      this._cleanupTimer.unref();
    }
  }

  /**
   * Clear the cleanup timer if it exists.
   */
  _clearCleanupTimer() {
    if (this._cleanupTimer !== null) {
      clearInterval(this._cleanupTimer);
      this._cleanupTimer = null;
    }
  }

  /**
   * Get the effective rate limit config for a specific user+tool combination.
   * Falls back to defaults if no override is configured.
   */
  _getRateLimitConfig(user, toolName) {
    const cfg = this._rateLimitConfig;
    if (!cfg.enabled) return null;

    const key = `${user.id}:${toolName}`;
    const override = cfg.overrides?.[key];

    if (override) {
      return {
        maxRequests: Number.isFinite(override.maxRequests)
          ? override.maxRequests
          : cfg.defaultMaxRequests,
        windowMs: Number.isFinite(override.windowMs)
          ? override.windowMs
          : cfg.defaultWindowMs
      };
    }

    return {
      maxRequests: cfg.defaultMaxRequests,
      windowMs: cfg.defaultWindowMs
    };
  }

  /**
   * Build the storage key for a user+tool combination.
   */
  _storageKey(user, toolName) {
    return `${user.id}:${toolName}`;
  }

  /**
   * Check rate limits for user/tool combination.
   *
   * Implements a sliding window algorithm:
   * - Tracks timestamps of recent requests per user+tool key
   * - On each check, filters out timestamps outside the window
   * - If the count of in-window timestamps >= maxRequests, the request is rate-limited
   *
   * @param {object} user - User object with at least { id }
   * @param {string} toolName - Name of the tool being checked
   * @returns {{ exceeded: boolean, remaining: number, resetAt: number, totalLimit: number, reason?: string }}
   */
  checkRateLimit(user, toolName) {
    const effectiveConfig = this._getRateLimitConfig(user, toolName);

    // Rate limiting disabled — always allow
    if (!effectiveConfig) {
      return {
        exceeded: false,
        remaining: Infinity,
        resetAt: 0,
        totalLimit: Infinity
      };
    }

    const { maxRequests, windowMs } = effectiveConfig;
    const now = Date.now();
    const key = this._storageKey(user, toolName);
    const windowStart = now - windowMs;

    // Retrieve or initialise the entry for this user+tool
    let entry = this._rateLimitStore.get(key);
    if (!entry) {
      entry = { timestamps: [], config: effectiveConfig };
      this._rateLimitStore.set(key, entry);
    }

    // Prune timestamps outside the current window
    const valid = [];
    for (let i = 0; i < entry.timestamps.length; i++) {
      if (entry.timestamps[i] >= windowStart) {
        valid.push(entry.timestamps[i]);
      }
    }
    entry.timestamps = valid;

    // Check if limit is exceeded
    const exceeded = entry.timestamps.length >= maxRequests;

    if (exceeded) {
      // resetAt = when the oldest in-window timestamp falls out of the window
      const oldest = entry.timestamps[0];
      const resetAt = oldest + windowMs;

      return {
        exceeded: true,
        remaining: 0,
        resetAt,
        totalLimit: maxRequests,
        reason: `Rate limit exceeded for tool '${toolName}'. Limit: ${maxRequests} requests per ${windowMs}ms. Resets at ${new Date(resetAt).toISOString()}`
      };
    }

    // Record this request timestamp
    entry.timestamps.push(now);

    return {
      exceeded: false,
      remaining: maxRequests - entry.timestamps.length,
      resetAt: now + windowMs,
      totalLimit: maxRequests
    };
  }

  /**
   * Periodic cleanup: remove entries that have no timestamps within their window.
   * Runs every cleanupIntervalMs (default 60s).
   */
  _cleanupExpired() {
    if (!this._rateLimitConfig.enabled) return;

    const now = Date.now();

    for (const [key, entry] of this._rateLimitStore.entries()) {
      const windowMs = entry.config.windowMs;
      const windowStart = now - windowMs;

      // Prune expired timestamps
      const valid = [];
      for (let i = 0; i < entry.timestamps.length; i++) {
        if (entry.timestamps[i] >= windowStart) {
          valid.push(entry.timestamps[i]);
        }
      }

      if (valid.length === 0) {
        // Entire entry is expired — remove it
        this._rateLimitStore.delete(key);
      } else {
        entry.timestamps = valid;
      }
    }
  }

  /**
   * Get current rate limit status for all tracked user+tool combinations.
   * Useful for metrics and monitoring.
   *
   * @returns {Array<{ user: string, tool: string, current: number, max: number, windowMs: number, resetAt: number }>}
   */
  getRateLimitStatus() {
    if (!this._rateLimitConfig.enabled) return [];

    const now = Date.now();
    const statuses = [];

    for (const [key, entry] of this._rateLimitStore.entries()) {
      const colonIdx = key.indexOf(':');
      const userId = key.slice(0, colonIdx);
      const toolName = key.slice(colonIdx + 1);
      const windowMs = entry.config.windowMs;
      const windowStart = now - windowMs;

      // Count in-window timestamps
      let count = 0;
      let oldest = Infinity;
      for (let i = 0; i < entry.timestamps.length; i++) {
        if (entry.timestamps[i] >= windowStart) {
          count++;
          if (entry.timestamps[i] < oldest) oldest = entry.timestamps[i];
        }
      }

      statuses.push({
        user: userId,
        tool: toolName,
        current: count,
        max: entry.config.maxRequests,
        windowMs,
        resetAt: count > 0 ? oldest + windowMs : now
      });
    }

    return statuses;
  }

  setRuntime(runtime) {
    this.runtime = runtime;
  }

  /**
   * Check if a tool can be executed in given context
   */
  canExecute(toolName, user, resource = null) {
    this.checkCount++;

    // CRITICAL: Deny if user is missing (permission bypass prevention)
    if (!user || !user.id) {
      return {
        allowed: false,
        reason: 'User context required to execute tools',
        constraints: { requiredUser: true }
      };
    }

    // Admin users bypass all deny-list checks
    const isAdmin = user.roles?.includes('admin');
    if (!isAdmin) {
      // Check if tool is in deny list
      if (this.deniedTools.has(toolName)) {
        return {
          allowed: false,
          reason: `Tool '${toolName}' is denied`,
          constraints: {}
        };
      }

      // Check if tool name starts with denied prefix
      for (const denied of this.deniedTools) {
        if (toolName.startsWith(denied + ':')) {
          return {
            allowed: false,
            reason: `Tool category '${denied}' is denied`,
            constraints: {}
          };
        }
      }
    }

    // Check user permissions (user is guaranteed to exist at this point)
    if (!this.userHasPermission(user, toolName)) {
      return {
        allowed: false,
        reason: `User '${user.id}' lacks permission for tool '${toolName}'`,
        constraints: { requiredRole: 'admin' }
      };
    }

    // Check resource restrictions
    if (resource && this.isResourceRestricted(resource, toolName)) {
      return {
        allowed: false,
        reason: `Resource '${resource}' is restricted for tool '${toolName}'`,
        constraints: { allowedResources: this.restrictedResources.get(toolName) }
      };
    }

    // Check rate limiting
    const rateLimit = this.checkRateLimit(user, toolName);
    if (rateLimit.exceeded) {
      return {
        allowed: false,
        reason: rateLimit.reason,
        constraints: { resetAt: rateLimit.resetAt }
      };
    }

    return {
      allowed: true,
      reason: 'Permission granted',
      constraints: {}
    };
  }

  /**
   * Check if user has permission to execute tool.
   *
   * Default policy: allow all authenticated users. Blocking is handled
   * via the deny-list in canExecute (config.deniedTools). To restrict
   * specific tools to admins or explicit grants, add them to deniedTools
   * and override this method.
   */
  userHasPermission(user, toolName) {
    if (!user || !user.id) return false;

    // Admin users can execute any tool
    if (user.roles?.includes('admin')) return true;

    // If tool-specific permission is explicitly granted, honour it
    const toolPermissions = user.permissions?.[toolName];
    if (toolPermissions?.execute === true) return true;

    // Default: allow all authenticated users
    return true;
  }

  /**
   * Check if resource is restricted for tool
   */
  isResourceRestricted(resource, toolName) {
    const allowedResources = this.restrictedResources.get(toolName);
    if (!allowedResources) return false;

    // Prefix matching: resource is allowed if it starts with any allowed prefix
    return !allowedResources.some(prefix => resource.startsWith(prefix));
  }

  /**
   * Add tool to deny list
   */
  denyTool(toolName) {
    this.deniedTools.add(toolName);
  }

  /**
   * Remove tool from deny list
   */
  allowTool(toolName) {
    this.deniedTools.delete(toolName);
  }

  /**
   * Set restricted resources for a tool
   */
  restrictResource(toolName, resources) {
    this.restrictedResources.set(toolName, resources);
  }

  /**
   * Get all denied tools
   */
  getDeniedTools() {
    return Array.from(this.deniedTools);
  }

  /**
   * Get check count for metrics
   */
  getCheckCount() {
    return this.checkCount;
  }

  /**
   * Reset metrics
   */
  resetMetrics() {
    this.checkCount = 0;
  }

  /**
   * Clean up resources (timers, etc.) when the context is no longer needed.
   * Call this to prevent dangling timers.
   */
  dispose() {
    this._clearCleanupTimer();
    this._rateLimitStore.clear();
  }
}
