/**
 * Permission Context
 *
 * Permission-aware tool execution from Claude Code patterns
 */

export class PermissionContext {
  constructor(config = {}) {
    this.config = config;
    this.runtime = null;
    this.checkCount = 0;
    this.deniedTools = new Set(config.deniedTools || []);
    this.restrictedResources = new Map(config.restrictedResources || []);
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

    return !allowedResources.includes(resource);
  }

  /**
   * Check rate limits for user/tool combination
   */
  checkRateLimit(user, toolName) {
    // TODO: Implement actual rate limiting with Redis/cache
    // For now, allow all
    return { exceeded: false };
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
}
