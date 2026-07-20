/**
 * Fallback Ladder
 *
 * Fallback wrappers for all subsystems: write-through caching,
 * retry with backoff, circuit breaker, degraded mode, and
 * composite fallback chains.
 *
 * Pattern from Claude Code porting workspace
 */

/**
 * Write-Through Cache wrapper
 *
 * Wraps an async write function. On success, updates the cache.
 * On failure, keeps data in the memory cache so it can be retried later.
 *
 * @param {Function} fn - Async write function: (data) => Promise<any>
 * @param {Map|object} cache - Cache object with .set(key, value) and .get(key)
 * @returns {{ success: boolean, data: any, fromCache: boolean }}
 */
export function writeThroughCache(fn, cache) {
  return {
    /**
     * Execute the write-through operation
     * @param {string} key - Cache key
     * @param {*} data - Data to write and cache
     * @returns {Promise<{ success: boolean, data: any, fromCache: boolean }>}
     */
    async execute(key, data) {
      try {
        const result = await fn(data);
        // On success, update the cache
        if (cache && typeof cache.set === 'function') {
          cache.set(key, data);
        }
        return { success: true, data: result, fromCache: false };
      } catch (error) {
        // On failure, keep data in memory cache for later retry
        if (cache && typeof cache.set === 'function') {
          cache.set(key, data);
        }
        return { success: false, data: null, fromCache: true, error: error.message };
      }
    },

    /**
     * Read from cache, falling back to the write function
     * @param {string} key - Cache key
     * @param {Function} [readFn] - Optional async read function if cache miss
     * @returns {Promise<{ success: boolean, data: any, fromCache: boolean }>}
     */
    async read(key, readFn) {
      if (cache && typeof cache.get === 'function') {
        const cached = cache.get(key);
        if (cached !== undefined) {
          return { success: true, data: cached, fromCache: true };
        }
      }

      if (typeof readFn === 'function') {
        try {
          const data = await readFn(key);
          if (cache && typeof cache.set === 'function') {
            cache.set(key, data);
          }
          return { success: true, data, fromCache: false };
        } catch (error) {
          return { success: false, data: null, fromCache: false, error: error.message };
        }
      }

      return { success: false, data: null, fromCache: false, error: 'No cached data and no read function provided' };
    }
  };
}

/**
 * Retry with Exponential Backoff
 *
 * Wraps an async function with retry logic using exponential backoff
 * with optional jitter to avoid thundering herd problems.
 *
 * @param {Function} fn - Async function to retry
 * @param {object} [options] - Configuration
 * @param {number} [options.maxRetries=3] - Maximum number of retry attempts
 * @param {number} [options.baseDelay=1000] - Base delay in ms
 * @param {number} [options.maxDelay=30000] - Maximum delay in ms
 * @param {boolean} [options.jitter=true] - Add random jitter to delay
 * @returns {{ success: boolean, data: any, attempts: number, errors: Error[] }}
 */
export async function retryWithBackoff(fn, options = {}) {
  const {
    maxRetries = 3,
    baseDelay = 1000,
    maxDelay = 30000,
    jitter = true
  } = options;

  const errors = [];
  let lastError = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const data = await fn(attempt);
      return { success: true, data, attempts: attempt + 1, errors };
    } catch (error) {
      errors.push(error);
      lastError = error;

      if (attempt < maxRetries) {
        // Calculate delay: exponential backoff
        const delay = Math.min(baseDelay * Math.pow(2, attempt), maxDelay);

        // Add jitter: randomize delay by +/- 50% of the current delay
        const finalDelay = jitter
          ? Math.round(delay * (0.5 + Math.random() * 0.5))
          : delay;

        await new Promise(resolve => setTimeout(resolve, finalDelay));
      }
    }
  }

  return {
    success: false,
    data: null,
    attempts: maxRetries + 1,
    errors,
    error: lastError ? lastError.message : 'All retries exhausted'
  };
}

/**
 * Circuit Breaker
 *
 * Wraps an async function with circuit breaker pattern to prevent
 * repeated calls to a failing subsystem.
 *
 * States:
 *   CLOSED   - Normal operation, calls pass through
 *   OPEN     - Failing, calls are rejected immediately
 *   HALF_OPEN - Testing, limited calls allowed to probe recovery
 */
export class CircuitBreaker {
  constructor(fn, options = {}) {
    this.fn = fn;
    this.options = {
      failureThreshold: options.failureThreshold ?? 5,
      resetTimeout: options.resetTimeout ?? 30000,
      halfOpenMaxRequests: options.halfOpenMaxRequests ?? 1,
      ...options
    };

    this.state = 'CLOSED';
    this.failureCount = 0;
    this.successCount = 0;
    this.lastFailureTime = null;
    this.halfOpenRequests = 0;
    this.totalAttempts = 0;
  }

  /**
   * Execute the wrapped function through the circuit breaker
   * @param  {...any} args - Arguments passed to the wrapped function
   * @returns {Promise<{ success: boolean, data: any, state: string, attempts: number }>}
   */
  async call(...args) {
    this.totalAttempts++;

    if (this.state === 'OPEN') {
      // Check if reset timeout has elapsed
      if (this.lastFailureTime && (Date.now() - this.lastFailureTime) >= this.options.resetTimeout) {
        this.state = 'HALF_OPEN';
        this.halfOpenRequests = 0;
      } else {
        return {
          success: false,
          data: null,
          state: this.state,
          attempts: this.totalAttempts,
          error: 'Circuit breaker is OPEN'
        };
      }
    }

    if (this.state === 'HALF_OPEN') {
      if (this.halfOpenRequests >= this.options.halfOpenMaxRequests) {
        return {
          success: false,
          data: null,
          state: this.state,
          attempts: this.totalAttempts,
          error: 'Circuit breaker is HALF_OPEN and at max probe requests'
        };
      }
      this.halfOpenRequests++;
    }

    try {
      const data = await this.fn(...args);

      // Success handling
      if (this.state === 'HALF_OPEN') {
        this.successCount++;
        // Require halfOpenMaxRequests consecutive successes before closing
        if (this.successCount >= (this.options.halfOpenMaxRequests || 1)) {
          this.state = 'CLOSED';
          this.failureCount = 0;
          this.successCount = 0;
          this.halfOpenRequests = 0;
        }
      } else {
        // CLOSED state: reset failure count on success
        this.failureCount = 0;
      }

      return { success: true, data, state: this.state, attempts: this.totalAttempts };
    } catch (error) {
      this.failureCount++;
      this.lastFailureTime = Date.now();

      if (this.state === 'HALF_OPEN') {
        // Failed probe, back to OPEN
        this.state = 'OPEN';
        this.halfOpenRequests = 0;
      } else if (this.failureCount >= this.options.failureThreshold) {
        // Threshold exceeded, trip to OPEN
        this.state = 'OPEN';
      }

      return {
        success: false,
        data: null,
        state: this.state,
        attempts: this.totalAttempts,
        error: error.message
      };
    }
  }

  /**
   * Get current circuit breaker state
   * @returns {{ state: string, failureCount: number, successCount: number, totalAttempts: number }}
   */
  getState() {
    return {
      state: this.state,
      failureCount: this.failureCount,
      successCount: this.successCount,
      totalAttempts: this.totalAttempts,
      lastFailureTime: this.lastFailureTime
    };
  }

  /**
   * Manually reset the circuit breaker to CLOSED state
   */
  reset() {
    this.state = 'CLOSED';
    this.failureCount = 0;
    this.successCount = 0;
    this.lastFailureTime = null;
    this.halfOpenRequests = 0;
  }
}

/**
 * Degraded Mode
 *
 * Wraps an async function. If the primary function fails, calls a
 * fallback function. Useful for graceful degradation when a subsystem
 * is unavailable.
 *
 * @param {Function} fn - Primary async function
 * @param {Function} fallbackFn - Fallback async function
 * @param {object} [options] - Configuration
 * @param {Function} [options.onDegraded] - Callback when degraded mode is entered
 * @returns {{ success: boolean, data: any, degraded: boolean, error: string|null }}
 */
export async function degradedMode(fn, fallbackFn, options = {}) {
  const { onDegraded } = options;

  try {
    const data = await fn();
    return { success: true, data, degraded: false, error: null };
  } catch (primaryError) {
    if (typeof onDegraded === 'function') {
      onDegraded(primaryError);
    }

    try {
      const data = await fallbackFn(primaryError);
      return { success: true, data, degraded: true, error: null };
    } catch (fallbackError) {
      return {
        success: false,
        data: null,
        degraded: true,
        error: `Primary: ${primaryError.message}; Fallback: ${fallbackError.message}`
      };
    }
  }
}

/**
 * Composite Fallback Chain
 *
 * Tries the primary function, then each fallback in order until one
 * succeeds. Useful for multi-tier fallback strategies (e.g., cache ->
 * local DB -> remote API).
 *
 * @param {Function} primary - Primary async function
 * @param {Function[]} fallbacks - Ordered array of fallback async functions
 * @returns {Promise<{ success: boolean, data: any, fromIndex: number, errors: Error[] }>}
 */
export async function createFallbackChain(primary, fallbacks) {
  const errors = [];
  const allFns = [primary, ...fallbacks];

  for (let i = 0; i < allFns.length; i++) {
    try {
      const data = await allFns[i]();
      return { success: true, data, fromIndex: i, errors };
    } catch (error) {
      errors.push(error);
    }
  }

  return {
    success: false,
    data: null,
    fromIndex: -1,
    errors,
    error: errors.length > 0 ? errors[errors.length - 1].message : 'All functions in chain failed'
  };
}

/**
 * Write-Through Cache class
 *
 * A concrete cache wrapper with an internal Map for storage.
 * Provides execute() and read() methods following the write-through pattern.
 */
export class WriteThroughCache {
  constructor(writeFn, options = {}) {
    this.writeFn = writeFn;
    this.cache = new Map();
    this.options = {
      maxSize: options.maxSize ?? 10000,
      ...options
    };
  }

  /**
   * Write data through to the backing store, caching on success or failure
   * @param {string} key - Cache key
   * @param {*} data - Data to write
   * @returns {Promise<{ success: boolean, data: any, fromCache: boolean }>}
   */
  async execute(key, data) {
    const wrapper = writeThroughCache(this.writeFn, this.cache);
    const result = await wrapper.execute(key, data);

    // Enforce max cache size by evicting oldest entries
    if (this.cache.size > this.options.maxSize) {
      const keysToDelete = [...this.cache.keys()].slice(0, this.cache.size - this.options.maxSize);
      for (const k of keysToDelete) {
        this.cache.delete(k);
      }
    }

    return result;
  }

  /**
   * Read from cache or backing store
   * @param {string} key - Cache key
   * @param {Function} [readFn] - Optional read function for cache miss
   * @returns {Promise<{ success: boolean, data: any, fromCache: boolean }>}
   */
  async read(key, readFn) {
    const wrapper = writeThroughCache(this.writeFn, this.cache);
    const result = await wrapper.read(key, readFn);
    // Enforce maxSize eviction on read (same as execute())
    if (this.cache.size > this.options.maxSize) {
      const keysToDelete = [...this.cache.keys()].slice(0, this.cache.size - this.options.maxSize);
      for (const k of keysToDelete) {
        this.cache.delete(k);
      }
    }
    return result;
  }

  /**
   * Invalidate a cache entry
   * @param {string} key - Cache key to invalidate
   */
  invalidate(key) {
    this.cache.delete(key);
  }

  /**
   * Clear all cached data
   */
  clear() {
    this.cache.clear();
  }

  /**
   * Get cache size
   * @returns {number}
   */
  get size() {
    return this.cache.size;
  }
}

/**
 * FallbackLadder utility object
 *
 * Convenience access to all fallback patterns.
 */
export const FallbackLadder = {
  writeThroughCache,
  retryWithBackoff,
  degradedMode,
  createFallbackChain,
  CircuitBreaker,
  WriteThroughCache
};

export default FallbackLadder;
