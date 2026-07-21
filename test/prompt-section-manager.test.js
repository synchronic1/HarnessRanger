/**
 * Prompt Section Manager — real tests
 *
 * Tests the PromptSectionManager class: section CRUD, composition,
 * token accounting, and edge cases.
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import { PromptSectionManager } from '../src/prompt-section-manager.js';

describe('PromptSectionManager', () => {
  /** @type {PromptSectionManager} */
  let psm;
  /** @type {string} */
  let tmpDir;

  beforeEach(async () => {
    tmpDir = path.join(os.tmpdir(), `psm-test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    await fs.mkdir(tmpDir, { recursive: true });
    psm = new PromptSectionManager({ sectionDir: tmpDir });
  });

  describe('constructor', () => {
    it('should create instance with default config', () => {
      const m = new PromptSectionManager();
      assert.ok(m instanceof PromptSectionManager);
    });

    it('should accept custom sectionDir', () => {
      const m = new PromptSectionManager({ sectionDir: tmpDir });
      assert.ok(m instanceof PromptSectionManager);
    });

    it('should handle undefined config', () => {
      const m = new PromptSectionManager(undefined);
      assert.ok(m instanceof PromptSectionManager);
    });
  });

  it('provides a default context-preservation section after initialization', async () => {
    const initialized = new PromptSectionManager({ sectionDir: tmpDir });
    await initialized.init();
    const section = initialized.getSection('context_preservation');
    assert.ok(section);
    assert.ok(section.content.includes('row-to-value mappings'));
  });

  describe('setSection / getSection', () => {
    it('should set and retrieve a section', async () => {
      await psm.setSection('test_section', { content: 'Test content', priority: 10, tags: [] });
      const section = psm.getSection('test_section');
      assert.ok(section);
      assert.strictEqual(section.name, 'test_section');
      assert.strictEqual(section.content, 'Test content');
    });

    it('should overwrite existing section with same name', async () => {
      await psm.setSection('dup', { content: 'First', tags: [] });
      await psm.setSection('dup', { content: 'Second', tags: [] });
      const section = psm.getSection('dup');
      assert.strictEqual(section.content, 'Second');
    });

    it('should return undefined for non-existent section', () => {
      assert.strictEqual(psm.getSection('nonexistent'), undefined);
    });

    it('should handle section with no priority', async () => {
      await psm.setSection('no_priority', { content: 'Content', tags: [] });
      const section = psm.getSection('no_priority');
      assert.strictEqual(section.content, 'Content');
      // priority is optional — may be undefined or 0
      assert.ok(section.priority === undefined || section.priority === 0);
    });
  });

  describe('deleteSection', () => {
    it('should delete an existing section', async () => {
      await psm.setSection('to_delete', { content: 'x', tags: [] });
      const result = await psm.deleteSection('to_delete');
      assert.strictEqual(result, true);
      assert.strictEqual(psm.getSection('to_delete'), undefined);
    });

    it('should return false for non-existent section', async () => {
      assert.strictEqual(await psm.deleteSection('nonexistent'), false);
    });
  });

  describe('listSections', () => {
    it('should list all sections', async () => {
      await psm.setSection('a', { content: 'A', priority: 1, tags: [] });
      await psm.setSection('b', { content: 'B', priority: 2, tags: [] });
      const list = psm.listSections();
      assert.strictEqual(list.length, 2);
    });

    it('should return empty array when no sections', () => {
      assert.deepStrictEqual(psm.listSections(), []);
    });

    it('should filter by property', async () => {
      await psm.setSection('tagged', { content: 'X', priority: 10, tags: [] });
      await psm.setSection('untagged', { content: 'Y', priority: 5, tags: [] });
      const filtered = psm.listSections({ priority: 10 });
      assert.strictEqual(filtered.length, 1);
      assert.strictEqual(filtered[0].name, 'tagged');
    });
  });

  describe('compose', () => {
    it('should compose sections into a prompt', async () => {
      await psm.setSection('s1', { content: 'Section 1', priority: 10, tags: [] });
      await psm.setSection('s2', { content: 'Section 2', priority: 5, tags: [] });
      const result = psm.compose('Base prompt');
      assert.ok(result.includes('Base prompt'));
      assert.ok(result.includes('Section 1'));
      assert.ok(result.includes('Section 2'));
    });

    it('should return base prompt when no sections', () => {
      const result = psm.compose('Just base');
      assert.strictEqual(result, 'Just base');
    });

    it('should respect maxTokens budget', async () => {
      await psm.setSection('big', { content: 'A'.repeat(5000), priority: 10, tags: [] });
      const result = psm.compose('Base', { maxTokens: 100 });
      assert.ok(result.includes('Base'));
      assert.ok(!result.includes('A'.repeat(5000)));
    });

    it('should sort by order ascending', async () => {
      await psm.setSection('low', { content: 'Low priority', order: 50, tags: [] });
      await psm.setSection('high', { content: 'High priority', order: 1, tags: [] });
      const result = psm.compose('Base');
      const highIdx = result.indexOf('High priority');
      const lowIdx = result.indexOf('Low priority');
      assert.ok(highIdx < lowIdx, 'Lower order value should appear first');
    });
  });

  describe('estimateTokens', () => {
    it('should estimate tokens for a section', async () => {
      await psm.setSection('tok', { content: 'Hello world', tags: [] });
      const tokens = psm.estimateTokens(psm.getSection('tok'));
      assert.ok(tokens > 0);
      assert.strictEqual(typeof tokens, 'number');
    });
  });

  describe('getTotalTokens', () => {
    it('should sum tokens across all sections', async () => {
      await psm.setSection('a', { content: 'AAAA', tags: [] });
      await psm.setSection('b', { content: 'BBBB', tags: [] });
      const total = psm.getTotalTokens();
      assert.ok(total > 0);
    });

    it('should return 0 when no sections', () => {
      assert.strictEqual(psm.getTotalTokens(), 0);
    });
  });

  describe('edge cases', () => {
    it('should handle section with empty content', async () => {
      await psm.setSection('empty_content', { content: '', tags: [] });
      const section = psm.getSection('empty_content');
      assert.strictEqual(section.content, '');
    });

    it('should handle section with special characters in name', async () => {
      await psm.setSection('section_with_underscores', { content: 'ok', tags: [] });
      assert.ok(psm.getSection('section_with_underscores'));
    });

    it('should handle rapid set/delete cycles', async () => {
      await psm.setSection('volatile', { content: '1', tags: [] });
      await psm.deleteSection('volatile');
      await psm.setSection('volatile', { content: '2', tags: [] });
      assert.strictEqual(psm.getSection('volatile').content, '2');
    });
  });
});
