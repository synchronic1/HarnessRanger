/**
 * Constraint Runner
 *
 * Executes the test suite as a hard constraint gate for evolved artifacts.
 *
 * This module is intentionally small: it shells out to `npm test` (or a custom
 * command) and returns a structured result. The Python optimizer consumes the
 * result and rejects any candidate that fails the gate.
 */

import { spawn } from 'child_process';
import path from 'path';

/**
 * @typedef {Object} ConstraintResult
 * @property {boolean} passed
 * @property {string} command
 * @property {number} exitCode
 * @property {string} stdout
 * @property {string} stderr
 * @property {number} durationMs
 */

export class ConstraintRunner {
  /**
   * @param {Object} [config={}]
   * @param {string} [config.workspaceDir]
   * @param {string} [config.testCommand] - Defaults to `npm test`
   * @param {number} [config.timeoutMs] - Default 5 minutes
   */
  constructor(config = {}) {
    this.workspaceDir = config.workspaceDir ?? process.cwd();
    this.testCommand = config.testCommand ?? 'npm test';
    this.timeoutMs = config.timeoutMs ?? 300000;
  }

  /**
   * Run the configured test command and return a structured result.
   *
   * @returns {Promise<ConstraintResult>}
   */
  async run() {
    const start = Date.now();
    const [rawCmd, ...rawArgs] = this.testCommand.split(/\s+/);
    const isWindowsNodeShim = process.platform === 'win32' && ['npm', 'npx'].includes(rawCmd);
    const cmd = isWindowsNodeShim ? (process.env.ComSpec ?? 'cmd.exe') : rawCmd;
    const args = isWindowsNodeShim ? ['/d', '/s', '/c', `${rawCmd}.cmd`, ...rawArgs] : rawArgs;

    return new Promise((resolve) => {
      const child = spawn(cmd, args, {
        cwd: this.workspaceDir,
        shell: false,
        env: process.env
      });

      const stdoutChunks = [];
      const stderrChunks = [];
      let killedByTimeout = false;

      const timeout = setTimeout(() => {
        killedByTimeout = true;
        child.kill('SIGTERM');
      }, this.timeoutMs);

      child.stdout.on('data', (chunk) => stdoutChunks.push(chunk));
      child.stderr.on('data', (chunk) => stderrChunks.push(chunk));

      child.on('error', (err) => {
        clearTimeout(timeout);
        resolve({
          passed: false,
          command: this.testCommand,
          exitCode: -1,
          stdout: '',
          stderr: err.message,
          durationMs: Date.now() - start
        });
      });

      child.on('close', (exitCode) => {
        clearTimeout(timeout);
        const stdout = Buffer.concat(stdoutChunks).toString('utf-8');
        const stderr = Buffer.concat(stderrChunks).toString('utf-8');

        resolve({
          passed: exitCode === 0 && !killedByTimeout,
          command: this.testCommand,
          exitCode: exitCode ?? -1,
          stdout,
          stderr: killedByTimeout ? `Timeout after ${this.timeoutMs}ms\n${stderr}` : stderr,
          durationMs: Date.now() - start
        });
      });
    });
  }

  /**
   * Convenience: run tests and throw if they fail.
   *
   * @returns {Promise<ConstraintResult>}
   * @throws {Error}
   */
  async assertPassing() {
    const result = await this.run();
    if (!result.passed) {
      throw new Error(
        `Constraint gate failed (${result.exitCode}): ${result.stderr || result.stdout}`.slice(0, 2000)
      );
    }
    return result;
  }
}
