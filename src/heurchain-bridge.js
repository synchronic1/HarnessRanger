/**
 * HeurChain Bridge
 *
 * Connects HarnessRanger's event surfaces (compaction, incidents, metrics)
 * to a HeurChain memory broker so that context is durably captured instead
 * of silently lost, and so memory operations are available as first-class
 * tools inside the harness.
 *
 * Broker contract (verified against memory-broker on CT 203, 2026-07-20):
 *   POST /store        { key, content, tags[], tier, source?, namespace? }
 *   POST /agent/store  { agent_name, key, content, tags[], session_id?, persist? }
 *   GET  /get?key=&tier=
 *   GET  /search?q=&limit=&tier=
 *   GET  /health
 *
 * Tier semantics (broker-side):
 *   - Valid tiers: 'working' | 'longterm' | 'both' | 'auto'
 *   - 'auto' resolves by key prefix: 'doc:'/'knowledge:'/'session:' -> longterm,
 *     'memory:' -> working, anything else -> longterm
 *   - IMPORTANT: the broker silently accepts unknown tiers and writes to NO
 *     backend (wrote_to: []). This class validates tiers locally so a typo
 *     cannot become a silent data loss.
 *
 * Failure policy: fail-open. Public methods never throw — a broker outage
 * must never break tool execution or compaction. Failures are counted in
 * this.metrics and surfaced through health checks.
 */

/** Tiers the broker actually writes; anything else is dropped server-side. */
const VALID_TIERS = new Set(['working', 'longterm', 'both', 'auto']);

/** Default request timeout — the bridge must never stall a hook. */
const DEFAULT_TIMEOUT_MS = 4000;

/** Cap spill content so a pathological session cannot flood the broker. */
const DEFAULT_MAX_SPILL_CHARS = 200000;

export class HeurChainBridge {
  /**
   * @param {Object} [config]
   * @param {boolean} [config.enabled=false] - Master switch; disabled bridge no-ops
   * @param {string}  [config.brokerUrl] - Broker base URL (no trailing slash needed)
   * @param {string}  [config.agentName='openclaw'] - Agent identity for namespacing
   * @param {string}  [config.apiKey] - Optional X-HeurChain-API-Key (hosted broker)
   * @param {string}  [config.tenant] - Optional X-HeurChain-Tenant (hosted broker)
   * @param {number}  [config.timeoutMs=4000]
   * @param {number}  [config.maxSpillChars=200000]
   */
  constructor(config) {
    config = config ?? {};
    this.config = {
      enabled: config.enabled ?? false,
      brokerUrl: (config.brokerUrl ?? 'http://192.168.1.203:3012').replace(/\/+$/, ''),
      agentName: config.agentName ?? 'openclaw',
      apiKey: config.apiKey ?? null,
      tenant: config.tenant ?? null,
      timeoutMs: config.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      maxSpillChars: config.maxSpillChars ?? DEFAULT_MAX_SPILL_CHARS
    };

    /** Operational counters, surfaced via getMetrics() and health checks. */
    this.metrics = {
      stores: 0,
      storeFailures: 0,
      searches: 0,
      searchFailures: 0,
      spills: 0,
      incidents: 0,
      lastError: null,
      lastSuccessAt: null
    };
  }

  isEnabled() {
    return this.config.enabled === true;
  }

  getMetrics() {
    return { ...this.metrics };
  }

  // -----------------------------------------------------------------------
  // Low-level HTTP
  // -----------------------------------------------------------------------

  _headers() {
    const headers = { 'Content-Type': 'application/json' };
    if (this.config.apiKey) headers['X-HeurChain-API-Key'] = this.config.apiKey;
    if (this.config.tenant) headers['X-HeurChain-Tenant'] = this.config.tenant;
    return headers;
  }

  /**
   * Perform a broker request. Throws on failure — callers are the public
   * methods, which catch and fail open.
   * @private
   */
  async _request(method, path, { query, body } = {}) {
    let url = this.config.brokerUrl + path;
    if (query) {
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries(query)) {
        if (v != null) params.set(k, String(v));
      }
      url += `?${params.toString()}`;
    }

    const res = await fetch(url, {
      method,
      headers: this._headers(),
      body: body != null ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(this.config.timeoutMs)
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Broker ${method} ${path} -> HTTP ${res.status}: ${text.slice(0, 200)}`);
    }
    return res.json();
  }

  _recordFailure(counter, err) {
    this.metrics[counter]++;
    this.metrics.lastError = `${new Date().toISOString()} ${err.message}`;
  }

  _recordSuccess() {
    this.metrics.lastSuccessAt = Date.now();
  }

  // -----------------------------------------------------------------------
  // Core operations (fail-open)
  // -----------------------------------------------------------------------

  /**
   * Check broker health. Returns the health payload or null.
   */
  async health() {
    if (!this.isEnabled()) return null;
    try {
      const result = await this._request('GET', '/health');
      this._recordSuccess();
      return result;
    } catch (err) {
      this._recordFailure('storeFailures', err);
      return null;
    }
  }

  /**
   * Store a memory. Tier is validated locally because the broker silently
   * drops writes with unknown tiers.
   *
   * @param {{key: string, content: string, tags?: string[], tier?: string, source?: string}} entry
   * @returns {Promise<object|null>} Broker response, or null on failure/disabled
   */
  async store(entry) {
    if (!this.isEnabled()) return null;
    const tier = entry.tier ?? 'auto';
    if (!VALID_TIERS.has(tier)) {
      this._recordFailure('storeFailures', new Error(`Invalid tier '${tier}' (broker would silently drop it)`));
      return null;
    }
    try {
      const result = await this._request('POST', '/store', {
        body: {
          key: entry.key,
          content: entry.content,
          tags: entry.tags ?? [],
          tier,
          source: entry.source ?? `agent:${this.config.agentName}`
        }
      });
      // Defense against the broker's silent-drop behavior: a "success"
      // that wrote to zero backends is a failure for our purposes.
      if (Array.isArray(result.wrote_to) && result.wrote_to.length === 0) {
        throw new Error(`Broker accepted key '${entry.key}' but wrote to no backend`);
      }
      this.metrics.stores++;
      this._recordSuccess();
      return result;
    } catch (err) {
      this._recordFailure('storeFailures', err);
      return null;
    }
  }

  /**
   * Store with automatic agent (+ optional session) namespacing via
   * POST /agent/store.
   *
   * @param {{key: string, content: string, tags?: string[], sessionId?: string, persist?: boolean}} entry
   */
  async agentStore(entry) {
    if (!this.isEnabled()) return null;
    try {
      const result = await this._request('POST', '/agent/store', {
        body: {
          agent_name: this.config.agentName,
          key: entry.key,
          content: entry.content,
          tags: entry.tags ?? [],
          session_id: entry.sessionId ?? null,
          persist: entry.persist ?? false
        }
      });
      this.metrics.stores++;
      this._recordSuccess();
      return result;
    } catch (err) {
      this._recordFailure('storeFailures', err);
      return null;
    }
  }

  /**
   * Search broker memory.
   *
   * @param {string} query
   * @param {{limit?: number, tier?: 'working'|'longterm'|'all'}} [options]
   * @returns {Promise<Array|null>} Result list, or null on failure/disabled
   */
  async search(query, options = {}) {
    if (!this.isEnabled()) return null;
    try {
      const result = await this._request('GET', '/search', {
        query: { q: query, limit: options.limit ?? 5, tier: options.tier ?? 'all' }
      });
      this.metrics.searches++;
      this._recordSuccess();
      return result;
    } catch (err) {
      this._recordFailure('searchFailures', err);
      return null;
    }
  }

  /**
   * Fetch a memory by exact key.
   */
  async get(key, tier = 'all') {
    if (!this.isEnabled()) return null;
    try {
      const result = await this._request('GET', '/get', { query: { key, tier } });
      this._recordSuccess();
      return result;
    } catch (err) {
      this._recordFailure('searchFailures', err);
      return null;
    }
  }

  // -----------------------------------------------------------------------
  // Event sinks — high-level integrations wired from index.js
  // -----------------------------------------------------------------------

  /**
   * Persist content that session compaction is about to discard.
   *
   * Key uses the 'session:' prefix so the broker's auto tier resolves to
   * longterm. Content is the raw evicted messages (verbatim, per the
   * pre-compaction export policy: raw, not summarized) plus the summary
   * that replaced them.
   *
   * @param {{sessionId: string, level: number, summary?: string|null,
   *          evictedMessages?: Array, messagesKept?: number}} info
   */
  async recordCompactionSpill(info) {
    if (!this.isEnabled()) return null;
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const key = `session:spill:${this.config.agentName}:${info.sessionId}:${ts}`;

    let raw = '';
    try {
      raw = JSON.stringify(info.evictedMessages ?? [], null, 1);
    } catch {
      raw = '[unserializable evicted messages]';
    }
    if (raw.length > this.config.maxSpillChars) {
      raw = raw.slice(0, this.config.maxSpillChars) + '\n…[truncated by maxSpillChars]';
    }

    const content = [
      `# Compaction spill — ${this.config.agentName} / ${info.sessionId}`,
      `- when: ${new Date().toISOString()}`,
      `- compaction tier: ${info.level}`,
      `- messages evicted: ${(info.evictedMessages ?? []).length}, kept: ${info.messagesKept ?? '?'}`,
      '',
      '## Summary that replaced the evicted messages',
      info.summary || '(no summary — slice-based compaction)',
      '',
      '## Evicted messages (verbatim)',
      raw
    ].join('\n');

    const result = await this.store({
      key,
      content,
      tags: ['session-spill', 'compaction', this.config.agentName],
      tier: 'auto'
    });
    if (result) this.metrics.spills++;
    return result;
  }

  /**
   * Mirror an incident to durable memory so postmortems survive restarts
   * and are searchable across agents.
   *
   * @param {{type: string, toolName?: string, error?: string, sessionId?: string}} incident
   */
  async recordIncident(incident) {
    if (!this.isEnabled()) return null;
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const key = `doc:incident:${this.config.agentName}:${ts}`;
    const result = await this.store({
      key,
      content: JSON.stringify({ agent: this.config.agentName, ...incident }, null, 1),
      tags: ['incident', incident.type ?? 'unknown', incident.toolName ?? 'no-tool', this.config.agentName],
      tier: 'auto'
    });
    if (result) this.metrics.incidents++;
    return result;
  }

  /**
   * Push a metrics snapshot to working memory (overwrites the previous
   * snapshot — this is "latest state", not a time series).
   */
  async pushMetricsSnapshot(snapshot) {
    if (!this.isEnabled()) return null;
    const key = `memory:harness-metrics:${this.config.agentName}`;
    return this.store({
      key,
      content: JSON.stringify({ at: new Date().toISOString(), ...snapshot }, null, 1),
      tags: ['metrics', this.config.agentName],
      tier: 'auto'
    });
  }
}
