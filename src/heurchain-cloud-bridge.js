/**
 * HeurChain Cloud Bridge
 *
 * Adapter for the published HeurChain Cloud REST contract. It intentionally
 * shares the small transport surface used by HeurChainMemoryProvider while
 * remaining separate from the CT203 broker-v1 protocol.
 */

const DEFAULT_TIMEOUT_MS = 4000;

export class HeurChainCloudBridge {
  constructor(config = {}) {
    this.transport = 'cloud-api';
    this.config = {
      enabled: config.enabled ?? false,
      baseUrl: (config.baseUrl ?? 'https://api.heurchain.com').replace(/\/+$/, ''),
      apiKey: config.apiKey ?? null,
      tenant: config.tenant ?? null,
      agentName: config.agentName ?? 'openclaw',
      timeoutMs: config.timeoutMs ?? DEFAULT_TIMEOUT_MS
    };
    this.metrics = {
      stores: 0,
      storeFailures: 0,
      searches: 0,
      searchFailures: 0,
      lastError: null,
      lastSuccessAt: null
    };
  }

  isConfigured() {
    return Boolean(this.config.apiKey && this.config.tenant);
  }

  isEnabled() {
    return this.config.enabled === true && this.isConfigured();
  }

  getMetrics() {
    return { ...this.metrics };
  }

  _headers() {
    return {
      'Content-Type': 'application/json',
      'X-HeurChain-API-Key': this.config.apiKey,
      'X-HeurChain-Tenant': this.config.tenant
    };
  }

  async _request(method, path, body) {
    const response = await fetch(`${this.config.baseUrl}${path}`, {
      method,
      headers: this._headers(),
      body: body == null ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(this.config.timeoutMs)
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`HeurChain Cloud ${method} ${path} -> HTTP ${response.status}: ${text.slice(0, 200)}`);
    }
    return response.json();
  }

  _recordFailure(counter, error) {
    this.metrics[counter]++;
    this.metrics.lastError = `${new Date().toISOString()} ${error.message}`;
  }

  _recordSuccess() {
    this.metrics.lastSuccessAt = Date.now();
  }

  async health() {
    if (!this.isEnabled()) return null;
    try {
      const result = await this._request('GET', '/health');
      this._recordSuccess();
      return result;
    } catch (error) {
      this._recordFailure('storeFailures', error);
      return null;
    }
  }

  async agentStore(entry = {}) {
    if (!this.isEnabled()) return null;
    try {
      let payload = {};
      try {
        payload = JSON.parse(entry.content);
      } catch {
        payload = { text: entry.content };
      }
      const result = await this._request('POST', '/store', {
        agent_id: this.config.agentName,
        text: String(payload.text ?? entry.content ?? ''),
        tags: entry.tags ?? payload.tags ?? [],
        metadata: {
          key: entry.key ?? null,
          kind: payload.kind ?? 'fact',
          source: payload.source ?? 'harness-ranger',
          sessionId: entry.sessionId ?? payload.sessionId ?? null,
          schemaVersion: payload.schemaVersion ?? 1
        }
      });
      this.metrics.stores++;
      this._recordSuccess();
      return result;
    } catch (error) {
      this._recordFailure('storeFailures', error);
      return null;
    }
  }

  async search(query, options = {}) {
    if (!this.isEnabled()) return null;
    try {
      const result = await this._request('POST', '/search', {
        agent_id: this.config.agentName,
        text: query,
        limit: options.limit ?? 5,
        tags: options.tags
      });
      this.metrics.searches++;
      this._recordSuccess();
      return result;
    } catch (error) {
      this._recordFailure('searchFailures', error);
      return null;
    }
  }

  async pushMetricsSnapshot(snapshot) {
    return this.agentStore({
      key: `memory:harness-metrics:${this.config.agentName}`,
      content: JSON.stringify({
        kind: 'episode',
        source: 'metrics_snapshot',
        text: JSON.stringify({ at: new Date().toISOString(), ...snapshot })
      }),
      tags: ['system-config'],
      persist: true
    });
  }
}
