/**
 * Incident Log
 *
 * Tracks failure patterns and their corrections as structured incidents.
 * Integrates with PromptSectionManager to convert incidents into
 * composable prompt sections for system prompt injection.
 *
 * Pattern: postmortem-driven prompt engineering — each failure pattern
 * discovered at runtime becomes a permanent prompt section that prevents
 * recurrence.
 */

import { PromptSectionManager } from './prompt-section-manager.js';

// =========================================================================
// Types (JSDoc)
// =========================================================================

/**
 * @typedef {'low'|'medium'|'high'|'critical'} Severity
 */

/**
 * @typedef {Object} Incident
 * @property {string} id - Unique incident identifier (auto-generated UUID)
 * @property {string} title - Short human-readable title
 * @property {string} description - Detailed description of the incident
 * @property {string} failurePattern - The specific failure pattern observed
 * @property {string} correction - The correction applied to prevent recurrence
 * @property {Severity} severity - Impact severity
 * @property {string} category - Category (e.g. "tool-call", "formatting", "injection", "loop")
 * @property {string} source - Origin (e.g. "user-feedback", "automated-detection", "code-review")
 * @property {string} date - ISO 8601 date string
 * @property {string[]} tags - Classification tags
 * @property {boolean} resolved - Whether the incident is resolved
 * @property {string|null} promptSectionName - Name of the prompt section created from this incident, or null
 */

/**
 * @typedef {Object} IncidentFilter
 * @property {Severity} [severity] - Filter by severity
 * @property {string} [category] - Filter by category
 * @property {boolean} [resolved] - Filter by resolved status
 * @property {string[]} [tags] - Filter by tags (incident must have ALL specified tags)
 * @property {string} [search] - Full-text search across title, description, failurePattern, correction
 */

/**
 * @typedef {Object} IncidentMetrics
 * @property {number} total - Total incidents
 * @property {Record<Severity, number>} bySeverity - Count per severity level
 * @property {Record<string, number>} byCategory - Count per category
 * @property {Record<string, number>} bySource - Count per source
 * @property {number} resolvedCount - Number of resolved incidents
 * @property {number} openCount - Number of unresolved incidents
 */

// =========================================================================
// Helpers
// =========================================================================

/**
 * Generate a simple unique ID (crypto-free, deterministic for testing).
 *
 * @returns {string}
 */
function generateId() {
  const timestamp = Date.now().toString(36);
  const random = Math.random().toString(36).substring(2, 8);
  return `inc-${timestamp}-${random}`;
}

/**
 * Normalize a string for full-text search matching.
 *
 * @param {string} text
 * @returns {string}
 */
function normalize(text) {
  return text.toLowerCase().replace(/[^a-z0-9\s]/g, '');
}

/**
 * Check if an incident matches a full-text search query.
 *
 * @param {Incident} incident
 * @param {string} query
 * @returns {boolean}
 */
function matchesSearch(incident, query) {
  const q = normalize(query);
  const fields = [
    incident.title,
    incident.description,
    incident.failurePattern,
    incident.correction,
    incident.category,
    incident.source,
    ...incident.tags,
  ];
  return fields.some((f) => normalize(f).includes(q));
}

/**
 * Build a prompt section name from an incident.
 *
 * @param {Incident} incident
 * @returns {string}
 */
function buildPromptSectionName(incident) {
  const slug = incident.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .substring(0, 60);
  return `incident_${slug}`;
}

/**
 * Build prompt section content from an incident.
 *
 * @param {Incident} incident
 * @returns {string}
 */
function buildPromptContent(incident) {
  const lines = [
    `## Failure Pattern: ${incident.title}`,
    '',
    `**Severity:** ${incident.severity}  `,
    `**Category:** ${incident.category}  `,
    `**Source:** ${incident.source}  `,
    `**Date:** ${incident.date}  `,
    '',
    '### Description',
    '',
    incident.description,
    '',
    '### Observed Failure Pattern',
    '',
    incident.failurePattern,
    '',
    '### Correction',
    '',
    incident.correction,
    '',
    '### Tags',
    '',
    incident.tags.map((t) => `- ${t}`).join('\n'),
  ];
  return lines.join('\n');
}

// =========================================================================
// IncidentLog
// =========================================================================

export class IncidentLog {
  /**
   * @param {Object} [config]
   * @param {PromptSectionManager} [config.promptSectionManager] - Optional PromptSectionManager instance for integration
   */
  constructor(config = {}) {
    /** @type {Map<string, Incident>} */
    this._incidents = new Map();

    /** @type {PromptSectionManager|undefined} */
    this._psm = config.promptSectionManager;
  }

  // -----------------------------------------------------------------------
  // CRUD
  // -----------------------------------------------------------------------

  /**
   * Log a new incident. Generates an id and date if not provided.
   *
   * @param {Object} data - Incident data (id and date are optional; auto-generated if omitted)
   * @param {string} [data.id]
   * @param {string} data.title
   * @param {string} data.description
   * @param {string} data.failurePattern
   * @param {string} data.correction
   * @param {Severity} [data.severity='medium']
   * @param {string} [data.category='uncategorized']
   * @param {string} [data.source='manual']
   * @param {string} [data.date]
   * @param {string[]} [data.tags=[]]
   * @param {boolean} [data.resolved=false]
   * @returns {Incident}
   */
  logIncident(data) {
    const incident = {
      id: data.id || generateId(),
      title: data.title,
      description: data.description,
      failurePattern: data.failurePattern,
      correction: data.correction,
      severity: data.severity || 'medium',
      category: data.category || 'uncategorized',
      source: data.source || 'manual',
      date: data.date || new Date().toISOString(),
      tags: Array.isArray(data.tags) ? [...data.tags] : [],
      resolved: data.resolved === true,
      promptSectionName: null,
    };

    this._incidents.set(incident.id, incident);
    return { ...incident };
  }

  /**
   * Get an incident by id.
   *
   * @param {string} id
   * @returns {Incident|undefined}
   */
  getIncident(id) {
    const incident = this._incidents.get(id);
    return incident ? { ...incident } : undefined;
  }

  /**
   * Update fields on an existing incident. Returns the updated incident
   * or undefined if the id is not found.
   *
   * @param {string} id
   * @param {Partial<Omit<Incident, 'id'>>} updates
   * @returns {Incident|undefined}
   */
  updateIncident(id, updates) {
    const existing = this._incidents.get(id);
    if (!existing) return undefined;

    const updated = {
      ...existing,
      ...updates,
      id: existing.id, // id is immutable
      tags: updates.tags ? [...updates.tags] : existing.tags,
    };

    this._incidents.set(id, updated);
    return { ...updated };
  }

  /**
   * List incidents, optionally filtered.
   *
   * @param {IncidentFilter} [filter={}]
   * @returns {Incident[]}
   */
  listIncidents(filter = {}) {
    const f = filter || {};
    let results = [...this._incidents.values()];

    if (f.severity !== undefined) {
      results = results.filter((i) => i.severity === f.severity);
    }

    if (f.category !== undefined) {
      results = results.filter((i) => i.category === f.category);
    }

    if (f.resolved !== undefined) {
      results = results.filter((i) => i.resolved === f.resolved);
    }

    if (Array.isArray(f.tags) && f.tags.length > 0) {
      results = results.filter((i) =>
        f.tags.every((t) => i.tags.includes(t)),
      );
    }

    if (typeof f.search === 'string' && f.search.length > 0) {
      results = results.filter((i) => matchesSearch(i, f.search));
    }

    // Return sorted by date descending (most recent first)
    return results
      .map((i) => ({ ...i }))
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }

  /**
   * Delete an incident by id.
   *
   * @param {string} id
   * @returns {boolean} - true if deleted, false if not found
   */
  deleteIncident(id) {
    return this._incidents.delete(id);
  }

  // -----------------------------------------------------------------------
  // Prompt Section Generation
  // -----------------------------------------------------------------------

  /**
   * Generate a formatted prompt section string from one or more incidents.
   * The output is a markdown block suitable for inclusion in a system prompt.
   *
   * @param {Incident[]} incidents - One or more incidents to format
   * @returns {string} - Formatted prompt section string
   */
  toPromptSection(incidents) {
    if (!Array.isArray(incidents) || incidents.length === 0) {
      return '';
    }

    const lines = [
      '## Incident-Driven Corrections',
      '',
      'The following failure patterns have been observed and corrected. ' +
      'Apply these corrections proactively to prevent recurrence.',
      '',
    ];

    for (const incident of incidents) {
      lines.push('---');
      lines.push('');
      lines.push(`### ${incident.title}`);
      lines.push('');
      lines.push(`**Severity:** ${incident.severity}`);
      lines.push(`**Category:** ${incident.category}`);
      lines.push(`**Source:** ${incident.source}`);
      lines.push(`**Date:** ${incident.date}`);
      lines.push('');
      lines.push('**Failure Pattern:**');
      lines.push('');
      lines.push(incident.failurePattern);
      lines.push('');
      lines.push('**Correction:**');
      lines.push('');
      lines.push(incident.correction);
      lines.push('');
    }

    return lines.join('\n');
  }

  /**
   * Create a PromptSection from an incident using the PromptSectionManager.
   * The section is created with the incident's correction as content and
   * tagged with the incident's tags plus "incident" and the severity.
   *
   * Requires a PromptSectionManager instance to have been passed in the constructor.
   *
   * @param {string} incidentId - The id of the incident to convert
   * @returns {Promise<{ sectionName: string, incident: Incident }|null>}
   *   Returns null if the incident is not found or no PromptSectionManager is configured.
   */
  async createSection(incidentId) {
    const incident = this._incidents.get(incidentId);
    if (!incident) return null;
    if (!this._psm) return null;

    const sectionName = buildPromptSectionName(incident);
    const content = buildPromptContent(incident);

    // Build tags: incident tags + incident + severity
    const tags = [
      'incident',
      incident.severity,
      ...incident.tags.filter(
        (t) => t !== 'incident' && t !== incident.severity,
      ),
    ];

    // Determine order: critical/high at front, medium/low at back
    const severityOrder = { critical: 1, high: 2, medium: 50, low: 99 };
    const order = severityOrder[incident.severity] ?? 50;

    await this._psm.setSection(sectionName, {
      name: sectionName,
      content,
      version: '1.0.0',
      enabled: incident.resolved,
      order,
      owner: 'incident-log',
      tags,
      description: `Incident-driven correction: ${incident.title}`,
    });

    // Update the incident with the prompt section name
    incident.promptSectionName = sectionName;
    this._incidents.set(incidentId, incident);

    return { sectionName, incident: { ...incident } };
  }

  // -----------------------------------------------------------------------
  // Metrics
  // -----------------------------------------------------------------------

  /**
   * Get aggregate metrics about all logged incidents.
   *
   * @returns {IncidentMetrics}
   */
  getMetrics() {
    const incidents = [...this._incidents.values()];
    const total = incidents.length;

    /** @type {Record<Severity, number>} */
    const bySeverity = { low: 0, medium: 0, high: 0, critical: 0 };

    /** @type {Record<string, number>} */
    const byCategory = {};

    /** @type {Record<string, number>} */
    const bySource = {};

    let resolvedCount = 0;
    let openCount = 0;

    for (const incident of incidents) {
      // bySeverity
      if (bySeverity[incident.severity] !== undefined) {
        bySeverity[incident.severity]++;
      }

      // byCategory
      byCategory[incident.category] = (byCategory[incident.category] || 0) + 1;

      // bySource
      bySource[incident.source] = (bySource[incident.source] || 0) + 1;

      // resolved / open
      if (incident.resolved) {
        resolvedCount++;
      } else {
        openCount++;
      }
    }

    return {
      total,
      bySeverity,
      byCategory,
      bySource,
      resolvedCount,
      openCount,
    };
  }
}
