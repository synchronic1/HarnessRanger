/**
 * Subagent Manager — comprehensive tests
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { SubagentManager, MAX_SUBAGENT_DEPTH } from '../src/subagent-manager.js';
import { EnhancedToolRegistry } from '../src/tool-registry.js';

describe('SubagentManager', () => {
  let mgr;

  before(() => {
    mgr = new SubagentManager({ defaultTTL: 100, cleanupInterval: 5000 });
  });

  after(() => {
    mgr.dispose();
  });

  describe('MAX_SUBAGENT_DEPTH', () => {
    it('should be 1', () => {
      assert.strictEqual(MAX_SUBAGENT_DEPTH, 1);
    });
  });

  describe('constructor', () => {
    it('should create instance with default config', () => {
      const m = new SubagentManager();
      assert.ok(m.subagents instanceof Map);
      assert.strictEqual(m.config.defaultTTL, 3600000);
      assert.strictEqual(m.config.cleanupInterval, 60000);
      assert.strictEqual(m.config.worktreeBaseDir, '.claude/worktrees');
      m.dispose();
    });

    it('should accept custom config', () => {
      const m = new SubagentManager({ defaultTTL: 5000, cleanupInterval: 10000 });
      assert.strictEqual(m.config.defaultTTL, 5000);
      assert.strictEqual(m.config.cleanupInterval, 10000);
      m.dispose();
    });

    it('should handle null config', () => {
      const m = new SubagentManager(null);
      assert.ok(m.subagents instanceof Map);
      m.dispose();
    });
  });

  describe('spawn', () => {
    it('should spawn a subagent and return an ID', () => {
      const id = mgr.spawn({
        name: 'test-agent',
        model: 'claude-sonnet-5',
        prompt: 'You are a test agent',
        tools: ['read', 'write'],
        isolation: 'none'
      });
      assert.ok(id);
      assert.strictEqual(typeof id, 'string');
    });

    it('should create subagent with correct fields', () => {
      const id = mgr.spawn({
        name: 'field-check',
        model: 'haiku-4.5',
        prompt: 'Check fields',
        tools: ['read'],
        isolation: 'none'
      });
      const s = mgr.getStatus(id);
      assert.strictEqual(s.name, 'field-check');
      assert.strictEqual(s.model, 'haiku-4.5');
      assert.strictEqual(s.prompt, 'Check fields');
      assert.deepStrictEqual(s.tools, ['read']);
      assert.strictEqual(s.isolation, 'none');
      assert.strictEqual(s.status, 'idle');
      assert.strictEqual(s.result, null);
      assert.ok(s.createdAt > 0);
      assert.strictEqual(s.completedAt, null);
      assert.deepStrictEqual(s.tokenUsage, { input: 0, output: 0 });
    });

    it('should apply defaults for optional fields', () => {
      const id = mgr.spawn({
        name: 'defaults',
        model: 'sonnet',
        prompt: 'Defaults test'
      });
      const s = mgr.getStatus(id);
      assert.deepStrictEqual(s.tools, []);
      assert.strictEqual(s.isolation, 'none');
    });

    it('should track depth at 0 for root-level spawns', () => {
      const id = mgr.spawn({
        name: 'root-level',
        model: 'sonnet',
        prompt: 'Root test'
      });
      assert.strictEqual(mgr.getDepth(id), 0);
      assert.strictEqual(mgr.getParentId(id), null);
    });

    it('should enforce depth-1 cap', () => {
      assert.throws(() => {
        mgr.spawn(
          { name: 'nested', model: 'haiku', prompt: 'Nested test' },
          { depth: 1 }
        );
      }, /maximum subagent depth/);
    });

    it('should enforce depth-1 cap at depth > 1', () => {
      assert.throws(() => {
        mgr.spawn(
          { name: 'deep', model: 'haiku', prompt: 'Deep test' },
          { depth: 5 }
        );
      }, /maximum subagent depth/);
    });

    it('should throw for null config', () => {
      assert.throws(() => mgr.spawn(null), /config object/);
    });

    it('should throw for missing name', () => {
      assert.throws(() => mgr.spawn({ model: 'haiku', prompt: 'x' }), /name/);
    });

    it('should throw for missing model', () => {
      assert.throws(() => mgr.spawn({ name: 'x', prompt: 'x' }), /model/);
    });

    it('should throw for missing prompt', () => {
      assert.throws(() => mgr.spawn({ name: 'x', model: 'haiku' }), /prompt/);
    });

    it('should associate with session when context has sessionId', () => {
      const id = mgr.spawn(
        { name: 'session-test', model: 'sonnet', prompt: 'Session test' },
        { sessionId: 'test-session-1' }
      );
      assert.strictEqual(mgr.getSessionId(id), 'test-session-1');
      const agents = mgr.getSubagentsBySession('test-session-1');
      assert.ok(agents.includes(id));
    });
  });

  describe('getStatus', () => {
    it('should return null for non-existent subagent', () => {
      assert.strictEqual(mgr.getStatus('nonexistent'), null);
    });

    it('should return subagent for valid ID', () => {
      const id = mgr.spawn({
        name: 'status-check',
        model: 'sonnet',
        prompt: 'Status check'
      });
      const s = mgr.getStatus(id);
      assert.ok(s);
      assert.strictEqual(s.id, id);
    });
  });

  describe('updateStatus', () => {
    it('should update to completed with result', () => {
      const id = mgr.spawn({
        name: 'complete-me',
        model: 'sonnet',
        prompt: 'Complete test'
      });
      const result = mgr.updateStatus(id, {
        status: 'completed',
        result: 'All done',
        tokenUsage: { input: 50, output: 25 }
      });
      assert.strictEqual(result, true);
      const s = mgr.getStatus(id);
      assert.strictEqual(s.status, 'completed');
      assert.strictEqual(s.result, 'All done');
      assert.ok(s.completedAt > 0);
      assert.strictEqual(s.tokenUsage.input, 50);
      assert.strictEqual(s.tokenUsage.output, 25);
    });

    it('should update to failed', () => {
      const id = mgr.spawn({
        name: 'fail-me',
        model: 'sonnet',
        prompt: 'Fail test'
      });
      mgr.updateStatus(id, { status: 'failed', result: 'Error occurred' });
      assert.strictEqual(mgr.getStatus(id).status, 'failed');
    });

    it('should return false for non-existent subagent', () => {
      assert.strictEqual(mgr.updateStatus('nonexistent', { status: 'completed' }), false);
    });

    it('should handle update without result', () => {
      const id = mgr.spawn({
        name: 'no-result',
        model: 'sonnet',
        prompt: 'No result test'
      });
      mgr.updateStatus(id, { status: 'completed' });
      assert.strictEqual(mgr.getStatus(id).result, null);
    });
  });

  describe('cancel', () => {
    it('should cancel an idle subagent', () => {
      const id = mgr.spawn({
        name: 'cancel-idle',
        model: 'sonnet',
        prompt: 'Cancel idle test'
      });
      assert.strictEqual(mgr.cancel(id), true);
      const s = mgr.getStatus(id);
      assert.strictEqual(s.status, 'failed');
      assert.ok(s.result.error);
      assert.strictEqual(s.result.error, 'Cancelled by parent');
    });

    it('should return false for already completed subagent', () => {
      const id = mgr.spawn({
        name: 'already-done',
        model: 'sonnet',
        prompt: 'Already done'
      });
      mgr.updateStatus(id, { status: 'completed' });
      assert.strictEqual(mgr.cancel(id), false);
    });

    it('should return false for already failed subagent', () => {
      const id = mgr.spawn({
        name: 'already-failed',
        model: 'sonnet',
        prompt: 'Already failed'
      });
      mgr.updateStatus(id, { status: 'failed' });
      assert.strictEqual(mgr.cancel(id), false);
    });

    it('should return false for non-existent subagent', () => {
      assert.strictEqual(mgr.cancel('nonexistent'), false);
    });
  });

  describe('listActive / listCompleted', () => {
    it('should list active subagents', () => {
      const id = mgr.spawn({
        name: 'active-one',
        model: 'sonnet',
        prompt: 'Active test'
      });
      const active = mgr.listActive();
      assert.ok(active.some(a => a.id === id));
    });

    it('should list completed subagents', () => {
      const completed = mgr.listCompleted();
      assert.ok(completed.length > 0);
      completed.forEach(s => {
        assert.ok(s.status === 'completed' || s.status === 'failed');
      });
    });

    it('should not include completed in active list', () => {
      const active = mgr.listActive();
      active.forEach(s => {
        assert.ok(s.status === 'idle' || s.status === 'running');
      });
    });
  });

  describe('recordTokenUsage', () => {
    it('should accumulate token usage', () => {
      const id = mgr.spawn({
        name: 'token-test',
        model: 'sonnet',
        prompt: 'Token test'
      });
      mgr.recordTokenUsage(id, 100, 50);
      mgr.recordTokenUsage(id, 25, 10);
      const s = mgr.getStatus(id);
      assert.strictEqual(s.tokenUsage.input, 125);
      assert.strictEqual(s.tokenUsage.output, 60);
    });

    it('should return false for non-existent subagent', () => {
      assert.strictEqual(mgr.recordTokenUsage('nonexistent', 1, 1), false);
    });
  });

  describe('getTotalTokenUsage', () => {
    it('should aggregate across all subagents', () => {
      const total = mgr.getTotalTokenUsage();
      assert.strictEqual(typeof total.input, 'number');
      assert.strictEqual(typeof total.output, 'number');
      assert.strictEqual(typeof total.total, 'number');
      assert.strictEqual(total.total, total.input + total.output);
    });
  });

  describe('cleanup', () => {
    it('should remove expired completed subagents', () => {
      const m = new SubagentManager({ defaultTTL: 0, cleanupInterval: 5000 });
      const id = m.spawn({
        name: 'expire-me',
        model: 'sonnet',
        prompt: 'Expire test'
      });
      m.updateStatus(id, { status: 'completed' });
      const cleaned = m.cleanup();
      assert.strictEqual(cleaned, 1);
      assert.strictEqual(m.getTotalCount(), 0);
      m.dispose();
    });

    it('should not remove active subagents', () => {
      const m = new SubagentManager({ defaultTTL: 0, cleanupInterval: 5000 });
      m.spawn({ name: 'keep-me', model: 'sonnet', prompt: 'Keep test' });
      const cleaned = m.cleanup();
      assert.strictEqual(cleaned, 0);
      assert.strictEqual(m.getTotalCount(), 1);
      m.dispose();
    });
  });

  describe('queries', () => {
    it('getDepth should return null for non-existent', () => {
      assert.strictEqual(mgr.getDepth('nonexistent'), null);
    });

    it('getParentId should return null for non-existent', () => {
      assert.strictEqual(mgr.getParentId('nonexistent'), null);
    });

    it('getSessionId should return null for non-existent', () => {
      assert.strictEqual(mgr.getSessionId('nonexistent'), null);
    });

    it('getSubagentsBySession should return empty array for unknown session', () => {
      assert.deepStrictEqual(mgr.getSubagentsBySession('unknown'), []);
    });

    it('getActiveCount / getCompletedCount / getTotalCount should return numbers', () => {
      assert.strictEqual(typeof mgr.getActiveCount(), 'number');
      assert.strictEqual(typeof mgr.getCompletedCount(), 'number');
      assert.strictEqual(typeof mgr.getTotalCount(), 'number');
    });
  });

  describe('export', () => {
    it('should return snapshot of all subagents', () => {
      const exported = mgr.export();
      assert.strictEqual(exported.maxDepth, 1);
      assert.strictEqual(typeof exported.activeCount, 'number');
      assert.strictEqual(typeof exported.completedCount, 'number');
      assert.strictEqual(typeof exported.totalCount, 'number');
      assert.ok(exported.totalTokenUsage);
      assert.ok(Array.isArray(exported.agents));
    });

    it('should include token usage in export', () => {
      const exported = mgr.export();
      assert.strictEqual(typeof exported.totalTokenUsage.input, 'number');
      assert.strictEqual(typeof exported.totalTokenUsage.output, 'number');
    });
  });

  describe('dispose', () => {
    it('should stop cleanup timer and clean up', () => {
      const m = new SubagentManager({ defaultTTL: 0, cleanupInterval: 5000 });
      m.spawn({ name: 'dispose-test', model: 'sonnet', prompt: 'Dispose' });
      m.dispose();
      assert.strictEqual(m._cleanupTimer, null);
    });
  });

  describe('tool-registry integration', () => {
    let registry;
    let mgr2;

    before(() => {
      registry = new EnhancedToolRegistry();
      mgr2 = new SubagentManager({ defaultTTL: 100, cleanupInterval: 5000 });
    });

    after(() => {
      mgr2.dispose();
    });

    it('registerAllTools should register 4 tools', () => {
      const ids = mgr2.registerAllTools(registry);
      assert.strictEqual(ids.length, 4);
      assert.ok(registry.getTool('subagent_spawn'));
      assert.ok(registry.getTool('subagent_status'));
      assert.ok(registry.getTool('subagent_list'));
      assert.ok(registry.getTool('subagent_cancel'));
    });

    it('spawn tool should create subagent', () => {
      const tool = registry.getTool('subagent_spawn');
      const result = tool({
        name: 'tool-spawned',
        model: 'sonnet',
        prompt: 'From tool',
        tools: ['read'],
        isolation: 'none'
      });
      assert.ok(result.subagentId);
      const s = mgr2.getStatus(result.subagentId);
      assert.strictEqual(s.name, 'tool-spawned');
    });

    it('status tool should return subagent info', () => {
      const id = mgr2.spawn({
        name: 'status-tool',
        model: 'sonnet',
        prompt: 'Status tool test'
      });
      const tool = registry.getTool('subagent_status');
      const result = tool({ id });
      assert.strictEqual(result.found, true);
      assert.strictEqual(result.name, 'status-tool');
      assert.strictEqual(result.status, 'idle');
    });

    it('status tool should return not found for missing ID', () => {
      const tool = registry.getTool('subagent_status');
      const result = tool({ id: 'nonexistent' });
      assert.strictEqual(result.found, false);
      assert.ok(result.error);
    });

    it('list tool should filter by active', () => {
      const tool = registry.getTool('subagent_list');
      const result = tool({ filter: 'active' });
      assert.strictEqual(typeof result.count, 'number');
      assert.ok(Array.isArray(result.agents));
    });

    it('list tool should return all when filter is all', () => {
      const tool = registry.getTool('subagent_list');
      const result = tool({ filter: 'all' });
      assert.ok(result.count >= 0);
    });

    it('cancel tool should cancel subagent', () => {
      const id = mgr2.spawn({
        name: 'cancel-tool',
        model: 'sonnet',
        prompt: 'Cancel via tool'
      });
      const tool = registry.getTool('subagent_cancel');
      const result = tool({ id });
      assert.strictEqual(result.cancelled, true);
    });

    it('cancel tool should return false for non-existent', () => {
      const tool = registry.getTool('subagent_cancel');
      const result = tool({ id: 'nonexistent' });
      assert.strictEqual(result.cancelled, false);
    });
  });
});
