/**
 * Enhanced Tool Registry
 *
 * Implements semantic matching, metadata-driven tool discovery,
 * and tool-call validation with schema-based parameter checking.
 * Pattern from Claude Code porting workspace
 */

import { randomUUID } from 'crypto';

export class EnhancedToolRegistry {
  constructor(config = {}) {
    this.config = config;
    this.tools = new Map();
    this.metadata = new Map();
    this.runtime = null;
    this.lenientMode = true; // Lenient by default — strip unknown fields with warning
  }

  setRuntime(runtime) {
    this.runtime = runtime;
  }

  /**
   * Toggle lenient mode.
   * When true (default), unknown/extra fields are stripped with a warning.
   * When false, extra fields cause a validation error.
   * @param {boolean} enabled
   */
  setLenientMode(enabled) {
    this.lenientMode = !!enabled;
  }

  /**
   * Register a tool with metadata and optional parameter schema.
   *
   * @param {string} name - Tool name
   * @param {Function} handler - Tool execution handler
   * @param {object} [metadata={}] - Tool metadata
   * @param {object} [metadata.paramsSchema] - Parameter schema for validation.
   *   Format:
   *   {
   *     type: 'object',
   *     properties: {
   *       paramName: { type: 'string', required: true, description: '...' },
   *       paramNum:  { type: 'number', required: false, minimum: 0, maximum: 100 },
   *     }
   *   }
   * @returns {string} toolId
   */
  registerTool(name, handler, metadata = {}) {
    const toolId = metadata.id || randomUUID();

    // Extract and store paramsSchema separately so it doesn't pollute
    // the metadata entry's spread (which is used for discovery/display).
    const paramsSchema = metadata.paramsSchema || null;

    const toolEntry = {
      id: toolId,
      name,
      handler,
      description: metadata.description || '',
      category: metadata.category || 'general',
      tags: metadata.tags || [],
      sourceHint: metadata.sourceHint || 'unknown',
      permission: metadata.permission || 'user',
      costTokens: metadata.costTokens || 0,
      createdAt: new Date().toISOString(),
      paramsSchema,
      ...metadata
    };

    this.tools.set(name, handler);
    this.metadata.set(name, toolEntry);

    console.log(`✓ Registered tool: ${name}`);
    return toolId;
  }

  /**
   * Get the parameter schema for a registered tool.
   * @param {string} toolName
   * @returns {object|null} The paramsSchema object, or null if not defined
   */
  getParamSchema(toolName) {
    const meta = this.metadata.get(toolName);
    return meta ? (meta.paramsSchema || null) : null;
  }

  // ---------------------------------------------------------------------------
  // Schema Validation
  // ---------------------------------------------------------------------------

  /**
   * Validate a tool call against its declared parameter schema.
   *
   * @param {string} toolName - The name of the tool to validate against
   * @param {object} params - The parameters to validate
   * @returns {{ valid: boolean, errors: string[], warnings: string[] }}
   */
  validateToolCall(toolName, params) {
    const errors = [];
    const warnings = [];
    const schema = this.getParamSchema(toolName);

    // No schema defined — skip validation (all params are accepted)
    if (!schema) {
      return { valid: true, errors: [], warnings: [] };
    }

    // Schema must be of type 'object'
    if (schema.type && schema.type !== 'object') {
      errors.push(
        `Schema for tool '${toolName}' must be type 'object' (got '${schema.type}')`
      );
      return { valid: false, errors, warnings };
    }

    const properties = schema.properties || {};
    const knownKeys = new Set(Object.keys(properties));
    const providedKeys = new Set(Object.keys(params || {}));

    // --- 1. Check required fields ---
    for (const [propName, propSchema] of Object.entries(properties)) {
      if (propSchema.required && !providedKeys.has(propName)) {
        errors.push(
          `Missing required parameter '${propName}' for tool '${toolName}'`
        );
      }
    }

    // --- 2. Validate provided parameters ---
    for (const [propName, value] of Object.entries(params || {})) {
      if (!knownKeys.has(propName)) {
        // Unknown field — handle per lenient mode
        if (this.lenientMode) {
          warnings.push(
            `Unknown parameter '${propName}' for tool '${toolName}' — stripped`
          );
        } else {
          errors.push(
            `Unknown parameter '${propName}' for tool '${toolName}'`
          );
        }
        continue;
      }

      const propSchema = properties[propName];
      const typeErrors = this._validateParamType(propName, value, propSchema, toolName);
      errors.push(...typeErrors);

      if (typeErrors.length === 0) {
        const constraintErrors = this._validateConstraints(propName, value, propSchema, toolName);
        errors.push(...constraintErrors);
      }
    }

    return {
      valid: errors.length === 0,
      errors,
      warnings
    };
  }

  /**
   * Validate a single parameter's type against its schema.
   * @private
   */
  _validateParamType(propName, value, propSchema, toolName) {
    const errors = [];
    const expectedType = propSchema.type;

    if (!expectedType) return errors; // No type constraint

    const actualType = this._inferType(value);

    if (actualType !== expectedType) {
      errors.push(
        `Parameter '${propName}' for tool '${toolName}' expected type ` +
        `'${expectedType}' but received type '${actualType}'`
      );
    }

    // Array element type validation
    if (expectedType === 'array' && Array.isArray(value) && propSchema.items) {
      const itemType = propSchema.items.type;
      if (itemType) {
        for (let i = 0; i < value.length; i++) {
          const itemActual = this._inferType(value[i]);
          if (itemActual !== itemType) {
            errors.push(
              `Parameter '${propName}[${i}]' for tool '${toolName}' expected ` +
              `element type '${itemType}' but received type '${itemActual}'`
            );
          }
        }
      }
    }

    return errors;
  }

  /**
   * Validate constraints on a parameter value (min, max, enum, pattern, minLength, maxLength).
   * @private
   */
  _validateConstraints(propName, value, propSchema, toolName) {
    const errors = [];

    // --- Numeric constraints ---
    if (typeof value === 'number') {
      if (propSchema.minimum !== undefined && value < propSchema.minimum) {
        errors.push(
          `Parameter '${propName}' for tool '${toolName}' must be >= ${propSchema.minimum} ` +
          `(got ${value})`
        );
      }
      if (propSchema.maximum !== undefined && value > propSchema.maximum) {
        errors.push(
          `Parameter '${propName}' for tool '${toolName}' must be <= ${propSchema.maximum} ` +
          `(got ${value})`
        );
      }
      if (propSchema.exclusiveMinimum !== undefined && value <= propSchema.exclusiveMinimum) {
        errors.push(
          `Parameter '${propName}' for tool '${toolName}' must be > ${propSchema.exclusiveMinimum} ` +
          `(got ${value})`
        );
      }
      if (propSchema.exclusiveMaximum !== undefined && value >= propSchema.exclusiveMaximum) {
        errors.push(
          `Parameter '${propName}' for tool '${toolName}' must be < ${propSchema.exclusiveMaximum} ` +
          `(got ${value})`
        );
      }
    }

    // --- String constraints ---
    if (typeof value === 'string') {
      if (propSchema.minLength !== undefined && value.length < propSchema.minLength) {
        errors.push(
          `Parameter '${propName}' for tool '${toolName}' must have length >= ${propSchema.minLength} ` +
          `(got ${value.length})`
        );
      }
      if (propSchema.maxLength !== undefined && value.length > propSchema.maxLength) {
        errors.push(
          `Parameter '${propName}' for tool '${toolName}' must have length <= ${propSchema.maxLength} ` +
          `(got ${value.length})`
        );
      }
      if (propSchema.pattern !== undefined) {
        const regex = new RegExp(propSchema.pattern);
        if (!regex.test(value)) {
          errors.push(
            `Parameter '${propName}' for tool '${toolName}' must match pattern ` +
            `'${propSchema.pattern}' (got '${value}')`
          );
        }
      }
    }

    // --- Array constraints ---
    if (Array.isArray(value)) {
      if (propSchema.minItems !== undefined && value.length < propSchema.minItems) {
        errors.push(
          `Parameter '${propName}' for tool '${toolName}' must have >= ${propSchema.minItems} items ` +
          `(got ${value.length})`
        );
      }
      if (propSchema.maxItems !== undefined && value.length > propSchema.maxItems) {
        errors.push(
          `Parameter '${propName}' for tool '${toolName}' must have <= ${propSchema.maxItems} items ` +
          `(got ${value.length})`
        );
      }
    }

    // --- Enum constraint ---
    if (propSchema.enum !== undefined && Array.isArray(propSchema.enum)) {
      if (!propSchema.enum.includes(value)) {
        const allowed = propSchema.enum.map(v => `'${v}'`).join(', ');
        errors.push(
          `Parameter '${propName}' for tool '${toolName}' must be one of: ${allowed} ` +
          `(got '${value}')`
        );
      }
    }

    return errors;
  }

  /**
   * Infer the JavaScript type of a value for schema comparison.
   * Maps null → 'null', arrays → 'array', everything else → typeof.
   * @private
   */
  _inferType(value) {
    if (value === null) return 'null';
    if (Array.isArray(value)) return 'array';
    return typeof value;
  }

  // ---------------------------------------------------------------------------
  // Protocol Adapter Integration
  // ---------------------------------------------------------------------------

  /**
   * Validate a normalized tool call from the Protocol Adapter Layer.
   *
   * Takes a canonical call object of the form:
   *   { toolName, toolArgs, source, confidence }
   *
   * Runs schema validation on toolArgs and returns the call augmented
   * with the validation result.
   *
   * @param {object} call - Normalized tool call from protocol adapter
   * @param {string} call.toolName - Resolved tool name
   * @param {object} call.toolArgs - Resolved arguments
   * @param {string} [call.source] - Source identifier (e.g. 'openai', 'anthropic')
   * @param {number} [call.confidence] - Confidence score (0-1)
   * @returns {{ call: object, validation: { valid: boolean, errors: string[], warnings: string[] } }}
   */
  validateNormalizedCall(call) {
    if (!call || typeof call !== 'object') {
      return {
        call,
        validation: {
          valid: false,
          errors: ['Invalid normalized call: must be a non-null object'],
          warnings: []
        }
      };
    }

    const { toolName, toolArgs } = call;

    if (!toolName) {
      return {
        call,
        validation: {
          valid: false,
          errors: ['Invalid normalized call: missing toolName'],
          warnings: []
        }
      };
    }

    const validation = this.validateToolCall(toolName, toolArgs || {});

    // In lenient mode, strip unknown fields from toolArgs
    if (this.lenientMode && validation.warnings.length > 0) {
      const schema = this.getParamSchema(toolName);
      if (schema && schema.properties) {
        const knownKeys = new Set(Object.keys(schema.properties));
        const cleanedArgs = {};
        for (const [key, value] of Object.entries(toolArgs || {})) {
          if (knownKeys.has(key)) {
            cleanedArgs[key] = value;
          }
        }
        call = { ...call, toolArgs: cleanedArgs };
      }
    }

    return { call, validation };
  }

  // ---------------------------------------------------------------------------
  // Pre-Execution Hook
  // ---------------------------------------------------------------------------

  /**
   * Pre-execution validation hook.
   *
   * Called by index.js's before_tool_call hook after the permission check.
   * Runs schema validation and returns whether execution should proceed.
   *
   * @param {string} toolName - The tool being invoked
   * @param {object} params - The parameters being passed
   * @returns {{ allowed: boolean, errors: string[], warnings: string[] }}
   */
  beforeExecute(toolName, params) {
    const result = this.validateToolCall(toolName, params);

    if (!result.valid) {
      return {
        allowed: false,
        errors: result.errors,
        warnings: result.warnings
      };
    }

    return {
      allowed: true,
      errors: [],
      warnings: result.warnings
    };
  }

  // ---------------------------------------------------------------------------
  // Existing methods (unchanged)
  // ---------------------------------------------------------------------------

  /**
   * Find tools matching a query using semantic and keyword matching
   */
  findTools(query, context = {}) {
    const results = [];
    const tokens = this.tokenizeQuery(query);

    for (const [toolName, metadata] of this.metadata) {
      const score = this.scoreMatch(tokens, metadata, context);

      if (score > this.config.semanticMatchingThreshold) {
        results.push({
          name: toolName,
          score,
          metadata,
          handler: this.tools.get(toolName)
        });
      }
    }

    // Sort by score descending
    return results.sort((a, b) => b.score - a.score);
  }

  /**
   * Score a tool against query tokens and metadata
   */
  scoreMatch(tokens, metadata, context) {
    let score = 0;

    // Keyword matching in name
    const nameLower = metadata.name.toLowerCase();
    for (const token of tokens) {
      if (nameLower.includes(token.toLowerCase())) {
        score += 0.3;
      }
    }

    // Keyword matching in description
    const descLower = metadata.description.toLowerCase();
    for (const token of tokens) {
      if (descLower.includes(token.toLowerCase())) {
        score += 0.15;
      }
    }

    // Tag matching
    for (const tag of metadata.tags || []) {
      for (const token of tokens) {
        if (tag.toLowerCase().includes(token.toLowerCase())) {
          score += 0.2;
        }
      }
    }

    // Category bonus for matching context
    if (context.category && metadata.category === context.category) {
      score += 0.15;
    }

    // Recent usage bonus
    if (metadata.lastUsed && context.recentToolNames?.includes(metadata.name)) {
      score += 0.1;
    }

    // Normalize to 0-1 range
    return Math.min(score, 1.0);
  }

  /**
   * Tokenize query into searchable tokens
   */
  tokenizeQuery(query) {
    if (!query || typeof query !== 'string') return [];
    return query
      .toLowerCase()
      .split(/\s+/)
      .filter(t => t.length > 2);
  }

  /**
   * Get tool handler
   */
  getTool(name) {
    return this.tools.get(name);
  }

  /**
   * Get tool metadata
   */
  getToolMetadata(name) {
    return this.metadata.get(name);
  }

  /**
   * List all tools
   */
  listTools(filter = {}) {
    const results = [];

    for (const [name, metadata] of this.metadata) {
      if (filter.category && metadata.category !== filter.category) continue;
      if (filter.permission && metadata.permission !== filter.permission) continue;

      results.push({
        name,
        ...metadata
      });
    }

    return results;
  }

  /**
   * Update tool metadata (e.g., last used time)
   */
  updateToolMetadata(name, updates) {
    const metadata = this.metadata.get(name);
    if (!metadata) return null;

    const updated = {
      ...metadata,
      ...updates,
      lastUsed: new Date().toISOString()
    };

    this.metadata.set(name, updated);
    return updated;
  }

  /**
   * Remove a tool
   */
  removeTool(name) {
    this.tools.delete(name);
    this.metadata.delete(name);
  }

  /**
   * Get tool count
   */
  getToolCount() {
    return this.tools.size;
  }

  /**
   * Export tool registry as JSON
   */
  export() {
    const exported = [];

    for (const [name, metadata] of this.metadata) {
      exported.push({
        name,
        ...metadata,
        handlerAvailable: !!this.tools.get(name)
      });
    }

    return exported;
  }

  /**
   * Get tools by category
   */
  getToolsByCategory(category) {
    return this.listTools({ category });
  }

  /**
   * Get tools by permission level
   */
  getToolsByPermission(permission) {
    return this.listTools({ permission });
  }
}
