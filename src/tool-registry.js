/**
 * Enhanced Tool Registry
 * 
 * Implements semantic matching and metadata-driven tool discovery
 * Pattern from Claude Code porting workspace
 */

import { v4 as uuidv4 } from 'uuid';

export class EnhancedToolRegistry {
  constructor(config = {}) {
    this.config = config;
    this.tools = new Map();
    this.metadata = new Map();
    this.runtime = null;
  }

  setRuntime(runtime) {
    this.runtime = runtime;
  }

  /**
   * Register a tool with metadata
   */
  registerTool(name, handler, metadata = {}) {
    const toolId = metadata.id || uuidv4();
    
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
      ...metadata
    };

    this.tools.set(name, handler);
    this.metadata.set(name, toolEntry);

    console.log(`✓ Registered tool: ${name}`);
    return toolId;
  }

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
