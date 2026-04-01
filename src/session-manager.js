/**
 * Session Manager
 *
 * Token-aware session management with intelligent compaction
 * Pattern from Claude Code porting workspace
 */

import fs from 'fs/promises';
import path from 'path';

/**
 * Sanitize sessionId to prevent path traversal attacks
 * @param {string} sessionId - Raw session ID from user input
 * @returns {string} - Sanitized session ID safe for file paths
 * @throws {Error} - If sessionId is invalid
 */
function sanitizeSessionId(sessionId) {
  if (typeof sessionId !== 'string' || sessionId.length === 0) {
    throw new Error('Invalid sessionId: must be non-empty string');
  }
  // Only allow alphanumeric, hyphen, underscore (UUID-safe)
  if (!/^[a-zA-Z0-9_-]+$/.test(sessionId)) {
    throw new Error('Invalid sessionId: contains forbidden characters');
  }
  // Prevent directory traversal attempts
  const baseName = path.basename(sessionId);
  if (baseName !== sessionId) {
    throw new Error('Invalid sessionId: cannot contain path separators');
  }
  return sessionId;
}

export class SessionManager {
  constructor(config = {}) {
    this.config = {
      maxContextTurns: config.maxContextTurns ?? 12,
      maxBudgetTokens: config.maxBudgetTokens ?? 4000,
      compactAfterTurns: config.compactAfterTurns ?? 16,
      sessionDir: config.sessionDir ?? '.openclaw/sessions',
      ...config
    };

    this.sessions = new Map();
    this.metrics = new Map();
  }

  setRuntime(runtime) {
    this.runtime = runtime;
  }

  /**
   * Create or get a session
   */
  getSession(sessionId) {
    try {
      sanitizeSessionId(sessionId);
    } catch (error) {
      throw new Error(`Failed to get session: ${error.message}`);
    }

    if (!this.sessions.has(sessionId)) {
      this.sessions.set(sessionId, {
        id: sessionId,
        messages: [],
        toolCalls: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        usage: { inputTokens: 0, outputTokens: 0 },
        turnCount: 0
      });

      this.metrics.set(sessionId, {
        createdAt: Date.now(),
        lastAccessed: Date.now(),
        compactionCount: 0
      });
    }

    return this.sessions.get(sessionId);
  }

  /**
   * Record a tool call in the session
   */
  recordToolCall(sessionId, toolName, params) {
    try {
      sanitizeSessionId(sessionId);
    } catch (error) {
      console.warn(`Invalid sessionId in recordToolCall: ${error.message}`);
      return;
    }

    const session = this.getSession(sessionId);
    session.toolCalls.push({
      toolName,
      params,
      timestamp: new Date().toISOString()
    });
  }

  /**
   * Record a tool execution result
   */
  recordToolResult(sessionId, toolName, result) {
    try {
      sanitizeSessionId(sessionId);
    } catch (error) {
      console.warn(`Invalid sessionId in recordToolResult: ${error.message}`);
      return;
    }

    const session = this.getSession(sessionId);

    // Find the most recent tool call matching this tool name
    if (session.toolCalls.length > 0) {
      for (let i = session.toolCalls.length - 1; i >= 0; i--) {
        if (session.toolCalls[i].toolName === toolName) {
          session.toolCalls[i].result = result;
          session.toolCalls[i].resultTimestamp = new Date().toISOString();
          break;
        }
      }
    }

    session.updatedAt = new Date().toISOString();
  }

  /**
   * Add a message turn to the session
   */
  addMessage(sessionId, message) {
    try {
      sanitizeSessionId(sessionId);
    } catch (error) {
      console.warn(`Invalid sessionId in addMessage: ${error.message}`);
      return;
    }

    const session = this.getSession(sessionId);
    session.messages.push(message);
    session.turnCount++;
    session.updatedAt = new Date().toISOString();

    if (this.shouldCompact(sessionId)) {
      this.compactSession(sessionId);
    }
  }

  /**
   * Check if session should be compacted
   */
  shouldCompact(sessionId) {
    const session = this.sessions.get(sessionId);
    if (!session) return false;

    const totalTokens = session.usage.inputTokens + session.usage.outputTokens;
    return (
      session.turnCount >= this.config.compactAfterTurns &&
      totalTokens >= this.config.maxBudgetTokens * 0.9
    );
  }

  /**
   * Compact session by removing older messages
   */
  async compactSession(sessionId) {
    try {
      sanitizeSessionId(sessionId);
    } catch (error) {
      console.warn(`Invalid sessionId in compactSession: ${error.message}`);
      return;
    }

    const session = this.sessions.get(sessionId);
    if (!session) return;

    try {
      // Keep last N turns
      const startIndex = Math.max(0, session.messages.length - this.config.maxContextTurns);
      const compactedMessages = session.messages.slice(startIndex);

      session.messages = compactedMessages;
      session.turnCount = Math.min(session.turnCount, this.config.maxContextTurns);

      const metrics = this.metrics.get(sessionId);
      if (metrics) {
        metrics.compactionCount++;
      }

      console.log(`Compacted session ${sessionId}: kept last ${compactedMessages.length} messages`);
    } catch (error) {
      console.error(`Error compacting session ${sessionId}:`, error);
      throw error;
    }
  }

  /**
   * Update session metrics
   */
  updateMetrics(sessionId, inputTokens, outputTokens) {
    try {
      sanitizeSessionId(sessionId);
    } catch (error) {
      console.warn(`Invalid sessionId in updateMetrics: ${error.message}`);
      return;
    }

    const session = this.getSession(sessionId);
    session.usage.inputTokens += inputTokens;
    session.usage.outputTokens += outputTokens;

    const metrics = this.metrics.get(sessionId);
    if (metrics) {
      metrics.lastAccessed = Date.now();
    }
  }

  /**
   * Save session to persistent storage
   */
  async saveSession(sessionId) {
    try {
      sanitizeSessionId(sessionId);
    } catch (error) {
      console.warn(`Invalid sessionId in saveSession: ${error.message}`);
      return;
    }

    const session = this.sessions.get(sessionId);
    if (!session) return;

    try {
      await fs.mkdir(this.config.sessionDir, { recursive: true });
      const filePath = path.join(this.config.sessionDir, `${sessionId}.json`);
      await fs.writeFile(filePath, JSON.stringify(session, null, 2));
    } catch (error) {
      console.error(`Error saving session ${sessionId}:`, error);
      throw error;
    }
  }

  /**
   * Load session from persistent storage
   */
  async loadSession(sessionId) {
    try {
      sanitizeSessionId(sessionId);
    } catch (error) {
      console.warn(`Invalid sessionId in loadSession: ${error.message}`);
      return null;
    }

    try {
      const filePath = path.join(this.config.sessionDir, `${sessionId}.json`);
      const data = await fs.readFile(filePath, 'utf-8');
      const session = JSON.parse(data);
      this.sessions.set(sessionId, session);
      return session;
    } catch (error) {
      // Session doesn't exist or can't be read — return null
      return null;
    }
  }

  /**
   * Delete a session
   */
  async deleteSession(sessionId) {
    try {
      sanitizeSessionId(sessionId);
    } catch (error) {
      console.warn(`Invalid sessionId in deleteSession: ${error.message}`);
      return;
    }

    try {
      this.sessions.delete(sessionId);
      this.metrics.delete(sessionId);
      const filePath = path.join(this.config.sessionDir, `${sessionId}.json`);
      await fs.unlink(filePath);
    } catch (error) {
      console.error(`Error deleting session ${sessionId}:`, error);
    }
  }

  /**
   * Get session count
   */
  getSessionCount() {
    return this.sessions.size;
  }

  /**
   * Export session data
   */
  exportSession(sessionId) {
    const session = this.sessions.get(sessionId);
    if (!session) return null;

    return {
      ...session,
      metrics: this.metrics.get(sessionId)
    };
  }
}
