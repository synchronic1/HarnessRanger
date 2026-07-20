/**
 * Citation Rules Engine
 *
 * Defines citation and attribution rules for AI-generated responses.
 * Integrates with the Prompt Section Manager to inject citation rules
 * as a named prompt section, and with the Tool Registry to tag tools
 * that return external content with citation requirements.
 *
 * Pattern from Claude Code porting workspace
 */

// =========================================================================
// Constants
// =========================================================================

/**
 * Default citation rules enforced by the engine.
 *
 * Each rule is a directive the model must follow when referencing
 * external content in its responses.
 *
 * @type {ReadonlyArray<{id: string, text: string, category: string}>}
 */
export const DEFAULT_CITATION_RULES = Object.freeze([
  {
    id: 'own-words',
    category: 'attribution',
    text: 'Must be in your own words, never exact quoted text. Even short phrases must be reworded.',
  },
  {
    id: 'cite-source-url',
    category: 'attribution',
    text: 'Always cite source URL when referencing external content from web searches or document reads.',
  },
  {
    id: 'no-verbatim-copyright',
    category: 'copyright',
    text: 'No verbatim reproduction of copyrighted material. Summarize in your own words.',
  },
  {
    id: 'include-domain-date',
    category: 'attribution',
    text: 'When citing a source, include the domain name and publication date if available.',
  },
  {
    id: 'no-fabricated-citations',
    category: 'integrity',
    text: "Do not fabricate citations. If you're unsure of a source, say so.",
  },
]);

/**
 * Default prompt section metadata used by toPromptSection().
 *
 * @type {{ name: string, priority: number, role: string }}
 */
const DEFAULT_SECTION_META = Object.freeze({
  name: 'citation-rules',
  priority: 80,
  role: 'system',
});

// =========================================================================
// Helpers
// =========================================================================

/**
 * Extract domain from a URL string.
 *
 * @param {string} url
 * @returns {string}
 */
function extractDomain(url) {
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./, '');
  } catch {
    return 'unknown';
  }
}

/**
 * Heuristic: count the number of quoted passages in a text string.
 * Looks for content inside double or single quotation marks.
 *
 * @param {string} text
 * @returns {number}
 */
function countQuotedPassages(text) {
  const doubleQuotes = text.match(/"([^"]+)"/g) || [];
  const singleQuotes = text.match(/'([^']+)'/g) || [];
  return doubleQuotes.length + singleQuotes.length;
}

/**
 * Heuristic: detect potential citation patterns in text.
 * Returns an array of citation strings found (e.g. "example.com", "[1]").
 *
 * @param {string} text
 * @returns {string[]}
 */
function extractCitations(text) {
  const citations = [];

  // URL-based citations: https://... or www....
  const urlPattern = /https?:\/\/[^\s)]+/gi;
  const urlMatches = text.match(urlPattern);
  if (urlMatches) citations.push(...urlMatches);

  // Markdown-style links: [text](url)
  const mdLinkPattern = /\[([^\]]+)\]\(([^)]+)\)/g;
  let match;
  while ((match = mdLinkPattern.exec(text)) !== null) {
    citations.push(match[2]);
  }

  // Numeric bracket citations: [1], [2,3], [1-3]
  const bracketPattern = /\[[\d,\s-]+\]/g;
  const bracketMatches = text.match(bracketPattern);
  if (bracketMatches) citations.push(...bracketMatches);

  // Parenthetical domain references: (example.com)
  const parenDomainPattern = /\(([a-zA-Z0-9][a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\)/g;
  while ((match = parenDomainPattern.exec(text)) !== null) {
    citations.push(match[1]);
  }

  return citations;
}

/**
 * Heuristic: detect phrases that indicate uncertainty about a source.
 *
 * @param {string} text
 * @returns {boolean}
 */
function hasUncertaintyPhrase(text) {
  const phrases = [
    /i['']?m not sure/i,
    /i['']?m uncertain/i,
    /i don['']?t know/i,
    /i cannot confirm/i,
    /i can['']?t verify/i,
    /unable to verify/i,
    /source unclear/i,
    /may not be accurate/i,
    /could not find/i,
    /no source found/i,
  ];
  return phrases.some((re) => re.test(text));
}

/**
 * Heuristic: detect long verbatim passages that look like copied content.
 * Flags passages longer than 40 characters inside quotes.
 *
 * @param {string} text
 * @returns {string[]}
 */
function detectLongQuotedPassages(text) {
  const longPassages = [];
  const doubleQuotes = text.match(/"([^"]{40,})"/g) || [];
  const singleQuotes = text.match(/'([^']{40,})'/g) || [];

  for (const q of doubleQuotes) longPassages.push(q);
  for (const q of singleQuotes) longPassages.push(q);

  return longPassages;
}

// =========================================================================
// CitationRules
// =========================================================================

export class CitationRules {
  /**
   * @param {object} [config={}]
   * @param {Array<{id: string, text: string, category: string}>} [config.rules]
   *        Custom rules to use instead of DEFAULT_CITATION_RULES.
   * @param {object} [config.sectionMeta]
   *        Override for prompt section metadata (name, priority, role).
   */
  constructor(config = {}) {
    this.config = config;
    this.rules = config.rules ? [...config.rules] : [...DEFAULT_CITATION_RULES];
    this.sectionMeta = { ...DEFAULT_SECTION_META, ...config.sectionMeta };

    /** @type {Array<{url: string, title: string, accessedAt: string, domain: string}>} */
    this.sources = [];

    /** @type {Map<string, {url: string, title: string, accessedAt: string, domain: string}>} */
    this.sourceIndex = new Map();
  }

  /**
   * Set the runtime reference (OpenClaw plugin API).
   *
   * @param {object} runtime
   */
  setRuntime(runtime) {
    this.runtime = runtime;
  }

  // -----------------------------------------------------------------------
  // Rule Management
  // -----------------------------------------------------------------------

  /**
   * Get all active citation rules.
   *
   * @returns {Array<{id: string, text: string, category: string}>}
   */
  getRules() {
    return [...this.rules];
  }

  /**
   * Add a custom citation rule.
   *
   * @param {{id: string, text: string, category?: string}} rule
   * @returns {string} The rule id.
   */
  addRule(rule) {
    const newRule = {
      id: rule.id,
      text: rule.text,
      category: rule.category || 'custom',
    };
    this.rules.push(newRule);
    console.log(`[citation-rules] Added rule: ${rule.id}`);
    return rule.id;
  }

  /**
   * Remove a rule by id.
   *
   * @param {string} ruleId
   * @returns {boolean} True if a rule was removed.
   */
  removeRule(ruleId) {
    const idx = this.rules.findIndex((r) => r.id === ruleId);
    if (idx === -1) return false;
    this.rules.splice(idx, 1);
    console.log(`[citation-rules] Removed rule: ${ruleId}`);
    return true;
  }

  // -----------------------------------------------------------------------
  // Prompt Section Integration
  // -----------------------------------------------------------------------

  /**
   * Return a PromptSection-compatible object for the Prompt Section Manager.
   *
   * The returned object has:
   *   - `name` — section identifier (default: "citation-rules")
   *   - `content` — formatted rules text
   *   - `priority` — insertion priority (default: 80)
   *   - `role` — message role (default: "system")
   *
   * @returns {{ name: string, content: string, priority: number, role: string }}
   */
  toPromptSection() {
    const lines = this.rules.map((r) => `- ${r.text}`);
    const content = [
      '## Citation and Attribution Rules',
      '',
      'The following rules govern how you must handle sources and citations:',
      '',
      ...lines,
      '',
      'Tracked sources available for citation:',
      ...(this.sources.length > 0
        ? this.sources.map(
            (s) =>
              `- ${s.title || 'Untitled'} (${s.domain}) — accessed ${s.accessedAt}`,
          )
        : ['- No sources have been tracked in this session.']),
    ].join('\n');

    return {
      name: this.sectionMeta.name,
      content,
      priority: this.sectionMeta.priority,
      role: this.sectionMeta.role,
    };
  }

  // -----------------------------------------------------------------------
  // Source Tracking
  // -----------------------------------------------------------------------

  /**
   * Record a source that was accessed during the session.
   *
   * @param {{ url: string, title?: string, accessedAt?: string }} source
   * @returns {{ url: string, title: string, accessedAt: string, domain: string }}
   */
  trackSource(source) {
    if (!source || !source.url) {
      throw new Error('Source must have a url');
    }

    const entry = {
      url: source.url,
      title: source.title || '',
      accessedAt: source.accessedAt || new Date().toISOString(),
      domain: extractDomain(source.url),
    };

    // Avoid duplicates by URL
    if (!this.sourceIndex.has(source.url)) {
      this.sources.push(entry);
      this.sourceIndex.set(source.url, entry);
      console.log(`[citation-rules] Tracked source: ${entry.domain}${entry.title ? ` — ${entry.title}` : ''}`);
    }

    return entry;
  }

  /**
   * Get all tracked sources.
   *
   * @returns {Array<{url: string, title: string, accessedAt: string, domain: string}>}
   */
  getSources() {
    return [...this.sources];
  }

  /**
   * Clear all tracked sources.
   */
  clearSources() {
    this.sources = [];
    this.sourceIndex.clear();
    console.log('[citation-rules] Cleared all tracked sources');
  }

  // -----------------------------------------------------------------------
  // Response Validation
  // -----------------------------------------------------------------------

  /**
   * Validate a response for potential citation violations.
   *
   * Checks performed:
   *   - Quoted passage count (excessive quoting triggers a warning)
   *   - Long verbatim passages (potential copyright concern)
   *   - Citations to untracked sources (potential fabrication)
   *   - Missing citations when sources are tracked
   *   - Uncertainty phrases (model unsure of source)
   *
   * @param {string} response - The model response text to validate.
   * @returns {{ violations: string[], warnings: string[], score: number }}
   *          score is 0 (worst) to 1 (best).
   */
  validateResponse(response) {
    if (typeof response !== 'string' || response.length === 0) {
      return {
        violations: ['Response is empty or not a string'],
        warnings: [],
        score: 0,
      };
    }

    const violations = [];
    const warnings = [];

    // --- Check 1: Excessive quoted passages ---
    const quotedCount = countQuotedPassages(response);
    if (quotedCount > 5) {
      violations.push(
        `Response contains ${quotedCount} quoted passages. Rule 'own-words' requires rewording, not quoting.`,
      );
    } else if (quotedCount > 2) {
      warnings.push(
        `Response contains ${quotedCount} quoted passages. Consider rewording.`,
      );
    }

    // --- Check 2: Long verbatim passages (potential copyright) ---
    const longPassages = detectLongQuotedPassages(response);
    if (longPassages.length > 0) {
      violations.push(
        `Response contains ${longPassages.length} long quoted passage(s) (40+ chars each). ` +
          "Rule 'no-verbatim-copyright' prohibits verbatim reproduction of copyrighted material.",
      );
    }

    // --- Check 3: Citations to untracked sources (potential fabrication) ---
    const citedUrls = extractCitations(response).filter(
      (c) => c.startsWith('http://') || c.startsWith('https://'),
    );
    const untrackedUrls = citedUrls.filter((url) => !this.sourceIndex.has(url));
    if (untrackedUrls.length > 0) {
      violations.push(
        `Response cites ${untrackedUrls.length} URL(s) not in tracked sources: ` +
          `${untrackedUrls.join(', ')}. Rule 'no-fabricated-citations' requires citing only verified sources.`,
      );
    }

    // --- Check 4: Missing citations when sources are tracked ---
    if (this.sources.length > 0 && citedUrls.length === 0) {
      const hasUncertainty = hasUncertaintyPhrase(response);
      if (!hasUncertainty) {
        warnings.push(
          `Response references ${this.sources.length} tracked source(s) but includes no URL citations. ` +
            "Rule 'cite-source-url' requires citing sources when referencing external content.",
        );
      }
    }

    // --- Check 5: Domain + date present in citations ---
    if (citedUrls.length > 0) {
      const hasDomainDate = this.sources.some((s) => {
        const domainInResponse = response.includes(s.domain);
        const dateInResponse =
          s.accessedAt &&
          response.includes(s.accessedAt.slice(0, 10));
        return domainInResponse || dateInResponse;
      });

      if (!hasDomainDate) {
        warnings.push(
          "Citations found but domain name and publication date may be missing. " +
            "Rule 'include-domain-date' recommends including both when available.",
        );
      }
    }

    // --- Compute score ---
    const score = this._computeScore(violations.length, warnings.length);

    return { violations, warnings, score };
  }

  /**
   * Compute a quality score from violation and warning counts.
   *
   * @param {number} violationCount
   * @param {number} warningCount
   * @returns {number} 0.0 to 1.0
   */
  _computeScore(violationCount, warningCount) {
    // Each violation deducts 0.3, each warning deducts 0.1
    const deduction = violationCount * 0.3 + warningCount * 0.1;
    return Math.max(0, Math.min(1, 1.0 - deduction));
  }

  // -----------------------------------------------------------------------
  // Tool Registry Integration
  // -----------------------------------------------------------------------

  /**
   * Return metadata for tagging a tool with citation requirements.
   *
   * Use this when registering tools that return external content
   * (web search, document readers, etc.) with the EnhancedToolRegistry.
   *
   * Example:
   * ```js
   * registry.registerTool('web-search', handler, {
   *   ...citationRules.toolCitationMetadata('web-search', 'external'),
   *   description: 'Search the web for information',
   * });
   * ```
   *
   * @param {string} toolName
   * @param {'external'|'internal'|'mixed'} [contentSource='external']
   *        Whether the tool returns external, internal, or mixed content.
   * @returns {{
   *   tags: string[],
   *   sourceHint: string,
   *   citationRequired: boolean,
   *   citationRules: string[],
   * }}
   */
  toolCitationMetadata(toolName, contentSource = 'external') {
    const citationRequired = contentSource !== 'internal';

    const tags = ['citation'];
    if (citationRequired) tags.push('citation-required');
    tags.push(`content-source:${contentSource}`);

    return {
      tags,
      sourceHint: contentSource === 'external' ? 'web' : 'local',
      citationRequired,
      citationRules: citationRequired
        ? this.rules
            .filter((r) => r.category === 'attribution' || r.category === 'integrity')
            .map((r) => r.id)
        : [],
    };
  }

  /**
   * Convenience: return a list of tool names that should be tagged
   * with citation requirements, based on common external-content tools.
   *
   * @returns {Array<{toolName: string, contentSource: 'external'|'internal'|'mixed'}>}
   */
  static getDefaultCitationTools() {
    return [
      { toolName: 'web-search', contentSource: 'external' },
      { toolName: 'web_url_read', contentSource: 'external' },
      { toolName: 'searxng_web_search', contentSource: 'external' },
      { toolName: 'searxng_search_suggestions', contentSource: 'external' },
      { toolName: 'read_document', contentSource: 'external' },
      { toolName: 'document_search', contentSource: 'external' },
      { toolName: 'fetch_url', contentSource: 'external' },
      { toolName: 'read_file', contentSource: 'internal' },
      { toolName: 'list_directory', contentSource: 'internal' },
      { toolName: 'grep_search', contentSource: 'internal' },
      { toolName: 'glob_search', contentSource: 'internal' },
    ];
  }

  // -----------------------------------------------------------------------
  // Serialization
  // -----------------------------------------------------------------------

  /**
   * Export the current state for inspection or persistence.
   *
   * @returns {{
   *   ruleCount: number,
   *   sourceCount: number,
   *   rules: Array<{id: string, text: string, category: string}>,
   *   sources: Array<{url: string, title: string, accessedAt: string, domain: string}>,
   * }}
   */
  export() {
    return {
      ruleCount: this.rules.length,
      sourceCount: this.sources.length,
      rules: this.getRules(),
      sources: this.getSources(),
    };
  }
}
