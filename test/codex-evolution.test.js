/**
 * Codex Evolution Integration Test Suite (thin host descriptor).
 *
 * All shared sections come from test/helpers/evolution-scaffold.js. This file
 * supplies only Codex-specific parameters: hook events, event normalization
 * pairs, and plugin/hook manifest assertions.
 *
 * Synthetic outcomes exercise orchestration; they do not measure real Codex
 * task-performance improvement or replace calibrated host-runner evidence.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'fs/promises';
import { runEvolutionSuite, distArtifactExists } from './helpers/evolution-scaffold.js';

runEvolutionSuite({
  host: 'codex',
  tmpPrefix: 'hr-test-',
  emittedEvents: ['SessionStart', 'PreToolUse', 'PostToolUse', 'SessionEnd'],
  requiredEvents: ['SessionStart', 'PreToolUse', 'PostToolUse', 'SessionEnd'],
  normalizeCases: [
    {
      event: 'SessionStart',
      payload: { session_id: 's1' },
      type: 'session_start'
    },
    {
      event: 'PreToolUse',
      payload: { session_id: 's1', tool_name: 'analyze', tool_input: { f: 'x' } },
      type: 'before_tool_call',
      check: (e) => assert.strictEqual(e.payload.data.toolName, 'analyze')
    },
    {
      event: 'PostToolUse',
      payload: { session_id: 's1', tool_name: 'analyze', completed: true },
      type: 'after_tool_call',
      check: (e) => assert.strictEqual(e.payload.data.completed, true)
    }
  ],
  hostTests() {
    describe('Codex Plugin Manifest', () => {
      it('should have valid plugin.json', async () => {
        const m = JSON.parse(await fs.readFile(new URL('../integrations/templates/codex/harness-ranger/.codex-plugin/plugin.json', import.meta.url)));
        assert.ok(m.name);
        assert.ok(m.interface.capabilities.includes('Hooks'));
      });

      it('should have valid hooks config', async () => {
        const h = JSON.parse(await fs.readFile(new URL('../integrations/templates/codex/harness-ranger/hooks/hooks.json', import.meta.url)));
        assert.ok(h.hooks.SessionStart);
        assert.ok(h.hooks.PreToolUse);
        assert.ok(h.hooks.PostToolUse);
        assert.ok(h.hooks.SessionEnd);
        for (const event of ['SessionStart', 'PreToolUse', 'PostToolUse', 'SessionEnd']) {
          const hook = h.hooks[event][0].hooks[0];
          assert.strictEqual(hook.type, 'command');
          assert.strictEqual(hook.command, 'node');
          assert.ok(hook.args.includes('--host'));
          assert.ok(hook.args.includes('codex'));
          assert.ok(hook.args.includes(event));
          assert.ok(hook.args[0].startsWith('${PLUGIN_ROOT}/'));
        }
      });

      it('should keep generated hooks synchronized with the source template', async (t) => {
        const distUrl = new URL('../dist/integrations/codex/plugins/harness-ranger/hooks/hooks.json', import.meta.url);
        if (!await distArtifactExists(distUrl)) {
          t.skip('dist/ not built — run `npm run build:release` (CI enforces this parity)');
          return;
        }
        const source = JSON.parse(await fs.readFile(new URL('../integrations/templates/codex/harness-ranger/hooks/hooks.json', import.meta.url)));
        const generated = JSON.parse(await fs.readFile(distUrl));
        assert.deepStrictEqual(generated, source);
      });
    });
  }
});
