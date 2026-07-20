/**
 * Hermes Evolution Integration Test Suite (thin host descriptor).
 *
 * All shared sections come from test/helpers/evolution-scaffold.js. This file
 * supplies only Hermes-specific parameters: snake_case lifecycle hook events
 * (6 emitted, 5 required for conformance), event normalization pairs, and the
 * Python-plugin manifest (plugin.yaml + __init__.py) assertions.
 *
 * NOTE (adapter gap, documented not fixed): on_session_start and pre_llm_call
 * have no EVENT_ALIASES entry, so normalizeHostEvent returns them unchanged.
 * The cases below assert that passthrough exactly. Whether they should gain
 * canonical aliases is a maintainer decision, not a test bug.
 *
 * Synthetic outcomes exercise orchestration; they do not measure real Hermes
 * task-performance improvement or replace calibrated host-runner evidence.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'fs/promises';
import { runEvolutionSuite } from './helpers/evolution-scaffold.js';

const EMITTED = ['on_session_start', 'pre_tool_call', 'post_tool_call', 'pre_llm_call', 'post_llm_call', 'on_session_end'];

function versionOf(yaml) {
  const match = yaml.match(/version:\s*(\S+)/);
  return match ? match[1] : null;
}

runEvolutionSuite({
  host: 'hermes',
  tmpPrefix: 'hr-hermes-',
  emittedEvents: EMITTED,
  requiredEvents: ['pre_tool_call', 'post_tool_call', 'pre_llm_call', 'post_llm_call', 'on_session_end'],
  normalizeCases: [
    {
      event: 'on_session_start',
      payload: { session_id: 's1' },
      type: 'on_session_start',
      passthrough: true
    },
    {
      event: 'pre_tool_call',
      payload: { session_id: 's1', tool_name: 'analyze', tool_input: { f: 'x' } },
      type: 'before_tool_call',
      check: (e) => assert.strictEqual(e.payload.data.toolName, 'analyze')
    },
    {
      event: 'post_tool_call',
      payload: { session_id: 's1', tool_name: 'analyze', completed: true },
      type: 'after_tool_call',
      check: (e) => assert.strictEqual(e.payload.data.completed, true)
    },
    {
      event: 'pre_llm_call',
      payload: { session_id: 's1', model: 'gpt-4' },
      type: 'pre_llm_call',
      passthrough: true
    },
    {
      event: 'post_llm_call',
      payload: { session_id: 's1', model: 'gpt-4' },
      type: 'run_end'
    },
    {
      event: 'on_session_end',
      payload: { session_id: 's1', interrupted: false },
      type: 'session_end',
      check: (e) => assert.strictEqual(e.payload.data.interrupted, false)
    }
  ],
  hostTests() {
    describe('Hermes Plugin Manifest', () => {
      it('should have a valid plugin.yaml listing every provided hook', async () => {
        const content = await fs.readFile(new URL('../integrations/templates/hermes/harness-ranger/plugin.yaml', import.meta.url), 'utf-8');
        assert.ok(content.includes('name: harness-ranger'));
        assert.ok(content.includes('version: __VERSION__'));
        for (const event of EMITTED) {
          assert.ok(content.includes(`- ${event}`), `plugin.yaml should provide ${event}`);
        }
      });

      it('should register every hook in __init__.py', async () => {
        const content = await fs.readFile(new URL('../integrations/templates/hermes/harness-ranger/__init__.py', import.meta.url), 'utf-8');
        assert.ok(content.includes('def register('));
        for (const event of EMITTED) {
          assert.ok(content.includes(`register_hook("${event}"`), `__init__.py should register ${event}`);
        }
      });

      it('should keep the generated plugin.yaml in sync after version substitution', async () => {
        const source = await fs.readFile(new URL('../integrations/templates/hermes/harness-ranger/plugin.yaml', import.meta.url), 'utf-8');
        const generated = await fs.readFile(new URL('../dist/integrations/hermes/harness-ranger/plugin.yaml', import.meta.url), 'utf-8');
        const version = versionOf(generated);
        assert.ok(version && version !== '__VERSION__', `expected a real version, got ${version}`);
        assert.strictEqual(source.replaceAll('__VERSION__', version), generated);
      });

      it('should keep the generated __init__.py byte-identical (no version token)', async () => {
        const source = await fs.readFile(new URL('../integrations/templates/hermes/harness-ranger/__init__.py', import.meta.url), 'utf-8');
        const generated = await fs.readFile(new URL('../dist/integrations/hermes/harness-ranger/__init__.py', import.meta.url), 'utf-8');
        assert.strictEqual(generated, source);
      });
    });
  }
});
