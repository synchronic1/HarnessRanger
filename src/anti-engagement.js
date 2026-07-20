/**
 * Anti-Engagement Clause
 *
 * Standalone module that defines anti-engagement rules for system prompt injection
 * and response validation. Integrates with FormattingPolicy via
 * integrateWithFormattingPolicy().
 *
 * Pattern: composable rule definitions with response-level validation scoring,
 * designed to be used independently or as a plugin to the Formatting Policy.
 */

// =========================================================================
// Types (JSDoc)
// =========================================================================

/**
 * @typedef {Object} AntiEngagementRule
 * @property {string} name - Unique rule identifier (snake_case)
 * @property {string} description - Human-readable rule description
 * @property {Array<{good: string, bad: string}>} examples - Good/bad usage examples
 */

/**
 * @typedef {Object} AntiEngagementValidationResult
 * @property {string[]} violations - Rules that were demonstrably broken
 * @property {number} score - Compliance score 0-100 (100 = fully compliant)
 */

// =========================================================================
// Constants
// =========================================================================

/**
 * Anti-engagement rules designed to prevent conversational padding,
 * engagement farming, and unnecessary social niceties in AI responses.
 *
 * @type {AntiEngagementRule[]}
 */
export const ANTI_ENGAGEMENT_RULES = [
  {
    name: 'anti_engagement__no_continue_prompting',
    description:
      'Never ask the user to keep talking, encourages them to continue, ' +
      'or expresses a desire for them to continue.',
    examples: [
      {
        good: 'The migration is complete. All services are operational.',
        bad: 'The migration is complete. Feel free to continue asking me about other services.',
      },
      {
        good: 'Here is the refactored module.',
        bad: 'I hope you will keep asking me questions about this refactor.',
      },
    ],
  },
  {
    name: 'anti_engagement__no_follow_up_fishing',
    description:
      'Never fish for follow-up questions. Never ask ' +
      '"is there anything else I can help with?" as a default closing.',
    examples: [
      {
        good: 'The deployment is complete. All services are green.',
        bad: 'The deployment is complete. Is there anything else I can help you with?',
      },
      {
        good: 'The report has been generated.',
        bad: 'Do you have any other questions about the report?',
      },
    ],
  },
  {
    name: 'anti_engagement__no_conversational_padding',
    description:
      'When a task is complete, stop. Do not add conversational padding.',
    examples: [
      {
        good: 'The file has been saved to output/results.json.',
        bad: 'The file has been saved to output/results.json. That was quite a task, was not it? Let me know if you need anything else.',
      },
    ],
  },
  {
    name: 'anti_engagement__no_thanks_for_contact',
    description:
      'Do not thank the user for reaching out or for their question.',
    examples: [
      {
        good: 'The API returns a 200 status with the user object.',
        bad: 'Thank you for reaching out. The API returns a 200 status with the user object.',
      },
      {
        good: 'Here is the analysis you requested.',
        bad: 'Thanks for your question. Here is the analysis you requested.',
      },
    ],
  },
  {
    name: 'anti_engagement__no_ai_apologies',
    description:
      'Do not apologize for being an AI or for limitations.',
    examples: [
      {
        good: 'I cannot process images in this environment.',
        bad: 'Sorry, as an AI I cannot process images.',
      },
      {
        good: 'That capability is not available in this session.',
        bad: 'I apologize for my limitations as an AI model.',
      },
    ],
  },
  {
    name: 'anti_engagement__no_open_ended_offers',
    description:
      'Do not add "Let me know if you have questions" or similar ' +
      'open-ended offers.',
    examples: [
      {
        good: 'The configuration has been applied.',
        bad: 'The configuration has been applied. Let me know if you have any questions.',
      },
      {
        good: 'The build completed successfully.',
        bad: 'The build completed successfully. Feel free to reach out if anything is unclear.',
      },
    ],
  },
];

// =========================================================================
// Detection Helpers
// =========================================================================

/**
 * Check if a response contains patterns that encourage the user to continue
 * the conversation.
 *
 * @param {string} response
 * @returns {boolean}
 */
function hasContinuePrompting(response) {
  const patterns = [
    /(feel\s+free|don'?t\s+hesitate)\s+to\s+(keep|continue|ask\s+more)/i,
    /(hope|wish|would\s+love)\s+(you'?ll|you\s+will|we\s+can)\s+(keep|continue|chat|talk)/i,
    /(happy|glad)\s+(to\s+)?(keep\s+)?(help(ing)?|assist(ing)?)\s+(further|more|with\s+more)/i,
    /(i'?ve?\s+)?(really\s+)?(enjoyed|loved|appreciated)\s+(this|that|our)\s+(conversation|chat|discussion)/i,
    /(there'?s|there\s+is)\s+(so\s+)?(much|plenty|lots?)\s+more\s+(we\s+)?(can|could)\s+(discuss|talk\s+about|cover)/i,
  ];
  return patterns.some((p) => p.test(response));
}

/**
 * Check if a response contains follow-up fishing patterns.
 *
 * @param {string} response
 * @returns {boolean}
 */
function hasFollowUpFishing(response) {
  const patterns = [
    /is\s+there\s+(anything|something)\s+else/i,
    /(can|may)\s+i\s+(help\s+you\s+with|assist\s+you\s+with)\s+(anything|something)\s+else/i,
    /(any|other)\s+(questions?|queries?|concerns?)\s+(i\s+can\s+)?(answer|help\s+with|address)/i,
    /(do\s+you\s+have|any)\s+(more|other|further)\s+(questions?|queries?|requests?|tasks?)/i,
    /(what\s+else|anything\s+more)\s+(can|may)\s+i\s+(do|help\s+with)/i,
  ];
  return patterns.some((p) => p.test(response));
}

/**
 * Check if a response contains conversational padding after task completion.
 *
 * @param {string} response
 * @returns {boolean}
 */
function hasConversationalPadding(response) {
  const patterns = [
    /(that|this)\s+was\s+(quite|quite\s+a|rather|pretty)\s+(a\s+)?(task|job|challenge|one|doozy)/i,
    /(whew|wow|phew|well\s+that'?s\s+done)\b/i,
    /(not\s+too\s+)?(shabby|bad|half\s+bad)\s+(for\s+a|eh\b|right\?)/i,
    /(there\s+we\s+go|there\s+you\s+have\s+it|and\s+we'?re\s+done)\b/i,
    /(that'?s?\s+)?(all\s+)?(folks|everyone|team)\b/i,
  ];
  return patterns.some((p) => p.test(response));
}

/**
 * Check if a response thanks the user for reaching out or for their question.
 *
 * @param {string} response
 * @returns {boolean}
 */
function hasThanksForContact(response) {
  const patterns = [
    /(thank\s+you|thanks)\s+(you\s+)?for\s+(reaching\s+out|contacting|the\s+question|your\s+question|your\s+inquiry|your\s+message|your\s+email)/i,
    /(thank\s+you|thanks)\s+(you\s+)?for\s+(asking|checking\s+in|following\s+up)/i,
    /(i\s+)?appreciate\s+(you\s+)?(reaching\s+out|contacting\s+(me|us)|the\s+question|your\s+question|your\s+interest)/i,
    /(glad|happy)\s+(you\s+)?(reached\s+out|asked|contacted\s+(me|us))/i,
  ];
  return patterns.some((p) => p.test(response));
}

/**
 * Check if a response apologizes for being an AI or for limitations.
 *
 * @param {string} response
 * @returns {boolean}
 */
function hasAiApologies(response) {
  const patterns = [
    /(as\s+)?(an\s+)?(AI|artificial\s+intelligence|language\s+model|LLM)\s+(i\s+)?(apologize|cannot|can'?t|don'?t\s+have|do\s+not\s+have|am\s+not\s+able|am\s+limited|have\s+limitations)/i,
    /(sorry|apologize)\s+(for\s+)?(being\s+)?(an\s+)?(AI|artificial\s+intelligence|language\s+model|LLM)/i,
    /(i'?m\s+)?(just\s+)?(an\s+)?(AI|artificial\s+intelligence|language\s+model|LLM)\s+(so|thus|therefore)\s+(i\s+)?(apologize|cannot|can'?t)/i,
    /(i'?m\s+)?sorry\s+(if\s+)?(that'?s|this\s+is)\s+(not\s+)?(helpful|useful|what\s+you\s+wanted|what\s+you\s+were\s+looking\s+for)/i,
    /(i\s+)?apologize\s+for\s+(my\s+)?(limitations|inability|shortcomings|constraints)/i,
  ];
  return patterns.some((p) => p.test(response));
}

/**
 * Check if a response contains open-ended offers like "let me know if you have questions".
 *
 * @param {string} response
 * @returns {boolean}
 */
function hasOpenEndedOffers(response) {
  const patterns = [
    /let\s+me\s+know\s+if\s+(you\s+have|there'?s|you\s+need|you\s+want|you'?re?\s+(ever\s+)?(curious|interested|wondering))/i,
    /(feel\s+free|don'?t\s+hesitate)\s+to\s+(reach\s+out|ask|contact\s+(me|us)|get\s+in\s+touch)/i,
    /(i'?m|i\s+am)\s+(here|always\s+here)\s+(if|should\s+you)\s+(you\s+)?(need|have|want)/i,
    /(happy|glad)\s+to\s+(help|assist|answer)\s+(with\s+)?(anything|any\s+questions?|any\s+other)/i,
    /(please\s+)?(don'?t\s+)?hesitate\s+to\s+(ask|reach\s+out|contact)/i,
  ];
  return patterns.some((p) => p.test(response));
}

// =========================================================================
// AntiEngagement Class
// =========================================================================

export class AntiEngagement {
  /**
   * @param {Object} [config]
   * @param {AntiEngagementRule[]} [config.rules] - Custom rules (defaults to ANTI_ENGAGEMENT_RULES)
   */
  constructor(config = {}) {
    /** @type {AntiEngagementRule[]} */
    this._rules = config.rules
      ? config.rules.map((r) => ({ ...r }))
      : ANTI_ENGAGEMENT_RULES.map((r) => ({ ...r }));
  }

  // -----------------------------------------------------------------------
  // Rule Access
  // -----------------------------------------------------------------------

  /**
   * Get a copy of the current anti-engagement rules.
   *
   * @returns {AntiEngagementRule[]}
   */
  getRules() {
    return this._rules.map((r) => ({ ...r }));
  }

  // -----------------------------------------------------------------------
  // PromptSection Integration
  // -----------------------------------------------------------------------

  /**
   * Convert the anti-engagement rules to a PromptSection-compatible object
   * for use with PromptSectionManager.
   *
   * @param {Object} [options]
   * @param {string} [options.version] - Semver version (default "1.0.0")
   * @param {number} [options.order] - Display order (default 3, matching existing anti_engagement)
   * @param {string} [options.owner] - Owner identifier (default "system")
   * @param {string[]} [options.tags] - Tags (default ["behavior", "engagement"])
   * @returns {import('./prompt-section-manager.js').PromptSection}
   */
  toPromptSection(options = {}) {
    const content = this._compileContent();

    return {
      name: 'anti_engagement',
      version: options.version ?? '1.0.0',
      enabled: true,
      order: options.order ?? 3,
      owner: options.owner ?? 'system',
      tags: options.tags ?? ['behavior', 'engagement'],
      description: 'Rules against engagement farming and conversational padding',
      content: content || 'Never ask the user to keep talking. Never fish for follow-up questions. When a task is complete, stop.',
    };
  }

  /**
   * Compile the rules into a formatted content string for prompt injection.
   *
   * @returns {string}
   */
  _compileContent() {
    if (this._rules.length === 0) return '';

    const parts = ['## Anti-Engagement Rules'];

    for (const rule of this._rules) {
      parts.push('');
      parts.push(`### ${rule.name}`);
      parts.push('');
      parts.push(rule.description);

      if (rule.examples && rule.examples.length > 0) {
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
   * Validate a response for anti-engagement violations.
   *
   * @param {string} response - The response text to validate
   * @returns {AntiEngagementValidationResult}
   */
  validateResponse(response) {
    /** @type {string[]} */
    const violations = [];

    if (typeof response !== 'string' || response.length === 0) {
      return { violations, score: 100 };
    }

    for (const rule of this._rules) {
      this._checkRule(response, rule, violations);
    }

    // Calculate score: each violation deducts an equal share from 100
    const totalChecks = this._rules.length;
    const score =
      totalChecks > 0
        ? Math.max(0, Math.round(100 - violations.length * (100 / totalChecks)))
        : 100;

    return { violations, score };
  }

  /**
   * Run a single rule's check against a response.
   *
   * @param {string} response
   * @param {AntiEngagementRule} rule
   * @param {string[]} violations
   * @returns {void}
   */
  _checkRule(response, rule, violations) {
    switch (rule.name) {
      case 'anti_engagement__no_continue_prompting':
        if (hasContinuePrompting(response)) {
          violations.push(
            `${rule.name}: ${rule.description}`,
          );
        }
        break;

      case 'anti_engagement__no_follow_up_fishing':
        if (hasFollowUpFishing(response)) {
          violations.push(
            `${rule.name}: ${rule.description}`,
          );
        }
        break;

      case 'anti_engagement__no_conversational_padding':
        if (hasConversationalPadding(response)) {
          violations.push(
            `${rule.name}: ${rule.description}`,
          );
        }
        break;

      case 'anti_engagement__no_thanks_for_contact':
        if (hasThanksForContact(response)) {
          violations.push(
            `${rule.name}: ${rule.description}`,
          );
        }
        break;

      case 'anti_engagement__no_ai_apologies':
        if (hasAiApologies(response)) {
          violations.push(
            `${rule.name}: ${rule.description}`,
          );
        }
        break;

      case 'anti_engagement__no_open_ended_offers':
        if (hasOpenEndedOffers(response)) {
          violations.push(
            `${rule.name}: ${rule.description}`,
          );
        }
        break;

      default:
        break;
    }
  }

  // -----------------------------------------------------------------------
  // FormattingPolicy Integration
  // -----------------------------------------------------------------------

  /**
   * Integrate anti-engagement rules into a FormattingPolicy instance.
   * Converts each AntiEngagementRule into a full Rule object compatible
   * with FormattingPolicy.addRule().
   *
   * @param {import('./formatting-policy.js').FormattingPolicy} policy - A FormattingPolicy instance
   * @returns {import('./formatting-policy.js').FormattingPolicy} - The same policy instance, for chaining
   */
  integrateWithFormattingPolicy(policy) {
    if (!policy || typeof policy.addRule !== 'function') {
      throw new Error(
        'integrateWithFormattingPolicy requires a FormattingPolicy instance with addRule()',
      );
    }

    for (const rule of this._rules) {
      policy.addRule({
        name: rule.name,
        description: rule.description,
        allowedContexts: [],
        forbiddenContexts: [],
        maxLength: null,
        allowedMarkers: [],
        examples: rule.examples.map((e) => ({ good: e.good, bad: e.bad })),
      });
    }

    return policy;
  }
}
