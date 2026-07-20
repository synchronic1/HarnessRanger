/**
 * Doom-Loop Detector
 *
 * Monitors the model's thinking/reasoning channel (not user-visible output)
 * for repetition patterns that indicate the model is stuck in a loop.
 *
 * Three detectors:
 *   - NGramRepetitionDetector: repeated n-grams in thinking tokens
 *   - SemanticStallDetector: thinking rephrases the same concepts without progress
 *   - LengthStallDetector: thinking grows without producing visible tokens
 *
 * Integration: StreamingResponseHandler calls analyzeChunk() on each thinking
 * chunk. If a loop is detected, the handler can signal the model to stop and
 * retry (up to maxResamples per turn).
 *
 * @module doom-loop-detector
 */

// =============================================================================
// Types (JSDoc)
// =============================================================================

/**
 * @typedef {Object} LoopReport
 * @property {string} turnId - The turn in which the loop was detected
 * @property {string} detector - Which detector fired ('ngram', 'semantic', 'length')
 * @property {number} confidence - Confidence score 0.0–1.0
 * @property {string} thinkingSnippet - A short excerpt of the thinking that triggered detection
 * @property {string} suggestion - Suggested action ('stop_and_retry', 'escalate', 'abort_turn')
 */

/**
 * @typedef {Object} DetectorMetrics
 * @property {number} totalLoopsDetected - Total loops across all turns
 * @property {Object<string, number>} loopsByDetector - Breakdown by detector name
 * @property {Object<string, number>} loopsByTurn - Breakdown by turnId
 * @property {number} currentResampleCount - Resamples used in the current turn
 */

// =============================================================================
// NGram Repetition Detector
// =============================================================================

/**
 * Detects repeated n-grams in the thinking token stream.
 *
 * An n-gram is a sliding window of `n` tokens. When the same n-gram appears
 * more than `threshold` times, the detector fires.
 */
class NGramRepetitionDetector {
  /**
   * @param {Object} [options]
   * @param {number} [options.n=3] - N-gram size (number of tokens)
   * @param {number} [options.threshold=5] - Max repeats before firing
   * @param {number} [options.windowSize=200] - Max n-grams to retain in sliding window
   */
  constructor(options = {}) {
    this.n = options.n ?? 3;
    this.threshold = options.threshold ?? 5;
    this.windowSize = options.windowSize ?? 200;

    /** @type {Map<string, number>} n-gram hash → count */
    this.ngramCounts = new Map();

    /** @type {string[]} rolling token buffer */
    this.tokenBuffer = [];

    /** @type {number} total tokens seen this turn */
    this.totalTokens = 0;
  }

  /**
   * Reset per-turn state.
   */
  reset() {
    this.ngramCounts.clear();
    this.tokenBuffer = [];
    this.totalTokens = 0;
  }

  /**
   * Analyze a chunk of thinking text for n-gram repetition.
   *
   * @param {string} text - Thinking text chunk
   * @returns {{ detected: boolean, confidence: number, snippet: string|null }}
   */
  analyze(text) {
    if (!text || typeof text !== 'string') {
      return { detected: false, confidence: 0, snippet: null };
    }

    // Tokenize: split on whitespace and common punctuation boundaries
    const tokens = text
      .split(/(\s+|(?=[.,!?;:(){}"'`])|(?<=[.,!?;:(){}"'`]))/)
      .filter(t => t.trim().length > 0);

    this.tokenBuffer.push(...tokens);
    this.totalTokens += tokens.length;

    // Trim buffer to window size
    if (this.tokenBuffer.length > this.windowSize) {
      this.tokenBuffer = this.tokenBuffer.slice(-this.windowSize);
    }

    // Build n-grams spanning the full buffer (old + new tokens).
    // This fixes the bug where n-grams never spanned the chunk boundary
    // and the detector was permanently silent under streamed input.
    const newNGrams = [];
    for (let i = 0; i <= this.tokenBuffer.length - this.n; i++) {
      const ngram = this.tokenBuffer.slice(i, i + this.n).join(' ');
      newNGrams.push(ngram);
    }

    // Reset counts each analysis cycle to prevent stale counts and
    // unbounded growth within a turn. Count fresh from the current buffer.
    this.ngramCounts.clear();
    let maxCount = 0;
    let maxNGram = '';
    for (const ngram of newNGrams) {
      const count = (this.ngramCounts.get(ngram) ?? 0) + 1;
      this.ngramCounts.set(ngram, count);
      if (count > maxCount) {
        maxCount = count;
        maxNGram = ngram;
      }
    }

    if (maxCount >= this.threshold) {
      // Confidence scales with how far over threshold we are
      const confidence = Math.min(1.0, (maxCount - this.threshold + 1) / 10);
      return {
        detected: true,
        confidence,
        snippet: maxNGram.length > 120
          ? maxNGram.slice(0, 120) + '...'
          : maxNGram
      };
    }

    return { detected: false, confidence: 0, snippet: null };
  }
}

// =============================================================================
// Semantic Stall Detector
// =============================================================================

/**
 * Detects when thinking content stops making progress by identifying
 * when the same concepts are being rephrased without new information.
 *
 * Maintains a "concept profile" — a set of significant content words seen
 * across the turn. Each new chunk is checked for novelty: if the ratio of
 * new content words to total content words in the chunk stays below a
 * threshold for several consecutive chunks, the model is likely stalled.
 *
 * Common English stop words are filtered out so only meaningful concepts
 * are tracked.
 */
class SemanticStallDetector {
  /**
   * @param {Object} [options]
   * @param {number} [options.noveltyThreshold=0.15] - Max ratio of new:total content words before stall
   * @param {number} [options.minChunks=4] - Minimum chunks before checking
   * @param {number} [options.consecutiveLowNovelty=3] - Consecutive low-novelty chunks to fire
   * @param {number} [options.minContentWords=5] - Minimum content words per chunk to consider
   */
  constructor(options = {}) {
    this.noveltyThreshold = options.noveltyThreshold ?? 0.15;
    this.minChunks = options.minChunks ?? 4;
    this.consecutiveLowNovelty = options.consecutiveLowNovelty ?? 3;
    this.minContentWords = options.minContentWords ?? 5;

    /** @type {Set<string>} accumulated content words (lowercased) */
    this.conceptProfile = new Set();

    /** @type {number} chunks processed this turn */
    this.chunkCount = 0;

    /** @type {number} consecutive chunks with low novelty */
    this.lowNoveltyCount = 0;

    /** @type {string[]} recent snippets for reporting */
    this.recentSnippets = [];
  }

  /**
   * Common English stop words to filter out of concept analysis.
   */
  static get STOP_WORDS() {
    return new Set([
      'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for',
      'of', 'with', 'by', 'from', 'as', 'is', 'was', 'are', 'were', 'be',
      'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did', 'will',
      'would', 'could', 'should', 'may', 'might', 'shall', 'can', 'need',
      'dare', 'ought', 'used', 'this', 'that', 'these', 'those', 'it', 'its',
      'i', 'me', 'my', 'we', 'us', 'our', 'you', 'your', 'he', 'him', 'his',
      'she', 'her', 'they', 'them', 'their', 'what', 'which', 'who', 'whom',
      'when', 'where', 'why', 'how', 'all', 'each', 'every', 'both', 'few',
      'some', 'any', 'no', 'not', 'only', 'own', 'same', 'so', 'than', 'too',
      'very', 'just', 'about', 'up', 'out', 'if', 'while', 'because', 'until',
      'before', 'after', 'then', 'once', 'here', 'there', 'more', 'most',
      'other', 'such', 'into', 'over', 'between', 'through', 'during',
      'without', 'within', 'along', 'around', 'down', 'off', 'above', 'below',
      'let', 'like', 'well', 'also', 'now', 'then', 'get', 'got', 'make',
      'made', 'take', 'took', 'see', 'saw', 'know', 'knew', 'think', 'thought',
      'come', 'came', 'give', 'gave', 'find', 'found', 'tell', 'told',
      'become', 'leave', 'left', 'feel', 'felt', 'put', 'set', 'bring',
      'brought', 'begin', 'began', 'keep', 'kept', 'hold', 'held', 'write',
      'wrote', 'stand', 'stood', 'hear', 'heard', 'let', 'mean', 'meant',
      'set', 'meet', 'met', 'run', 'ran', 'pay', 'paid', 'sit', 'sat',
      'speak', 'spoke', 'lie', 'lay', 'lead', 'led', 'read', 'grow', 'grew',
      'lose', 'lost', 'fall', 'fell', 'send', 'sent', 'build', 'built',
      'understand', 'understood', 'draw', 'drew', 'break', 'broke', 'spend',
      'spent', 'cut', 'arise', 'arose', 'drive', 'drove', 'buy', 'bought',
      'forget', 'forgot', 'forgotten', 'choose', 'chose', 'chosen',
      'whether', 'rather', 'quite', 'indeed', 'perhaps', 'almost', 'enough',
      'even', 'still', 'yet', 'already', 'ever', 'never', 'always', 'often',
      'seldom', 'sometimes', 'usually', 'thus', 'hence', 'therefore',
      'furthermore', 'nevertheless', 'nonetheless', 'meanwhile',
      'regarding', 'concerning', 'considering', 'including', 'regardless',
      'whereas', 'whereby', 'wherein', 'whereupon', 'wherever', 'whatever',
      'whenever', 'whichever', 'whoever', 'whomever', 'however', 'whatever'
    ]);
  }

  /**
   * Reset per-turn state.
   */
  reset() {
    this.conceptProfile.clear();
    this.chunkCount = 0;
    this.lowNoveltyCount = 0;
    this.recentSnippets = [];
  }

  /**
   * Extract content words from text, filtering stop words and punctuation.
   *
   * @param {string} text
   * @returns {string[]} lowercased content words
   */
  _extractContentWords(text) {
    const stopWords = SemanticStallDetector.STOP_WORDS;
    return text
      .toLowerCase()
      .split(/[\s,.;:!?(){}"'`-]+/)
      .filter(w => w.length > 2 && !stopWords.has(w) && /^[a-z]/.test(w));
  }

  /**
   * Analyze a chunk of thinking text for semantic stall.
   *
   * @param {string} text - Thinking text chunk
   * @returns {{ detected: boolean, confidence: number, snippet: string|null }}
   */
  analyze(text) {
    if (!text || typeof text !== 'string') {
      return { detected: false, confidence: 0, snippet: null };
    }

    this.chunkCount++;

    const contentWords = this._extractContentWords(text);

    // Not enough content words to judge
    if (contentWords.length < this.minContentWords) {
      return { detected: false, confidence: 0, snippet: null };
    }

    // Count how many content words are new vs. already in the concept profile
    let newCount = 0;
    for (const word of contentWords) {
      if (!this.conceptProfile.has(word)) {
        newCount++;
      }
    }

    // Add all content words to the profile
    for (const word of contentWords) {
      this.conceptProfile.add(word);
    }

    // Only check after enough chunks
    if (this.chunkCount < this.minChunks) {
      return { detected: false, confidence: 0, snippet: null };
    }

    const noveltyRatio = newCount / contentWords.length;

    if (noveltyRatio <= this.noveltyThreshold) {
      this.lowNoveltyCount++;
      this.recentSnippets.push(contentWords.slice(0, 8).join(' '));

      if (this.lowNoveltyCount >= this.consecutiveLowNovelty) {
        const confidence = Math.min(1.0, 0.5 + (this.lowNoveltyCount - this.consecutiveLowNovelty + 1) * 0.2);
        const snippet = this.recentSnippets.slice(-this.consecutiveLowNovelty).join(' | ');
        return {
          detected: true,
          confidence,
          snippet: snippet.length > 120 ? snippet.slice(0, 120) + '...' : snippet
        };
      }
    } else {
      this.lowNoveltyCount = 0;
      this.recentSnippets = [];
    }

    return { detected: false, confidence: 0, snippet: null };
  }
}

// =============================================================================
// Length Stall Detector
// =============================================================================

/**
 * Detects when thinking output is growing without producing visible tokens.
 *
 * Monitors the ratio of thinking tokens to visible output tokens. If thinking
 * grows beyond a configured ratio without corresponding visible output, the
 * model is likely stuck in internal deliberation.
 */
class LengthStallDetector {
  /**
   * @param {Object} [options]
   * @param {number} [options.maxThinkingToVisibleRatio=20] - Max thinking:visible ratio
   * @param {number} [options.minThinkingTokens=100] - Minimum thinking before checking
   * @param {number} [options.checkInterval=50] - Check every N new thinking tokens
   */
  constructor(options = {}) {
    this.maxThinkingToVisibleRatio = options.maxThinkingToVisibleRatio ?? 20;
    this.minThinkingTokens = options.minThinkingTokens ?? 100;
    this.checkInterval = options.checkInterval ?? 50;

    /** @type {number} total thinking tokens this turn */
    this.thinkingTokens = 0;

    /** @type {number} tokens since last check */
    this.tokensSinceLastCheck = 0;

    /** @type {number} last visible token count reported */
    this.lastVisibleTokens = 0;

    /** @type {boolean} whether we've already fired this turn */
    this.hasFired = false;
  }

  /**
   * Reset per-turn state.
   */
  reset() {
    this.thinkingTokens = 0;
    this.tokensSinceLastCheck = 0;
    this.lastVisibleTokens = 0;
    this.hasFired = false;
  }

  /**
   * Analyze a chunk of thinking text for length stall.
   *
   * @param {string} text - Thinking text chunk
   * @param {Object} [context]
   * @param {number} [context.visibleTokenCount] - Visible tokens produced so far this turn
   * @returns {{ detected: boolean, confidence: number, snippet: string|null }}
   */
  analyze(text, context = {}) {
    if (!text || typeof text !== 'string') {
      return { detected: false, confidence: 0, snippet: null };
    }

    // Don't fire more than once per turn
    if (this.hasFired) {
      return { detected: false, confidence: 0, snippet: null };
    }

    const tokens = text
      .split(/\s+/)
      .filter(t => t.length > 0);

    this.thinkingTokens += tokens.length;
    this.tokensSinceLastCheck += tokens.length;

    const visibleTokens = context.visibleTokenCount ?? this.lastVisibleTokens;
    this.lastVisibleTokens = visibleTokens;

    // Only check at intervals and after minimum threshold
    if (
      this.tokensSinceLastCheck < this.checkInterval ||
      this.thinkingTokens < this.minThinkingTokens
    ) {
      return { detected: false, confidence: 0, snippet: null };
    }

    this.tokensSinceLastCheck = 0;

    // If no visible tokens yet, check absolute thinking length
    if (visibleTokens === 0) {
      if (this.thinkingTokens >= this.minThinkingTokens * 3) {
        this.hasFired = true;
        const ratio = this.thinkingTokens / Math.max(1, visibleTokens);
        const confidence = Math.min(1.0, ratio / (this.maxThinkingToVisibleRatio * 2));
        return {
          detected: true,
          confidence,
          snippet: `Thinking ${this.thinkingTokens} tokens, 0 visible tokens`
        };
      }
      return { detected: false, confidence: 0, snippet: null };
    }

    const ratio = this.thinkingTokens / visibleTokens;

    if (ratio > this.maxThinkingToVisibleRatio) {
      this.hasFired = true;
      const confidence = Math.min(1.0, (ratio - this.maxThinkingToVisibleRatio) / this.maxThinkingToVisibleRatio);
      return {
        detected: true,
        confidence,
        snippet: `Thinking:visible ratio ${ratio.toFixed(1)}:1 (threshold ${this.maxThinkingToVisibleRatio}:1)`
      };
    }

    return { detected: false, confidence: 0, snippet: null };
  }
}

// =============================================================================
// DoomLoopDetector
// =============================================================================

/**
 * Main doom-loop detector that orchestrates all three sub-detectors.
 *
 * Usage:
 *   const detector = new DoomLoopDetector();
 *   const result = detector.analyzeChunk(thinkingText, { turnId, visibleTokenCount });
 *   if (result.detected) {
 *     // result.loopReport contains the LoopReport
 *   }
 */
export class DoomLoopDetector {
  /**
   * @param {Object} [options]
   * @param {Object} [options.ngram] - Options for NGramRepetitionDetector
   * @param {Object} [options.semantic] - Options for SemanticStallDetector
   * @param {Object} [options.length] - Options for LengthStallDetector
   * @param {number} [options.maxResamples=2] - Max resamples per turn
   */
  constructor(options = {}) {
    this.ngramDetector = new NGramRepetitionDetector(options.ngram);
    this.semanticDetector = new SemanticStallDetector(options.semantic);
    this.lengthDetector = new LengthStallDetector(options.length);

    this.maxResamples = options.maxResamples ?? 2;

    /** @type {string|null} */
    this.currentTurnId = null;

    /** @type {number} */
    this.resampleCount = 0;

    /** @type {boolean} */
    this.turnActive = false;

    // Metrics
    /** @type {number} */
    this.totalLoopsDetected = 0;

    /** @type {Object<string, number>} */
    this.loopsByDetector = { ngram: 0, semantic: 0, length: 0 };

    /** @type {Object<string, number>} */
    this.loopsByTurn = {};

    /** @type {EventTarget|null} */
    this._eventTarget = null;
  }

  /**
   * Set the maximum number of resamples allowed per turn.
   *
   * @param {number} n
   */
  setMaxResamples(n) {
    this.maxResamples = n;
  }

  /**
   * Reset all per-turn state.
   *
   * Call this when a new turn begins (e.g., on message_start).
   */
  resetTurn() {
    this.ngramDetector.reset();
    this.semanticDetector.reset();
    this.lengthDetector.reset();
    this.resampleCount = 0;
    this.currentTurnId = null;
    this.turnActive = false;
  }

  /**
   * Analyze a thinking chunk for loop patterns.
   *
   * @param {string} chunk - Thinking/reasoning text chunk
   * @param {Object} [context]
   * @param {string} [context.turnId] - Current turn identifier
   * @param {number} [context.visibleTokenCount] - Visible tokens produced so far
   * @returns {{ detected: boolean, loopReport: LoopReport|null }}
   */
  analyzeChunk(chunk, context = {}) {
    // Initialize turn state if this is a new turn
    if (context.turnId && context.turnId !== this.currentTurnId) {
      if (this.currentTurnId !== null) {
        // Turn changed without explicit reset — reset state
        this.resetTurn();
      }
      this.currentTurnId = context.turnId;
      this.turnActive = true;
    }

    if (!this.turnActive) {
      return { detected: false, loopReport: null };
    }

    // Check resample cap first
    if (this.resampleCount >= this.maxResamples) {
      const report = {
        turnId: this.currentTurnId,
        detector: 'resample_cap',
        confidence: 1.0,
        thinkingSnippet: `Resample cap reached (${this.resampleCount}/${this.maxResamples})`,
        suggestion: 'abort_turn'
      };
      this._recordLoop('resample_cap', report);
      return { detected: true, loopReport: report };
    }

    // Run all three detectors
    const ngramResult = this.ngramDetector.analyze(chunk);
    const semanticResult = this.semanticDetector.analyze(chunk);
    const lengthResult = this.lengthDetector.analyze(chunk, context);

    // Collect all detections
    const detections = [];

    if (ngramResult.detected) {
      detections.push({
        detector: 'ngram',
        confidence: ngramResult.confidence,
        snippet: ngramResult.snippet,
        suggestion: 'stop_and_retry'
      });
    }

    if (semanticResult.detected) {
      detections.push({
        detector: 'semantic',
        confidence: semanticResult.confidence,
        snippet: semanticResult.snippet,
        suggestion: 'stop_and_retry'
      });
    }

    if (lengthResult.detected) {
      detections.push({
        detector: 'length',
        confidence: lengthResult.confidence,
        snippet: lengthResult.snippet,
        suggestion: 'escalate'
      });
    }

    if (detections.length === 0) {
      return { detected: false, loopReport: null };
    }

    // Pick the detection with highest confidence
    detections.sort((a, b) => b.confidence - a.confidence);
    const best = detections[0];

    const report = {
      turnId: this.currentTurnId,
      detector: best.detector,
      confidence: best.confidence,
      thinkingSnippet: best.snippet,
      suggestion: best.suggestion
    };

    this._recordLoop(best.detector, report);

    return { detected: true, loopReport: report };
  }

  /**
   * Record a loop detection in metrics and emit event.
   *
   * @param {string} detectorName
   * @param {LoopReport} report
   */
  _recordLoop(detectorName, report) {
    this.totalLoopsDetected++;

    if (this.loopsByDetector[detectorName] !== undefined) {
      this.loopsByDetector[detectorName]++;
    } else {
      this.loopsByDetector[detectorName] = 1;
    }

    if (report.turnId) {
      this.loopsByTurn[report.turnId] = (this.loopsByTurn[report.turnId] ?? 0) + 1;
    }

    // Emit event if an event target is attached
    if (this._eventTarget) {
      this._eventTarget.dispatchEvent(
        new CustomEvent('loop_detected', { detail: report })
      );
    }
  }

  /**
   * Increment the resample counter for the current turn.
   *
   * Call this when the model is asked to retry after a loop detection.
   *
   * @returns {number} The new resample count
   */
  incrementResample() {
    this.resampleCount++;
    return this.resampleCount;
  }

  /**
   * Check whether the resample cap has been reached.
   *
   * @returns {boolean}
   */
  isResampleCapped() {
    return this.resampleCount >= this.maxResamples;
  }

  /**
   * Get current metrics.
   *
   * @returns {DetectorMetrics}
   */
  getMetrics() {
    return {
      totalLoopsDetected: this.totalLoopsDetected,
      loopsByDetector: { ...this.loopsByDetector },
      loopsByTurn: { ...this.loopsByTurn },
      currentResampleCount: this.resampleCount
    };
  }

  /**
   * Attach an EventTarget for loop_detected events.
   *
   * The event target can be a DOM EventTarget, a Node.js EventEmitter,
   * or any object with addEventListener/dispatchEvent.
   *
   * @param {EventTarget} target
   */
  attachEventTarget(target) {
    this._eventTarget = target;
  }

  /**
   * Detach the event target.
   */
  detachEventTarget() {
    this._eventTarget = null;
  }
}

// =============================================================================
// Default export
// =============================================================================

export default DoomLoopDetector;
