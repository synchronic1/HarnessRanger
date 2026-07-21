const HOSTS = Object.freeze(['openclaw', 'claude', 'codex', 'hermes']);
const STAGES = Object.freeze(['prepareContext', 'selectEvidence', 'answer']);

function hostDescriptor(host) {
  return {
    id: `${host}-evidence`,
    host,
    displayName: host === 'openclaw' ? 'OpenClaw' : host[0].toUpperCase() + host.slice(1),
    integrationState: 'planned',
    stages: Object.fromEntries(STAGES.map((stage) => [stage, false])),
    capabilities: {
      multiEvidence: false,
      temporal: false
    }
  };
}

function publicDescriptor(provider) {
  const implementedStages = STAGES.filter((stage) => provider.stages[stage]);
  const integrationState = implementedStages.length === 0
    ? 'planned'
    : implementedStages.length === STAGES.length ? 'ready' : 'partial';
  return {
    id: provider.id,
    host: provider.host,
    displayName: provider.displayName,
    integrationState,
    stages: { ...provider.stages },
    capabilities: { ...provider.capabilities },
    implementedStages,
    pendingStages: STAGES.filter((stage) => !provider.stages[stage])
  };
}

function validateProvider(provider) {
  if (!provider || typeof provider !== 'object' || !HOSTS.includes(provider.host)) {
    throw new TypeError('Evidence provider host is unsupported');
  }
  const handlers = provider.handlers ?? {};
  for (const stage of STAGES) {
    if (handlers[stage] != null && typeof handlers[stage] !== 'function') {
      throw new TypeError(`Evidence provider ${stage} handler must be a function`);
    }
  }
  return handlers;
}

/**
 * Holds declared evidence-provider capabilities for dashboard and integration
 * planning. Registration does not change a host request path; callers must
 * explicitly invoke a future provider implementation.
 */
export class EvidenceProviderRegistry {
  constructor(config = {}) {
    this.providers = new Map();
    for (const host of HOSTS) this.register(hostDescriptor(host));
    for (const provider of config.providers ?? []) this.register(provider);
  }

  register(provider) {
    const handlers = validateProvider(provider);
    const id = String(provider.id ?? `${provider.host}-evidence`);
    if (!id.trim()) throw new TypeError('Evidence provider id is required');
    const stages = Object.fromEntries(STAGES.map((stage) => [stage, typeof handlers[stage] === 'function']));
    const descriptor = {
      id,
      host: provider.host,
      displayName: String(provider.displayName ?? provider.host),
      stages,
      capabilities: {
        multiEvidence: provider.capabilities?.multiEvidence === true && stages.selectEvidence,
        temporal: provider.capabilities?.temporal === true && stages.selectEvidence
      },
      handlers
    };
    this.providers.set(id, descriptor);
    return publicDescriptor(descriptor);
  }

  get(id) {
    const provider = this.providers.get(String(id));
    return provider ? publicDescriptor(provider) : null;
  }

  list() {
    return [...this.providers.values()]
      .map(publicDescriptor)
      .sort((left, right) => HOSTS.indexOf(left.host) - HOSTS.indexOf(right.host) || left.id.localeCompare(right.id));
  }

  getDashboardSnapshot() {
    const providers = this.list();
    return {
      schemaVersion: 1,
      feature: 'evidence_provider',
      providers,
      summary: {
        total: providers.length,
        planned: providers.filter((provider) => provider.integrationState === 'planned').length,
        partial: providers.filter((provider) => provider.integrationState === 'partial').length,
        ready: providers.filter((provider) => provider.integrationState === 'ready').length,
        byStage: Object.fromEntries(STAGES.map((stage) => [
          stage,
          providers.filter((provider) => provider.stages[stage]).length
        ]))
      }
    };
  }
}
