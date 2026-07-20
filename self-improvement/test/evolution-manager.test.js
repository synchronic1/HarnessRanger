import { describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { EvolutionManager } from '../src/evolution-manager.js';
import { EvolutionStore } from '../src/evolution-store.js';

describe('EvolutionManager failure handling', () => {
  it('fails open and aborts a corrupt canary', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'evolution-manager-'));
    try {
      const store = new EvolutionStore({ rootDir: tmpDir });
      const candidate = await store.putCandidate({
        host: 'openclaw',
        artifactId: 'prompt_section:rules',
        sourceHash: 'source',
        content: 'candidate'
      });
      await store.startCanary('openclaw', 'prompt_section:rules', candidate.version, 50);
      await fs.unlink(path.join(store.objectsDir, candidate.version, 'content.txt'));
      const manager = new EvolutionManager({
        enabled: true,
        mode: 'auto-canary',
        storeDir: tmpDir,
        store
      });
      let selected = null;
      for (let index = 0; index < 100 && selected == null; index += 1) {
        const pseudonym = manager.logger.redactor.pseudonym(`session-${index}`);
        if (await store.assignVersion('openclaw', 'prompt_section:rules', pseudonym) === candidate.version) {
          selected = `session-${index}`;
        }
      }
      assert.ok(selected);
      assert.strictEqual(await manager.resolveArtifact('openclaw', 'prompt_section:rules', selected), null);
      assert.strictEqual((await store.getPointers('openclaw', 'prompt_section:rules')).canary, null);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
