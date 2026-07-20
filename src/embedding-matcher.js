/**
 * Embedding-Based Semantic Matching for HarnessRanger
 *
 * Provides vector embedding-based semantic matching for tool discovery,
 * using character n-gram hashing as a zero-dependency local embedding provider.
 *
 * Exports: SemanticMatcher, LocalEmbeddingProvider, cosineSimilarity,
 *          integrateWithToolRegistry
 */

// ---------------------------------------------------------------------------
// Cosine Similarity
// ---------------------------------------------------------------------------

/**
 * Compute cosine similarity between two vectors.
 * Returns a value in [-1, 1] where 1 = identical direction, 0 = orthogonal.
 * Handles zero-vector edge cases gracefully.
 *
 * @param {number[]} a - First vector
 * @param {number[]} b - Second vector
 * @returns {number} Cosine similarity score
 * @throws {TypeError} If either argument is not an array
 * @throws {Error} If vectors have different lengths
 */
export function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b)) {
    throw new TypeError('Both arguments must be arrays');
  }
  if (a.length !== b.length) {
    throw new Error(
      `Vector dimension mismatch: ${a.length} vs ${b.length}`
    );
  }
  if (a.length === 0) return 0;

  let dotProduct = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < a.length; i++) {
    dotProduct += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }

  normA = Math.sqrt(normA);
  normB = Math.sqrt(normB);

  // Handle zero vectors — no direction to compare
  if (normA === 0 || normB === 0) return 0;

  return dotProduct / (normA * normB);
}

// ---------------------------------------------------------------------------
// Embedding Provider Interface
// ---------------------------------------------------------------------------

/**
 * Abstract base class for embedding providers.
 *
 * Subclasses must implement:
 *   - generateEmbedding(text)
 *   - getDimensions()
 *   - getModelName()
 *
 * generateEmbeddings(texts) has a default implementation that calls
 * generateEmbedding for each text in sequence.
 */
export class EmbeddingProvider {
  /**
   * Generate an embedding vector for a single text string.
   * @param {string} text - Input text
   * @returns {number[]} Embedding vector
   */
  generateEmbedding(text) {
    throw new Error('Subclasses must implement generateEmbedding()');
  }

  /**
   * Generate embedding vectors for multiple texts.
   * Default implementation calls generateEmbedding for each.
   * Override in subclasses for batched optimization.
   *
   * @param {string[]} texts - Array of input texts
   * @returns {number[][]} Array of embedding vectors
   */
  generateEmbeddings(texts) {
    if (!Array.isArray(texts)) {
      throw new TypeError('texts must be an array');
    }
    return texts.map((t) => this.generateEmbedding(t));
  }

  /**
   * Get the dimensionality of embeddings produced by this provider.
   * @returns {number} Vector dimension
   */
  getDimensions() {
    throw new Error('Subclasses must implement getDimensions()');
  }

  /**
   * Get the model name identifier for this provider.
   * @returns {string} Model name
   */
  getModelName() {
    throw new Error('Subclasses must implement getModelName()');
  }
}

// ---------------------------------------------------------------------------
// Local Embedding Provider (Character N-Gram Hashing)
// ---------------------------------------------------------------------------

/**
 * DJB2 hash function variant for mapping n-grams to vector indices.
 * Produces well-distributed 32-bit integer hashes.
 *
 * @param {string} str - String to hash
 * @returns {number} Non-negative hash value
 */
function djb2Hash(str) {
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash) + str.charCodeAt(i);
    // Convert to 32-bit signed integer
    hash = hash | 0;
  }
  return Math.abs(hash);
}

/**
 * Extract character n-grams from a string using a sliding window.
 *
 * @param {string} str - Input string
 * @param {number} n - N-gram size (default 3)
 * @returns {string[]} Array of n-grams
 */
function extractNGrams(str, n = 3) {
  if (typeof str !== 'string' || str.length === 0) return [];
  if (n <= 0 || n > str.length) return [str];

  const ngrams = [];
  for (let i = 0; i <= str.length - n; i++) {
    ngrams.push(str.substring(i, i + n));
  }
  return ngrams;
}

/**
 * Local embedding provider using character n-gram hashing.
 *
 * Zero external dependencies — works entirely with character-level features.
 * Produces sparse-ish binary-weighted vectors where each n-gram maps to a
 * position via hashing. The resulting embeddings capture substring-level
 * semantic similarity without requiring any ML model or API.
 *
 * Algorithm:
 * 1. Preprocess text (lowercase, normalize whitespace, strip punctuation)
 * 2. Extract character n-grams via sliding window
 * 3. Hash each n-gram to a vector index (hash % dimensions)
 * 4. Accumulate weighted counts at each index
 * 5. L2-normalize the vector
 */
export class LocalEmbeddingProvider extends EmbeddingProvider {
  /**
   * @param {object} [options]
   * @param {number} [options.dimensions=256] - Vector dimension
   * @param {number} [options.ngramSize=3] - Character n-gram size
   * @param {boolean} [options.normalize=true] - Whether to L2-normalize vectors
   */
  constructor(options = {}) {
    super();
    this.dimensions = options.dimensions || 256;
    this.ngramSize = options.ngramSize || 3;
    this.normalize = options.normalize !== false;
    this.modelName = `ngram-hashing-v1-dim${this.dimensions}-n${this.ngramSize}`;
  }

  /**
   * Preprocess text: lowercase, strip punctuation, collapse whitespace, trim.
   * @private
   */
  _preprocess(text) {
    if (typeof text !== 'string') return '';
    return text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Generate an embedding vector for a single text string.
   *
   * @param {string} text - Input text
   * @returns {number[]} Embedding vector of length getDimensions()
   */
  generateEmbedding(text) {
    const processed = this._preprocess(text);
    if (!processed) {
      return new Array(this.dimensions).fill(0);
    }

    const vector = new Array(this.dimensions).fill(0);
    const ngrams = extractNGrams(processed, this.ngramSize);

    for (const ngram of ngrams) {
      const idx = djb2Hash(ngram) % this.dimensions;
      vector[idx] += 1;
    }

    if (this.normalize) {
      this._l2Normalize(vector);
    }

    return vector;
  }

  /**
   * L2-normalize a vector in place.
   * @private
   */
  _l2Normalize(vector) {
    let norm = 0;
    for (let i = 0; i < vector.length; i++) {
      norm += vector[i] * vector[i];
    }
    norm = Math.sqrt(norm);
    if (norm > 0) {
      for (let i = 0; i < vector.length; i++) {
        vector[i] /= norm;
      }
    }
  }

  /**
   * Get the dimensionality of embeddings.
   * @returns {number}
   */
  getDimensions() {
    return this.dimensions;
  }

  /**
   * Get the model name identifier.
   * @returns {string}
   */
  getModelName() {
    return this.modelName;
  }
}

// ---------------------------------------------------------------------------
// Semantic Matcher
// ---------------------------------------------------------------------------

/**
 * SemanticMatcher indexes tool metadata as embeddings and finds similar
 * tools for a natural-language query using cosine similarity.
 *
 * Features:
 * - Index tools by name, description, tags, and category
 * - Find similar tools by semantic similarity to a query
 * - Configurable top-K and minimum score thresholds
 * - Built-in embedding cache to avoid redundant computation
 * - Filter by specific tool names
 */
export class SemanticMatcher {
  /**
   * @param {EmbeddingProvider} provider - Embedding provider instance
   * @param {object} [options]
   * @param {number} [options.topK=5] - Default number of results
   * @param {number} [options.minScore=0.0] - Minimum similarity threshold
   */
  constructor(provider, options = {}) {
    if (!provider || typeof provider.generateEmbedding !== 'function') {
      throw new TypeError(
        'SemanticMatcher requires a valid EmbeddingProvider'
      );
    }
    this.provider = provider;
    this.topK = options.topK || 5;
    this.minScore = options.minScore != null ? options.minScore : 0.0;

    /** @type {Map<string, { metadata: object, embedding: number[] }>} */
    this.index = new Map();

    /** @type {Map<string, number[]>} */
    this.embeddingCache = new Map();
  }

  /**
   * Build a text representation from tool metadata for embedding.
   * Combines name, description, tags, and category into a single string.
   *
   * @private
   * @param {object} metadata - Tool metadata object
   * @returns {string} Combined text for embedding
   */
  _buildToolText(metadata) {
    const parts = [];

    if (metadata.name) parts.push(metadata.name);
    if (metadata.description) parts.push(metadata.description);
    if (metadata.tags && Array.isArray(metadata.tags)) {
      parts.push(metadata.tags.join(' '));
    }
    if (metadata.category) parts.push(metadata.category);

    return parts.join(' ');
  }

  /**
   * Get or compute an embedding, using the cache.
   * @private
   * @param {string} text - Text to embed
   * @returns {number[]} Embedding vector
   */
  _getEmbedding(text) {
    if (this.embeddingCache.has(text)) {
      return this.embeddingCache.get(text);
    }
    const embedding = this.provider.generateEmbedding(text);
    this.embeddingCache.set(text, embedding);
    return embedding;
  }

  /**
   * Index an array of tool metadata objects.
   *
   * Each tool object should have at minimum a `name` property.
   * Additional fields (description, tags, category) improve matching quality.
   *
   * @param {object[]} tools - Array of tool metadata objects
   * @returns {number} Number of tools indexed
   */
  indexTools(tools) {
    if (!Array.isArray(tools)) {
      throw new TypeError('tools must be an array');
    }

    let count = 0;
    for (const tool of tools) {
      if (!tool || !tool.name) continue;

      const text = this._buildToolText(tool);
      const embedding = this._getEmbedding(text);

      this.index.set(tool.name, {
        metadata: { ...tool },
        embedding
      });
      count++;
    }

    return count;
  }

  /**
   * Find tools similar to a natural-language query.
   *
   * @param {string} query - Natural language search query
   * @param {object} [options]
   * @param {number} [options.topK] - Number of results (defaults to constructor value)
   * @param {number} [options.minScore] - Minimum similarity threshold (defaults to constructor value)
   * @param {string[]} [options.filterNames] - Only consider these tool names
   * @returns {Array<{ name: string, score: number, metadata: object }>}
   */
  findSimilar(query, options = {}) {
    if (typeof query !== 'string' || !query.trim()) {
      return [];
    }

    const topK = options.topK != null ? options.topK : this.topK;
    const minScore =
      options.minScore != null ? options.minScore : this.minScore;
    const filterNames = options.filterNames
      ? new Set(options.filterNames)
      : null;

    const queryEmbedding = this._getEmbedding(query);
    const scored = [];

    for (const [name, entry] of this.index) {
      if (filterNames && !filterNames.has(name)) continue;

      const score = cosineSimilarity(queryEmbedding, entry.embedding);
      if (score >= minScore) {
        scored.push({ name, score, metadata: entry.metadata });
      }
    }

    // Sort by score descending, then alphabetically for ties
    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.name.localeCompare(b.name);
    });

    return scored.slice(0, topK);
  }

  /**
   * Remove a tool from the index.
   * @param {string} name - Tool name to remove
   * @returns {boolean} Whether the tool was found and removed
   */
  removeFromIndex(name) {
    return this.index.delete(name);
  }

  /**
   * Clear the entire index and embedding cache.
   */
  clear() {
    this.index.clear();
    this.embeddingCache.clear();
  }

  /**
   * Get the number of indexed tools.
   * @type {number}
   */
  get size() {
    return this.index.size;
  }

  /**
   * Get the embedding provider used by this matcher.
   * @returns {EmbeddingProvider}
   */
  getProvider() {
    return this.provider;
  }
}

// ---------------------------------------------------------------------------
// Tool Registry Integration
// ---------------------------------------------------------------------------

/**
 * Integrate semantic matching into an EnhancedToolRegistry instance.
 *
 * Adds a `findToolsSemantic(query, options)` method to the registry that
 * delegates to an internal SemanticMatcher. The method returns results
 * in the same format as the existing `findTools()` method, enriched with
 * handler references from the registry.
 *
 * @param {object} registry - EnhancedToolRegistry instance
 * @param {object} [options]
 * @param {EmbeddingProvider} [options.provider] - Custom embedding provider
 *   (defaults to LocalEmbeddingProvider with 256-dim trigrams)
 * @param {boolean} [options.autoIndex=true] - Automatically index all
 *   currently registered tools
 * @param {number} [options.topK=5] - Default top-K for semantic search
 * @param {number} [options.minScore=0.0] - Default minimum similarity threshold
 * @param {number} [options.dimensions=256] - Vector dimension (for default provider)
 * @param {number} [options.ngramSize=3] - N-gram size (for default provider)
 * @returns {SemanticMatcher} The created SemanticMatcher instance
 */
export function integrateWithToolRegistry(registry, options = {}) {
  if (
    !registry ||
    typeof registry.metadata?.get !== 'function'
  ) {
    throw new TypeError(
      'integrateWithToolRegistry requires an EnhancedToolRegistry instance ' +
        'with a metadata Map'
    );
  }

  // Accept an externally-constructed matcher (e.g. from index.js)
  // or build one from options. threshold maps to minScore for the matcher —
  // including when the matcher was passed in pre-built.
  const matcher = options.matcher || new SemanticMatcher(
    options.provider ||
      new LocalEmbeddingProvider({
        dimensions: options.dimensions || 256,
        ngramSize: options.ngramSize || 3
      }),
    {
      topK: options.topK || 5,
      minScore: options.threshold != null ? options.threshold
        : (options.minScore != null ? options.minScore : 0.0)
    }
  );

  if (options.matcher) {
    if (options.threshold != null) matcher.minScore = options.threshold;
    if (options.topK != null) matcher.topK = options.topK;
  }

  // Patch registerTool to also index in the semantic matcher
  const originalRegisterTool = registry.registerTool.bind(registry);
  registry.registerTool = function (name, handler, metadata) {
    const result = originalRegisterTool(name, handler, metadata);
    // Index the newly registered tool
    if (metadata && metadata.name) {
      matcher.indexTools([metadata]);
    } else if (typeof name === 'string') {
      matcher.indexTools([{ name, ...(metadata || {}) }]);
    }
    return result;
  };

  // Patch removeTool to also de-index from the semantic matcher
  const originalRemoveTool = registry.removeTool.bind(registry);
  registry.removeTool = function (name) {
    const result = originalRemoveTool(name);
    matcher.removeFromIndex(name);
    return result;
  };

  // Auto-index existing tools (if any were registered before integration)
  const autoIndex = options.autoIndex !== false;
  if (autoIndex) {
    const tools = [];
    for (const [, metadata] of registry.metadata) {
      tools.push(metadata);
    }
    if (tools.length > 0) {
      matcher.indexTools(tools);
    }
  }

  // Add findToolsSemantic method to the registry
  registry.findToolsSemantic = function findToolsSemantic(
    query,
    findOptions = {}
  ) {
    const results = matcher.findSimilar(query, findOptions);

    // Enrich results with handler references from the registry
    return results.map((r) => ({
      ...r,
      handler: this.getTool(r.name)
    }));
  };

  // Store reference for cleanup / re-indexing
  registry._semanticMatcher = matcher;

  return matcher;
}
