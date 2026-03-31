/**
 * Session Manager
 * 
 * Token-aware session management with intelligent compaction
 * Pattern from Claude Code porting workspace
 */

import fs from 'fs/promises';
import path from 'path';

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

    const session = this.sessions.get(sessionId);
    session.updatedAt = new Date().toISOString();
    
    if (this.metrics.has(sessionId)) {
      this.metrics.get(sessionId).lastAccessed = Date.now();
    }

    return session;
  }

  /**
   * Add a turn to the session
   */
  addTurn(sessionId, userMessage, assistantMessage, toolCalls = []) {
    const session = this.getSession(sessionId);

    session.messages.push({
      role: 'user',
      content: userMessage,
      timestamp: new Date().toISOString(),
      tokenCount: this.estimateTokens(userMessage)
    });

    session.messages.push({
      role: 'assistant',
      content: assistantMessage,
      timestamp: new Date().toISOString(),
      tokenCount: this.estimateTokens(assistantMessage)
    });

    session.toolCalls.push(...toolCalls);
    session.turnCount++;

    // Update usage
    session.usage.inputTokens += this.estimateTokens(userMessage);
    session.usage.outputTokens += this.estimateTokens(assistantMessage);

    return session;
  }

  /**
   * Record a tool call
   */
  recordToolCall(sessionId, toolName, params) {
    const session = this.getSession(sessionId);
    
    session.toolCalls.push({
      toolName,
      params,
      timestamp: new Date().toISOString(),
      status: 'pending'
    });
  }

  /**
   * Record tool result
   */
  recordToolResult(sessionId, toolName, result) {
    const session = this.getSession(sessionId);
    const lastCall = session.toolCalls[session.toolCalls.length - 1];

    if (lastCall && lastCall.toolName === toolName) {
      lastCall.result = result;
      lastCall.status = 'completed';
      lastCall.resultTokens = this.estimateTokens(JSON.stringify(result));
      lastCall.completedAt = new Date().toISOString();
    }
  }

  /**
   * Determine if session should be compacted
   */
  shouldCompact(sessionId) {
    const session = this.getSession(sessionId);
    
    // Compact if turn count exceeds threshold
    if (session.turnCount >= this.config.compactAfterTurns) {
      return true;
    }

    // Compact if token budget exceeded
    const totalTokens = session.usage.inputTokens + session.usage.outputTokens;
    if (totalTokens >= this.config.maxBudgetTokens * 0.9) {
      return true;
    }

    return false;
  }

  /**
   * Compact session by removing old messages
   */
  async compactSession(sessionId) {
    const session = this.getSession(sessionId);
    
    if (session.messages.length <= this.config.maxContextTurns) {
      return session;
    }

    // Keep summary of old messages
    const summary = this.generateSummary(session);
    
    // Remove oldest messages, keep recent ones
    const keepCount = Math.max(4, this.config.maxContextTurns);
    const removedMessages = session.messages.splice(0, session.messages.length - keepCount);

    // Add summary as first message if it exists
    if (summary) {
      session.messages.unshift({
        role: 'system',
        content: `[Session Summary]\n${summary}`,
        timestamp: new Date().toISOString(),
        isSummary: true
      });
    }

    // Update metrics
    const metrics = this.metrics.get(sessionId);
    if (metrics) {
      metrics.compactionCount++;
    }

    console.log(`✓ Compacted session ${sessionId}: removed ${removedMessages.length} messages`);
    return session;
  }

  /**
   * Generate summary of removed messages
   */
  generateSummary(session) {
    if (session.messages.length < 4) return null;

    // Simple summary: extract key points from old messages
    const oldMessages = session.messages.slice(0, -4);
    const summary = oldMessages
      .filter(m => m.role === 'assistant')
      .map(m => m.content.substring(0, 100) + '...')
      .slice(0, 3)
      .join('\n');

    return summary || null;
  }

  /**
   * Save session to disk
   */
  async saveSession(sessionId) {
    const session = this.getSession(sessionId);
    const dir = this.config.sessionDir;

    try {
      await fs.mkdir(dir, { recursive: true });
      const filePath = path.join(dir, `${sessionId}.json`);
      await fs.writeFile(filePath, JSON.stringify(session, null, 2));
      console.log(`✓ Saved session ${sessionId}`);
      return filePath;
    } catch (error) {
      console.error(`✗ Failed to save session ${sessionId}:`, error);
      throw error;
    }
  }

  /**
   * Load session from disk
   */
  async loadSession(sessionId) {
    const dir = this.config.sessionDir;
    const filePath = path.join(dir, `${sessionId}.json`);

    try {
      const data = await fs.readFile(filePath, 'utf8');
      const session = JSON.parse(data);
      this.sessions.set(sessionId, session);
      console.log(`✓ Loaded session ${sessionId}`);
      return session;
    } catch (error) {
      console.error(`✗ Failed to load session ${sessionId}:`, error);
      return null;
    }
  }

  /**
   * Delete a session
   */
  async deleteSession(sessionId) {
    const dir = this.config.sessionDir;
    const filePath = path.join(dir, `${sessionId}.json`);

    this.sessions.delete(sessionId);
    this.metrics.delete(sessionId);

    try {
      await fs.unlink(filePath);
      console.log(`✓ Deleted session ${sessionId}`);
    } catch (error) {
      // File may not exist
    }
  }

  /**
   * Estimate tokens in text
   */
  estimateTokens(text) {
    // Rough estimation: ~1 token per 4 characters
    if (!text) return 0;
    return Math.ceil(text.length / 4);
  }

  /**
   * Get session count
   */
  getSessionCount() {
    return this.sessions.size;
  }

  /**
   * Get session metrics
   */
  getSessionMetrics(sessionId) {
    const session = this.getSession(sessionId);
    const metrics = this.metrics.get(sessionId);

    return {
      sessionId,
      messageCount: session.messages.length,
      turnCount: session.turnCount,
      toolCalls: session.toolCalls.length,
      totalTokens: session.usage.inputTokens + session.usage.outputTokens,
      compactionCount: metrics?.compactionCount || 0
    };
  }

  /**
   * List all sessions
   */
  listSessions() {
    const sessions = [];
    
    for (const [id, session] of this.sessions) {
      sessions.push({
        id,
        createdAt: session.createdAt,
        updatedAt: session.updatedAt,
        messageCount: session.messages.length,
        turnCount: session.turnCount,
        totalTokens: session.usage.inputTokens + session.usage.outputTokens
      });
    }

    return sessions;
  }
}
