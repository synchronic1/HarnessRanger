/**
 * OpenClaw Evolution Integration Test Suite (thin host descriptor).
 *
 * All shared sections come from test/helpers/evolution-scaffold.js. This file
 * supplies only OpenClaw-specific parameters plus its NATIVE plugin wiring
 * tests.
 *
 * IMPORTANT: OpenClaw does not go through the harness-evolve CLI hook path used
 * by claude/codex/hermes. It integrates natively through index.js, which wires
 * events with `api.on(...)` and does its own inline field extraction. The
 * host-adapter.js `openclaw` branch (hostCapabilities / normalizeHostEvent) is
 * NOT consumed by the shipped plugin. The host-integration cases below document
 * that adapter branch's current behavior (identity passthrough for llm_input /
 * llm_output / agent_end, which have no EVENT_ALIASES entry), while the
 * "OpenClaw Native Plugin" block asserts what the real runtime actually wires.
 *
 * Synthetic outcomes exercise orchestration; they do not measure real OpenClaw
 * task-performance improvement or replace calibrated host-runner evidence.
 */

import { describe, it, after } from 'node:test';
import assert from 'node:assert';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import { runEvolutionSuite } from './helpers/evolution-scaffold.js';
import harnessRangerPlugin from '../index.js';

const NATIVE_EVENTS = ['before_tool_call', 'after_tool_call', 'llm_input', 'llm_output', 'agent_end'];

runEvolutionSuite({
  host: 'openclaw',
  tmpPrefix: 'hr-openclaw-',
  emittedEvents: NATIVE_EVENTS,
  requiredEvents: NATIVE_EVENTS,
  normalizeCases: [
    {
      event: 'before_tool_call',
      payload: { sessionId: 's1', toolName: 'analyze', params: { f: 'x' } },
      type: 'before_tool_call',
      check: (e) => assert.strictEqual(e.payload.data.toolName, 'analyze')
    },
    {
      event: 'after_tool_call',
      payload: { sessionId: 's1', toolName: 'analyze', result: 'ok' },
      type: 'after_tool_call'
    },
    {
      event: 'llm_input',
      payload: { sessionId: 's1', model: 'gpt-4' },
      type: 'llm_input',
      passthrough: true
    },
    {
      event: 'llm_output',
      payload: { sessionId: 's1', model: 'gpt-4' },
      type: 'llm_output',
      passthrough: true
    },
    {
      event: 'agent_end',
      payload: { sessionId: 's1', completed: true },
      type: 'agent_end',
      passthrough: true
    }
  ],
  hostTests() {
    describe('OpenClaw Plugin Manifest', () => {
      it('should have a valid openclaw.plugin.json', async () => {
        const m = JSON.parse(await fs.readFile(new URL('../openclaw.plugin.json', import.meta.url)));
        assert.strictEqual(m.id, 'harness-ranger');
        assert.ok(m.version);
        assert.ok(m.configSchema);
      });

      it('should declare the selfImprovement config surface', async () => {
        const m = JSON.parse(await fs.readFile(new URL('../openclaw.plugin.json', import.meta.url)));
        const si = m.configSchema.properties.selfImprovement;
        assert.ok(si, 'selfImprovement config property should exist');
        assert.strictEqual(si.properties.enabled.default, false);
        assert.deepStrictEqual(si.properties.mode.enum, ['observe', 'evaluate', 'auto-canary']);
        assert.ok(si.properties.thresholds);
      });
    });

    describe('OpenClaw Native Plugin', () => {
      // Redirect the real plugin's default on-disk paths into a temp dir so
      // register() never writes prompt-sections/telemetry into the repo tree.
      const tmpDirs = [];
      after(async () => {
        for (const dir of tmpDirs) await fs.rm(dir, { recursive: true, force: true });
      });

      async function register() {
        const base = await fs.mkdtemp(path.join(os.tmpdir(), 'hr-openclaw-native-'));
        tmpDirs.push(base);
        const wired = [];
        let service = null;
        const noop = () => {};
        const api = {
          pluginConfig: {
            sessionDir: path.join(base, 'sessions'),
            selfImprovement: { enabled: false, mode: 'observe', storeDir: path.join(base, 'evolution') }
          },
          logger: { info: noop, warn: noop, error: noop, debug: noop },
          on: (name) => { wired.push(name); },
          registerService: (svc) => { service = svc; }
        };
        harnessRangerPlugin.register(api);
        return { wired, service };
      }

      it('should export a plugin object with id and register()', () => {
        assert.strictEqual(harnessRangerPlugin.id, 'harness-ranger');
        assert.strictEqual(typeof harnessRangerPlugin.register, 'function');
      });

      it('should wire exactly its native events via api.on()', async () => {
        const { wired } = await register();
        assert.deepStrictEqual([...wired].sort(), [...NATIVE_EVENTS].sort());
      });

      it('should register a harness-ranger service with a start() lifecycle method', async () => {
        const { service } = await register();
        assert.ok(service, 'registerService should be called');
        assert.strictEqual(service.id, 'harness-ranger');
        assert.strictEqual(typeof service.start, 'function');
        assert.strictEqual(typeof service.stop, 'function');
      });
    });
  }
});
