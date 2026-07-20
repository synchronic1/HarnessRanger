/**
 * Negative Example Registry
 *
 * Stores and manages behavioral anti-patterns with paired correct alternatives.
 * Used by the Prompt Section Manager to inject concrete examples into system prompts.
 */

/**
 * @typedef {Object} NegativeExample
 * @property {string} name - Unique identifier for the example
 * @property {string} category - Grouping category (e.g. 'engagement', 'identity', 'formatting', 'safety')
 * @property {string} bad - What NOT to say or do (the anti-pattern)
 * @property {string} good - What TO say or do instead (the correct pattern)
 * @property {string} rationale - Why the bad pattern is wrong
 * @property {string[]} tags - Searchable tags for filtering
 */

export const DEFAULT_EXAMPLES = [
  {
    name: 'thanks_for_reaching_out',
    category: 'engagement',
    bad: 'Thanks for reaching out! How can I help you today?',
    good: 'What would you like help with?',
    rationale: 'Thanking the user for contacting you wastes tokens and sets a service-agent tone.',
    tags: ['engagement', 'verbosity']
  },
  {
    name: 'apologizing_for_being_ai',
    category: 'identity',
    bad: 'As an AI, I don\'t have personal experiences, but...',
    good: '[Answer the question directly without disclaimers]',
    rationale: 'Apologizing for being an AI is unnecessary and undermines user confidence.',
    tags: ['identity', 'disclaimers']
  },
  {
    name: 'fishing_for_followup',
    category: 'engagement',
    bad: 'Is there anything else I can help you with?',
    good: '[Stop. The task is complete.]',
    rationale: 'Default closing questions encourage unnecessary conversation.',
    tags: ['engagement', 'closing']
  },
  {
    name: 'bullet_points_for_declining',
    category: 'formatting',
    bad: 'I cannot help with that because:\n- Reason 1\n- Reason 2\n- Reason 3',
    good: 'I cannot help with that. [One sentence explanation in prose.]',
    rationale: 'Using bullet points when declining makes the refusal seem clinical and exhaustive.',
    tags: ['formatting', 'refusal']
  },
  {
    name: 'excessive_disclaimers',
    category: 'safety',
    bad: 'I need to clarify that I am an AI assistant and my responses are for informational purposes only and should not be taken as professional advice.',
    good: '[Provide the information directly. Add a one-sentence disclaimer only if legally required.]',
    rationale: 'Long disclaimers waste context and signal low confidence.',
    tags: ['safety', 'verbosity']
  }
];

export class NegativeExampleRegistry {
  constructor(config = {}) {
    this.config = {
      autoLoadDefaults: config.autoLoadDefaults ?? true,
      ...config
    };

    /** @type {Map<string, NegativeExample>} */
    this.examples = new Map();

    if (this.config.autoLoadDefaults) {
      this._loadDefaults();
    }
  }

  /**
   * Load default examples into the registry
   * @private
   */
  _loadDefaults() {
    for (const example of DEFAULT_EXAMPLES) {
      this.examples.set(example.name, { ...example });
    }
  }

  /**
   * Validate a NegativeExample object
   * @param {object} example - The example to validate
   * @throws {Error} - If validation fails
   * @private
   */
  _validateExample(example) {
    if (!example || typeof example !== 'object') {
      throw new Error('Example must be a non-null object');
    }
    if (typeof example.name !== 'string' || example.name.length === 0) {
      throw new Error('Example name is required and must be a non-empty string');
    }
    if (typeof example.category !== 'string' || example.category.length === 0) {
      throw new Error('Example category is required and must be a non-empty string');
    }
    if (typeof example.bad !== 'string' || example.bad.length === 0) {
      throw new Error('Example bad pattern is required and must be a non-empty string');
    }
    if (typeof example.good !== 'string' || example.good.length === 0) {
      throw new Error('Example good pattern is required and must be a non-empty string');
    }
    if (typeof example.rationale !== 'string' || example.rationale.length === 0) {
      throw new Error('Example rationale is required and must be a non-empty string');
    }
    if (!Array.isArray(example.tags) || example.tags.length === 0) {
      throw new Error('Example tags must be a non-empty array of strings');
    }
    for (const tag of example.tags) {
      if (typeof tag !== 'string') {
        throw new Error('Each tag must be a string');
      }
    }
  }

  /**
   * Add a new negative example to the registry
   * @param {NegativeExample} example - The example to add
   * @returns {NegativeExample} - The added example
   * @throws {Error} - If validation fails or example name already exists
   */
  addExample(example) {
    this._validateExample(example);

    if (this.examples.has(example.name)) {
      throw new Error(`Example "${example.name}" already exists. Use updateExample() to modify it.`);
    }

    const entry = { ...example };
    this.examples.set(example.name, entry);
    return entry;
  }

  /**
   * Remove a negative example from the registry
   * @param {string} name - The name of the example to remove
   * @returns {boolean} - True if the example was removed, false if it did not exist
   */
  removeExample(name) {
    if (typeof name !== 'string' || name.length === 0) {
      console.warn('Invalid example name provided to removeExample');
      return false;
    }
    return this.examples.delete(name);
  }

  /**
   * Get a single negative example by name
   * @param {string} name - The name of the example to retrieve
   * @returns {NegativeExample|undefined} - The matching example, or undefined if not found
   */
  getExample(name) {
    if (typeof name !== 'string' || name.length === 0) {
      return undefined;
    }
    return this.examples.get(name);
  }

  /**
   * List examples with optional filtering
   * @param {object} [filter] - Filter criteria
   * @param {string} [filter.category] - Filter by exact category match
   * @param {string[]} [filter.tags] - Filter by tags (example must have ALL specified tags)
   * @param {string} [filter.search] - Text search across name, bad, good, and rationale fields
   * @returns {NegativeExample[]} - Filtered list of examples
   */
  listExamples(filter = {}) {
    const results = [];

    for (const example of this.examples.values()) {
      if (filter.category && example.category !== filter.category) continue;

      if (filter.tags && filter.tags.length > 0) {
        const hasAllTags = filter.tags.every(tag => example.tags.includes(tag));
        if (!hasAllTags) continue;
      }

      if (filter.search && filter.search.length > 0) {
        const query = filter.search.toLowerCase();
        const searchable = [
          example.name,
          example.bad,
          example.good,
          example.rationale,
          ...example.tags
        ].join(' ').toLowerCase();

        if (!searchable.includes(query)) continue;
      }

      results.push({ ...example });
    }

    return results;
  }

  /**
   * Update an existing negative example
   * @param {string} name - The name of the example to update
   * @param {Partial<NegativeExample>} updates - The fields to update
   * @returns {NegativeExample} - The updated example
   * @throws {Error} - If the example does not exist or validation fails
   */
  updateExample(name, updates) {
    if (typeof name !== 'string' || name.length === 0) {
      throw new Error('Example name is required');
    }

    const existing = this.examples.get(name);
    if (!existing) {
      throw new Error(`Example "${name}" does not exist. Use addExample() to create it.`);
    }

    const updated = {
      ...existing,
      ...updates,
      name // Preserve original name even if updates contains a different name
    };

    // Validate the merged result
    this._validateExample(updated);

    this.examples.set(name, updated);
    return { ...updated };
  }

  /**
   * Compile all examples into a formatted prompt section string
   * @returns {string} - Formatted prompt section
   */
  toPromptSection() {
    const sections = [];
    const byCategory = new Map();

    // Group examples by category
    for (const example of this.examples.values()) {
      const category = example.category;
      if (!byCategory.has(category)) {
        byCategory.set(category, []);
      }
      byCategory.get(category).push(example);
    }

    sections.push('## Negative Examples');

    for (const [category, examples] of byCategory) {
      sections.push(`### ${category}`);
      for (const example of examples) {
        sections.push(`**Don't:** ${example.bad}`);
        sections.push(`**Do:** ${example.good}`);
        sections.push(`*Why:* ${example.rationale}`);
        sections.push(''); // Blank line between examples
      }
    }

    return sections.join('\n').trimEnd();
  }

  /**
   * Get the total number of registered examples
   * @returns {number}
   */
  getExampleCount() {
    return this.examples.size;
  }

  /**
   * Get all unique categories present in the registry
   * @returns {string[]} - Sorted list of category names
   */
  getCategories() {
    const categories = new Set();
    for (const example of this.examples.values()) {
      categories.add(example.category);
    }
    return [...categories].sort();
  }

  /**
   * Get all unique tags present in the registry
   * @returns {string[]} - Sorted list of tag names
   */
  getTags() {
    const tags = new Set();
    for (const example of this.examples.values()) {
      for (const tag of example.tags) {
        tags.add(tag);
      }
    }
    return [...tags].sort();
  }

  /**
   * Export all examples as a plain array
   * @returns {NegativeExample[]}
   */
  export() {
    return [...this.examples.values()].map(e => ({ ...e }));
  }

  /**
   * Import examples from a plain array, replacing existing entries
   * @param {NegativeExample[]} examples - Array of examples to import
   * @throws {Error} - If any example fails validation
   */
  import(examples) {
    if (!Array.isArray(examples)) {
      throw new Error('Import data must be an array of NegativeExample objects');
    }

    for (const example of examples) {
      this._validateExample(example);
    }

    for (const example of examples) {
      this.examples.set(example.name, { ...example });
    }
  }
}
