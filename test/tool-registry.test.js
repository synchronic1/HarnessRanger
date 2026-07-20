/**
 * Enhanced Tool Registry — registration, findTools, metadata
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { EnhancedToolRegistry } from '../src/tool-registry.js';

describe('EnhancedToolRegistry', () => {
  let registry;

  before(() => {
    registry = new EnhancedToolRegistry({ semanticMatchingThreshold: 0.3 });
  });

  after(() => {
    registry.tools.clear();
    registry.metadata.clear();
  });

  describe('constructor', () => {
    it('should create instance with default config', () => {
      const r = new EnhancedToolRegistry();
      assert.ok(r.tools instanceof Map);
      assert.ok(r.metadata instanceof Map);
      assert.strictEqual(r.runtime, null);
    });

    it('should accept config', () => {
      const r = new EnhancedToolRegistry({ threshold: 0.5 });
      assert.strictEqual(r.config.threshold, 0.5);
    });

    it('should handle null config', () => {
      const r = new EnhancedToolRegistry(null);
      assert.ok(r.tools instanceof Map);
    });

    it('should handle undefined config', () => {
      const r = new EnhancedToolRegistry(undefined);
      assert.ok(r.tools instanceof Map);
    });
  });

  describe('registerTool', () => {
    it('should register a tool with handler and metadata', () => {
      const handler = () => 'result';
      const id = registry.registerTool('test-tool', handler, {
        description: 'A test tool',
        category: 'utility',
        tags: ['test', 'demo'],
      });
      assert.ok(id);
      assert.strictEqual(typeof id, 'string');
      assert.ok(registry.tools.has('test-tool'));
      assert.strictEqual(registry.tools.get('test-tool'), handler);
    });

    it('should store metadata with defaults', () => {
      const handler = () => {};
      registry.registerTool('minimal-tool', handler);
      const meta = registry.metadata.get('minimal-tool');
      assert.strictEqual(meta.name, 'minimal-tool');
      assert.strictEqual(meta.description, '');
      assert.strictEqual(meta.category, 'general');
      assert.deepStrictEqual(meta.tags, []);
      assert.strictEqual(meta.sourceHint, 'unknown');
      assert.strictEqual(meta.permission, 'user');
      assert.strictEqual(meta.costTokens, 0);
      assert.ok(meta.createdAt);
    });

    it('should use provided id if given in metadata', () => {
      const handler = () => {};
      const id = registry.registerTool('id-tool', handler, { id: 'custom-id-123' });
      assert.strictEqual(id, 'custom-id-123');
    });

    it('should overwrite existing tool with same name', () => {
      const handler1 = () => 'old';
      const handler2 = () => 'new';
      registry.registerTool('overwrite-tool', handler1);
      registry.registerTool('overwrite-tool', handler2);
      assert.strictEqual(registry.tools.get('overwrite-tool'), handler2);
    });
  });

  describe('getTool', () => {
    it('should return handler for registered tool', () => {
      const handler = () => 'found';
      registry.registerTool('get-tool', handler);
      assert.strictEqual(registry.getTool('get-tool'), handler);
    });

    it('should return undefined for unregistered tool', () => {
      assert.strictEqual(registry.getTool('nonexistent'), undefined);
    });

    it('should return undefined for null/undefined name', () => {
      assert.strictEqual(registry.getTool(null), undefined);
      assert.strictEqual(registry.getTool(undefined), undefined);
    });
  });

  describe('getToolMetadata', () => {
    it('should return metadata for registered tool', () => {
      registry.registerTool('meta-tool', () => {}, { description: 'metadata test' });
      const meta = registry.getToolMetadata('meta-tool');
      assert.ok(meta);
      assert.strictEqual(meta.description, 'metadata test');
    });

    it('should return undefined for unregistered tool', () => {
      assert.strictEqual(registry.getToolMetadata('nonexistent'), undefined);
    });
  });

  describe('findTools', () => {
    it('should find tools by name match', () => {
      registry.registerTool('file-reader', () => {}, {
        description: 'Read files from disk',
        tags: ['file', 'io'],
      });
      registry.registerTool('network-fetch', () => {}, {
        description: 'Fetch URLs',
        tags: ['network', 'http'],
      });

      const results = registry.findTools('file');
      assert.ok(results.length > 0);
      assert.ok(results.some(r => r.name === 'file-reader'));
    });

    it('should return empty array for no match', () => {
      const results = registry.findTools('zzz_nonexistent_zzz');
      assert.deepStrictEqual(results, []);
    });

    it('should sort results by score descending', () => {
      const results = registry.findTools('file');
      for (let i = 1; i < results.length; i++) {
        assert.ok(results[i - 1].score >= results[i].score);
      }
    });

    it('should include handler in results', () => {
      const results = registry.findTools('file');
      if (results.length > 0) {
        assert.strictEqual(typeof results[0].handler, 'function');
      }
    });

    it('should handle empty query', () => {
      const results = registry.findTools('');
      assert.ok(Array.isArray(results));
    });

    it('should handle null query', () => {
      const results = registry.findTools(null);
      assert.ok(Array.isArray(results));
    });
  });

  describe('listTools', () => {
    it('should list all tools', () => {
      const all = registry.listTools();
      assert.ok(all.length > 0);
    });

    it('should filter by category', () => {
      const utility = registry.listTools({ category: 'utility' });
      assert.ok(utility.every(t => t.category === 'utility'));
    });

    it('should filter by permission', () => {
      const userTools = registry.listTools({ permission: 'user' });
      assert.ok(userTools.every(t => t.permission === 'user'));
    });

    it('should return empty array for non-matching filter', () => {
      const results = registry.listTools({ category: 'nonexistent' });
      assert.deepStrictEqual(results, []);
    });

    it('should handle empty filter', () => {
      const all = registry.listTools({});
      assert.ok(Array.isArray(all));
    });
  });

  describe('updateToolMetadata', () => {
    it('should update metadata and set lastUsed', () => {
      registry.registerTool('update-me', () => {}, { description: 'original' });
      const updated = registry.updateToolMetadata('update-me', { description: 'updated' });
      assert.strictEqual(updated.description, 'updated');
      assert.ok(updated.lastUsed);
    });

    it('should return null for non-existent tool', () => {
      assert.strictEqual(registry.updateToolMetadata('nonexistent', {}), null);
    });
  });

  describe('removeTool', () => {
    it('should remove tool from both maps', () => {
      registry.registerTool('remove-me', () => {});
      registry.removeTool('remove-me');
      assert.strictEqual(registry.tools.has('remove-me'), false);
      assert.strictEqual(registry.metadata.has('remove-me'), false);
    });

    it('should handle removing non-existent tool', () => {
      registry.removeTool('nonexistent');
      assert.ok(true, 'Removing non-existent tool did not throw');
    });
  });

  describe('getToolCount', () => {
    it('should return number of registered tools', () => {
      const count = registry.getToolCount();
      assert.strictEqual(typeof count, 'number');
      assert.ok(count >= 0);
    });
  });

  describe('export', () => {
    it('should export all tools as array', () => {
      const exported = registry.export();
      assert.ok(Array.isArray(exported));
      if (exported.length > 0) {
        assert.ok(exported[0].name);
        assert.strictEqual(typeof exported[0].handlerAvailable, 'boolean');
      }
    });
  });

  describe('getToolsByCategory / getToolsByPermission', () => {
    it('should get tools by category', () => {
      const tools = registry.getToolsByCategory('utility');
      assert.ok(Array.isArray(tools));
    });

    it('should get tools by permission', () => {
      const tools = registry.getToolsByPermission('user');
      assert.ok(Array.isArray(tools));
    });
  });

  describe('setRuntime', () => {
    it('should set runtime reference', () => {
      const r = new EnhancedToolRegistry();
      const runtime = { name: 'test' };
      r.setRuntime(runtime);
      assert.strictEqual(r.runtime, runtime);
    });
  });

  describe('tokenizeQuery', () => {
    it('should split query into lowercase tokens', () => {
      const tokens = registry.tokenizeQuery('Hello World Test');
      assert.deepStrictEqual(tokens, ['hello', 'world', 'test']);
    });

    it('should filter tokens shorter than 3 characters', () => {
      const tokens = registry.tokenizeQuery('a be cat');
      assert.deepStrictEqual(tokens, ['cat']);
    });

    it('should handle empty query', () => {
      assert.deepStrictEqual(registry.tokenizeQuery(''), []);
    });
  });
});
