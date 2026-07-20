/**
 * Claude Code Evolution Integration Test Suite (thin host descriptor).
 *
 * All shared sections come from test/helpers/evolution-scaffold.js. This file
 * supplies only Claude-specific parameters: hook events (7 emitted, 4 required
 * for conformance), event normalization pairs, and plugin/marketplace/hooks
 * manifest assertions.
 *
 * Claude Code is the host that actually emits PostToolUseFailure and
 * PermissionDenied, so those normalization cases are asserted here. Those three
 * events (plus Stop) are wired by the template but are OPTIONAL — not required
 * for adapter conformance — so they are declared in `optionalEvents`.
 *
 * SessionStart canonicalizes to 'session_start' (symmetric with
 * SessionEnd -> 'session_end'); the case below asserts that mapping exactly.
 *
 * Synthetic outcomes exercise orchestration; they do not measure real Claude
 * task-performance improvement or replace calibrated host-runner evidence.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'fs/promises';
import { runEvolutionSuite, distArtifactExists } from './helpers/evolution-scaffold.js';

const SEMVER = /^\d+\.\d+\.\d+$/;

runEvolutionSuite({
  host: 'claude',
  tmpPrefix: 'hr-claude-',
  emittedEvents: ['SessionStart', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionDenied', 'Stop', 'SessionEnd'],
  requiredEvents: ['SessionStart', 'PreToolUse', 'PostToolUse', 'SessionEnd'],
  optionalEvents: ['PostToolUseFailure', 'PermissionDenied', 'Stop'],
  normalizeCases: [
    {
      event: 'SessionStart',
      payload: { session_id: 's1', artifact_versions: {} },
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
    },
    {
      event: 'PostToolUseFailure',
      payload: { session_id: 's1', tool_name: 'analyze', error: 'boom' },
      type: 'tool_failure',
      check: (e) => assert.strictEqual(e.payload.data.error, 'boom')
    },
    {
      event: 'PermissionDenied',
      payload: { session_id: 's1', tool_name: 'danger', decision: false },
      type: 'permission_denied',
      check: (e) => assert.strictEqual(e.payload.data.decision, false)
    },
    {
      event: 'Stop',
      payload: { session_id: 's1' },
      type: 'run_end'
    },
    {
      event: 'SessionEnd',
      payload: { session_id: 's1', interrupted: false },
      type: 'session_end',
      check: (e) => assert.strictEqual(e.payload.data.interrupted, false)
    }
  ],
  hostTests() {
    const SUBCOMMAND = {
      SessionStart: 'activate-hook',
      PreToolUse: 'hook',
      PostToolUse: 'hook',
      PostToolUseFailure: 'hook',
      PermissionDenied: 'hook',
      Stop: 'hook',
      SessionEnd: 'hook'
    };
    const ALL_EVENTS = Object.keys(SUBCOMMAND);

    describe('Claude Plugin Manifest', () => {
      it('should have a valid plugin.json without codex-only interface.capabilities', async () => {
        const m = JSON.parse(await fs.readFile(new URL('../integrations/templates/claude/harness-ranger/.claude-plugin/plugin.json', import.meta.url)));
        assert.strictEqual(m.name, 'harness-ranger');
        assert.strictEqual(m.version, '__VERSION__');
        assert.ok(m.author && m.author.name);
        assert.strictEqual(m.interface, undefined);
      });

      it('should have a valid marketplace.json', async () => {
        const m = JSON.parse(await fs.readFile(new URL('../integrations/templates/claude/marketplace.json', import.meta.url)));
        assert.strictEqual(m.name, 'harness-ranger');
        assert.ok(m.owner && m.owner.name);
        assert.ok(Array.isArray(m.plugins) && m.plugins.length === 1);
        assert.strictEqual(m.plugins[0].name, 'harness-ranger');
        assert.strictEqual(m.plugins[0].source, './plugins/harness-ranger');
      });

      it('should declare all seven hook events with the correct command shape', async () => {
        const h = JSON.parse(await fs.readFile(new URL('../integrations/templates/claude/harness-ranger/hooks/hooks.json', import.meta.url)));
        assert.deepStrictEqual(Object.keys(h.hooks).sort(), [...ALL_EVENTS].sort());
        for (const event of ALL_EVENTS) {
          const hook = h.hooks[event][0].hooks[0];
          assert.strictEqual(hook.type, 'command');
          assert.strictEqual(hook.command, 'node');
          assert.ok(hook.args[0].startsWith('${CLAUDE_PLUGIN_ROOT}/'), `${event} script path`);
          assert.ok(hook.args.includes('--host'));
          assert.ok(hook.args.includes('claude'));
          assert.ok(hook.args.includes('--event'));
          assert.ok(hook.args.includes(event));
          assert.ok(hook.args.includes('--workspace'));
          assert.ok(hook.args.includes('${CLAUDE_PROJECT_DIR}'));
        }
      });

      it('should use activate-hook only for SessionStart and hook for every other event', async () => {
        const h = JSON.parse(await fs.readFile(new URL('../integrations/templates/claude/harness-ranger/hooks/hooks.json', import.meta.url)));
        for (const event of ALL_EVENTS) {
          const hook = h.hooks[event][0].hooks[0];
          assert.strictEqual(hook.args[1], SUBCOMMAND[event], `${event} subcommand`);
        }
      });

      it('should keep generated hooks byte-identical with the source template', async (t) => {
        const distUrl = new URL('../dist/integrations/claude/plugins/harness-ranger/hooks/hooks.json', import.meta.url);
        if (!await distArtifactExists(distUrl)) {
          t.skip('dist/ not built — run `npm run build:release` (CI enforces this parity)');
          return;
        }
        const source = JSON.parse(await fs.readFile(new URL('../integrations/templates/claude/harness-ranger/hooks/hooks.json', import.meta.url)));
        const generated = JSON.parse(await fs.readFile(distUrl));
        assert.deepStrictEqual(generated, source);
      });

      it('should substitute the real version into the generated plugin.json', async (t) => {
        const distUrl = new URL('../dist/integrations/claude/plugins/harness-ranger/.claude-plugin/plugin.json', import.meta.url);
        if (!await distArtifactExists(distUrl)) {
          t.skip('dist/ not built — run `npm run build:release` (CI enforces this parity)');
          return;
        }
        const source = JSON.parse(await fs.readFile(new URL('../integrations/templates/claude/harness-ranger/.claude-plugin/plugin.json', import.meta.url)));
        const generated = JSON.parse(await fs.readFile(distUrl));
        assert.notStrictEqual(generated.version, '__VERSION__');
        assert.ok(SEMVER.test(generated.version), `expected semver, got ${generated.version}`);
        assert.deepStrictEqual(generated, { ...source, version: generated.version });
      });
    });
  }
});
