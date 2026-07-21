import { describe, it } from 'node:test';
import assert from 'node:assert';
import { EvidenceProviderRegistry } from '../src/evidence-provider-registry.js';

describe('evidence provider registry', () => {
  it('exposes four planned providers in a dashboard-safe snapshot', () => {
    const snapshot = new EvidenceProviderRegistry().getDashboardSnapshot();
    assert.deepStrictEqual(snapshot.providers.map((provider) => provider.host), [
      'openclaw', 'claude', 'codex', 'hermes'
    ]);
    assert.deepStrictEqual(snapshot.summary, {
      total: 4,
      planned: 4,
      partial: 0,
      ready: 0,
      byStage: { prepareContext: 0, selectEvidence: 0, answer: 0 }
    });
    assert.strictEqual(JSON.stringify(snapshot).includes('handlers'), false);
  });

  it('reports a partial provider only for stages with explicit handlers', () => {
    const registry = new EvidenceProviderRegistry();
    const provider = registry.register({
      id: 'codex-future',
      host: 'codex',
      displayName: 'Codex future retrieval',
      handlers: { selectEvidence: () => [] },
      capabilities: { multiEvidence: true, temporal: true }
    });
    assert.strictEqual(provider.integrationState, 'partial');
    assert.deepStrictEqual(provider.implementedStages, ['selectEvidence']);
    assert.deepStrictEqual(provider.capabilities, { multiEvidence: true, temporal: true });
  });

  it('rejects unsupported hosts and non-function handlers', () => {
    const registry = new EvidenceProviderRegistry();
    assert.throws(() => registry.register({ host: 'unknown' }), /unsupported/);
    assert.throws(() => registry.register({ host: 'codex', handlers: { answer: true } }), /must be a function/);
  });
});
