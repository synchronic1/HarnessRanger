import { describe, it } from 'node:test';
import assert from 'node:assert';
import { spawn, spawnSync } from 'child_process';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { EvolutionLogger } from '../src/evolution-logger.js';

const testDir = path.dirname(fileURLToPath(import.meta.url));
const cliPath = path.resolve(testDir, '..', 'bin', 'harness-evolve');
const pythonAvailable = spawnSync('python', ['--version']).status === 0;

function runHook(workspace, payload) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [
      cliPath,
      'hook',
      '--host', 'claude',
      '--event', 'PreToolUse',
      '--workspace', workspace
    ], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code) => code === 0 ? resolve() : reject(new Error(stderr)));
    child.stdin.end(JSON.stringify(payload));
  });
}

describe('harness-evolve CLI', () => {
  it('ingests and redacts a hook payload before writing it', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'harness-evolve-cli-'));
    try {
      await runHook(tmpDir, {
        session_id: 'private-session',
        tool_name: 'Bash',
        tool_input: {
          authorization: 'Bearer abcdefghijklmnop',
          command: 'type C:\\Users\\person\\secret.txt'
        }
      });
      const logger = new EvolutionLogger({
        trajectoryDir: path.join(tmpDir, '.openclaw', 'evolution', 'trajectories'),
        host: 'claude'
      });
      const events = await logger.readAll();
      assert.strictEqual(events.length, 1);
      const serialized = JSON.stringify(events[0]);
      assert.ok(!serialized.includes('abcdefghijklmnop'));
      assert.ok(!serialized.includes('person'));
      assert.strictEqual(events[0].type, 'before_tool_call');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('runs the fail-closed optimizer bridge with a curated dataset', { skip: !pythonAvailable }, async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'harness-evolve-optimizer-'));
    try {
      const sourcePath = path.join(tmpDir, 'skill.md');
      const datasetPath = path.join(tmpDir, 'dataset.jsonl');
      const resultPath = path.join(tmpDir, 'result.json');
      await fs.writeFile(sourcePath, 'Answer directly.', 'utf-8');
      await fs.writeFile(datasetPath, [
        { inputText: 'one', expectedText: '1' },
        { inputText: 'two', expectedText: '2' },
        { inputText: 'three', expectedText: '3' },
        { inputText: 'four', expectedText: '4' }
      ].map((item) => JSON.stringify(item)).join('\n'), 'utf-8');
      const optimizerPath = path.resolve(testDir, '..', 'python-optimizer', 'evolve_artifact.py');
      const fixturePath = path.resolve(testDir, 'fixtures');
      const result = spawnSync('python', [
        optimizerPath,
        '--artifact', 'skill:test',
        '--source', sourcePath,
        '--dataset', datasetPath,
        '--model', 'test/model',
        '--result-json', resultPath
      ], {
        encoding: 'utf-8',
        env: { ...process.env, PYTHONPATH: fixturePath }
      });
      assert.strictEqual(result.status, 0, result.stderr);
      const output = JSON.parse(await fs.readFile(resultPath, 'utf-8'));
      assert.ok(output.content.includes('verified expected behavior'));
      assert.strictEqual(output.metrics.optimizer, 'dspy.GEPA');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
