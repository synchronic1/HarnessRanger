/**
 * Runtime Injection Layer
 *
 * Manages conditional runtime reminders that are injected into the system prompt
 * based on session state (turn count, token usage, tool failures, topic detection,
 * budget pressure). Extends the Prompt Section Manager with classifier-triggered
 * reminder injection at runtime.
 *
 * Pattern: declarative reminder definitions with stateful evaluation,
 * cooldown-aware injection, and per-session persistence.
 */

// =========================================================================
// Types (JSDoc)
// =========================================================================

/**
 * @typedef {Object} ReminderCondition
 * @property {string} type - Condition type identifier
 *   'turnCount' | 'tokenUsage' | 'toolFailure' | 'topicDetected' | 'budgetPressure'
 * @property {number} [min] - Minimum threshold (turnCount)
 * @property {number} [minPercent] - Percentage threshold (tokenUsage, budgetPressure)
 * @property {string} [toolName] - Tool name filter (toolFailure)
 * @property {number} [count] - Failure count threshold (toolFailure)
 * @property {string[]} [keywords] - Topic keywords to detect (topicDetected)
 */

/**
 * @typedef {Object} Reminder
 * @property {string} name - snake_case identifier
 * @property {string} content - The reminder text to inject
 * @property {ReminderCondition} condition - Trigger condition
 * @property {number} priority - Higher = injected first
 * @property {number} maxInjectionCount - Max times this can fire per session
 * @property {number} cooldownTurns - Min turns between re-injections
 */

/**
 * @typedef {Object} SessionContext
 * @property {string} sessionId - Unique session identifier
 * @property {number} turnCount - Number of conversation turns so far
 * @property {number} tokenUsage - Tokens consumed so far
 * @property {number} tokenBudget - Maximum token budget for the session
 * @property {Object<string, number>} toolFailures - Map of toolName -> failure count
 * @property {string} [userMessage] - Current user message text (for topic detection)
 */

/**
 * @typedef {Object} InjectResult
 * @property {string} prompt - The system prompt with reminders appended
 * @property {Reminder[]} injected - Array of reminders that were injected
 */

/**
 * @typedef {Object} SessionReminderState
 * @property {Object<string, number>} injectionCounts - reminderName -> count
 * @property {Object<string, number>} lastInjectionTurns - reminderName -> turnCount
 */

// =========================================================================
// Constants
// =========================================================================

/**
 * Default reminders shipped with the runtime injector.
 *
 * @type {Reminder[]}
 */
export const DEFAULT_REMINDERS = [
  {
    name: 'long_conversation_reminder',
    content:
      'This conversation has been running for many turns. ' +
      'Prefer terse responses. Consider whether the user needs a summary ' +
      'of what has been discussed.',
    condition: { type: 'turnCount', min: 30 },
    priority: 10,
    maxInjectionCount: 3,
    cooldownTurns: 10,
  },
  {
    name: 'very_long_conversation_reminder',
    content:
      'This conversation is very long. Consider suggesting the user ' +
      'start a fresh session if the topic has shifted.',
    condition: { type: 'turnCount', min: 50 },
    priority: 5,
    maxInjectionCount: 2,
    cooldownTurns: 20,
  },
  {
    name: 'budget_pressure_reminder',
    content:
      'Token budget is running low. Keep responses concise. ' +
      'Avoid unnecessary tool calls.',
    condition: { type: 'budgetPressure', minPercent: 80 },
    priority: 20,
    maxInjectionCount: 5,
    cooldownTurns: 5,
  },
  {
    name: 'repeated_failure_reminder',
    content:
      'A tool has failed repeatedly. Consider an alternative approach ' +
      'or ask the user for guidance.',
    condition: { type: 'toolFailure', count: 3 },
    priority: 15,
    maxInjectionCount: 3,
    cooldownTurns: 8,
  },
];

// =========================================================================
// Condition Evaluators
// =========================================================================

/**
 * Evaluate a single condition against the session context.
 *
 * @param {ReminderCondition} condition
 * @param {SessionContext} context
 * @returns {boolean} - Whether the condition is met
 */
function evaluateCondition(condition, context) {
  switch (condition.type) {
    case 'turnCount': {
      return context.turnCount >= (condition.min ?? Infinity);
    }

    case 'tokenUsage': {
      if (context.tokenBudget <= 0) return false;
      const usedPercent = (context.tokenUsage / context.tokenBudget) * 100;
      return usedPercent >= (condition.minPercent ?? 100);
    }

    case 'toolFailure': {
      const toolName = condition.toolName;
      const threshold = condition.count ?? 1;
      const toolFailures = context.toolFailures ?? {};

      if (toolName) {
        // Check failures for a specific tool
        return (toolFailures[toolName] ?? 0) >= threshold;
      }

      // Check failures across all tools
      const totalFailures = Object.values(toolFailures).reduce(
        (sum, count) => sum + count,
        0,
      );
      return totalFailures >= threshold;
    }

    case 'topicDetected': {
      if (!context.userMessage || !condition.keywords?.length) return false;
      const lowerMessage = context.userMessage.toLowerCase();
      return condition.keywords.some((kw) =>
        lowerMessage.includes(kw.toLowerCase()),
      );
    }

    case 'budgetPressure': {
      if (context.tokenBudget <= 0) return false;
      const usedPercent = (context.tokenUsage / context.tokenBudget) * 100;
      return usedPercent >= (condition.minPercent ?? 100);
    }

    default:
      return false;
  }
}

// =========================================================================
// RuntimeInjector
// =========================================================================

export class RuntimeInjector {
  /**
   * @param {Object} [config]
   * @param {Reminder[]} [config.defaultReminders] - Override default reminders
   */
  constructor(config = {}) {
    /** @type {Map<string, Reminder>} */
    this.reminders = new Map();

    /**
     * Per-session reminder state.
     * @type {Map<string, SessionReminderState>}
     */
    this.sessionState = new Map();

    // Register default reminders (or overrides)
    const defaults = config.defaultReminders ?? DEFAULT_REMINDERS;
    for (const reminder of defaults) {
      this.registerReminder(reminder);
    }
  }

  // -----------------------------------------------------------------------
  // Reminder Registration
  // -----------------------------------------------------------------------

  /**
   * Register a new reminder definition.
   * Overwrites any existing reminder with the same name.
   *
   * @param {Reminder} reminder - Reminder definition
   * @returns {this} - For chaining
   * @throws {Error} - If validation fails
   */
  registerReminder(reminder) {
    this._validateReminder(reminder);
    this.reminders.set(reminder.name, { ...reminder });
    return this;
  }

  /**
   * Remove a registered reminder by name.
   *
   * @param {string} name - Reminder name (snake_case)
   * @returns {boolean} - true if removed, false if not found
   */
  removeReminder(name) {
    return this.reminders.delete(name);
  }

  /**
   * Get all currently registered reminders, sorted by priority descending.
   *
   * @returns {Reminder[]}
   */
  getActiveReminders() {
    return [...this.reminders.values()].sort((a, b) => b.priority - a.priority);
  }

  // -----------------------------------------------------------------------
  // Evaluation
  // -----------------------------------------------------------------------

  /**
   * Evaluate all registered reminders against the current session context.
   *
   * Checks each reminder's condition, injection count limit, and cooldown
   * before including it in the result. Returns reminders sorted by priority
   * (highest first).
   *
   * @param {SessionContext} sessionContext - Current session state
   * @returns {Reminder[]} - Reminders that should be injected
   */
  evaluate(sessionContext) {
    const { sessionId, turnCount } = sessionContext;
    const state = this._getOrCreateState(sessionId);

    const active = [];

    for (const reminder of this.reminders.values()) {
      // Check injection count limit
      const injectionCount = state.injectionCounts[reminder.name] ?? 0;
      if (injectionCount >= reminder.maxInjectionCount) continue;

      // Check cooldown
      const lastTurn = state.lastInjectionTurns[reminder.name] ?? -Infinity;
      if (turnCount - lastTurn < reminder.cooldownTurns) continue;

      // Evaluate condition
      if (!evaluateCondition(reminder.condition, sessionContext)) continue;

      active.push(reminder);
    }

    // Sort by priority descending (highest first)
    active.sort((a, b) => b.priority - a.priority);

    return active;
  }

  // -----------------------------------------------------------------------
  // Injection
  // -----------------------------------------------------------------------

  /**
   * Evaluate reminders and inject active ones into the system prompt.
   *
   * Appends each active reminder's content as a separate paragraph at the
   * end of the system prompt. Updates per-session injection tracking.
   *
   * @param {string} systemPrompt - The base system prompt
   * @param {SessionContext} sessionContext - Current session state
   * @returns {InjectResult} - The modified prompt and injected reminders
   */
  inject(systemPrompt, sessionContext) {
    const active = this.evaluate(sessionContext);
    const { sessionId, turnCount } = sessionContext;

    if (active.length === 0) {
      return { prompt: systemPrompt, injected: [] };
    }

    // Build appended reminder text
    const reminderBlocks = active.map((r) => r.content);
    const appended = '\n\n' + reminderBlocks.join('\n\n');

    // Update session state
    const state = this._getOrCreateState(sessionId);
    for (const reminder of active) {
      state.injectionCounts[reminder.name] =
        (state.injectionCounts[reminder.name] ?? 0) + 1;
      state.lastInjectionTurns[reminder.name] = turnCount;
    }

    return {
      prompt: systemPrompt + appended,
      injected: active,
    };
  }

  // -----------------------------------------------------------------------
  // Session State Management
  // -----------------------------------------------------------------------

  /**
   * Reset all reminder state for a session (injection counts, last injection turns).
   *
   * @param {string} sessionId - Session identifier
   */
  resetSession(sessionId) {
    this.sessionState.delete(sessionId);
  }

  /**
   * Get the current reminder state for a session.
   * Returns null if no state exists (session never had reminders injected).
   *
   * @param {string} sessionId - Session identifier
   * @returns {SessionReminderState | null}
   */
  getSessionState(sessionId) {
    return this.sessionState.get(sessionId) ?? null;
  }

  /**
   * Load reminder state for a session from persisted data.
   * Used by SessionManager when restoring a session from disk.
   *
   * @param {string} sessionId - Session identifier
   * @param {SessionReminderState} state - Previously persisted state
   */
  loadSessionState(sessionId, state) {
    this.sessionState.set(sessionId, {
      injectionCounts: { ...(state.injectionCounts ?? {}) },
      lastInjectionTurns: { ...(state.lastInjectionTurns ?? {}) },
    });
  }

  /**
   * Export reminder state for a session (for persistence alongside session data).
   *
   * @param {string} sessionId - Session identifier
   * @returns {SessionReminderState | null} - null if no state exists
   */
  exportSessionState(sessionId) {
    const state = this.sessionState.get(sessionId);
    if (!state) return null;

    return {
      injectionCounts: { ...state.injectionCounts },
      lastInjectionTurns: { ...state.lastInjectionTurns },
    };
  }

  // -----------------------------------------------------------------------
  // Internal Helpers
  // -----------------------------------------------------------------------

  /**
   * Validate a reminder definition.
   *
   * @param {Reminder} reminder
   * @throws {Error} - If validation fails
   */
  _validateReminder(reminder) {
    if (!reminder || typeof reminder !== 'object') {
      throw new Error('Reminder must be a non-null object');
    }

    if (typeof reminder.name !== 'string' || reminder.name.length === 0) {
      throw new Error('Reminder name must be a non-empty string');
    }

    if (!/^[a-z][a-z0-9_]*$/.test(reminder.name)) {
      throw new Error(
        `Reminder name must be snake_case: "${reminder.name}"`,
      );
    }

    if (typeof reminder.content !== 'string' || reminder.content.length === 0) {
      throw new Error('Reminder content must be a non-empty string');
    }

    if (!reminder.condition || typeof reminder.condition !== 'object') {
      throw new Error('Reminder condition must be a non-null object');
    }

    const validTypes = [
      'turnCount',
      'tokenUsage',
      'toolFailure',
      'topicDetected',
      'budgetPressure',
    ];
    if (!validTypes.includes(reminder.condition.type)) {
      throw new Error(
        `Invalid condition type "${reminder.condition.type}". ` +
        `Must be one of: ${validTypes.join(', ')}`,
      );
    }

    if (typeof reminder.priority !== 'number' || !Number.isFinite(reminder.priority)) {
      throw new Error('Reminder priority must be a finite number');
    }

    if (
      typeof reminder.maxInjectionCount !== 'number' ||
      !Number.isInteger(reminder.maxInjectionCount) ||
      reminder.maxInjectionCount < 0
    ) {
      throw new Error(
        'Reminder maxInjectionCount must be a non-negative integer',
      );
    }

    if (
      typeof reminder.cooldownTurns !== 'number' ||
      !Number.isInteger(reminder.cooldownTurns) ||
      reminder.cooldownTurns < 0
    ) {
      throw new Error('Reminder cooldownTurns must be a non-negative integer');
    }

    // Validate condition-specific fields
    const { condition } = reminder;
    switch (condition.type) {
      case 'turnCount':
        if (typeof condition.min !== 'number' || condition.min < 0) {
          throw new Error(
            'turnCount condition requires a non-negative "min" number',
          );
        }
        break;

      case 'tokenUsage':
      case 'budgetPressure':
        if (
          typeof condition.minPercent !== 'number' ||
          condition.minPercent < 0 ||
          condition.minPercent > 100
        ) {
          throw new Error(
            `${condition.type} condition requires "minPercent" between 0 and 100`,
          );
        }
        break;

      case 'toolFailure':
        if (condition.toolName !== undefined && typeof condition.toolName !== 'string') {
          throw new Error(
            'toolFailure condition "toolName" must be a string when provided',
          );
        }
        if (typeof condition.count !== 'number' || condition.count < 1) {
          throw new Error(
            'toolFailure condition requires "count" >= 1',
          );
        }
        break;

      case 'topicDetected':
        if (
          !Array.isArray(condition.keywords) ||
          condition.keywords.length === 0 ||
          !condition.keywords.every((k) => typeof k === 'string' && k.length > 0)
        ) {
          throw new Error(
            'topicDetected condition requires a non-empty array of non-empty keyword strings',
          );
        }
        break;
    }
  }

  /**
   * Get or create the reminder state for a session.
   *
   * @param {string} sessionId
   * @returns {SessionReminderState}
   */
  _getOrCreateState(sessionId) {
    if (!this.sessionState.has(sessionId)) {
      this.sessionState.set(sessionId, {
        injectionCounts: {},
        lastInjectionTurns: {},
      });
    }
    return this.sessionState.get(sessionId);
  }
}
