/**
 * Signal Collector
 *
 * A lightweight pub/sub bus for self-improvement signals.
 *
 * Subsystems in harness-ranger (tool registry, permission context, session manager,
 * silent-failure detector, etc.) emit signals without knowing whether an
 * EvolutionAnnotator is installed. The wiring agent will instantiate the annotator
 * and subscribe it here.
 */

/**
 * @typedef {Function} SignalListener
 * @param {string} type
 * @param {object} payload
 * @returns {void|Promise<void>}
 */

class SignalCollector {
  constructor() {
    /** @type {Map<string, Set<SignalListener>>} */
    this._listeners = new Map();
  }

  /**
   * Subscribe to one or more signal types.
   *
   * @param {string|string[]} types
   * @param {SignalListener} listener
   */
  on(types, listener) {
    if (typeof listener !== 'function') {
      throw new TypeError('Signal listener must be a function');
    }

    const list = Array.isArray(types) ? types : [types];
    for (const type of list) {
      if (!this._listeners.has(type)) {
        this._listeners.set(type, new Set());
      }
      this._listeners.get(type).add(listener);
    }
  }

  /**
   * Remove a listener.
   *
   * @param {string|string[]} types
   * @param {SignalListener} listener
   */
  off(types, listener) {
    const list = Array.isArray(types) ? types : [types];
    for (const type of list) {
      this._listeners.get(type)?.delete(listener);
    }
  }

  /**
   * Emit a signal to all subscribers.
   *
   * @param {string} type
   * @param {object} payload
   */
  emit(type, payload = {}) {
    const listeners = this._listeners.get(type);
    if (!listeners) return;

    for (const listener of listeners) {
      try {
        const result = listener(type, payload);
        if (result && typeof result.then === 'function') {
          result.catch((err) => {
            console.error(`[signal-collector] Async listener failed for ${type}:`, err.message);
          });
        }
      } catch (err) {
        console.error(`[signal-collector] Listener failed for ${type}:`, err.message);
      }
    }
  }
}

/**
 * Shared singleton collector. Import this from subsystems to emit signals
 * and from the wiring layer to subscribe.
 */
export const collector = new SignalCollector();
