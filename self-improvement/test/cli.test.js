import { describe, it } from 'node:test';
import assert from 'node:assert';
import { spawn, spawnSync } from 'child_process';
import fs from 'fs/promises';
import http from 'node:http';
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

function runCli(workspace, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cliPath, ...args, '--workspace', workspace], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code) => code === 0 ? resolve(JSON.parse(stdout)) : reject(new Error(stderr)));
  });
}

async function startMockJudge(onRequest) {
  const server = http.createServer((request, response) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      onRequest(request, Buffer.concat(chunks).toString('utf-8'));
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              verdict: 'pass',
              confidence: 0.95,
              failureTags: [],
              evidenceIds: ['schedule']
            })
          }
        }]
      }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    endpoint: `http://127.0.0.1:${address.port}/v1`,
    close: () => new Promise((resolve) => server.close(resolve))
  };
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

  it('fails open and records bounded metadata for oversized hook payloads', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'harness-evolve-oversized-'));
    try {
      await runHook(tmpDir, {
        session_id: 'private-session',
        tool_name: 'Bash',
        tool_response: 'x'.repeat(1024 * 1024 + 1)
      });
      const logger = new EvolutionLogger({
        trajectoryDir: path.join(tmpDir, '.openclaw', 'evolution', 'trajectories'),
        host: 'claude'
      });
      const events = await logger.readAll();
      assert.strictEqual(events.length, 1);
      assert.strictEqual(events[0].data.error, 'hook_payload_truncated');
      assert.strictEqual(events[0].data.toolOutput.truncated, true);
      assert.ok(events[0].data.toolOutput.originalBytes > 1024 * 1024);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('triages cached evaluation records without invoking a model or host', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'harness-evolve-triage-'));
    try {
      const resultPath = path.join(tmpDir, 'results.json');
      await fs.writeFile(resultPath, JSON.stringify({
        baseline: [],
        candidate: [{
          taskId: 'selection',
          expected: 'Sunday shift',
          preparedEvidence: ['Admon has the Sunday shift.'],
          selectedEvidence: ['Magdy has the weekday shift.'],
          success: false
        }]
      }), 'utf-8');
      const output = await runCli(tmpDir, ['triage', '--results', resultPath]);
      assert.strictEqual(output.candidate.failureCounts.SELECTION_FAILURE, 1);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('plans a targeted replay and stores a redacted stage result', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'harness-evolve-replay-'));
    try {
      const resultsPath = path.join(tmpDir, 'results.json');
      const inputPath = path.join(tmpDir, 'input.json');
      const stageResultPath = path.join(tmpDir, 'stage-result.json');
      await fs.writeFile(resultsPath, JSON.stringify({
        baseline: [],
        candidate: [{
          taskId: 'answer',
          expected: 'approved',
          preparedEvidence: ['approved'],
          selectedEvidence: ['approved'],
          success: false
        }]
      }), 'utf-8');
      await fs.writeFile(inputPath, JSON.stringify({ authorization: 'Bearer private-token' }), 'utf-8');
      await fs.writeFile(stageResultPath, JSON.stringify({ answer: 'approved' }), 'utf-8');
      const replay = await runCli(tmpDir, ['replay', '--results', resultsPath, '--stage', 'answer']);
      const cached = await runCli(tmpDir, [
        'cache-stage',
        '--stage', 'answer',
        '--input', inputPath,
        '--result', stageResultPath
      ]);
      const hit = await runCli(tmpDir, ['cache-get', '--stage', 'answer', '--input', inputPath]);
      assert.strictEqual(replay.plans.candidate.length, 1);
      assert.strictEqual(replay.plans.candidate[0].stage, 'answer');
      assert.strictEqual(JSON.stringify(cached).includes('private-token'), false);
      assert.strictEqual(hit.hit.key, cached.key);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('benchmarks and records deterministic adapter-normalization latency', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'harness-evolve-benchmark-'));
    try {
      const fixturesPath = path.join(tmpDir, 'fixtures.json');
      await fs.writeFile(fixturesPath, JSON.stringify([{
        session_id: 'benchmark',
        tool_name: 'Read',
        tool_input: { path: 'notes.md' }
      }]), 'utf-8');
      const output = await runCli(tmpDir, [
        'benchmark',
        '--host', 'codex',
        '--event', 'PostToolUse',
        '--fixtures', fixturesPath,
        '--iterations', '2',
        '--warmup-iterations', '0',
        '--record'
      ]);
      assert.strictEqual(output.kind, 'host_adapter_normalization_latency');
      assert.match(output.key, /^[a-f0-9]{64}$/);
      assert.strictEqual(JSON.stringify(output).includes('notes.md'), false);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('selects multi-evidence context and searches temporal events offline', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'harness-evolve-evidence-'));
    try {
      const selectionPath = path.join(tmpDir, 'selection.json');
      const temporalPath = path.join(tmpDir, 'temporal.json');
      await fs.writeFile(selectionPath, JSON.stringify({
        query: 'What is the shift and when is the deadline?',
        evidenceNeeds: ['Sunday shift', 'delivery deadline'],
        evidence: [
          { id: 'shift', text: 'Admon has the Sunday shift.' },
          { id: 'deadline', text: 'The delivery deadline is 2026-08-04.' }
        ]
      }), 'utf-8');
      await fs.writeFile(temporalPath, JSON.stringify({
        query: 'What changed after 2026-07-15?',
        evidence: [
          { id: 'old', text: '[date: 2026-07-01] Version one was active.' },
          { id: 'new', text: '[date: 2026-07-15] Version two was active.' }
        ]
      }), 'utf-8');
      const selection = await runCli(tmpDir, ['select-evidence', '--input', selectionPath]);
      const temporal = await runCli(tmpDir, ['temporal-search', '--input', temporalPath]);
      assert.deepStrictEqual(selection.selected.map((item) => item.id), ['deadline', 'shift']);
      assert.strictEqual(temporal.routed, true);
      assert.deepStrictEqual(temporal.events.map((event) => event.id), ['new']);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('prints the dashboard-safe evidence-provider capability scaffold', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'harness-evolve-providers-'));
    try {
      const output = await runCli(tmpDir, ['evidence-providers']);
      assert.strictEqual(output.feature, 'evidence_provider');
      assert.strictEqual(output.summary.planned, 4);
      assert.deepStrictEqual(output.providers.map((provider) => provider.host), [
        'openclaw', 'claude', 'codex', 'hermes'
      ]);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('prints offline judge profiles without starting a model worker', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'harness-evolve-judge-'));
    try {
      const output = await runCli(tmpDir, ['judge-profiles']);
      assert.strictEqual(output.feature, 'llm_judge');
      assert.strictEqual(output.activation, 'offline_only');
      assert.strictEqual(output.profiles[0].id, 'qwen3-4b-q4-k-m');
      assert.strictEqual(output.worker.runnable, false);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('runs one cached, redacted offline judge case through a local OpenAI-compatible worker', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'harness-evolve-judge-run-'));
    let calls = 0;
    let requestBody = '';
    const worker = await startMockJudge((request, body) => {
      calls += 1;
      assert.strictEqual(request.url, '/v1/chat/completions');
      requestBody = body;
    });
    try {
      const inputPath = path.join(tmpDir, 'judge-case.json');
      await fs.writeFile(inputPath, JSON.stringify({
        rubric: 'State the Sunday assignee.',
        expected: 'Admon',
        answer: 'Admon is assigned to Sunday.',
        selectedEvidence: [{
          id: 'schedule',
          text: 'Admon has the Sunday shift. Bearer private-judge-token. C:\\Users\\person\\schedule.md'
        }]
      }), 'utf-8');
      const first = await runCli(tmpDir, ['judge', '--input', inputPath, '--endpoint', worker.endpoint]);
      const second = await runCli(tmpDir, ['judge', '--input', inputPath, '--endpoint', worker.endpoint]);
      assert.strictEqual(first.cacheHit, false);
      assert.strictEqual(second.cacheHit, true);
      assert.strictEqual(first.judgment.decision, 'pass');
      assert.strictEqual(calls, 1);
      assert.strictEqual(requestBody.includes('private-judge-token'), false);
      assert.strictEqual(requestBody.includes('C:\\Users\\person'), false);
    } finally {
      await worker.close();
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
