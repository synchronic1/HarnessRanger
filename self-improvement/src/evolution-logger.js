/**
 * Evolution Logger
 *
 * Append-only JSONL writer for self-improvement telemetry.
 *
 * Responsibilities:
 *   - Ensure the trajectory directory exists.
 *   - Append structured signal objects to a date-stamped JSONL file.
 *   - Rotate by UTC date so files stay bounded.
 *   - Never throw: malformed writes are logged to stderr and discarded.
 */

import fs from 'fs/promises';
import path from 'path';
import { createEventEnvelope, TelemetryRedactor, validateEventEnvelope } from './telemetry.js';

/**
 * Build a YYYY-MM-DD UTC string.
 * @returns {string}
 */
function utcDateString() {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-${String(now.getUTCDate()).padStart(2, '0')}`;
}

/**
 * @typedef {Object} LoggerOptions
 * @property {string} [workspaceDir] - Root of the harness-ranger workspace
 * @property {string} [trajectoryDir] - Override path for trajectory JSONL files
 */

export class EvolutionLogger {
  /**
   * @param {LoggerOptions} [options={}]
   */
  constructor(options = {}) {
    this.workspaceDir = options.workspaceDir ?? process.cwd();
    this.trajectoryDir = options.trajectoryDir ?? path.join(this.workspaceDir, '.evolution', 'trajectories');
    this.host = options.host ?? 'openclaw';
    this.retentionDays = options.retentionDays ?? 30;
    this.redaction = options.redaction ?? {};
    this.redactor = options.redactor ?? new TelemetryRedactor(this.redaction);
    this._redactorProvided = options.redactor != null || this.redaction.salt != null;
    this._ready = null;
  }

  /**
   * Ensure the trajectory directory exists.
   * @private
   * @returns {Promise<void>}
   */
  async _ensureDir() {
    await fs.mkdir(this.trajectoryDir, { recursive: true });
    if (!this._redactorProvided) {
      const saltPath = path.join(path.dirname(this.trajectoryDir), '.telemetry-salt');
      try {
        const handle = await fs.open(saltPath, 'wx', 0o600);
        try {
          await handle.writeFile(this.redactor.salt, 'utf-8');
        } finally {
          await handle.close();
        }
      } catch (err) {
        if (err.code !== 'EEXIST') throw err;
        let salt = '';
        for (let attempt = 0; attempt < 10 && !salt; attempt += 1) {
          salt = (await fs.readFile(saltPath, 'utf-8')).trim();
          if (!salt) await new Promise((resolve) => setTimeout(resolve, 10));
        }
        if (!salt) throw new Error('Telemetry salt was created but is empty');
        this.redactor = new TelemetryRedactor({ ...this.redaction, salt });
      }
    }
  }

  async ready() {
    if (!this._ready) this._ready = this._ensureDir();
    await this._ready;
  }

  /**
   * Append one or more signal records to today's trajectory file.
   *
   * @param {object|object[]} record
   * @returns {Promise<boolean>} true if all records were written
   */
  async append(record) {
    const records = Array.isArray(record) ? record : [record];
    if (records.length === 0) return true;

    try {
      await this.ready();

      const filePath = path.join(this.trajectoryDir, `${utcDateString()}-${this.host}-${process.pid}.jsonl`);
      const lines = records
        .map((record) => JSON.stringify(validateEventEnvelope(record)
          ? record
          : createEventEnvelope(record.type ?? 'unknown', record, {
            host: this.host,
            redactor: this.redactor
          })))
        .join('\n') + '\n';

      await fs.appendFile(filePath, lines, 'utf-8');
      return true;
    } catch (err) {
      // Failing open is critical: telemetry must never break agent execution.
      console.error('[evolution-logger] Failed to append trajectory:', err.message);
      return false;
    }
  }

  /**
   * Read all trajectory records across all dates, newest file first.
   *
   * @param {Object} [options]
   * @param {number} [options.maxFiles] - Limit number of daily files read
   * @returns {Promise<object[]>}
   */
  async readAll(options = {}) {
    try {
      const entries = await fs.readdir(this.trajectoryDir);
      const files = entries
        .filter((f) => f.endsWith('.jsonl'))
        .sort()
        .reverse();

      const toRead = options.maxFiles ? files.slice(0, options.maxFiles) : files;
      const results = [];

      for (const file of toRead) {
        const filePath = path.join(this.trajectoryDir, file);
        const raw = await fs.readFile(filePath, 'utf-8');
        const lines = raw.split('\n').filter((l) => l.trim().length > 0);

        for (const line of lines) {
          try {
            results.push(JSON.parse(line));
          } catch {
            // Skip corrupt lines; the log is append-only and partial corruption
            // should not invalidate the rest of the dataset.
          }
        }
      }

      return results;
    } catch (err) {
      if (err.code === 'ENOENT') return [];
      console.error('[evolution-logger] Failed to read trajectories:', err.message);
      return [];
    }
  }

  async prune() {
    try {
      const entries = await fs.readdir(this.trajectoryDir, { withFileTypes: true });
      const cutoff = Date.now() - this.retentionDays * 86400000;
      let removed = 0;
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue;
        const filePath = path.join(this.trajectoryDir, entry.name);
        const stat = await fs.stat(filePath);
        if (stat.mtimeMs < cutoff) {
          await fs.unlink(filePath);
          removed += 1;
        }
      }
      return removed;
    } catch (err) {
      if (err.code === 'ENOENT') return 0;
      console.error('[evolution-logger] Failed to prune trajectories:', err.message);
      return 0;
    }
  }
}
