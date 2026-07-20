/**
 * Constraint Runner Tests
 */

import { describe, it } from 'node:test';
import assert from 'node:assert';
import { ConstraintRunner } from '../src/constraint-runner.js';

describe('ConstraintRunner', () => {
  it('should run a passing command', async () => {
    const runner = new ConstraintRunner({
      testCommand: process.platform === 'win32' ? 'cmd /c echo ok' : 'echo ok'
    });
    const result = await runner.run();
    assert.strictEqual(result.passed, true);
    assert.strictEqual(result.exitCode, 0);
  });

  it('should run a failing command', async () => {
    const runner = new ConstraintRunner({
      testCommand: process.platform === 'win32' ? 'cmd /c exit 1' : 'false'
    });
    const result = await runner.run();
    assert.strictEqual(result.passed, false);
    assert.notStrictEqual(result.exitCode, 0);
  });

  it('resolves npm through npm.cmd on Windows', async () => {
    const runner = new ConstraintRunner({ testCommand: 'npm --version' });
    const result = await runner.run();
    assert.strictEqual(result.passed, true, result.stderr);
  });
});
