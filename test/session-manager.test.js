/**
 * Session Manager — token counting, compaction triggers, session CRUD
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { SessionManager } from '../src/session-manager.js';

describe('SessionManager', () => {
  let manager;

  before(() => {
    manager = new SessionManager({
      maxContextTurns: 3,
      maxBudgetTokens: 100,
      compactAfterTurns: 4,
      sessionDir: '.test-sessions'
    });
  });

  after(() => {
    // Clean up any sessions created during tests
    manager.sessions.clear();
    manager.metrics.clear();
  });

  describe('constructor', () => {
    it('should create instance with default config', () => {
      const m = new SessionManager();
      assert.strictEqual(m.config.maxContextTurns, 12);
      assert.strictEqual(m.config.maxBudgetTokens, 4000);
      assert.strictEqual(m.config.compactAfterTurns, 16);
      assert.strictEqual(m.config.sessionDir, '.openclaw/sessions');
      assert.ok(m.sessions instanceof Map);
      assert.ok(m.metrics instanceof Map);
    });

    it('should override defaults with provided config', () => {
      const m = new SessionManager({ maxContextTurns: 5, maxBudgetTokens: 2000 });
      assert.strictEqual(m.config.maxContextTurns, 5);
      assert.strictEqual(m.config.maxBudgetTokens, 2000);
    });

    it('should handle empty config', () => {
      const m = new SessionManager({});
      assert.strictEqual(m.config.maxContextTurns, 12);
    });

    it('should handle null config', () => {
      const m = new SessionManager(null);
      assert.strictEqual(m.config.maxContextTurns, 12);
    });

    it('should handle undefined config', () => {
      const m = new SessionManager(undefined);
      assert.strictEqual(m.config.maxContextTurns, 12);
    });
  });

  describe('getSession', () => {
    it('should create a new session when ID does not exist', () => {
      const session = manager.getSession('test-session-1');
      assert.ok(session);
      assert.strictEqual(session.id, 'test-session-1');
      assert.deepStrictEqual(session.messages, []);
      assert.deepStrictEqual(session.toolCalls, []);
      assert.strictEqual(session.usage.inputTokens, 0);
      assert.strictEqual(session.usage.outputTokens, 0);
      assert.strictEqual(session.turnCount, 0);
    });

    it('should return existing session when ID exists', () => {
      const session1 = manager.getSession('test-session-1');
      const session2 = manager.getSession('test-session-1');
      assert.strictEqual(session1, session2);
    });

    it('should create metrics entry for new session', () => {
      const session = manager.getSession('metrics-test');
      const metrics = manager.metrics.get('metrics-test');
      assert.ok(metrics);
      assert.ok(metrics.createdAt);
      assert.ok(metrics.lastAccessed);
      assert.strictEqual(metrics.compactionCount, 0);
    });

    it('should throw for empty sessionId', () => {
      assert.throws(() => manager.getSession(''), /Invalid sessionId/);
    });

    it('should throw for null sessionId', () => {
      assert.throws(() => manager.getSession(null), /Invalid sessionId/);
    });

    it('should throw for undefined sessionId', () => {
      assert.throws(() => manager.getSession(undefined), /Invalid sessionId/);
    });

    it('should throw for sessionId with path separators', () => {
      assert.throws(() => manager.getSession('../etc/passwd'), /Invalid sessionId/);
    });

    it('should throw for sessionId with special characters', () => {
      assert.throws(() => manager.getSession('test<script>'), /Invalid sessionId/);
    });
  });

  describe('addMessage', () => {
    it('should add a message to the session', () => {
      const session = manager.getSession('msg-test');
      manager.addMessage('msg-test', { role: 'user', content: 'Hello' });
      assert.strictEqual(session.messages.length, 1);
      assert.strictEqual(session.turnCount, 1);
    });

    it('should increment turnCount on each message', () => {
      const session = manager.getSession('turn-test');
      manager.addMessage('turn-test', { role: 'user', content: 'A' });
      manager.addMessage('turn-test', { role: 'assistant', content: 'B' });
      assert.strictEqual(session.turnCount, 2);
    });

    it('should handle invalid sessionId gracefully', () => {
      // Should not throw, just warn
      manager.addMessage('', { role: 'user', content: 'test' });
      assert.ok(true, 'Invalid sessionId handled without throw');
    });

    it('should handle null message gracefully', () => {
      const session = manager.getSession('null-msg');
      manager.addMessage('null-msg', null);
      assert.strictEqual(session.messages.length, 1);
    });
  });

  describe('updateMetrics', () => {
    it('should update token counts with numbers', () => {
      const session = manager.getSession('metrics-update');
      manager.updateMetrics('metrics-update', 100, 50);
      assert.strictEqual(session.usage.inputTokens, 100);
      assert.strictEqual(session.usage.outputTokens, 50);
    });

    it('should accumulate token counts', () => {
      const session = manager.getSession('metrics-accum');
      manager.updateMetrics('metrics-accum', 10, 20);
      manager.updateMetrics('metrics-accum', 30, 40);
      assert.strictEqual(session.usage.inputTokens, 40);
      assert.strictEqual(session.usage.outputTokens, 60);
    });

    it('should accept string input and call estimateTokens', () => {
      const session = manager.getSession('metrics-string');
      // "Hello world" = 11 chars, ceil(11/4) = 3 tokens
      manager.updateMetrics('metrics-string', 'Hello world', 'Hi');
      // "Hi" = 2 chars, ceil(2/4) = 1 token
      assert.strictEqual(session.usage.inputTokens, 3);
      assert.strictEqual(session.usage.outputTokens, 1);
    });

    it('should handle null/undefined token values as 0', () => {
      const session = manager.getSession('metrics-null');
      manager.updateMetrics('metrics-null', null, undefined);
      assert.strictEqual(session.usage.inputTokens, 0);
      assert.strictEqual(session.usage.outputTokens, 0);
    });

    it('should handle invalid sessionId gracefully', () => {
      manager.updateMetrics('', 10, 10);
      assert.ok(true, 'Invalid sessionId handled without throw');
    });
  });

  describe('shouldCompact', () => {
    it('should return false for non-existent session', () => {
      assert.strictEqual(manager.shouldCompact('nonexistent'), false);
    });

    it('should return false when turnCount is below threshold', () => {
      const session = manager.getSession('compact-low-turns');
      session.turnCount = 1;
      assert.strictEqual(manager.shouldCompact('compact-low-turns'), false);
    });

    it('should return false when token count is below threshold', () => {
      const session = manager.getSession('compact-low-tokens');
      session.turnCount = 10; // Above compactAfterTurns (4)
      // No messages, so totalTokens = 0, below 90% of 100
      assert.strictEqual(manager.shouldCompact('compact-low-tokens'), false);
    });

    it('should return true when both thresholds are met', () => {
      const session = manager.getSession('compact-trigger');
      session.turnCount = 5; // Above compactAfterTurns (4)
      // Add messages with enough content to exceed 90% of maxBudgetTokens (100)
      // Need totalTokens >= 90
      // Each "A" repeated 360 times = 360 chars, ceil(360/4) = 90 tokens
      session.messages.push(
        { role: 'user', content: 'A'.repeat(360) },
        { role: 'assistant', content: 'B'.repeat(360) }
      );
      assert.strictEqual(manager.shouldCompact('compact-trigger'), true);
    });

    it('should count image messages at 765 tokens each', () => {
      const session = manager.getSession('compact-image');
      session.turnCount = 5;
      // One image = 765 tokens, which exceeds 90% of 100
      session.messages.push({ type: 'image', content: 'base64data' });
      assert.strictEqual(manager.shouldCompact('compact-image'), true);
    });

    it('should handle messages with object content', () => {
      const session = manager.getSession('compact-object');
      session.turnCount = 5;
      session.messages.push({ role: 'user', content: { key: 'value' } });
      // JSON.stringify({key:"value"}) = 15 chars, ceil(15/4) = 4 tokens
      // 4 < 90, so should be false
      assert.strictEqual(manager.shouldCompact('compact-object'), false);
    });
  });

  describe('getTokenCount', () => {
    it('should return zeros for non-existent session', () => {
      const result = manager.getTokenCount('nonexistent');
      assert.deepStrictEqual(result, { input: 0, output: 0, total: 0, imageCount: 0 });
    });

    it('should count tokens from message content', () => {
      const session = manager.getSession('token-count-1');
      session.messages.push(
        { role: 'user', content: 'Hello' },     // 5 chars, ceil(5/4) = 2 input
        { role: 'assistant', content: 'World' } // 5 chars, ceil(5/4) = 2 output
      );
      const result = manager.getTokenCount('token-count-1');
      assert.strictEqual(result.input, 2);
      assert.strictEqual(result.output, 2);
      assert.strictEqual(result.total, 4);
      assert.strictEqual(result.imageCount, 0);
    });

    it('should count image messages at 765 tokens and increment imageCount', () => {
      const session = manager.getSession('token-count-image');
      session.messages.push(
        { role: 'user', content: 'text' },
        { type: 'image', content: 'base64data' }
      );
      const result = manager.getTokenCount('token-count-image');
      assert.strictEqual(result.input, 766); // 1 (text) + 765 (image)
      assert.strictEqual(result.output, 0);
      assert.strictEqual(result.imageCount, 1);
    });

    it('should handle empty messages array', () => {
      const session = manager.getSession('token-count-empty');
      session.messages = [];
      const result = manager.getTokenCount('token-count-empty');
      assert.deepStrictEqual(result, { input: 0, output: 0, total: 0, imageCount: 0 });
    });

    it('should handle messages with object content', () => {
      const session = manager.getSession('token-count-obj');
      session.messages.push(
        { role: 'user', content: { nested: { data: 'test' } } }
      );
      const result = manager.getTokenCount('token-count-obj');
      assert.ok(result.input > 0);
      assert.strictEqual(result.output, 0);
    });

    it('should default unknown roles to input', () => {
      const session = manager.getSession('token-count-role');
      session.messages.push(
        { role: 'system', content: 'system prompt' } // 13 chars, ceil(13/4) = 4 input
      );
      const result = manager.getTokenCount('token-count-role');
      assert.strictEqual(result.input, 4);
      assert.strictEqual(result.output, 0);
    });
  });

  describe('compactSession', () => {
    it('should use speculative compaction ladder (Tier 2 extractive summary)', async () => {
      const session = manager.getSession('compact-action');
      for (let i = 0; i < 6; i++) {
        session.messages.push({ role: 'user', content: `msg-${i}` });
      }
      session.turnCount = 6;
      const result = await manager.compactSession('compact-action');
      // Tier 2 replaces summarized messages with a summary note + tail
      assert.ok(result.level === 2 || result.level === 3);
      // Should have summary message + tail messages
      assert.ok(session.messages.length >= 1);
      // First message should be the summary (if Tier 2 was used)
      if (result.level === 2) {
        assert.strictEqual(session.messages[0].type, 'compacted_summary');
        assert.ok(session.summaryCache);
        assert.ok(session.summaryCache.summary.includes('msg-'));
      }
    });

    it('should increment compactionCount metric', async () => {
      const session = manager.getSession('compact-metric');
      session.messages.push({ role: 'user', content: 'test' });
      await manager.compactSession('compact-metric');
      const metrics = manager.metrics.get('compact-metric');
      assert.strictEqual(metrics.compactionCount, 1);
    });

    it('should handle non-existent session gracefully', async () => {
      await manager.compactSession('nonexistent');
      assert.ok(true, 'Non-existent session handled without throw');
    });

    it('should handle invalid sessionId gracefully', async () => {
      await manager.compactSession('');
      assert.ok(true, 'Invalid sessionId handled without throw');
    });

    it('should preserve bounded structured rows and ISO dates in fallback summaries', async () => {
      const preservingManager = new SessionManager({ maxBudgetTokens: 1000, compactAfterTurns: 1 });
      const session = preservingManager.getSession('compact-structured');
      session.messages.push({
        role: 'assistant',
        content: 'The final rotation is ready.\n| Agent | Sunday |\n| --- | --- |\n| Admon | 8am-4pm |\nDeadline: 2026-07-21'
      });
      session.messages.push({ role: 'user', content: 'Continue with the final rotation.' });
      const result = await preservingManager.compactSession('compact-structured');
      assert.strictEqual(result.level, 2);
      const summary = session.summaryCache.summary;
      assert.ok(summary.includes('Admon | 8am-4pm'));
      assert.ok(summary.includes('2026-07-21'));
    });

    it('should retain bounded serializable object content instead of a placeholder', async () => {
      const preservingManager = new SessionManager({ maxBudgetTokens: 1000, compactAfterTurns: 1 });
      const session = preservingManager.getSession('compact-object-summary');
      session.messages.push({ role: 'tool', content: { owner: 'Admon', shift: 'Sunday' } });
      session.messages.push({ role: 'user', content: 'Use the tool result.' });
      const result = await preservingManager.compactSession('compact-object-summary');
      assert.strictEqual(result.level, 2);
      assert.ok(session.summaryCache.summary.includes('"shift":"Sunday"'));
    });
  });

  describe('recordToolCall / recordToolResult', () => {
    it('should record a tool call', () => {
      const session = manager.getSession('tool-record');
      manager.recordToolCall('tool-record', 'test-tool', { arg: 1 });
      assert.strictEqual(session.toolCalls.length, 1);
      assert.strictEqual(session.toolCalls[0].toolName, 'test-tool');
    });

    it('should record a tool result matching the most recent call', () => {
      const session = manager.getSession('tool-result');
      manager.recordToolCall('tool-result', 'tool-a', {});
      manager.recordToolCall('tool-result', 'tool-b', {});
      manager.recordToolResult('tool-result', 'tool-b', { status: 'ok' });
      const toolB = session.toolCalls[1];
      assert.deepStrictEqual(toolB.result, { status: 'ok' });
    });

    it('matches overlapping calls without IDs to the most recent unfinished call', () => {
      const session = manager.getSession('pending-tools');
      manager.recordToolCall(session.id, 'probe', {});
      manager.recordToolCall(session.id, 'probe', {});
      manager.recordToolResult(session.id, 'probe', undefined);
      manager.recordToolResult(session.id, 'probe', 'first');
      assert.strictEqual(session.toolCalls[0].result, 'first');
      assert.ok(session.toolCalls[1].resultTimestamp);
      assert.strictEqual(session.toolCalls[1].result, undefined);
    });

    it('keeps the tool result fallback when only the completion has an ID', () => {
      const session = manager.getSession('completion-id');
      manager.recordToolCall(session.id, 'probe', {});
      manager.recordToolCall(session.id, 'probe', {}, 'other');
      manager.recordToolResult(session.id, 'probe', 'done', 'completion');
      assert.strictEqual(session.toolCalls[0].result, 'done');
      assert.strictEqual(session.toolCalls[1].resultTimestamp, undefined);
    });

    it('should handle invalid sessionId gracefully', () => {
      manager.recordToolCall('', 'tool', {});
      manager.recordToolResult('', 'tool', {});
      assert.ok(true, 'Invalid sessionId handled without throw');
    });
  });

  describe('getSessionCount', () => {
    it('should return the number of sessions', () => {
      const count = manager.getSessionCount();
      assert.ok(count >= 0);
    });
  });

  describe('exportSession', () => {
    it('should return session data with metrics', () => {
      const session = manager.getSession('export-test');
      const exported = manager.exportSession('export-test');
      assert.ok(exported);
      assert.strictEqual(exported.id, 'export-test');
      assert.ok(exported.metrics);
    });

    it('should return null for non-existent session', () => {
      assert.strictEqual(manager.exportSession('nonexistent'), null);
    });
  });

  describe('setRuntime', () => {
    it('should set runtime reference', () => {
      const m = new SessionManager();
      const runtime = { name: 'test' };
      m.setRuntime(runtime);
      assert.strictEqual(m.runtime, runtime);
    });
  });
});
