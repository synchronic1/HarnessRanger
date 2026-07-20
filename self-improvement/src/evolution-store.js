import { createHash, randomUUID } from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import { validateCandidateContent } from './candidate-validator.js';

// Serializes read-modify-write pointer updates per pointer path within this
// process. Two concurrent updatePointers() calls for the same path would
// otherwise interleave (both read the same base, second write clobbers the
// first) — a lost update. Chaining each write onto the previous promise for
// that path forces them to run one at a time.
const pointerWriteChains = new Map();

function safeSegment(value) {
  const normalized = String(value).replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!normalized || normalized === '.' || normalized === '..') {
    throw new TypeError('Invalid evolution store identifier');
  }
  const suffix = createHash('sha256').update(String(value)).digest('hex').slice(0, 10);
  return `${normalized.slice(0, 80)}-${suffix}`;
}

async function readJson(filePath, fallback = null) {
  try {
    return JSON.parse(await fs.readFile(filePath, 'utf-8'));
  } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    throw err;
  }
}

export class EvolutionStore {
  constructor(config = {}) {
    this.rootDir = config.rootDir ?? path.join(process.cwd(), '.evolution');
    this.objectsDir = path.join(this.rootDir, 'objects');
    this.pointersDir = path.join(this.rootDir, 'pointers');
    this.auditDir = path.join(this.rootDir, 'audit');
  }

  async appendAudit(action, details = {}) {
    await fs.mkdir(this.auditDir, { recursive: true });
    const record = {
      schemaVersion: 1,
      action,
      timestamp: new Date().toISOString(),
      ...details
    };
    await fs.appendFile(
      path.join(this.auditDir, `audit-${process.pid}.jsonl`),
      `${JSON.stringify(record)}\n`,
      'utf-8'
    );
    return record;
  }

  async putCandidate(candidate) {
    if (!candidate || typeof candidate.content !== 'string' || !candidate.host || !candidate.artifactId || !candidate.sourceHash) {
      throw new TypeError('Candidate content must be a string');
    }
    const validation = validateCandidateContent(candidate);
    if (!validation.valid) {
      throw new Error(`Candidate rejected: ${validation.failures.join(', ')}`);
    }
    const canonical = JSON.stringify({
      host: candidate.host,
      artifactId: candidate.artifactId,
      sourceHash: candidate.sourceHash,
      content: candidate.content,
      datasetHash: candidate.datasetHash ?? null,
      optimizer: candidate.optimizer ?? null
    });
    const version = createHash('sha256').update(canonical).digest('hex');
    const objectDir = path.join(this.objectsDir, version);
    const existing = await readJson(path.join(objectDir, 'manifest.json'));
    if (existing) return existing;
    await fs.mkdir(objectDir, { recursive: true });
    const manifest = {
      schemaVersion: 1,
      version,
      host: candidate.host,
      artifactId: candidate.artifactId,
      sourceHash: candidate.sourceHash,
      datasetHash: candidate.datasetHash ?? null,
      optimizer: candidate.optimizer ?? null,
      metrics: candidate.metrics ?? {},
      gates: candidate.gates ?? {},
      createdAt: candidate.createdAt ?? new Date().toISOString()
    };
    await fs.writeFile(path.join(objectDir, 'content.txt'), candidate.content, 'utf-8');
    await fs.writeFile(path.join(objectDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf-8');
    await this.appendAudit('candidate_created', {
      version,
      host: candidate.host,
      artifactId: candidate.artifactId
    });
    return manifest;
  }

  async getCandidate(version) {
    if (!/^[a-f0-9]{64}$/.test(String(version))) return null;
    const objectDir = path.join(this.objectsDir, String(version));
    const manifest = await readJson(path.join(objectDir, 'manifest.json'));
    if (!manifest) return null;
    return {
      ...manifest,
      content: await fs.readFile(path.join(objectDir, 'content.txt'), 'utf-8')
    };
  }

  async listCandidates(filters = {}) {
    try {
      const entries = await fs.readdir(this.objectsDir, { withFileTypes: true });
      const candidates = [];
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const manifest = await readJson(path.join(this.objectsDir, entry.name, 'manifest.json'));
        if (!manifest) continue;
        if (filters.host && manifest.host !== filters.host) continue;
        if (filters.artifactId && manifest.artifactId !== filters.artifactId) continue;
        candidates.push(manifest);
      }
      return candidates.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    } catch (err) {
      if (err.code === 'ENOENT') return [];
      throw err;
    }
  }

  _pointerPath(host, artifactId) {
    return path.join(this.pointersDir, safeSegment(host), `${safeSegment(artifactId)}.json`);
  }

  async getPointers(host, artifactId) {
    return readJson(this._pointerPath(host, artifactId), {
      stable: null,
      canary: null,
      previousStable: null,
      canaryPercent: 0
    });
  }

  async updatePointers(host, artifactId, update) {
    const pointerPath = this._pointerPath(host, artifactId);
    const previous = pointerWriteChains.get(pointerPath) ?? Promise.resolve();
    // Swallow the prior result/error so one failed update never breaks the
    // chain for subsequent writers; each writer awaits its own `run` below.
    const run = previous
      .catch(() => {})
      .then(() => this._writePointers(pointerPath, host, artifactId, update));
    pointerWriteChains.set(pointerPath, run);
    try {
      return await run;
    } finally {
      if (pointerWriteChains.get(pointerPath) === run) {
        pointerWriteChains.delete(pointerPath);
      }
    }
  }

  async _writePointers(pointerPath, host, artifactId, update) {
    await fs.mkdir(path.dirname(pointerPath), { recursive: true });
    const current = await this.getPointers(host, artifactId);
    const next = { ...current, ...update, updatedAt: new Date().toISOString() };
    // pid alone is not unique for two concurrent updates in one process — add a
    // per-write UUID so their temp files never collide before the atomic rename.
    const tempPath = `${pointerPath}.${process.pid}.${randomUUID()}.tmp`;
    await fs.writeFile(tempPath, JSON.stringify(next, null, 2), 'utf-8');
    await fs.rename(tempPath, pointerPath);
    return next;
  }

  async startCanary(host, artifactId, version, percent = 10) {
    if (!Number.isInteger(percent) || percent < 1 || percent > 50) {
      throw new TypeError('Canary percent must be an integer between 1 and 50');
    }
    const candidate = await this.getCandidate(version);
    if (!candidate || candidate.host !== host || candidate.artifactId !== artifactId) {
      throw new Error('Candidate does not match host and artifact');
    }
    const validation = validateCandidateContent(candidate);
    if (!validation.valid) throw new Error(`Candidate rejected: ${validation.failures.join(', ')}`);
    const pointers = await this.updatePointers(host, artifactId, { canary: version, canaryPercent: percent });
    await this.appendAudit('canary_started', { host, artifactId, version, percent });
    return pointers;
  }

  async promoteCanary(host, artifactId) {
    const current = await this.getPointers(host, artifactId);
    if (!current.canary) throw new Error('No canary candidate is active');
    const pointers = await this.updatePointers(host, artifactId, {
      previousStable: current.stable,
      stable: current.canary,
      canary: null,
      canaryPercent: 0
    });
    await this.appendAudit('canary_promoted', { host, artifactId, version: current.canary });
    return pointers;
  }

  async abortCanary(host, artifactId, reason = 'gate_failure') {
    const current = await this.getPointers(host, artifactId);
    const aborted = current.canary;
    const pointers = await this.updatePointers(host, artifactId, {
      canary: null,
      canaryPercent: 0
    });
    await this.appendAudit('canary_aborted', { host, artifactId, version: aborted, reason });
    return pointers;
  }

  async rollback(host, artifactId, version = null) {
    const current = await this.getPointers(host, artifactId);
    const target = version ?? current.previousStable;
    if (!target) throw new Error('No rollback version is available');
    const candidate = await this.getCandidate(target);
    if (!candidate) throw new Error('Rollback candidate does not exist');
    if (candidate.host !== host || candidate.artifactId !== artifactId) {
      throw new Error('Rollback candidate does not match host and artifact');
    }
    const pointers = await this.updatePointers(host, artifactId, {
      stable: target,
      canary: null,
      canaryPercent: 0,
      previousStable: current.stable
    });
    await this.appendAudit('rollback', { host, artifactId, from: current.stable, to: target });
    return pointers;
  }

  async assignVersion(host, artifactId, sessionPseudonym) {
    const pointers = await this.getPointers(host, artifactId);
    if (!pointers.canary || pointers.canaryPercent <= 0 || !sessionPseudonym) {
      return pointers.stable;
    }
    const bucket = parseInt(createHash('sha256').update(sessionPseudonym).digest('hex').slice(0, 8), 16) % 100;
    return bucket < pointers.canaryPercent ? pointers.canary : pointers.stable;
  }
}
