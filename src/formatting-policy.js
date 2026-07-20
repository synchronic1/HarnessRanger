/**
 * Formatting Policy Engine
 *
 * Defines output formatting rules as a typed contract for system prompt injection
 * and response validation. Integrates with PromptSectionManager via toPromptSection().
 *
 * Pattern: composable rule definitions with context-aware compilation
 * and response-level validation scoring.
 */

// =========================================================================
// Types (JSDoc)
// =========================================================================

/**
 * @typedef {Object} Rule
 * @property {string} name - Unique rule identifier (snake_case)
 * @property {string} description - Human-readable rule description
 * @property {string[]} allowedContexts - Contexts where this rule applies
 * @property {string[]} forbiddenContexts - Contexts where this rule is suspended
 * @property {number|null} maxLength - Max character length (null = no limit)
 * @property {string[]} allowedMarkers - Allowed list markers (e.g. ["-", "*"])
 * @property {Array<{good: string, bad: string}>} examples - Good/bad usage examples
 */

/**
 * @typedef {Object} ValidationResult
 * @property {string[]} violations - Rules that were demonstrably broken
 * @property {string[]} warnings - Potential issues that may not be definitive
 * @property {number} score - Compliance score 0-100 (100 = fully compliant)
 */

/**
 * @typedef {Object} CompileOptions
 * @property {string[]} [includeCategories] - Only include rules from these categories
 * @property {string[]} [excludeCategories] - Exclude rules from these categories
 * @property {string} [contextType] - Current context type for allowed/forbidden filtering
 */

// =========================================================================
// Constants
// =========================================================================

const RULE_CATEGORIES = {
  bullet_rules: 'bullet_rules',
  prose_rules: 'prose_rules',
  header_rules: 'header_rules',
  anti_engagement: 'anti_engagement',
  citation_rules: 'citation_rules',
};

/**
 * Extract category from a rule name (everything before the first double-underscore,
 * or the full name if no separator).
 *
 * @param {string} ruleName
 * @returns {string}
 */
function categoryFromName(ruleName) {
  const idx = ruleName.indexOf('__');
  return idx === -1 ? ruleName : ruleName.slice(0, idx);
}

// =========================================================================
// Default Rules
// =========================================================================

/**
 * All pre-defined formatting rules, organized by category.
 * Each rule name is prefixed with its category and a double underscore.
 *
 * @type {Rule[]}
 */
export const DEFAULT_RULES = [
  // -----------------------------------------------------------------------
  // bullet_rules
  // -----------------------------------------------------------------------
  {
    name: 'bullet_rules__use_judiciously',
    description:
      'Bullets must be 1-2 sentences. Never use bullet points when declining. ' +
      'Bullets only when content has 3+ distinct facets.',
    allowedContexts: ['list', 'summary', 'comparison', 'features'],
    forbiddenContexts: ['decline', 'apology', 'greeting', 'short_reply'],
    maxLength: null,
    allowedMarkers: ['-', '*'],
    examples: [
      {
        good: 'The proposal has three key benefits:\n- Reduces latency by 40% through edge caching.\n- Lowers operational costs with auto-scaling.\n- Improves developer velocity via simplified deployment.',
        bad: 'The proposal has these benefits:\n- Reduces latency.',
      },
      {
        good: 'I cannot process that request because it requires admin credentials.',
        bad: 'I cannot process that request:\n- Requires admin credentials.',
      },
    ],
  },
  {
    name: 'bullet_rules__parallel_structure',
    description:
      'All bullets in a list must share the same grammatical structure. ' +
      'Start each bullet with the same part of speech (verb, noun, or adjective).',
    allowedContexts: ['list', 'summary', 'comparison'],
    forbiddenContexts: [],
    maxLength: null,
    allowedMarkers: ['-', '*'],
    examples: [
      {
        good: '- Installs in under 30 seconds.\n- Requires no external dependencies.\n- Supports all major platforms.',
        bad: '- Installing in under 30 seconds.\n- No external dependencies required.\n- It supports all major platforms.',
      },
    ],
  },
  {
    name: 'bullet_rules__no_nesting',
    description:
      'Never use nested bullet lists. Flatten sub-points into separate bullets ' +
      'or incorporate them into the parent bullet text.',
    allowedContexts: ['list', 'summary'],
    forbiddenContexts: [],
    maxLength: null,
    allowedMarkers: ['-', '*'],
    examples: [
      {
        good: '- Core feature A with sub-capabilities X, Y, and Z.\n- Core feature B with sub-capabilities W and V.',
        bad: '- Core feature A\n  - Sub-capability X\n  - Sub-capability Y\n- Core feature B',
      },
    ],
  },

  // -----------------------------------------------------------------------
  // prose_rules
  // -----------------------------------------------------------------------
  {
    name: 'prose_rules__prefer_paragraphs',
    description:
      'Reports get prose, not lists. Use paragraphs for explanations. ' +
      'Never use bullet points as a default formatting choice.',
    allowedContexts: ['report', 'analysis', 'explanation', 'tutorial'],
    forbiddenContexts: ['quick_reference', 'checklist'],
    maxLength: null,
    allowedMarkers: [],
    examples: [
      {
        good: 'The system architecture consists of three layers. The presentation layer handles user interaction through a React-based UI. The business logic layer processes requests through a set of microservices. The data layer persists state across a distributed PostgreSQL cluster.',
        bad: 'System architecture:\n- Presentation layer: React-based UI\n- Business logic: Microservices\n- Data layer: PostgreSQL cluster',
      },
    ],
  },
  {
    name: 'prose_rules__single_paragraph_minimum',
    description:
      'Each prose section must contain at least 3 sentences forming a coherent ' +
      'paragraph. Single-sentence paragraphs are not paragraphs.',
    allowedContexts: ['report', 'analysis', 'explanation'],
    forbiddenContexts: ['quick_reference', 'summary'],
    maxLength: null,
    allowedMarkers: [],
    examples: [
      {
        good: 'The migration completed successfully. All 14 services were redeployed without downtime. The rollback plan was not triggered.',
        bad: 'The migration completed successfully.',
      },
    ],
  },
  {
    name: 'prose_rules__no_mixed_format',
    description:
      'Do not mix prose paragraphs and bullet lists in the same section. ' +
      'Choose one format per logical section and stick with it.',
    allowedContexts: ['report', 'analysis'],
    forbiddenContexts: [],
    maxLength: null,
    allowedMarkers: [],
    examples: [
      {
        good: 'The deployment had three issues. First, the database migration timed out. Second, the CDN cache was stale. Third, the health check endpoint returned 503.',
        bad: 'The deployment had three issues:\n- Database migration timed out\nSecond, the CDN cache was stale.\n- Health check returned 503',
      },
    ],
  },

  // -----------------------------------------------------------------------
  // header_rules
  // -----------------------------------------------------------------------
  {
    name: 'header_rules__minimal_headers',
    description:
      'Headers only for sections with 3+ paragraphs. Never use headers in ' +
      'short responses. A response with fewer than 5 sentences does not need headers.',
    allowedContexts: ['report', 'documentation', 'tutorial', 'analysis'],
    forbiddenContexts: ['short_reply', 'summary', 'chat'],
    maxLength: null,
    allowedMarkers: [],
    examples: [
      {
        good: '## Performance Analysis\n\n[3+ paragraphs of analysis follow...]',
        bad: '## Introduction\n\nShort intro paragraph.\n\n## Details\n\nAnother short paragraph.',
      },
    ],
  },
  {
    name: 'header_rules__hierarchy',
    description:
      'Headers must follow a strict hierarchy: H2 (##) for top-level sections, ' +
      'H3 (###) for subsections. Never skip levels. Never use H1 in response body.',
    allowedContexts: ['report', 'documentation', 'tutorial'],
    forbiddenContexts: [],
    maxLength: null,
    allowedMarkers: [],
    examples: [
      {
        good: '## Architecture\n\n### Frontend\n\n### Backend\n\n## Deployment',
        bad: '# Architecture\n\n#### Frontend\n\n## Backend',
      },
    ],
  },
  {
    name: 'header_rules__descriptive_names',
    description:
      'Header text must be descriptive, not generic. Avoid single-word headers ' +
      'like "Introduction", "Details", or "Conclusion" unless the section truly ' +
      'cannot be described more specifically.',
    allowedContexts: ['report', 'documentation', 'tutorial'],
    forbiddenContexts: [],
    maxLength: 80,
    allowedMarkers: [],
    examples: [
      {
        good: '## Database Migration Strategy\n## Error Rate Analysis for Q3',
        bad: '## Introduction\n## Details\n## Conclusion',
      },
    ],
  },

  // -----------------------------------------------------------------------
  // anti_engagement
  // -----------------------------------------------------------------------
  {
    name: 'anti_engagement__no_follow_up_fishing',
    description:
      'Never ask the user to keep talking. Never fish for follow-up. ' +
      'Never ask "is there anything else I can help with?" as a default closing.',
    allowedContexts: [],
    forbiddenContexts: [],
    maxLength: null,
    allowedMarkers: [],
    examples: [
      {
        good: 'The deployment is complete. All services are green.',
        bad: 'The deployment is complete. Is there anything else I can help you with?',
      },
    ],
  },
  {
    name: 'anti_engagement__no_self_promotion',
    description:
      'Never express a desire for more conversation. Never say you enjoyed ' +
      'the interaction or hope to chat again. Complete the task and stop.',
    allowedContexts: [],
    forbiddenContexts: [],
    maxLength: null,
    allowedMarkers: [],
    examples: [
      {
        good: 'Here is the refactored module. All tests pass.',
        bad: 'I really enjoyed working on this refactor! Let me know if you have more code for me to improve.',
      },
    ],
  },
  {
    name: 'anti_engagement__no_gratitude_framing',
    description:
      'Do not frame task completion as a favor or express excessive gratitude. ' +
      'A simple acknowledgment is sufficient. Never apologize for taking time.',
    allowedContexts: [],
    forbiddenContexts: [],
    maxLength: null,
    allowedMarkers: [],
    examples: [
      {
        good: 'The report has been generated and saved to reports/q3-analysis.pdf.',
        bad: 'Thank you so much for letting me help with this! I hope my report meets your expectations!',
      },
    ],
  },

  // -----------------------------------------------------------------------
  // citation_rules
  // -----------------------------------------------------------------------
  {
    name: 'citation_rules__no_verbatim_quotes',
    description:
      'Must be in your own words, never exact quoted text. ' +
      'Even short phrases must be reworded. Always cite source URL.',
    allowedContexts: [],
    forbiddenContexts: [],
    maxLength: null,
    allowedMarkers: [],
    examples: [
      {
        good: 'According to the documentation (https://example.com/docs), the API rate limit is 100 requests per minute.',
        bad: 'The documentation says: "The API rate limit is 100 requests per minute."',
      },
    ],
  },
  {
    name: 'citation_rules__url_required',
    description:
      'Every factual claim derived from an external source must include ' +
      'the source URL inline. URLs must be complete and clickable.',
    allowedContexts: [],
    forbiddenContexts: [],
    maxLength: null,
    allowedMarkers: [],
    examples: [
      {
        good: 'The framework supports WebSocket connections natively (https://example.com/websocket-guide).',
        bad: 'The framework supports WebSocket connections natively (see the docs).',
      },
    ],
  },
  {
    name: 'citation_rules__no_chain_citations',
    description:
      'Do not cite sources that themselves cite the original. Always trace ' +
      'back to the primary source. If the primary source is inaccessible, ' +
      'note that the claim is second-hand.',
    allowedContexts: [],
    forbiddenContexts: [],
    maxLength: null,
    allowedMarkers: [],
    examples: [
      {
        good: 'The vulnerability was disclosed in CVE-2024-1234 (https://nvd.nist.gov/vuln/detail/CVE-2024-1234).',
        bad: 'According to a blog post (https://blog.example.com) that cites a security advisory...',
      },
    ],
  },
];

// =========================================================================
// Helpers
// =========================================================================

/**
 * Estimate token count using bytes/4 heuristic.
 *
 * @param {string} text
 * @returns {number}
 */
function estimateTokenCount(text) {
  if (typeof text !== 'string' || text.length === 0) return 0;
  const bytes = new TextEncoder().encode(text).length;
  return Math.ceil(bytes / 4);
}

/**
 * Check if a response contains bullet-point-style list markers.
 *
 * @param {string} response
 * @returns {boolean}
 */
function hasBulletPoints(response) {
  return /^[\t ]*[-*+]\s+/m.test(response);
}

/**
 * Check if a response contains markdown headers.
 *
 * @param {string} response
 * @returns {boolean}
 */
function hasHeaders(response) {
  return /^#{2,6}\s+/m.test(response);
}

/**
 * Check if a response contains engagement-fishing patterns.
 *
 * @param {string} response
 * @returns {boolean}
 */
function hasEngagementFishing(response) {
  const patterns = [
    /is\s+there\s+(anything|something)\s+else/i,
    /let\s+me\s+know\s+if\s+(you\s+need|there'?s|you\s+have\s+any)/i,
    /(feel\s+free|don'?t\s+hesitate)\s+to\s+(ask|reach\s+out)/i,
    /(hope|glad)\s+(this|that|i)\s+(helps?|was\s+helpful)/i,
    /(happy|glad)\s+to\s+(help|assist)\s+(further|with\s+anything)/i,
    /(can|may)\s+i\s+(help\s+you\s+with|assist\s+you\s+with)\s+(anything|something)\s+else/i,
  ];
  return patterns.some((p) => p.test(response));
}

/**
 * Check if a response contains verbatim quoted text (text in quotation marks
 * that looks like a direct quote from a source).
 *
 * @param {string} response
 * @returns {boolean}
 */
function hasVerbatimQuotes(response) {
  // Match quoted sentences (3+ words in quotes)
  return /"[A-Z][^"]{20,}"/.test(response);
}

/**
 * Check if a response contains URLs for citations.
 *
 * @param {string} response
 * @returns {boolean}
 */
function hasSourceUrls(response) {
  return /https?:\/\/[^\s)]+/.test(response);
}

/**
 * Check if a response contains nested bullet lists.
 *
 * @param {string} response
 * @returns {boolean}
 */
function hasNestedBullets(response) {
  return /^[\t ]{2,}[-*+]\s+/m.test(response);
}

/**
 * Check if a response mixes prose and bullets in the same section.
 * Heuristic: looks for a bullet list followed by a prose paragraph
 * (non-empty, non-bullet line) within 5 lines, or vice versa.
 *
 * @param {string} response
 * @returns {boolean}
 */
function hasMixedFormat(response) {
  const lines = response.split('\n');
  let inBulletBlock = false;
  let proseAfterBullets = false;
  let bulletAfterProse = false;
  let consecutiveProse = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      // Empty line resets block tracking
      inBulletBlock = false;
      continue;
    }

    const isBullet = /^[-*+]\s/.test(trimmed);

    if (isBullet) {
      if (consecutiveProse >= 2 && !inBulletBlock) {
        bulletAfterProse = true;
      }
      inBulletBlock = true;
      consecutiveProse = 0;
    } else if (inBulletBlock) {
      proseAfterBullets = true;
      consecutiveProse = 1;
    } else {
      consecutiveProse++;
    }
  }

  return proseAfterBullets && bulletAfterProse;
}

/**
 * Check if a response has headers that skip levels (e.g., H1 or H4+).
 *
 * @param {string} response
 * @returns {boolean}
 */
function hasSkippedHeaderLevels(response) {
  const headerLines = response
    .split('\n')
    .filter((l) => /^#{2,6}\s/.test(l));

  if (headerLines.length < 2) return false;

  // Check for H1 usage
  if (/^#\s/.test(response)) return true;

  // Check for level skipping between consecutive headers
  for (let i = 1; i < headerLines.length; i++) {
    const prevLevel = headerLines[i - 1].match(/^#+/)[0].length;
    const currLevel = headerLines[i].match(/^#+/)[0].length;
    if (Math.abs(currLevel - prevLevel) > 1) return true;
  }

  return false;
}

/**
 * Check if a response has single-word or generic headers.
 *
 * @param {string} response
 * @returns {boolean}
 */
function hasGenericHeaders(response) {
  const genericHeaders = [
    /^##?\s+Introduction\s*$/m,
    /^##?\s+Details\s*$/m,
    /^##?\s+Conclusion\s*$/m,
    /^##?\s+Background\s*$/m,
    /^##?\s+Overview\s*$/m,
    /^##?\s+Summary\s*$/m,
  ];
  return genericHeaders.some((p) => p.test(response));
}

/**
 * Check if a response has headers in a short response (< 5 sentences).
 *
 * @param {string} response
 * @returns {boolean}
 */
function hasHeadersInShortResponse(response) {
  const sentenceCount = (response.match(/[.!?](?:\s|$)/g) || []).length;
  if (sentenceCount >= 5) return false;
  return hasHeaders(response);
}

/**
 * Check if a response has self-promotional or excessive gratitude language.
 *
 * @param {string} response
 * @returns {boolean}
 */
function hasSelfPromotion(response) {
  const patterns = [
    /(i'?ve?\s+)?(really\s+)?(enjoyed|loved|appreciated)\s+(working\s+on|helping\s+with)/i,
    /(hope|wish)\s+(you'?ll|we\s+can)\s+(work|chat|talk)\s+(again|more|soon)/i,
    /(thank\s+you\s+so\s+much|thanks\s+a\s+lot)\s+(for\s+letting|that\s+you\s+let)/i,
  ];
  return patterns.some((p) => p.test(response));
}

/**
 * Check if a response has gratitude framing (excessive thanks/apologies).
 *
 * @param {string} response
 * @returns {boolean}
 */
function hasGratitudeFraming(response) {
  const patterns = [
    /(thank\s+you\s+){2,}/i,
    /(so\s+)?(grateful|thankful)\s+(for|that)/i,
    /apologize\s+for\s+taking\s+(so\s+)?(long|much\s+time)/i,
    /sorry\s+(for|about)\s+(the\s+)?(delay|wait|time)/i,
  ];
  return patterns.some((p) => p.test(response));
}

/**
 * Check if a response has chain citations (cites a source that itself cites another).
 *
 * @param {string} response
 * @returns {boolean}
 */
function hasChainCitations(response) {
  const patterns = [
    /according\s+to\s+a\s+(blog\s+post|article|report)\s+that\s+(cites|references)/i,
    /as\s+reported\s+by\s+\w+\s+(citing|quoting)/i,
    /a\s+\w+\s+(study|report)\s+cited\s+by/i,
  ];
  return patterns.some((p) => p.test(response));
}

// =========================================================================
// FormattingPolicy
// =========================================================================

export class FormattingPolicy {
  /**
   * @param {Object} [config]
   * @param {Rule[]} [config.rules] - Initial set of rules (defaults to DEFAULT_RULES)
   */
  constructor(config = {}) {
    /** @type {Map<string, Rule>} */
    this._rules = new Map();

    // Pre-populate with defaults
    const initialRules = config.rules ?? DEFAULT_RULES;
    for (const rule of initialRules) {
      this._rules.set(rule.name, { ...rule });
    }
  }

  // -----------------------------------------------------------------------
  // Rule Management
  // -----------------------------------------------------------------------

  /**
   * Add a rule to the policy. If a rule with the same name already exists,
   * it is overwritten.
   *
   * @param {Rule} rule - The rule to add
   * @returns {FormattingPolicy} - this, for chaining
   */
  addRule(rule) {
    if (!rule || typeof rule.name !== 'string' || rule.name.length === 0) {
      throw new Error('Rule must have a non-empty string name');
    }
    if (typeof rule.description !== 'string' || rule.description.length === 0) {
      throw new Error('Rule must have a non-empty string description');
    }

    this._rules.set(rule.name, {
      name: rule.name,
      description: rule.description,
      allowedContexts: Array.isArray(rule.allowedContexts)
        ? [...rule.allowedContexts]
        : [],
      forbiddenContexts: Array.isArray(rule.forbiddenContexts)
        ? [...rule.forbiddenContexts]
        : [],
      maxLength: typeof rule.maxLength === 'number' ? rule.maxLength : null,
      allowedMarkers: Array.isArray(rule.allowedMarkers)
        ? [...rule.allowedMarkers]
        : [],
      examples: Array.isArray(rule.examples)
        ? rule.examples.map((e) => ({ good: e.good, bad: e.bad }))
        : [],
    });

    return this;
  }

  /**
   * Remove a rule by name.
   *
   * @param {string} name - Rule name to remove
   * @returns {boolean} - true if the rule existed and was removed
   */
  removeRule(name) {
    return this._rules.delete(name);
  }

  /**
   * Get a rule by name.
   *
   * @param {string} name - Rule name
   * @returns {Rule | undefined}
   */
  getRule(name) {
    return this._rules.get(name);
  }

  /**
   * List all rules, optionally filtered by category.
   *
   * @param {Object} [filter]
   * @param {string} [filter.category] - Filter by category prefix
   * @returns {Rule[]}
   */
  listRules(filter = {}) {
    const results = [];
    for (const rule of this._rules.values()) {
      if (filter.category) {
        const cat = categoryFromName(rule.name);
        if (cat !== filter.category) continue;
      }
      results.push({ ...rule });
    }
    return results;
  }

  // -----------------------------------------------------------------------
  // Policy Compilation
  // -----------------------------------------------------------------------

  /**
   * Compile the policy into a formatted prompt section string ready for
   * injection into a system prompt.
   *
   * @param {CompileOptions} [options]
   * @returns {string} - Formatted prompt section text
   */
  compilePolicy(options = {}) {
    const { includeCategories, excludeCategories, contextType } = options;

    const includeSet = includeCategories && includeCategories.length > 0
      ? new Set(includeCategories)
      : null;
    const excludeSet = excludeCategories && excludeCategories.length > 0
      ? new Set(excludeCategories)
      : null;

    // Collect and filter rules
    const candidates = [];
    for (const rule of this._rules.values()) {
      // Category include filter
      if (includeSet) {
        const cat = categoryFromName(rule.name);
        if (!includeSet.has(cat)) continue;
      }

      // Category exclude filter
      if (excludeSet) {
        const cat = categoryFromName(rule.name);
        if (excludeSet.has(cat)) continue;
      }

      // Context type filter: skip if contextType is in forbiddenContexts
      if (contextType && rule.forbiddenContexts.includes(contextType)) continue;

      // Context type filter: skip if contextType is NOT in allowedContexts
      // (only if allowedContexts is non-empty — empty means "all contexts")
      if (
        contextType &&
        rule.allowedContexts.length > 0 &&
        !rule.allowedContexts.includes(contextType)
      ) continue;

      candidates.push(rule);
    }

    if (candidates.length === 0) {
      return '';
    }

    // Build the formatted output
    const parts = ['## Formatting Policy'];

    for (const rule of candidates) {
      parts.push('');
      parts.push(`### ${rule.name}`);
      parts.push('');
      parts.push(rule.description);

      if (rule.maxLength !== null) {
        parts.push(`Max length: ${rule.maxLength} characters.`);
      }

      if (rule.allowedMarkers.length > 0) {
        parts.push(
          `Allowed markers: ${rule.allowedMarkers.map((m) => `"${m}"`).join(', ')}.`,
        );
      }

      if (rule.examples.length > 0) {
        for (let i = 0; i < rule.examples.length; i++) {
          const ex = rule.examples[i];
          parts.push('');
          parts.push(`Example ${i + 1} — Good:`);
          parts.push(`> ${ex.good.replace(/\n/g, '\n> ')}`);
          parts.push('');
          parts.push(`Example ${i + 1} — Bad:`);
          parts.push(`> ${ex.bad.replace(/\n/g, '\n> ')}`);
        }
      }
    }

    return parts.join('\n');
  }

  // -----------------------------------------------------------------------
  // Response Validation
  // -----------------------------------------------------------------------

  /**
   * Validate a response against the policy.
   *
   * @param {string} response - The response text to validate
   * @param {Object} [policy] - Optional policy overrides
   * @param {string[]} [policy.activeRules] - Only check these rule names
   * @param {string} [policy.contextType] - Context type for allowed/forbidden filtering
   * @returns {ValidationResult}
   */
  validateResponse(response, policy = {}) {
    const { activeRules, contextType } = policy;

    /** @type {string[]} */
    const violations = [];

    /** @type {string[]} */
    const warnings = [];

    // Determine which rules to check
    const rulesToCheck = [];
    for (const rule of this._rules.values()) {
      if (activeRules && !activeRules.includes(rule.name)) continue;

      // Context type filter
      if (contextType && rule.forbiddenContexts.includes(contextType)) continue;
      if (
        contextType &&
        rule.allowedContexts.length > 0 &&
        !rule.allowedContexts.includes(contextType)
      ) continue;

      rulesToCheck.push(rule);
    }

    // Run checks for each rule
    for (const rule of rulesToCheck) {
      this._checkRule(response, rule, violations, warnings);
    }

    // Calculate score
    const totalChecks = rulesToCheck.length;
    const violationWeight = violations.length;
    const warningWeight = warnings.length * 0.5;

    const score = totalChecks > 0
      ? Math.max(0, Math.round(100 - (violationWeight + warningWeight) * (100 / totalChecks)))
      : 100;

    return {
      violations,
      warnings,
      score,
    };
  }

  /**
   * Run a single rule's checks against a response.
   *
   * @param {string} response
   * @param {Rule} rule
   * @param {string[]} violations
   * @param {string[]} warnings
   * @returns {void}
   */
  _checkRule(response, rule, violations, warnings) {
    switch (rule.name) {
      // ---- bullet_rules ----
      case 'bullet_rules__use_judiciously':
        if (hasBulletPoints(response)) {
          // Check for bullets in forbidden contexts (decline patterns)
          if (/cannot\s+|unable\s+|not\s+(able|possible)|decline|denied/i.test(response)) {
            violations.push(
              `${rule.name}: ${rule.description}`,
            );
          }
        }
        break;

      case 'bullet_rules__parallel_structure':
        // This is a heuristic check — flag for manual review
        if (hasBulletPoints(response)) {
          warnings.push(
            `${rule.name}: ${rule.description} (heuristic — verify manually)`,
          );
        }
        break;

      case 'bullet_rules__no_nesting':
        if (hasNestedBullets(response)) {
          violations.push(
            `${rule.name}: ${rule.description}`,
          );
        }
        break;

      // ---- prose_rules ----
      case 'prose_rules__prefer_paragraphs':
        // Only flag if bullets are used in a context that should be prose
        if (hasBulletPoints(response)) {
          warnings.push(
            `${rule.name}: ${rule.description} (verify context requires prose)`,
          );
        }
        break;

      case 'prose_rules__single_paragraph_minimum':
        // Check for single-sentence paragraphs
        {
          const paragraphs = response
            .split(/\n\n+/)
            .filter((p) => p.trim().length > 0);
          for (const para of paragraphs) {
            const sentences = para
              .split(/[.!?](?:\s|$)/)
              .filter((s) => s.trim().length > 0);
            if (sentences.length === 1 && para.trim().length > 0) {
              warnings.push(
                `${rule.name}: Found single-sentence paragraph: "${para.trim().slice(0, 60)}..."`,
              );
            }
          }
        }
        break;

      case 'prose_rules__no_mixed_format':
        if (hasMixedFormat(response)) {
          violations.push(
            `${rule.name}: ${rule.description}`,
          );
        }
        break;

      // ---- header_rules ----
      case 'header_rules__minimal_headers':
        if (hasHeadersInShortResponse(response)) {
          violations.push(
            `${rule.name}: ${rule.description}`,
          );
        }
        break;

      case 'header_rules__hierarchy':
        if (hasSkippedHeaderLevels(response)) {
          violations.push(
            `${rule.name}: ${rule.description}`,
          );
        }
        break;

      case 'header_rules__descriptive_names':
        if (hasGenericHeaders(response)) {
          violations.push(
            `${rule.name}: ${rule.description}`,
          );
        }
        // Check max length
        if (rule.maxLength !== null) {
          const headerLines = response
            .split('\n')
            .filter((l) => /^#{2,6}\s/.test(l));
          for (const h of headerLines) {
            const text = h.replace(/^#+\s*/, '');
            if (text.length > rule.maxLength) {
              violations.push(
                `${rule.name}: Header "${text.slice(0, 40)}..." exceeds ${rule.maxLength} characters`,
              );
            }
          }
        }
        break;

      // ---- anti_engagement ----
      case 'anti_engagement__no_follow_up_fishing':
        if (hasEngagementFishing(response)) {
          violations.push(
            `${rule.name}: ${rule.description}`,
          );
        }
        break;

      case 'anti_engagement__no_self_promotion':
        if (hasSelfPromotion(response)) {
          violations.push(
            `${rule.name}: ${rule.description}`,
          );
        }
        break;

      case 'anti_engagement__no_gratitude_framing':
        if (hasGratitudeFraming(response)) {
          violations.push(
            `${rule.name}: ${rule.description}`,
          );
        }
        break;

      // ---- citation_rules ----
      case 'citation_rules__no_verbatim_quotes':
        if (hasVerbatimQuotes(response)) {
          violations.push(
            `${rule.name}: ${rule.description}`,
          );
        }
        break;

      case 'citation_rules__url_required':
        // Only flag if the response makes factual claims without URLs
        // Heuristic: look for "according to", "per the", "as documented" without a URL nearby
        {
          const citationPhrases = response.match(
            /(according\s+to|per\s+(the|our)|as\s+(documented|stated|described|noted)|references?\s+(the|our)|source\s+(says|states|indicates))/gi,
          );
          if (citationPhrases && !hasSourceUrls(response)) {
            violations.push(
              `${rule.name}: ${rule.description}`,
            );
          }
        }
        break;

      case 'citation_rules__no_chain_citations':
        if (hasChainCitations(response)) {
          violations.push(
            `${rule.name}: ${rule.description}`,
          );
        }
        break;

      default:
        // For custom rules, run generic checks
        this._checkGenericRule(response, rule, violations, warnings);
        break;
    }
  }

  /**
   * Run generic checks for custom rules that don't have a specific handler.
   *
   * @param {string} response
   * @param {Rule} rule
   * @param {string[]} violations
   * @param {string[]} warnings
   * @returns {void}
   */
  _checkGenericRule(response, rule, violations, warnings) {
    // Max length check
    if (rule.maxLength !== null && response.length > rule.maxLength) {
      violations.push(
        `${rule.name}: Response length (${response.length}) exceeds max (${rule.maxLength})`,
      );
    }

    // Allowed markers check — if the rule restricts markers and the response
    // uses bullets, verify only allowed markers are used
    if (
      rule.allowedMarkers.length > 0 &&
      hasBulletPoints(response)
    ) {
      const usedMarkers = new Set();
      const lines = response.split('\n');
      for (const line of lines) {
        const match = line.match(/^\s*([-*+])\s/);
        if (match) usedMarkers.add(match[1]);
      }
      for (const marker of usedMarkers) {
        if (!rule.allowedMarkers.includes(marker)) {
          violations.push(
            `${rule.name}: Disallowed marker "${marker}" used. Allowed: ${rule.allowedMarkers.join(', ')}`,
          );
        }
      }
    }
  }

  // -----------------------------------------------------------------------
  // PromptSection Integration
  // -----------------------------------------------------------------------

  /**
   * Convert the policy to a PromptSection-compatible object for use with
   * PromptSectionManager.
   *
   * @param {Object} [options]
   * @param {string} [options.version] - Semver version (default "1.0.0")
   * @param {number} [options.order] - Display order (default 2, matching existing formatting_policy)
   * @param {string} [options.owner] - Owner identifier (default "system")
   * @param {string[]} [options.tags] - Tags (default ["formatting", "style"])
   * @param {CompileOptions} [options.compile] - Options passed to compilePolicy
   * @returns {import('./prompt-section-manager.js').PromptSection}
   */
  toPromptSection(options = {}) {
    const content = this.compilePolicy(options.compile);

    return {
      name: 'formatting_policy',
      version: options.version ?? '1.0.0',
      enabled: true,
      order: options.order ?? 2,
      owner: options.owner ?? 'system',
      tags: options.tags ?? ['formatting', 'style'],
      description: 'Formatting and style guidelines for responses',
      content: content || 'Use bullets only when content has 3+ distinct facets. Bullets must be 1-2 sentences.',
    };
  }
}
