/**
 * Prompt Budget Analyzer
 *
 * Analyzes system prompt composition, reports category ratios,
 * and generates actionable budget recommendations.
 *
 * Consumes PromptSection objects (from prompt-section-manager.js)
 * and uses the bytes/4 token heuristic from streaming-responses.js.
 */

import { estimateTokens } from './streaming-responses.js';

// =========================================================================
// Types (JSDoc)
// =========================================================================

/**
 * @typedef {'tools'|'behavior'|'identity'|'formatting'|'safety'|'other'} SectionCategory
 */

/**
 * @typedef {Object} SectionAnalysis
 * @property {string} name - Section name
 * @property {number} tokens - Estimated token count
 * @property {number} percentage - Percentage of total prompt budget
 * @property {SectionCategory} category - Classified category
 */

/**
 * @typedef {Object} CategoryBreakdown
 * @property {SectionCategory} category - Category name
 * @property {number} tokens - Total tokens in this category
 * @property {number} percentage - Percentage of total budget
 * @property {number} sectionCount - Number of sections in this category
 */

/**
 * @typedef {Object} BudgetRatios
 * @property {number} toolsRatio - Fraction of budget spent on tools
 * @property {number} behaviorRatio - Fraction of budget spent on behavior
 * @property {number} identityRatio - Fraction of budget spent on identity
 * @property {number} formattingRatio - Fraction of budget spent on formatting
 * @property {number} safetyRatio - Fraction of budget spent on safety
 * @property {number} otherRatio - Fraction of budget spent on other
 * @property {number} avgTokensPerSection - Average tokens across all sections
 * @property {number} sectionCount - Total number of sections
 */

/**
 * @typedef {Object} BudgetRecommendation
 * @property {string} severity - 'critical' | 'warning' | 'info'
 * @property {string} message - Human-readable recommendation
 * @property {string} category - Related category
 */

/**
 * @typedef {Object} BudgetAnalysis
 * @property {number} totalTokens - Total estimated tokens across all sections
 * @property {SectionAnalysis[]} sections - Per-section breakdown
 * @property {CategoryBreakdown[]} categoryBreakdown - Per-category aggregation
 * @property {BudgetRatios} ratios - Computed budget ratios
 * @property {BudgetRecommendation[]} recommendations - Actionable recommendations
 */

// =========================================================================
// Category Classification
// =========================================================================

/**
 * Tag-to-category mapping rules.
 * Each entry has a predicate function that receives the section and returns
 * true if the section belongs to that category. Evaluated in order; the
 * first match wins.
 *
 * @type {Array<{ category: SectionCategory, test: (section: import('./prompt-section-manager.js').PromptSection) => boolean }>}
 */
const CATEGORY_RULES = [
  {
    category: 'tools',
    test: (s) =>
      s.tags.some((t) => /^(tool|command|function)/i.test(t)) ||
      /\b(tool|command|function)\b/i.test(s.name),
  },
  {
    category: 'behavior',
    test: (s) =>
      s.tags.some((t) => /^(behavior|engagement|rules|conduct)/i.test(t)) ||
      /\b(behavior|conduct|anti|engagement|rule)\b/i.test(s.name),
  },
  {
    category: 'identity',
    test: (s) =>
      s.tags.some((t) => /^(identity|persona|role|character)/i.test(t)) ||
      /\b(identity|persona|role|character|name)\b/i.test(s.name),
  },
  {
    category: 'formatting',
    test: (s) =>
      s.tags.some((t) => /^(formatting|style|markdown|syntax)/i.test(t)) ||
      /\b(format|style|markdown|syntax|bullet)\b/i.test(s.name),
  },
  {
    category: 'safety',
    test: (s) =>
      s.tags.some((t) => /^(safety|security|injection|harm|jailbreak)/i.test(t)) ||
      /\b(safety|security|injection|defense|harm|jailbreak|guard)\b/i.test(s.name),
  },
];

/**
 * Classify a PromptSection into a category.
 *
 * Evaluates tag-based and name-based heuristics in priority order.
 * Falls back to 'other' when no rule matches.
 *
 * @param {import('./prompt-section-manager.js').PromptSection} section
 * @returns {SectionCategory}
 */
export function classifySection(section) {
  if (!section || typeof section !== 'object') return 'other';

  for (const rule of CATEGORY_RULES) {
    if (rule.test(section)) return rule.category;
  }

  return 'other';
}

// =========================================================================
// Budget Analysis
// =========================================================================

/**
 * Analyze an array of PromptSection objects and return a full budget analysis.
 *
 * @param {import('./prompt-section-manager.js').PromptSection[]} sections
 * @returns {BudgetAnalysis}
 */
export function analyze(sections) {
  if (!Array.isArray(sections) || sections.length === 0) {
    return {
      totalTokens: 0,
      sections: [],
      categoryBreakdown: [],
      ratios: {
        toolsRatio: 0,
        behaviorRatio: 0,
        identityRatio: 0,
        formattingRatio: 0,
        safetyRatio: 0,
        otherRatio: 0,
        avgTokensPerSection: 0,
        sectionCount: 0,
      },
      recommendations: [],
    };
  }

  // --- Per-section analysis ---
  const totalTokens = sections.reduce(
    (sum, s) => sum + estimateTokens(s.content || ''),
    0,
  );

  /** @type {SectionAnalysis[]} */
  const sectionAnalyses = sections.map((section) => {
    const tokens = estimateTokens(section.content || '');
    const category = classifySection(section);
    return {
      name: section.name,
      tokens,
      percentage: totalTokens > 0 ? (tokens / totalTokens) * 100 : 0,
      category,
    };
  });

  // --- Category breakdown ---
  /** @type {Map<SectionCategory, { tokens: number, count: number }>} */
  const categoryMap = new Map();
  for (const sa of sectionAnalyses) {
    const entry = categoryMap.get(sa.category) || { tokens: 0, count: 0 };
    entry.tokens += sa.tokens;
    entry.count += 1;
    categoryMap.set(sa.category, entry);
  }

  /** @type {CategoryBreakdown[]} */
  const categoryBreakdown = [];
  for (const [category, data] of categoryMap) {
    categoryBreakdown.push({
      category,
      tokens: data.tokens,
      percentage: totalTokens > 0 ? (data.tokens / totalTokens) * 100 : 0,
      sectionCount: data.count,
    });
  }
  // Sort by tokens descending
  categoryBreakdown.sort((a, b) => b.tokens - a.tokens);

  // --- Ratios ---
  const getCategoryTokens = (cat) => {
    const entry = categoryMap.get(cat);
    return entry ? entry.tokens : 0;
  };

  /** @type {BudgetRatios} */
  const ratios = {
    toolsRatio: totalTokens > 0 ? getCategoryTokens('tools') / totalTokens : 0,
    behaviorRatio:
      totalTokens > 0 ? getCategoryTokens('behavior') / totalTokens : 0,
    identityRatio:
      totalTokens > 0 ? getCategoryTokens('identity') / totalTokens : 0,
    formattingRatio:
      totalTokens > 0 ? getCategoryTokens('formatting') / totalTokens : 0,
    safetyRatio:
      totalTokens > 0 ? getCategoryTokens('safety') / totalTokens : 0,
    otherRatio:
      totalTokens > 0 ? getCategoryTokens('other') / totalTokens : 0,
    avgTokensPerSection:
      sections.length > 0 ? totalTokens / sections.length : 0,
    sectionCount: sections.length,
  };

  // --- Recommendations ---
  const recommendations = generateRecommendations({
    totalTokens,
    sections: sectionAnalyses,
    categoryBreakdown,
    ratios,
    recommendations: [],
  });

  return {
    totalTokens,
    sections: sectionAnalyses,
    categoryBreakdown,
    ratios,
    recommendations,
  };
}

// =========================================================================
// Budget Recommendations
// =========================================================================

/**
 * Thresholds for generating recommendations.
 * Each entry defines a condition and the recommendation to emit.
 *
 * @type {Array<{
 *   check: (analysis: BudgetAnalysis) => boolean,
 *   severity: 'critical' | 'warning' | 'info',
 *   message: string,
 *   category: string,
 * }>}
 */
const RECOMMENDATION_RULES = [
  {
    check: (a) => a.ratios.toolsRatio > 0.5,
    severity: 'warning',
    message:
      'Tools category exceeds 50% of the prompt budget. Consider condensing tool descriptions or moving detailed schemas to a separate reference document.',
    category: 'tools',
  },
  {
    check: (a) => a.ratios.toolsRatio > 0.7,
    severity: 'critical',
    message:
      'Tools category exceeds 70% of the prompt budget. Tool instructions are dominating the system prompt, leaving little room for behavior guidance and safety guardrails.',
    category: 'tools',
  },
  {
    check: (a) => a.ratios.behaviorRatio < 0.1 && a.ratios.sectionCount >= 3,
    severity: 'warning',
    message:
      'Behavior category is under 10% of the prompt budget. Consider adding explicit behavior guidance to shape model responses.',
    category: 'behavior',
  },
  {
    check: (a) => a.ratios.safetyRatio < 0.05 && a.ratios.sectionCount >= 3,
    severity: 'warning',
    message:
      'Safety category is under 5% of the prompt budget. Consider adding prompt injection defense or harm prevention sections.',
    category: 'safety',
  },
  {
    check: (a) => a.ratios.identityRatio > 0.3,
    severity: 'info',
    message:
      'Identity/persona category is over 30% of the prompt budget. Verify that role definitions are not duplicating behavior rules.',
    category: 'identity',
  },
  {
    check: (a) => a.ratios.formattingRatio > 0.3,
    severity: 'info',
    message:
      'Formatting category is over 30% of the prompt budget. Consider consolidating style rules into a single concise section.',
    category: 'formatting',
  },
  {
    check: (a) => a.ratios.avgTokensPerSection > 200,
    severity: 'info',
    message:
      'Average section size exceeds 200 tokens. Large sections may indicate monolithic content that could be split into focused subsections.',
    category: 'other',
  },
  {
    check: (a) => a.ratios.avgTokensPerSection < 20 && a.ratios.sectionCount > 10,
    severity: 'info',
    message:
      'Many small sections detected. Consider merging related sections to reduce overhead and improve coherence.',
    category: 'other',
  },
  {
    check: (a) => a.ratios.otherRatio > 0.3,
    severity: 'info',
    message:
      'Over 30% of sections are classified as "other". Review these sections for missing category tags to improve classification accuracy.',
    category: 'other',
  },
  {
    check: (a) => a.totalTokens > 4000,
    severity: 'warning',
    message:
      'Total prompt budget exceeds 4000 tokens. Long system prompts may reduce available context for user messages and tool responses.',
    category: 'other',
  },
  {
    check: (a) => a.totalTokens > 8000,
    severity: 'critical',
    message:
      'Total prompt budget exceeds 8000 tokens. Extremely long system prompts risk pushing conversation history out of context window.',
    category: 'other',
  },
  {
    check: (a) => {
      const topTwo = a.sections
        .slice()
        .sort((x, y) => y.tokens - x.tokens)
        .slice(0, 2);
      return (
        topTwo.length >= 2 &&
        topTwo[0].tokens > topTwo[1].tokens * 3 &&
        topTwo[0].percentage > 30
      );
    },
    severity: 'warning',
    message:
      'The largest section is more than 3x the size of the second-largest section and exceeds 30% of total budget. Consider splitting or trimming the dominant section.',
    category: 'other',
  },
];

/**
 * Generate actionable budget recommendations from an analysis.
 *
 * @param {BudgetAnalysis} analysis
 * @returns {BudgetRecommendation[]}
 */
export function generateRecommendations(analysis) {
  if (!analysis || analysis.totalTokens === 0) {
    return [];
  }

  /** @type {BudgetRecommendation[]} */
  const results = [];

  for (const rule of RECOMMENDATION_RULES) {
    if (rule.check(analysis)) {
      results.push({
        severity: rule.severity,
        message: rule.message,
        category: rule.category,
      });
    }
  }

  // Sort by severity: critical first, then warning, then info
  const severityOrder = { critical: 0, warning: 1, info: 2 };
  results.sort(
    (a, b) => (severityOrder[a.severity] ?? 9) - (severityOrder[b.severity] ?? 9),
  );

  return results;
}

// =========================================================================
// Report Formatting
// =========================================================================

/**
 * Format a budget analysis as a human-readable markdown report.
 *
 * @param {BudgetAnalysis} analysis
 * @returns {string}
 */
export function formatReport(analysis) {
  if (!analysis || analysis.totalTokens === 0) {
    return '# Prompt Budget Report\n\n*No sections to analyze.*\n';
  }

  const lines = [];

  // --- Header ---
  lines.push('# Prompt Budget Report');
  lines.push('');
  lines.push(
    `**Total Budget:** ${analysis.totalTokens.toLocaleString()} tokens across ${analysis.ratios.sectionCount} sections`,
  );
  lines.push(
    `**Average Section:** ${analysis.ratios.avgTokensPerSection.toFixed(1)} tokens`,
  );
  lines.push('');

  // --- Category Breakdown ---
  lines.push('## Category Breakdown');
  lines.push('');
  lines.push('| Category | Tokens | % of Budget | Sections |');
  lines.push('|----------|-------:|------------:|--------:|');

  for (const cat of analysis.categoryBreakdown) {
    lines.push(
      `| ${cat.category} | ${cat.tokens.toLocaleString()} | ${cat.percentage.toFixed(1)}% | ${cat.sectionCount} |`,
    );
  }
  lines.push('');

  // --- Per-Section Detail ---
  lines.push('## Section Detail');
  lines.push('');
  lines.push('| # | Section | Category | Tokens | % |');
  lines.push('|---|---------|----------|------:|--:|');

  const sortedSections = [...analysis.sections].sort(
    (a, b) => b.tokens - a.tokens,
  );

  for (let i = 0; i < sortedSections.length; i++) {
    const s = sortedSections[i];
    lines.push(
      `| ${i + 1} | ${s.name} | ${s.category} | ${s.tokens.toLocaleString()} | ${s.percentage.toFixed(1)}% |`,
    );
  }
  lines.push('');

  // --- Ratios ---
  lines.push('## Budget Ratios');
  lines.push('');
  lines.push('```');
  lines.push(`  tools:     ${(analysis.ratios.toolsRatio * 100).toFixed(1)}%`);
  lines.push(
    `  behavior:  ${(analysis.ratios.behaviorRatio * 100).toFixed(1)}%`,
  );
  lines.push(
    `  identity:  ${(analysis.ratios.identityRatio * 100).toFixed(1)}%`,
  );
  lines.push(
    `  formatting: ${(analysis.ratios.formattingRatio * 100).toFixed(1)}%`,
  );
  lines.push(`  safety:    ${(analysis.ratios.safetyRatio * 100).toFixed(1)}%`);
  lines.push(`  other:     ${(analysis.ratios.otherRatio * 100).toFixed(1)}%`);
  lines.push('```');
  lines.push('');

  // --- Recommendations ---
  const critical = analysis.recommendations.filter(
    (r) => r.severity === 'critical',
  );
  const warnings = analysis.recommendations.filter(
    (r) => r.severity === 'warning',
  );
  const infos = analysis.recommendations.filter((r) => r.severity === 'info');

  if (analysis.recommendations.length > 0) {
    lines.push('## Recommendations');
    lines.push('');

    if (critical.length > 0) {
      lines.push('### Critical');
      for (const r of critical) {
        lines.push(`- **${r.category}:** ${r.message}`);
      }
      lines.push('');
    }

    if (warnings.length > 0) {
      lines.push('### Warnings');
      for (const r of warnings) {
        lines.push(`- **${r.category}:** ${r.message}`);
      }
      lines.push('');
    }

    if (infos.length > 0) {
      lines.push('### Info');
      for (const r of infos) {
        lines.push(`- **${r.category}:** ${r.message}`);
      }
      lines.push('');
    }
  } else {
    lines.push('## Recommendations');
    lines.push('');
    lines.push('No recommendations. The prompt budget is well-balanced.\n');
  }

  return lines.join('\n');
}

// =========================================================================
// PromptBudgetAnalyzer
// =========================================================================

/**
 * PromptBudgetAnalyzer — analyzes system prompt composition and reports ratios.
 *
 * Wraps the standalone functions into a class interface for convenience.
 */
export class PromptBudgetAnalyzer {
  /**
   * Analyze an array of PromptSection objects.
   *
   * @param {import('./prompt-section-manager.js').PromptSection[]} sections
   * @returns {BudgetAnalysis}
   */
  analyze(sections) {
    return analyze(sections);
  }

  /**
   * Classify a single section into a category.
   *
   * @param {import('./prompt-section-manager.js').PromptSection} section
   * @returns {SectionCategory}
   */
  classifySection(section) {
    return classifySection(section);
  }

  /**
   * Generate actionable budget recommendations from an analysis.
   *
   * @param {BudgetAnalysis} analysis
   * @returns {BudgetRecommendation[]}
   */
  generateRecommendations(analysis) {
    return generateRecommendations(analysis);
  }

  /**
   * Format a budget analysis as a human-readable markdown report.
   *
   * @param {BudgetAnalysis} analysis
   * @returns {string}
   */
  formatReport(analysis) {
    return formatReport(analysis);
  }
}
