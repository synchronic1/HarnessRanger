const BACKENDS = Object.freeze(['local-cpu', 'local-cuda', 'external']);
const MODES = Object.freeze(['screening', 'promotion']);

export const JUDGE_PROFILES = Object.freeze([
  Object.freeze({
    id: 'qwen3-4b-q4-k-m',
    displayName: 'Qwen3-4B Q4_K_M',
    repository: 'ggml-org/Qwen3-4B-GGUF:Q4_K_M',
    contextTokens: 4096,
    recommendedCudaVramMb: 6144,
    description: 'Default local rubric judge; bounded 4K context keeps a 6 GB CUDA profile practical.'
  }),
  Object.freeze({
    id: 'phi-4-mini-q4-k-m',
    displayName: 'Phi-4-mini-instruct Q4_K_M',
    repository: 'bartowski/microsoft_Phi-4-mini-instruct-GGUF:Q4_K_M',
    contextTokens: 4096,
    recommendedCudaVramMb: 6144,
    description: 'Alternative compact instruction and reasoning judge for calibration experiments.'
  })
]);

const DEFAULTS = Object.freeze({
  enabled: false,
  backend: 'local-cpu',
  mode: 'screening',
  profile: 'qwen3-4b-q4-k-m',
  endpoint: 'http://127.0.0.1:8081/v1',
  timeoutMs: 30000,
  maxContextTokens: 4096,
  maxParallel: 1,
  requireIndependentConfirmation: true
});

function profileFor(id) {
  const profile = JUDGE_PROFILES.find((candidate) => candidate.id === id);
  if (!profile) throw new TypeError(`Unknown judge profile: ${id}`);
  return profile;
}

function positiveInteger(value, name, minimum, maximum) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < minimum || number > maximum) {
    throw new TypeError(`${name} must be an integer between ${minimum} and ${maximum}`);
  }
  return number;
}

function endpointFor(backend, endpoint) {
  const value = String(endpoint ?? '').trim();
  if (!value) throw new TypeError('Judge endpoint is required');
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new TypeError('Judge endpoint must be a valid URL');
  }
  if (backend.startsWith('local-') && !['127.0.0.1', 'localhost', '::1'].includes(url.hostname)) {
    throw new TypeError('Local judge endpoints must bind to loopback');
  }
  if (backend === 'external' && url.protocol !== 'https:') {
    throw new TypeError('External judge endpoints must use HTTPS');
  }
  return url.toString().replace(/\/$/, '');
}

/**
 * Normalize the opt-in judge configuration. This describes an offline worker;
 * it never starts a process, sends a request, or changes a host request path.
 */
export function normalizeJudgeConfig(config = {}) {
  const normalized = {
    ...DEFAULTS,
    ...config
  };
  if (typeof normalized.enabled !== 'boolean') throw new TypeError('Judge enabled must be a boolean');
  if (!BACKENDS.includes(normalized.backend)) throw new TypeError(`Unsupported judge backend: ${normalized.backend}`);
  if (!MODES.includes(normalized.mode)) throw new TypeError(`Unsupported judge mode: ${normalized.mode}`);
  const profile = profileFor(normalized.profile);
  const maxContextTokens = positiveInteger(normalized.maxContextTokens, 'Judge maxContextTokens', 256, 32768);
  const maxParallel = positiveInteger(normalized.maxParallel, 'Judge maxParallel', 1, 8);
  const timeoutMs = positiveInteger(normalized.timeoutMs, 'Judge timeoutMs', 1000, 300000);
  if (normalized.backend === 'local-cuda' && maxParallel !== 1) {
    throw new TypeError('Local CUDA judge maxParallel must remain 1 until GPU capacity is measured');
  }
  if (normalized.mode === 'promotion' && normalized.requireIndependentConfirmation !== true) {
    throw new TypeError('Promotion-mode judges require independent confirmation');
  }
  return {
    enabled: normalized.enabled,
    backend: normalized.backend,
    mode: normalized.mode,
    profile: profile.id,
    endpoint: endpointFor(normalized.backend, normalized.endpoint),
    timeoutMs,
    maxContextTokens,
    maxParallel,
    requireIndependentConfirmation: normalized.requireIndependentConfirmation === true
  };
}

/**
 * Dashboard-safe state for a future UI. Runtime health is deliberately
 * separate from user preference: selecting CUDA never claims that it is ready.
 */
export function getJudgeDashboard(config = {}, runtime = {}) {
  const judge = normalizeJudgeConfig(config);
  const workerHealth = runtime.workerHealth ?? 'not_checked';
  const localWorkerReady = workerHealth === 'healthy';
  const profile = profileFor(judge.profile);
  const canRun = judge.enabled && localWorkerReady;
  return {
    schemaVersion: 1,
    feature: 'llm_judge',
    activation: 'offline_only',
    selected: judge,
    worker: {
      health: workerHealth,
      runnable: canRun,
      disabledReason: canRun
        ? null
        : !judge.enabled
          ? 'Judge is disabled by configuration.'
          : 'Judge worker health has not been reported healthy.'
    },
    profiles: JUDGE_PROFILES.map((candidate) => ({
      id: candidate.id,
      displayName: candidate.displayName,
      contextTokens: candidate.contextTokens,
      recommendedCudaVramMb: candidate.recommendedCudaVramMb,
      description: candidate.description,
      selected: candidate.id === judge.profile
    })),
    controls: {
      backend: BACKENDS.map((backend) => ({
        id: backend,
        selected: backend === judge.backend,
        selectable: true,
        runEnabled: judge.enabled && localWorkerReady,
        disabledReason: judge.enabled && localWorkerReady ? null : 'Configure and health-check the offline worker first.'
      })),
      promotion: {
        selectable: judge.requireIndependentConfirmation,
        disabledReason: judge.requireIndependentConfirmation
          ? 'Requires an independent second judge or human confirmation before promotion.'
          : 'Independent confirmation is required for promotion mode.'
      }
    },
    requirements: {
      selectedProfile: profile.id,
      recommendedCudaVramMb: profile.recommendedCudaVramMb,
      recommendedMaxParallel: judge.backend === 'local-cuda' ? 1 : judge.maxParallel
    }
  };
}

/**
 * Explicit operator action for an offline worker health check. It is never
 * called by hooks, candidate resolution, or promotion paths.
 */
export async function checkJudgeHealth(config = {}, options = {}) {
  const judge = normalizeJudgeConfig(config);
  if (!judge.enabled) return { workerHealth: 'disabled', checkedAt: new Date().toISOString() };
  const endpoint = new URL(judge.endpoint);
  endpoint.pathname = '/health';
  endpoint.search = '';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? Math.min(judge.timeoutMs, 5000));
  try {
    const response = await fetch(endpoint, { signal: controller.signal });
    return {
      workerHealth: response.ok ? 'healthy' : 'unhealthy',
      checkedAt: new Date().toISOString()
    };
  } catch {
    return { workerHealth: 'unhealthy', checkedAt: new Date().toISOString() };
  } finally {
    clearTimeout(timeout);
  }
}
