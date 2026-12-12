/**
 * Session Manager
 *
 * Token-aware session management with speculative context compaction.
 * Three-tier compaction ladder: cached summary + tail, on-the-fly summary + tail,
 * or slice-based fallback. Background speculative compaction pre-populates
 * the summary cache before the hard limit is reached.
 *
 * Pattern from Claude Code porting workspace
 */

import fs from 'fs/promises';
import path from 'path';
import { estimateTokens } from './streaming-responses.js';

/**
 * @typedef {Object} SummaryCache
 * @property {string} summary - The cached summary text
 * @property {number} summarizedUpTo - Index of the last summarized message
 * @property {number} tokenCount - Token count of the summary
 * @property {number} lastUpdated - Timestamp (ms since epoch)
 * @property {number} version - Incremented on each update
 */

/**
 * @typedef {Object} CompactionStatus
 * @property {number} level - The compaction tier used (1, 2, or 3; 0 = no compaction)
 * @property {number} summaryTokens - Token count of the summary (0 if Tier 3)
 * @property {number} messagesSummarized - Number of messages folded into the summary
 * @property {number} messagesKept - Number of messages retained verbatim
 */

/**
 * Default token reserve for summary output (32K tokens).
 * Subtracted from the budget before calculating what fits.
 */
const SUMMARY_TOKEN_RESERVE = 32000;

/**
 * Fraction of budget used for reserve when reserve exceeds total budget.
 */
const RESERVE_FALLBACK_FRACTION = 0.5;

/**
 * Fraction of messages to summarize (first N% of history).
 */
const SUMMARIZE_FRACTION = 0.95;

/**
 * Speculative trigger threshold as fraction of maxBudgetTokens.
 */
const SPECULATIVE_THRESHOLD = 0.9;

const MAX_PRESERVED_STRUCTURED_LINES = 20;
const MAX_PRESERVED_STRUCTURED_CHARS = 1200;

function truncateText(value, limit) {
  return value.length <= limit ? value : `${value.slice(0, limit)}…[truncated]`;
}

function preservedStructuredText(content) {
  const lines = content.split(/\r?\n/);
  const preserved = [];
  let inCodeBlock = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      inCodeBlock = !inCodeBlock;
      preserved.push(line);
    } else if (
      inCodeBlock ||
      /\|/.test(line) ||
      /^(?:[-*+]\s+|\d+[.)]\s+)/.test(trimmed) ||
      /\b\d{4}-\d{2}-\d{2}\b/.test(line) ||
      /\b(?:today|yesterday|tomorrow|last\s+(?:week|month|year)|\d+\s+(?:days?|weeks?|months?|years?)\s+ago)\b/i.test(line)
    ) {
      preserved.push(line);
    }
    if (preserved.length >= MAX_PRESERVED_STRUCTURED_LINES) break;
  }
  const unique = [...new Set(preserved.map((line) => line.trimEnd()).filter(Boolean))];
  return unique.length === 0 ? '' : truncateText(unique.join('\n'), MAX_PRESERVED_STRUCTURED_CHARS);
}

function stringifyStructuredContent(content) {
  try {
    return truncateText(JSON.stringify(content), MAX_PRESERVED_STRUCTURED_CHARS);
  } catch {
    return '[Unserializable structured data]';
  }
}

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
  constructor(config) {
    config = config ?? {};
    this.config = {
      maxContextTurns: config.maxContextTurns ?? 12,
      maxBudgetTokens: config.maxBudgetTokens ?? 4000,
      compactAfterTurns: config.compactAfterTurns ?? 16,
      sessionDir: config.sessionDir ?? '.openclaw/sessions',
      maxSessions: config.maxSessions ?? 1000,
      sessionTTL: config.sessionTTL ?? 86400000,
      ...config
    };

    this.sessions = new Map();
    this.metrics = new Map();
    // Correlate in-flight calls without persisting host identifiers in sessions.
    this._pendingCallIds = new WeakMap();

    /** @type {Set<string>} — sessions currently being compacted (mutex) */
    this._compacting = new Set();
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
      // Evict oldest sessions if at capacity (LRU eviction)
      this._evictIfNeeded();

      this.sessions.set(sessionId, {
        id: sessionId,
        messages: [],
        toolCalls: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        usage: { inputTokens: 0, outputTokens: 0 },
        turnCount: 0,
        summaryCache: null
      });

      this.metrics.set(sessionId, {
        createdAt: Date.now(),
        lastAccessed: Date.now(),
        compactionCount: 0
      });
    } else {
      // Update lastAccessed for LRU tracking
      const metrics = this.metrics.get(sessionId);
      if (metrics) {
        metrics.lastAccessed = Date.now();
      }
    }

    return this.sessions.get(sessionId);
  }

  /**
   * Evict sessions that exceed maxSessions (LRU) or have expired (TTL).
   * Called before creating a new session to keep memory bounded.
   * @private
   */
  _evictIfNeeded() {
    const now = Date.now();
    const maxSessions = this.config.maxSessions ?? 1000;
    const sessionTTL = this.config.sessionTTL ?? 86400000;

    // First pass: remove TTL-expired sessions
    for (const [id, metrics] of this.metrics) {
      if (now - metrics.lastAccessed > sessionTTL) {
        this.sessions.delete(id);
        this.metrics.delete(id);
        this._compacting.delete(id);
      }
    }

    // Second pass: if still over capacity, evict LRU (oldest lastAccessed)
    if (this.sessions.size >= maxSessions) {
      const entries = [...this.metrics.entries()]
        .sort((a, b) => a[1].lastAccessed - b[1].lastAccessed);

      const toEvict = this.sessions.size - maxSessions + 1;
      for (let i = 0; i < toEvict && i < entries.length; i++) {
        const [id] = entries[i];
        this.sessions.delete(id);
        this.metrics.delete(id);
        this._compacting.delete(id);
      }
    }
  }

  /**
   * Record a tool call in the session
   */
  recordToolCall(sessionId, toolName, params, toolCallId) {
    try {
      sanitizeSessionId(sessionId);
    } catch (error) {
      console.warn(`Invalid sessionId in recordToolCall: ${error.message}`);
      return;
    }

    const session = this.getSession(sessionId);
    const call = {
      toolName,
      params,
      timestamp: new Date().toISOString()
    };
    if (toolCallId != null) this._pendingCallIds.set(call, toolCallId);
    session.toolCalls.push(call);
  }

  /**
   * Record a tool execution result
   */
  recordToolResult(sessionId, toolName, result, toolCallId) {
    try {
      sanitizeSessionId(sessionId);
    } catch (error) {
      console.warn(`Invalid sessionId in recordToolResult: ${error.message}`);
      return;
    }

    const session = this.getSession(sessionId);

    // Prefer an exact ID, falling back by name only when an ID is missing.
    let call;
    for (let i = session.toolCalls.length - 1; i >= 0; i--) {
      const entry = session.toolCalls[i];
      if (entry.toolName !== toolName || entry.resultTimestamp) continue;
      const pendingId = this._pendingCallIds.get(entry);
      if (toolCallId == null || pendingId === toolCallId) {
        call = entry;
        break;
      }
      if (pendingId == null) call ??= entry;
    }
    if (call) {
      call.result = result;
      call.resultTimestamp = new Date().toISOString();
      this._pendingCallIds.delete(call);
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
   * Check if session should be compacted.
   *
   * Returns true when token usage reaches the speculative threshold (90% of
   * maxBudgetTokens). This triggers compactSession() which uses the three-tier
   * compaction ladder. The speculativeCompact() method is called separately
   * (not in the critical path) to pre-populate the summary cache.
   *
   * Uses estimateTokens() to count actual message content tokens
   * instead of relying on stored usage counters. Images are counted
   * at a flat 765 tokens each (Grok Build pattern).
   */
  shouldCompact(sessionId) {
    const session = this.sessions.get(sessionId);
    if (!session) return false;

    // Count tokens from actual message content
    let totalTokens = 0;
    for (const msg of session.messages) {
      if (!msg) continue;
      if (msg.type === 'image') {
        totalTokens += 765;
      } else if (typeof msg.content === 'string') {
        totalTokens += estimateTokens(msg.content);
      } else if (typeof msg.content === 'object' && msg.content !== null) {
        totalTokens += estimateTokens(msg.content);
      }
    }

    return (
      session.turnCount >= this.config.compactAfterTurns &&
      totalTokens >= this.config.maxBudgetTokens * SPECULATIVE_THRESHOLD
    );
  }

  /**
   * Compact session using the three-tier compaction ladder.
   *
   * @param {string} sessionId - The session to compact
   * @param {Function} [summarizer] - Optional async function (messages) => summaryString.
   *        If omitted, falls back to extractive summarization (first sentence of each message).
   * @returns {Promise<CompactionStatus|null>} Compaction result, or null if no-op
   */
  async compactSession(sessionId, summarizer) {
    try {
      sanitizeSessionId(sessionId);
    } catch (error) {
      console.warn(`Invalid sessionId in compactSession: ${error.message}`);
      return null;
    }

    const session = this.sessions.get(sessionId);
    if (!session) return null;

    // Compaction mutex: prevent concurrent compaction of the same session
    if (this._compacting.has(sessionId)) {
      return null;
    }
    this._compacting.add(sessionId);

    const messageCount = session.messages.length;
    if (messageCount === 0) {
      this._compacting.delete(sessionId);
      return null;
    }

    // Snapshot messages before compaction so the onCompact callback can
    // report exactly what was evicted (for spill-to-memory integrations).
    const beforeMessages = session.messages.slice();

    try {
      const result = await this._runCompactionLadder(session, summarizer);

      const metrics = this.metrics.get(sessionId);
      if (metrics) {
        metrics.compactionCount++;
      }

      // Notify listener (e.g. HeurChain bridge) with the evicted originals.
      // Fail-open: a listener error must never break compaction.
      if (typeof this.config.onCompact === 'function' && result.messagesSummarized > 0) {
        try {
          const evictedMessages = beforeMessages.slice(0, result.messagesSummarized);
          const maybePromise = this.config.onCompact({
            sessionId,
            level: result.level,
            summary: session.summaryCache?.summary ?? null,
            evictedMessages,
            messagesKept: result.messagesKept
          });
          if (maybePromise && typeof maybePromise.catch === 'function') {
            maybePromise.catch(() => {});
          }
        } catch {
          // Listener errors are intentionally swallowed
        }
      }

      console.log(
        `Compacted session ${sessionId}: ` +
        `tier ${result.level}, ` +
        `${result.messagesSummarized} summarized, ` +
        `${result.messagesKept} kept, ` +
        `${result.summaryTokens} summary tokens`
      );

      return result;
    } catch (error) {
      console.error(`Error compacting session ${sessionId}:`, error);
      // Fall back to Tier 3 (slice) on any error
      return this._applyTier3(session);
    } finally {
      this._compacting.delete(sessionId);
    }
  }

  /**
   * Run the three-tier compaction ladder.
   *
   * Tier 1: Use cached summary + last 5% of messages (if cache exists and fits)
   * Tier 2: Summarize first 95% on the fly + last 5% (if no cache, or cache doesn't fit)
   * Tier 3: Slice to maxContextTurns (last resort)
   *
   * @private
   */
  async _runCompactionLadder(session, summarizer) {
    const messageCount = session.messages.length;
    const splitIndex = Math.floor(messageCount * SUMMARIZE_FRACTION);
    const tailMessages = session.messages.slice(splitIndex);
    const tailTokens = this._countMessagesTokens(tailMessages);

    const budget = this.config.maxBudgetTokens;
    const reserve = Math.min(SUMMARY_TOKEN_RESERVE, budget * RESERVE_FALLBACK_FRACTION);
    const availableBudget = budget - reserve;

    // --- Tier 1: Use cached summary + last 5% ---
    const cache = session.summaryCache;
    if (cache && cache.summarizedUpTo >= splitIndex - 1) {
      const totalNeeded = cache.tokenCount + tailTokens;
      if (totalNeeded <= availableBudget) {
        return this._applyTier1(session, cache, tailMessages);
      }
    }

    // --- Tier 2: Summarize first 95% on the fly + last 5% ---
    try {
      const toSummarize = session.messages.slice(0, splitIndex);
      if (toSummarize.length > 0) {
        const summary = await this._summarizeMessages(toSummarize, summarizer);
        const summaryTokens = estimateTokens(summary);

        const totalNeeded = summaryTokens + tailTokens;
        if (totalNeeded <= availableBudget) {
          return this._applyTier2(session, summary, summaryTokens, splitIndex, tailMessages);
        }
      }
    } catch (summarizeError) {
      console.warn('Summarization failed in Tier 2, falling back to Tier 3:', summarizeError);
    }

    // --- Tier 3: Slice to maxContextTurns ---
    return this._applyTier3(session);
  }

  /**
   * Apply Tier 1 compaction: replace summarized messages with cached summary.
   * @private
   */
  _applyTier1(session, cache, tailMessages) {
    const summaryMessage = {
      role: 'system',
      content: `[Compacted Summary v${cache.version}]\n${cache.summary}`,
      type: 'compacted_summary'
    };

    const keptCount = tailMessages.length;
    session.messages = [summaryMessage, ...tailMessages];
    session.turnCount = Math.min(session.turnCount, 1 + keptCount);

    return {
      level: 1,
      summaryTokens: cache.tokenCount,
      messagesSummarized: cache.summarizedUpTo + 1,
      messagesKept: keptCount
    };
  }

  /**
   * Apply Tier 2 compaction: summarize first 95% on the fly, keep last 5%.
   * Also populates the summary cache for future use.
   * @private
   */
  _applyTier2(session, summary, summaryTokens, splitIndex, tailMessages) {
    const cache = session.summaryCache;
    session.summaryCache = {
      summary,
      summarizedUpTo: splitIndex - 1,
      tokenCount: summaryTokens,
      lastUpdated: Date.now(),
      version: (cache?.version || 0) + 1
    };

    const summaryMessage = {
      role: 'system',
      content: `[Compacted Summary v${session.summaryCache.version}]\n${summary}`,
      type: 'compacted_summary'
    };

    const keptCount = tailMessages.length;
    session.messages = [summaryMessage, ...tailMessages];
    session.turnCount = Math.min(session.turnCount, 1 + keptCount);

    return {
      level: 2,
      summaryTokens,
      messagesSummarized: splitIndex,
      messagesKept: keptCount
    };
  }

  /**
   * Apply Tier 3 compaction: slice to maxContextTurns (original behavior).
   * @private
   */
  _applyTier3(session) {
    const startIndex = Math.max(0, session.messages.length - this.config.maxContextTurns);
    const compactedMessages = session.messages.slice(startIndex);

    const removedCount = session.messages.length - compactedMessages.length;
    session.messages = compactedMessages;
    session.turnCount = Math.min(session.turnCount, this.config.maxContextTurns);

    return {
      level: 3,
      summaryTokens: 0,
      messagesSummarized: removedCount,
      messagesKept: compactedMessages.length
    };
  }

  /**
   * Speculative background compaction.
   *
   * Checks if token usage is at 90% of the budget threshold. If so, summarizes
   * the first 95% of messages into the summary cache. This is called proactively
   * (e.g., by a timer or after each message) so that when the hard limit fires,
   * the cache is ready for Tier 1 of the compaction ladder.
   *
   * This method is intentionally not in the critical path of addMessage().
   *
   * @param {string} sessionId - The session to speculatively compact
   * @param {Function} [summarizer] - Optional async function (messages) => summaryString
   * @returns {Promise<boolean>} True if speculative compaction was performed
   */
  async speculativeCompact(sessionId, summarizer) {
    try {
      sanitizeSessionId(sessionId);
    } catch (error) {
      console.warn(`Invalid sessionId in speculativeCompact: ${error.message}`);
      return false;
    }

    const session = this.sessions.get(sessionId);
    if (!session) return false;

    const messageCount = session.messages.length;
    if (messageCount === 0) return false;

    // Check if token usage is at the speculative threshold
    const tokenCount = this.getTokenCount(sessionId);
    if (tokenCount.total < this.config.maxBudgetTokens * SPECULATIVE_THRESHOLD) {
      return false;
    }

    // Check if summary already covers all messages (no-op)
    const cache = session.summaryCache;
    if (cache && cache.summarizedUpTo >= messageCount - 1) {
      return false;
    }

    // Calculate split point: first 95% of messages
    const splitIndex = Math.floor(messageCount * SUMMARIZE_FRACTION);
    const toSummarize = session.messages.slice(0, splitIndex);

    if (toSummarize.length === 0) return false;

    // Summarize the first 95% of messages
    const summary = await this._summarizeMessages(toSummarize, summarizer);
    const summaryTokens = estimateTokens(summary);

    // Update the summary cache
    session.summaryCache = {
      summary,
      summarizedUpTo: splitIndex - 1,
      tokenCount: summaryTokens,
      lastUpdated: Date.now(),
      version: (cache?.version || 0) + 1
    };

    console.log(
      `Speculative compaction for session ${sessionId}: ` +
      `summarized ${toSummarize.length} messages ` +
      `(${summaryTokens} tokens, v${session.summaryCache.version})`
    );

    return true;
  }

  /**
   * Get compaction status for a session.
   *
   * @param {string} sessionId
   * @returns {CompactionStatus|null} Status object, or null if session not found
   */
  getCompactionStatus(sessionId) {
    const session = this.sessions.get(sessionId);
    if (!session) return null;

    const cache = session.summaryCache;
    const messageCount = session.messages.length;

    // Determine the current compaction level by inspecting the first message
    let level = 3;
    let summaryTokens = 0;
    let messagesSummarized = 0;
    let messagesKept = messageCount;

    if (messageCount > 0 && session.messages[0]?.type === 'compacted_summary') {
      if (cache) {
        level = 1;
        summaryTokens = cache.tokenCount;
        messagesSummarized = cache.summarizedUpTo + 1;
        messagesKept = messageCount - 1;
      } else {
        // Summary message exists but no cache (shouldn't happen, but be safe)
        level = 2;
        summaryTokens = estimateTokens(session.messages[0].content || '');
        messagesSummarized = messageCount - 1;
        messagesKept = 1;
      }
    } else if (messageCount < this.config.maxContextTurns) {
      // No compaction has occurred
      level = 0;
    }

    return {
      level,
      summaryTokens,
      messagesSummarized,
      messagesKept
    };
  }

  /**
   * Summarize an array of messages into a single string.
   *
   * If a summarizer callback is provided, it is called with the messages array
   * and must return a summary string. Otherwise, falls back to extractive
   * summarization (first sentence of each message).
   *
   * @private
   * @param {Array} messages - Array of message objects
   * @param {Function} [summarizer] - Async (messages) => summaryString
   * @returns {Promise<string>} Summary text
   */
  async _summarizeMessages(messages, summarizer) {
    if (typeof summarizer === 'function') {
      return await summarizer(messages);
    }
    return this._extractiveSummarize(messages);
  }

  /**
   * Extractive summarization fallback.
   *
   * Extracts the first sentence of each message and preserves bounded rows,
   * lists, code, and date-bearing lines that would otherwise be lost. This is
   * a deterministic fallback, not a replacement for a host-provided summarizer.
   *
   * @private
   * @param {Array} messages - Array of message objects
   * @returns {string} Extractive summary
   */
  _extractiveSummarize(messages) {
    return messages
      .filter(m => m != null)
      .map(m => {
        const role = m.role || 'user';
        if (m.type === 'image') {
          return `[${role}]: [Image]`;
        }
        if (typeof m.content === 'string') {
          // Extract first sentence (split on sentence-ending punctuation followed by space)
          const trimmed = m.content.trim();
          const match = trimmed.match(/^(.+?[.!?])(?:\s|$)/);
          const firstSentence = match ? match[1] : trimmed;
          const structured = preservedStructuredText(trimmed);
          return structured
            ? `[${role}]: ${firstSentence}\n[Preserved structured content]\n${structured}`
            : `[${role}]: ${firstSentence}`;
        }
        if (typeof m.content === 'object' && m.content !== null) {
          return `[${role}]: [Structured data]\n${stringifyStructuredContent(m.content)}`;
        }
        return `[${role}]: [Empty]`;
      })
      .join('\n');
  }

  /**
   * Count tokens for an array of messages.
   *
   * @private
   * @param {Array} messages - Array of message objects
   * @returns {number} Total token count
   */
  _countMessagesTokens(messages) {
    let total = 0;
    for (const msg of messages) {
      if (!msg) continue;
      if (msg.type === 'image') {
        total += 765;
      } else if (typeof msg.content === 'string') {
        total += estimateTokens(msg.content);
      } else if (typeof msg.content === 'object' && msg.content !== null) {
        total += estimateTokens(msg.content);
      }
    }
    return total;
  }

  /**
   * Update session metrics
   *
   * Accepts either explicit token counts (numbers) or raw text (strings).
   * When a string is passed, estimateTokens() is used to derive the count.
   */
  updateMetrics(sessionId, inputTokens, outputTokens) {
    try {
      sanitizeSessionId(sessionId);
    } catch (error) {
      console.warn(`Invalid sessionId in updateMetrics: ${error.message}`);
      return;
    }

    const session = this.getSession(sessionId);

    const inputCount = typeof inputTokens === 'string'
      ? estimateTokens(inputTokens)
      : (inputTokens ?? 0);

    const outputCount = typeof outputTokens === 'string'
      ? estimateTokens(outputTokens)
      : (outputTokens ?? 0);

    session.usage.inputTokens += inputCount;
    session.usage.outputTokens += outputCount;

    const metrics = this.metrics.get(sessionId);
    if (metrics) {
      metrics.lastAccessed = Date.now();
    }
  }

  /**
   * Get token count for a session using estimateTokens().
   *
   * Counts tokens from actual message content rather than stored usage counters.
   * Images are counted at a flat 765 tokens each (Grok Build pattern).
   *
   * @param {string} sessionId
   * @returns {{ input: number, output: number, total: number, imageCount: number }}
   */
  getTokenCount(sessionId) {
    const session = this.sessions.get(sessionId);
    if (!session) {
      return { input: 0, output: 0, total: 0, imageCount: 0 };
    }

    let input = 0;
    let output = 0;
    let imageCount = 0;

    for (const msg of session.messages) {
      if (!msg) continue;
      if (msg.type === 'image') {
        imageCount++;
        input += 765;
        continue;
      }

      const role = msg.role || 'user';
      const content = msg.content;

      if (typeof content === 'string') {
        const tokens = estimateTokens(content);
        if (role === 'assistant') {
          output += tokens;
        } else {
          input += tokens;
        }
      } else if (typeof content === 'object' && content !== null) {
        const tokens = estimateTokens(content);
        if (role === 'assistant') {
          output += tokens;
        } else {
          input += tokens;
        }
      }
    }

    return { input, output, total: input + output, imageCount };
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
