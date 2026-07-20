/**
 * Evolution Logger Tests
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import { EvolutionLogger } from '../src/evolution-logger.js';

describe('EvolutionLogger', () => {
  let tmpDir;
  let logger;

  before(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'evolution-logger-'));
    logger = new EvolutionLogger({ trajectoryDir: path.join(tmpDir, 'trajectories') });
  });

  after(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('should append a single record', async () => {
    const ok = await logger.append({ type: 'test', value: 1 });
    assert.strictEqual(ok, true);

    const all = await logger.readAll();
    assert.strictEqual(all.length, 1);
    assert.strictEqual(all[0].type, 'test');
    assert.strictEqual(all[0].data.value, 1);
  });

  it('should append multiple records', async () => {
    const ok = await logger.append([{ type: 'a' }, { type: 'b' }]);
    assert.strictEqual(ok, true);

    const all = await logger.readAll();
    assert.ok(all.length >= 2);
    assert.ok(all.some((r) => r.type === 'a'));
    assert.ok(all.some((r) => r.type === 'b'));
  });

  it('should return empty array when no files exist', async () => {
    const emptyLogger = new EvolutionLogger({ trajectoryDir: path.join(tmpDir, 'does-not-exist') });
    const all = await emptyLogger.readAll();
    assert.deepStrictEqual(all, []);
  });

  it('persists the pseudonym salt across producer processes', async () => {
    const trajectoryDir = path.join(tmpDir, 'persistent-salt-trajectories');
    const first = new EvolutionLogger({ trajectoryDir, host: 'claude' });
    const second = new EvolutionLogger({ trajectoryDir, host: 'claude' });
    await first.append({ type: 'a', sessionId: 'same-session' });
    await second.append({ type: 'b', sessionId: 'same-session' });
    const events = await second.readAll();
    assert.strictEqual(events.length, 2);
    assert.strictEqual(events[0].sessionPseudonym, events[1].sessionPseudonym);
  });
});
